import { Resend } from "resend";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { tokenMailCc } from "@/lib/crm/outbound-mail";
import { sendAgencyAccessNotice } from "@/lib/crm/access-notice";
import { siteConfig } from "@/lib/site";
import { agencyEmailHtml, escapeHtml } from "@/lib/crm/email-html";
import { createEntryLink } from "@/lib/crm/entry-link";
import type { CrmStaff } from "@/lib/crm/types";
import { agencyGoogleMode, hasGoogleIdentity } from "@/lib/crm/agency-auth-policy";
import {
  agencyPasswordInviteBlock,
  colleagueUsesGoogle,
  googleColleagueCopy,
  colleagueAccessCopy,
  colleagueAccessLink,
  colleagueEmailFrame,
  colleagueEmailError,
  activeChangeBlock,
  colleagueInviteBlock,
  colleagueNameError,
  normalizeColleagueEmail,
  jwtStaffRole,
  parseStaffRole,
  removalAuthPlan,
  removalBlockReason,
  roleChangeBlockReason,
  STAFF_COPY,
  type Colleague,
  type StaffRole,
} from "@/lib/crm/staff-team";

export class StaffTeamError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "StaffTeamError";
    this.status = status;
  }
}

type RosterRow = {
  id: string;
  role: StaffRole;
  auth_user_id: string;
  full_name: string;
  active?: boolean;
};

function isAlreadyRegistered(message: string) {
  return /already been registered|already registered|email_exists|user already exists/i.test(message);
}

function colleagueNextPath(role: StaffRole) {
  if (role === "partner") return "/admin/little-emperors";
  if (role === "ratehawk_cert") return "/admin/ratehawk";
  return "/admin";
}

function givenName(fullName: string) {
  return fullName.trim().split(/\s+/)[0] || "";
}

function mailedColleagueLink(link: string, role: StaffRole) {
  return colleagueAccessLink(link, role, process.env.PREVIEW_SHARE_TOKEN);
}

export function renderColleagueAccessEmail(fullName: string, link: string, role: StaffRole) {
  return colleagueEmailHtml(fullName, link, role);
}

function colleagueEmailHtml(fullName: string, link: string, role: StaffRole) {
  const copy = colleagueAccessCopy(role);
  const frame = colleagueEmailFrame(role, fullName);
  return agencyEmailHtml({
    lang: frame.lang,
    title: copy.title,
    preheader: copy.preheader,
    bodyHtml: `
      <p style="margin:0 0 16px;line-height:1.5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#0B192C">${escapeHtml(frame.hello)}</p>
      <p style="margin:0;line-height:1.5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#0B192C">
        ${escapeHtml(copy.intro)} ${escapeHtml(copy.detail)}
      </p>
    `,
    ctaLabel: copy.cta,
    ctaHref: link,
    footnote: frame.footnote,
  });
}

async function sendColleagueEmail(email: string, fullName: string, link: string, origin: string, role: StaffRole) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const copy = colleagueAccessCopy(role);
  const from = process.env.CONTACT_FROM_EMAIL || "onboarding@resend.dev";
  const resend = new Resend(apiKey);
  // Jamais de copie agence : l’e-mail ouvre une session staff (B-02).
  const { error } = await resend.emails.send({
    from: `${siteConfig.name} <${from}>`,
    to: [email],
    cc: tokenMailCc(),
    replyTo: siteConfig.contactEmail,
    subject: copy.subject,
    html: colleagueEmailHtml(fullName, link, role),
  });
  if (error) {
    console.error("[equipe] e-mail non envoyé");
    return false;
  }
  await sendAgencyAccessNotice({ apiKey, from, kind: "collegue", firstName: givenName(fullName), origin });
  return true;
}

/** TB-04 : lien de la page de connexion agence. Pas de jeton : le collègue clique sur Google. */
export function googleLoginLink(origin: string) {
  return `${origin.replace(/\/$/, "")}/admin/login`;
}

/** TB-04 : invitation Google. L’e-mail ne contient aucun jeton de session. */
async function sendGoogleColleagueEmail(email: string, fullName: string, origin: string) {
  const link = googleLoginLink(origin);
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { delivered: false, link };
  const copy = googleColleagueCopy();
  const frame = colleagueEmailFrame("agent", fullName);
  const from = process.env.CONTACT_FROM_EMAIL || "onboarding@resend.dev";
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from: `${siteConfig.name} <${from}>`,
    to: [email],
    replyTo: siteConfig.contactEmail,
    subject: copy.subject,
    html: agencyEmailHtml({
      lang: frame.lang,
      title: copy.title,
      preheader: copy.preheader,
      bodyHtml: `
      <p style="margin:0 0 16px;line-height:1.5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#0B192C">${escapeHtml(frame.hello)}</p>
      <p style="margin:0;line-height:1.5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#0B192C">
        ${escapeHtml(copy.intro)} ${escapeHtml(copy.detail)}
      </p>
    `,
      ctaLabel: copy.cta,
      ctaHref: link,
      footnote: frame.footnote,
    }),
  });
  if (error) {
    console.error("[equipe] e-mail Google non envoyé");
    return { delivered: false, link };
  }
  return { delivered: true, link };
}

/** Métadonnées d’un collègue Google : rôle à jour, plus de mot de passe à définir. */
function googleAppMetadata(previous: Record<string, unknown>, role: StaffRole) {
  const next: Record<string, unknown> = { ...previous, crm_role: jwtStaffRole(role) };
  delete next.must_set_password;
  return next;
}

async function loadRoster(admin: SupabaseClient) {
  const first = await admin.from("crm_staff").select("id, role, auth_user_id, full_name, active");
  if (!first.error) return (first.data || []) as RosterRow[];
  const second = await admin.from("crm_staff").select("id, role, auth_user_id, full_name");
  if (second.error) throw new StaffTeamError("Impossible de lire l’équipe.", 500);
  return (second.data || []) as RosterRow[];
}

async function writeAppMetadata(
  admin: SupabaseClient,
  authUserId: string,
  appMetadata: Record<string, unknown>,
  userMetadata?: Record<string, unknown>
) {
  const { error } = await admin.auth.admin.updateUserById(authUserId, {
    app_metadata: appMetadata,
    ...(userMetadata ? { user_metadata: userMetadata } : {}),
  });
  if (error) throw new StaffTeamError(STAFF_COPY.roleSave, 502);
}

export async function listColleagues(): Promise<Colleague[]> {
  const admin = createServiceClient();
  const { data, error } = await admin
    .from("crm_staff")
    .select("id, auth_user_id, role, full_name, active, email, created_at, updated_at")
    .order("full_name");
  if (error) throw new StaffTeamError("Impossible de lire l’équipe.", 500);
  const rows = (data || []) as CrmStaff[];
  const colleagues = await Promise.all(
    rows.map(async (row) => {
      let email = "";
      let googleLinked: boolean | undefined;
      try {
        const { data: userData } = await admin.auth.admin.getUserById(row.auth_user_id);
        email = userData.user?.email || "";
        googleLinked = userData.user ? hasGoogleIdentity(userData.user) : undefined;
      } catch {
        email = "";
      }
      const role = parseStaffRole(row.role) || "agent";
      return {
        id: row.id,
        fullName: row.full_name?.trim() || "Collègue",
        email,
        role,
        active: row.active !== false,
        googleLinked,
      } satisfies Colleague;
    })
  );
  const rank: Record<string, number> = { admin: 0, manager: 1, agent: 2, comptable: 3, lecture: 4, partner: 5, ratehawk_cert: 6 };
  colleagues.sort((a, b) => {
    const byRole = (rank[a.role] ?? 9) - (rank[b.role] ?? 9);
    if (byRole !== 0) return byRole;
    return a.fullName.localeCompare(b.fullName, "fr", { sensitivity: "base" });
  });
  return colleagues;
}

export async function addColleague(
  input: { fullName: string; email: string; role: StaffRole },
  origin: string
) {
  const email = normalizeColleagueEmail(input.email);
  const emailError = colleagueEmailError(email);
  if (emailError) throw new StaffTeamError(emailError);
  const fullName = input.fullName.trim();
  const nameError = colleagueNameError(fullName);
  if (nameError) throw new StaffTeamError(nameError);
  const role = parseStaffRole(input.role);
  if (!role) throw new StaffTeamError(STAFF_COPY.role);

  const admin = createServiceClient();
  const { data: customer, error: customerError } = await admin
    .from("crm_customers")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (customerError) throw new StaffTeamError("Impossible de vérifier cette adresse.", 500);
  const earlyBlock = colleagueInviteBlock({
    isCustomer: Boolean(customer),
    isAlreadyStaff: false,
  });
  if (earlyBlock) throw new StaffTeamError(earlyBlock, 409);

  if (colleagueUsesGoogle(role, email)) return addGoogleColleague(admin, { fullName, email, role }, origin);
  const passwordBlock = agencyPasswordInviteBlock(role, email, agencyGoogleMode() === "enforce");
  if (passwordBlock) throw new StaffTeamError(passwordBlock, 422);

  let linkType: "invite" | "recovery" = "invite";
  let generated = await admin.auth.admin.generateLink({
    type: "invite",
    email,
    options: { data: { full_name: fullName } },
  });
  if (generated.error && isAlreadyRegistered(generated.error.message)) {
    linkType = "recovery";
    generated = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
    });
  }
  if (generated.error || !generated.data?.user || !generated.data.properties?.hashed_token) {
    throw new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const authUser = generated.data.user;
  const createdNew = linkType === "invite";
  const hashedToken = generated.data.properties.hashed_token;

  const undo = async (staffId?: string) => {
    if (staffId) await admin.from("crm_staff").delete().eq("id", staffId);
    if (createdNew) await admin.auth.admin.deleteUser(authUser.id);
  };

  const { data: customerByAuth } = await admin
    .from("crm_customers")
    .select("id")
    .eq("auth_user_id", authUser.id)
    .maybeSingle();
  const { data: existingStaff } = await admin
    .from("crm_staff")
    .select("id")
    .eq("auth_user_id", authUser.id)
    .maybeSingle();
  const block = colleagueInviteBlock({
    isCustomer: Boolean(customerByAuth),
    isAlreadyStaff: Boolean(existingStaff),
  });
  if (block) {
    await undo();
    throw new StaffTeamError(block, 409);
  }

  const { data: created, error: insertError } = await admin
    .from("crm_staff")
    .insert({
      auth_user_id: authUser.id,
      role,
      full_name: fullName,
    })
    .select("id, full_name, role")
    .single();
  if (insertError || !created) {
    await undo();
    throw new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const { data: fresh } = await admin.auth.admin.getUserById(authUser.id);
  const previousMeta = { ...(fresh.user?.app_metadata || authUser.app_metadata || {}) };
  const previousUserMeta = { ...(fresh.user?.user_metadata || authUser.user_metadata || {}) };
  try {
    await writeAppMetadata(
      admin,
      authUser.id,
      { ...previousMeta, must_set_password: true, crm_role: jwtStaffRole(role) },
      { ...previousUserMeta, full_name: fullName }
    );
  } catch (err) {
    await undo(created.id);
    throw err;
  }

  let link = "";
  try {
    link = await createEntryLink(admin, origin, {
      tokenHash: hashedToken,
      otpType: linkType,
      nextPath: colleagueNextPath(role),
      email,
      channel: "email",
    });
  } catch (err) {
    await writeAppMetadata(admin, authUser.id, previousMeta, previousUserMeta);
    await undo(created.id);
    throw err instanceof StaffTeamError ? err : new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const mailed = mailedColleagueLink(link, role);
  const delivered = await sendColleagueEmail(email, fullName, mailed, origin, role);
  return {
    delivered,
    link: mailed,
    colleague: {
      id: created.id as string,
      fullName,
      email,
      role,
      active: true,
    } satisfies Colleague,
  };
}

/**
 * TB-04 : collègue de l’agence avec une adresse travelba.fr. Compte Auth confirmé, sans mot de passe
 * ni lien d’invitation : à sa première connexion Google, Supabase relie l’identité Google à ce compte
 * (même adresse vérifiée), et le callback le reconnaît comme collègue.
 */
async function addGoogleColleague(
  admin: SupabaseClient,
  input: { fullName: string; email: string; role: StaffRole },
  origin: string
) {
  const { fullName, email, role } = input;
  let authUserId: string | null = null;
  let createdNew = false;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { crm_role: jwtStaffRole(role) },
  });
  if (created.data?.user?.id) {
    authUserId = created.data.user.id;
    createdNew = true;
  } else if (isAlreadyRegistered(created.error?.message || "")) {
    // Compte existant : on lit son identifiant sans rien envoyer (le jeton généré n’est jamais transmis).
    const found = await admin.auth.admin.generateLink({ type: "magiclink", email });
    authUserId = found.data?.user?.id || null;
  }
  if (!authUserId) throw new StaffTeamError(STAFF_COPY.prepare, 502);

  const undo = async (staffId?: string) => {
    if (staffId) await admin.from("crm_staff").delete().eq("id", staffId);
    if (createdNew && authUserId) await admin.auth.admin.deleteUser(authUserId);
  };

  const [{ data: customerByAuth }, { data: existingStaff }] = await Promise.all([
    admin.from("crm_customers").select("id").eq("auth_user_id", authUserId).maybeSingle(),
    admin.from("crm_staff").select("id").eq("auth_user_id", authUserId).maybeSingle(),
  ]);
  const block = colleagueInviteBlock({ isCustomer: Boolean(customerByAuth), isAlreadyStaff: Boolean(existingStaff) });
  if (block) {
    await undo();
    throw new StaffTeamError(block, 409);
  }

  const { data: row, error: insertError } = await admin
    .from("crm_staff")
    .insert({ auth_user_id: authUserId, role, full_name: fullName })
    .select("id, full_name, role")
    .single();
  if (insertError || !row) {
    await undo();
    throw new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const { data: fresh } = await admin.auth.admin.getUserById(authUserId);
  try {
    const { error } = await admin.auth.admin.updateUserById(authUserId, {
      email_confirm: true,
      app_metadata: googleAppMetadata({ ...(fresh.user?.app_metadata || {}) }, role),
      user_metadata: { ...(fresh.user?.user_metadata || {}), full_name: fullName },
    });
    if (error) throw new StaffTeamError(STAFF_COPY.roleSave, 502);
  } catch (err) {
    await undo(row.id as string);
    throw err instanceof StaffTeamError ? err : new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const sent = await sendGoogleColleagueEmail(email, fullName, origin);
  return {
    delivered: sent.delivered,
    link: sent.link,
    google: true as const,
    colleague: {
      id: row.id as string,
      fullName,
      email,
      role,
      active: true,
      googleLinked: hasGoogleIdentity(fresh.user),
    } satisfies Colleague,
  };
}

/**
 * TB-04 — Anti-blocage : relie un collègue de l’agence à son adresse Google travelba.fr.
 * Si son compte Auth porte une autre adresse, elle est remplacée par l’adresse Google (confirmée) :
 * à la prochaine connexion Google, Supabase relie l’identité Google à ce même compte.
 * Aucun mot de passe n’est touché ; l’e-mail envoyé ne contient aucun jeton.
 */
export async function prepareGoogleLogin(staffId: string, googleEmail: string, origin: string) {
  const email = normalizeColleagueEmail(googleEmail);
  const admin = createServiceClient({ allowPreview: true });
  const { data: row, error } = await admin
    .from("crm_staff")
    .select("id, role, auth_user_id, full_name")
    .eq("id", staffId)
    .maybeSingle();
  if (error || !row) throw new StaffTeamError(STAFF_COPY.notFound, 404);
  const role = parseStaffRole(row.role);
  if (!role) throw new StaffTeamError(STAFF_COPY.role);
  if (!colleagueUsesGoogle(role, email)) {
    throw new StaffTeamError(
      role === "partner" || role === "ratehawk_cert"
        ? "Ce rôle garde le mot de passe : pas de connexion Google."
        : "Indiquez l’adresse Google travelba.fr du collègue."
    );
  }
  const { data: userData, error: userError } = await admin.auth.admin.getUserById(row.auth_user_id);
  if (userError || !userData.user) throw new StaffTeamError(STAFF_COPY.prepare, 502);
  const current = (userData.user.email || "").trim().toLowerCase();
  const changed = current !== email;
  const { error: updateError } = await admin.auth.admin.updateUserById(row.auth_user_id, {
    ...(changed ? { email } : {}),
    email_confirm: true,
    app_metadata: googleAppMetadata({ ...(userData.user.app_metadata || {}) }, role),
  });
  if (updateError) {
    throw new StaffTeamError(
      isAlreadyRegistered(updateError.message || "")
        ? "Cette adresse Google appartient déjà à un autre compte."
        : STAFF_COPY.prepare,
      isAlreadyRegistered(updateError.message || "") ? 409 : 502
    );
  }
  if (changed) {
    // La colonne `email` de crm_staff peut manquer sur une base ancienne : on n’échoue pas pour elle.
    await admin.from("crm_staff").update({ email }).eq("id", staffId);
  }
  const fullName = row.full_name?.trim() || "Collègue";
  const sent = await sendGoogleColleagueEmail(email, fullName, origin);
  return { delivered: sent.delivered, link: sent.link, google: true as const, emailChanged: changed };
}

/** Lien de mot de passe pour un collègue déjà créé. Le partenaire ouvre Little Emperors. */
export async function resendColleagueAccess(staffId: string, origin: string) {
  const admin = createServiceClient({ allowPreview: true });
  const { data: row, error } = await admin
    .from("crm_staff")
    .select("id, role, auth_user_id, full_name")
    .eq("id", staffId)
    .maybeSingle();
  if (error || !row) throw new StaffTeamError(STAFF_COPY.notFound, 404);
  const role = parseStaffRole(row.role);
  if (!role) throw new StaffTeamError(STAFF_COPY.role);

  const { data: userData, error: userError } = await admin.auth.admin.getUserById(row.auth_user_id);
  const email = userData.user?.email?.trim().toLowerCase() || "";
  if (userError || !email) throw new StaffTeamError(STAFF_COPY.prepare, 502);
  const fullName = row.full_name?.trim() || (role === "partner" ? "" : "Collègue");

  if (colleagueUsesGoogle(role, email)) {
    // TB-04 : plus de lien de mot de passe pour l’équipe. Adresse confirmée, invitation Google.
    const { error: confirmError } = await admin.auth.admin.updateUserById(row.auth_user_id, {
      email_confirm: true,
      app_metadata: googleAppMetadata({ ...(userData.user?.app_metadata || {}) }, role),
    });
    if (confirmError) throw new StaffTeamError(STAFF_COPY.prepare, 502);
    const sent = await sendGoogleColleagueEmail(email, fullName, origin);
    return { delivered: sent.delivered, link: sent.link, google: true as const };
  }
  const passwordBlock = agencyPasswordInviteBlock(role, email, agencyGoogleMode() === "enforce");
  if (passwordBlock) throw new StaffTeamError(passwordBlock, 422);

  let generated = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (generated.error) {
    await admin.auth.admin.updateUserById(row.auth_user_id, { email_confirm: true });
    generated = await admin.auth.admin.generateLink({ type: "recovery", email });
  }
  if (generated.error || !generated.data?.properties?.hashed_token) {
    throw new StaffTeamError(STAFF_COPY.prepare, 502);
  }

  const previousMeta = { ...(userData.user?.app_metadata || {}) };
  await writeAppMetadata(admin, row.auth_user_id, {
    ...previousMeta,
    must_set_password: true,
    crm_role: jwtStaffRole(role),
  });

  const link = mailedColleagueLink(
    await createEntryLink(admin, origin, {
      tokenHash: generated.data.properties.hashed_token,
      otpType: "recovery",
      nextPath: colleagueNextPath(role),
      email,
      channel: "email",
    }),
    role
  );
  const delivered = await sendColleagueEmail(email, fullName, link, origin, role);
  return { delivered, link };
}

export async function setColleagueRole(staffId: string, nextRole: StaffRole) {
  const role = parseStaffRole(nextRole);
  if (!role) throw new StaffTeamError(STAFF_COPY.role);
  const admin = createServiceClient();
  const roster = await loadRoster(admin);
  const target = roster.find((row) => row.id === staffId);
  if (!target) throw new StaffTeamError(STAFF_COPY.notFound, 404);
  const adminCount = roster.filter((row) => row.role === "admin").length;
  const block = roleChangeBlockReason({
    targetRole: target.role,
    nextRole: role,
    adminCount,
  });
  if (block) throw new StaffTeamError(block, 403);
  if (target.role === role) return { role };

  const { data: updated, error } = await admin
    .from("crm_staff")
    .update({ role })
    .eq("id", staffId)
    .eq("role", target.role)
    .select("id")
    .maybeSingle();
  if (error) throw new StaffTeamError(STAFF_COPY.roleSave, 502);
  if (!updated) throw new StaffTeamError(STAFF_COPY.changed, 409);

  if (role !== "admin") {
    const { count } = await admin
      .from("crm_staff")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");
    if ((count ?? 0) < 1) {
      await admin.from("crm_staff").update({ role: "admin" }).eq("id", staffId);
      throw new StaffTeamError(STAFF_COPY.lastAdmin, 403);
    }
  }

  const { data: fresh } = await admin.auth.admin.getUserById(target.auth_user_id);
  const meta = { ...(fresh.user?.app_metadata || {}) };
  try {
    await writeAppMetadata(admin, target.auth_user_id, { ...meta, crm_role: jwtStaffRole(role) });
  } catch (err) {
    await admin.from("crm_staff").update({ role: target.role }).eq("id", staffId);
    throw err;
  }
  return { role };
}

export async function setColleagueActive(staffId: string, nextActive: boolean, actorId: string) {
  const admin = createServiceClient();
  const roster = await loadRoster(admin);
  const target = roster.find((row) => row.id === staffId);
  if (!target) throw new StaffTeamError(STAFF_COPY.notFound, 404);
  const adminCount = roster.filter((row) => row.role === "admin" && row.active !== false).length;
  const block = activeChangeBlock({
    actorId,
    targetId: target.id,
    targetRole: target.role,
    nextActive,
    adminCount,
  });
  if (block) throw new StaffTeamError(block, 403);
  const { error } = await admin.from("crm_staff").update({ active: nextActive }).eq("id", staffId);
  if (error) throw new StaffTeamError("Impossible de modifier cet accès.", 502);
  if (!nextActive) {
    await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: "87600h" });
  } else {
    await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: "none" });
  }
  return { active: nextActive };
}

export async function removeColleague(staffId: string, actorId: string) {
  const admin = createServiceClient();
  const roster = await loadRoster(admin);
  const target = roster.find((row) => row.id === staffId);
  if (!target) throw new StaffTeamError(STAFF_COPY.notFound, 404);
  const block = removalBlockReason({
    actorId,
    targetId: target.id,
    targetRole: target.role,
  });
  if (block) throw new StaffTeamError(block, 403);

  const { data: customer } = await admin
    .from("crm_customers")
    .select("id")
    .eq("auth_user_id", target.auth_user_id)
    .maybeSingle();
  const plan = removalAuthPlan(Boolean(customer));

  if (plan === "keep-client") {
    const { data: removed, error } = await admin
      .from("crm_staff")
      .delete()
      .eq("id", target.id)
      .eq("role", "agent")
      .select("id");
    if (error || !removed?.length) throw new StaffTeamError(STAFF_COPY.changed, 409);
    try {
      const { data: fresh } = await admin.auth.admin.getUserById(target.auth_user_id);
      const meta = { ...(fresh.user?.app_metadata || {}) };
      await writeAppMetadata(admin, target.auth_user_id, { ...meta, crm_role: "client" });
    } catch (err) {
      await admin.from("crm_staff").insert({
        id: target.id,
        auth_user_id: target.auth_user_id,
        role: "agent",
        full_name: target.full_name,
      });
      throw err;
    }
    return { ok: true as const };
  }

  const { error } = await admin.auth.admin.deleteUser(target.auth_user_id);
  if (error) throw new StaffTeamError("Impossible de retirer ce collègue.", 502);
  await admin.from("crm_staff").delete().eq("id", target.id);
  return { ok: true as const };
}

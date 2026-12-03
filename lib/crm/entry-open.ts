import { after, NextResponse } from "next/server";
import { createClient, type EmailOtpType, type SupabaseClient, type User } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createServiceClient } from "@/lib/supabase/admin";
import { isAuthSessionCookieName, sessionAudienceFromCookies } from "@/lib/crm/client-session-cookie";
import { AUTH_COOKIE_OPTIONS, clientAuthCookieOptions } from "@/lib/supabase/cookie-options";
import { publicSupabaseEnv } from "@/lib/supabase/env";
import { ensureCustomerForUser, getStaffForUser } from "@/lib/crm/auth";
import { recordCustomerLogin } from "@/lib/crm/customer-login";
import { PASSWORD_SETUP_COOKIE, SET_PASSWORD_PATH, mustSetPassword } from "@/lib/crm/session";
import { deskOpenDecision, deskSetCookie } from "@/lib/crm/desk-mode";
import { isStaffAccount } from "@/lib/crm/desk-open";
import { accountDisabledPageHtml, isUserBannedError } from "@/lib/crm/password-access";
import { clientStayFace, shownStayDestination } from "./client-stay-face";
import { stayHasPublishedCover, stayPlaceName } from "./concierge-notices";
import {
  entryDestination,
  entryDoorForPath,
  entryKeepsCurrentSession,
  entryReplacementOtpType,
  entryInstantHtml,
  inAppHandoffDecision,
  inAppHandoffHtml,
  entryLinkExpiresAt,
  entryOptInFromLink,
  entryPreviewHtml,
  entryReopenDecision,
  hasAuthSessionCookie,
  isEntryCode,
  isMissingColumnError,
  isPreviewBot,
  referenceFromNextPath,
  safeOtpType,
  shouldOpenFromRequest,
  stayPreviewCopy,
  storedEntryEmail,
  type EntryPreview,
} from "./entry-link";

type LinkRow = {
  token_hash: string | null;
  otp_type: string | null;
  next_path: string | null;
  email: string | null;
  show_cover?: boolean | null;
  created_at?: string | null;
  expires_at?: string | null;
  used_at?: string | null;
  revoked_at?: string | null;
  open_count?: number | null;
  channel?: string | null;
  created_by_staff_id?: string | null;
};

/**
 * 303 : le bouton « Continuer ici » poste le formulaire ; un 307 rejouerait ce POST sur /mon-compte.
 * Le GET `?ouvrir=1` suit un 303 comme un 307.
 */
export const ENTRY_REDIRECT_STATUS = 303;

/** Lecture du lien court. Sur la preview, la clé de service MyLER est autorisée. */
function entryAdmin() {
  return createServiceClient({ allowPreview: true });
}

function entryReader() {
  const { url, anonKey } = publicSupabaseEnv();
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Rôle de service, sinon la fonction qui lit par le code (preview). */
async function readEntryRow(code: string): Promise<LinkRow | null> {
  try {
    const admin = entryAdmin();
    const { data, error } = await admin.from("crm_entry_links").select("*").eq("code", code).maybeSingle();
    if (!error && data) return data as LinkRow;
  } catch {
    /* Rôle de service absent sur la preview. */
  }
  try {
    const { data, error } = await entryReader().rpc("crm_read_entry_link", { p_code: code });
    if (error || !data || typeof data !== "object") return null;
    return data as LinkRow;
  } catch {
    return null;
  }
}

/**
 * Carte d’aperçu. Un GET anonyme ne crée rien : la couverture se sert par le code du lien
 * lui-même (`?e=CODE`), jamais par le code de partage /v/. Un lien mort n’a pas de photo.
 */
async function stayBehindCode(origin: string, code: string): Promise<{ stay: EntryPreview | null; nextPath: string | null }> {
  try {
    const link = await readEntryRow(code);
    const reference = referenceFromNextPath(link?.next_path);
    if (!link || !reference) return { stay: null, nextPath: link?.next_path ?? null };
    const admin = entryAdmin();
    const { data: booking } = await admin
      .from("crm_bookings")
      .select("id, reference, destination, title, cover_image_path, visible_to_client, archived_at")
      .eq("reference", reference)
      .maybeSingle();
    if (!booking?.reference || booking.archived_at) return { stay: null, nextPath: link.next_path };
    const { data: items } = await admin
      .from("crm_booking_items")
      .select("kind, title, start_at, end_at, sort_order, details, lifecycle, visible_to_client")
      .eq("booking_id", booking.id);
    const now = new Date();
    const alive = !link.revoked_at && now.getTime() <= entryLinkExpiresAt(link).getTime();
    const face = clientStayFace({
      title: booking.title,
      destination: booking.destination,
      items: items || [],
    });
    const place = stayPlaceName(
      shownStayDestination(face, booking.destination),
      face.title || booking.title,
      face.fromCards ? face.items : items || []
    );
    const hasCover =
      alive &&
      link.show_cover === true &&
      Boolean(booking.visible_to_client) &&
      stayHasPublishedCover({
        destination: shownStayDestination(face, booking.destination),
        title: face.title || booking.title,
        cover_image_path: booking.cover_image_path,
      });
    return {
      stay: stayPreviewCopy({ origin, reference: booking.reference, place, hasCover, entryCode: code }),
      nextPath: link.next_path,
    };
  } catch {
    return { stay: null, nextPath: null };
  }
}

/** Porte humaine : aucun appel base, aucune photo. Le robot garde l’aperçu riche. */
export function entryInstantResponse(origin: string, code: string) {
  const safe = isEntryCode(code) ? code : "00000000";
  return new NextResponse(entryInstantHtml(origin, safe), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

/**
 * GET du lien court. Un appui ou `?ouvrir=1` ouvre la session.
 * Le robot reçoit la carte (titre, couverture). Un humain sans `Sec-Fetch-User`
 * (Safari, iPhone) reçoit la porte immédiate : le script relance l’ouverture.
 */
export async function serveEntryGet(request: Request, origin: string, code: string) {
  // Navigateur intégré (WhatsApp…) : le proxy a déjà renvoyé vers Safari ou Chrome ; même garde ici,
  // pour que le jeton ne soit jamais consommé dans la vue intégrée.
  const handoff = inAppHandoffDecision({
    url: new URL(new URL(request.url).pathname + new URL(request.url).search, origin).toString(),
    method: request.method,
    userAgent: request.headers.get("user-agent"),
    secFetchDest: request.headers.get("sec-fetch-dest"),
    accept: request.headers.get("accept"),
    cookie: request.headers.get("cookie"),
  });
  if (handoff.kind === "handoff") {
    return new NextResponse(inAppHandoffHtml(handoff.external, handoff.detection), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", Vary: "User-Agent" },
    });
  }
  if (shouldOpenFromRequest(request.url, request.headers)) return openEntry(origin, code);
  if (isPreviewBot(request.headers.get("user-agent"))) return entryPreviewResponse(origin, code);
  return entryInstantResponse(origin, code);
}

export async function entryPreviewResponse(origin: string, code: string, enter = true) {
  const safe = isEntryCode(code) ? code : "00000000";
  const preview = isEntryCode(code) ? await stayBehindCode(origin, safe) : { stay: null, nextPath: null };
  return new NextResponse(entryPreviewHtml(origin, safe, preview.stay, enter, entryDoorForPath(preview.nextPath)), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

/**
 * Le GET nu ne vient pas ici. Un appui ou le POST vérifie le jeton, pose la session, ouvre next.
 * Une session déjà ouverte passe sans consommer le jeton, sauf une récupération : elle vérifie
 * toujours le jeton, pour obtenir une session recovery. Un lien révoqué, expiré ou ouvert
 * cinq fois n’ouvre rien. Dans son délai, un jeton consommé (aperçu, scanner d’e-mail) est régénéré.
 * Une récupération régénérée reste une récupération. Un compte désactivé n’ouvre pas de session.
 */
export async function openEntry(origin: string, code: string) {
  const safe = isEntryCode(code) ? code : "";
  const link = safe ? await readEntryRow(safe) : null;
  if (!link?.token_hash) return entryPreviewResponse(origin, safe, false);
  if (link.channel === "desk") return openDeskEntry(origin, safe, link);

  const now = new Date();
  const expiresAt = entryLinkExpiresAt(link);
  const response = NextResponse.redirect(new URL("/mon-compte", origin), ENTRY_REDIRECT_STATUS);
  const supabase = await cookieClient(response);
  const jar = await cookies();
  const existing = hasAuthSessionCookie(jar.getAll().map((cookie) => cookie.name))
    ? await currentUser(supabase)
    : null;
  const base = {
    now,
    expiresAt,
    revokedAt: link.revoked_at,
    openCount: link.open_count ?? 0,
    hasSession: Boolean(existing),
  };
  const gate = entryReopenDecision({ ...base, tokenValid: true });
  if (gate === "refuse") return entryPreviewResponse(origin, safe, false);

  const otpType = safeOtpType(link.otp_type);
  const keepSession = entryKeepsCurrentSession(otpType, gate);
  let user: User | null = keepSession ? existing : null;
  if (!user) {
    const first = await verifyEntryOtp(supabase, link.token_hash, otpType);
    user = first.user;
    if (!user && first.banned) return accountDisabledResponse();
    if (!user && entryReopenDecision({ ...base, tokenValid: false }) === "regenerate") {
      const email = storedEntryEmail(link.email);
      const replacement = entryReplacementOtpType(otpType);
      const fresh = email ? await freshOtpHash(email, replacement) : null;
      if (fresh) {
        const second = await verifyEntryOtp(supabase, fresh, replacement);
        user = second.user;
        if (!user && second.banned) return accountDisabledResponse();
      }
    }
    if (!user) return entryPreviewResponse(origin, safe, false);
  }

  const [, staff] = await Promise.all([ensureCustomerForUser(user), getStaffForUser(user.id)]);
  finishEntrySessionCookies(response, Boolean(staff));
  if (!keepSession) {
    const userId = user.id;
    const staffMember = Boolean(staff);
    const channel = link.channel;
    after(async () => {
      await Promise.all([
        markEntryOpened(safe, link, now),
        staffMember ? Promise.resolve() : recordCustomerLogin(userId, "entry"),
        entryOptInFromLink({ channel, staff: staffMember })
          ? stampWhatsappOptIn(userId, now)
          : Promise.resolve(),
      ]);
    });
  }
  const dest = entryDestination({
    nextPath: link.next_path,
    otpType,
    staff: Boolean(staff),
    mustSetPassword: mustSetPassword(user),
  });
  response.headers.set("Location", new URL(dest, origin).toString());
  if (dest.split("?")[0] === SET_PASSWORD_PATH) {
    await stampMustSetPassword(user.id);
    response.cookies.set(PASSWORD_SETUP_COOKIE, "1", {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60,
    });
  } else {
    response.cookies.set(PASSWORD_SETUP_COOKIE, "", {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      maxAge: 0,
    });
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Lien desk (l’agence ouvre l’espace d’un client) : 10 minutes, une ouverture, jamais régénéré.
 * Une autre session ouverte ici (souvent l’agent) n’est jamais écrasée. Un compte de l’agence
 * n’est jamais ouvert. L’ouverture est journalisée avec l’agent qui a créé le lien.
 */
async function openDeskEntry(origin: string, code: string, link: LinkRow) {
  const now = new Date();
  const response = NextResponse.redirect(new URL("/mon-compte", origin), ENTRY_REDIRECT_STATUS);
  response.headers.set("Cache-Control", "private, no-store");
  const supabase = await cookieClient(response);
  const existing = await currentUser(supabase);
  const decision = deskOpenDecision({
    now,
    expiresAt: entryLinkExpiresAt(link),
    revokedAt: link.revoked_at,
    openCount: link.open_count ?? 0,
    sessionEmail: existing?.email ?? null,
    linkEmail: link.email,
  });
  if (decision === "refuse") return entryPreviewResponse(origin, code, false);
  if (decision === "other-session") return deskBusyResponse();
  if (decision === "same-session") return response;

  const user = await verifyOn(supabase, link.token_hash || "", "magiclink");
  if (!user) return entryPreviewResponse(origin, code, false);
  await markEntryOpened(code, link, now);

  const admin = entryAdmin();
  if (await isStaffAccount(admin, user.id)) {
    // Ne doit pas arriver (refusé à la création) : on referme la session tout juste posée.
    await supabase.auth.signOut({ scope: "local" });
    const refusal = await entryPreviewResponse(origin, code, false);
    for (const cookie of response.cookies.getAll()) refusal.cookies.set(cookie);
    return refusal;
  }

  await ensureCustomerForUser(user);
  await recordCustomerLogin(user.id, "desk", { staffId: link.created_by_staff_id ?? null });
  const desk = deskSetCookie(user.id);
  if (desk) response.cookies.set(desk.name, desk.value, desk.options);
  response.cookies.set(PASSWORD_SETUP_COOKIE, "", {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    maxAge: 0,
  });
  return response;
}

/** Une session est déjà ouverte dans ce navigateur : le lien desk reste intact pour une fenêtre privée. */
function deskBusyResponse() {
  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Le Concierge</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#faf9f6;color:#0b192c">
<main style="max-width:420px;margin:12vh auto;padding:0 20px">
<h1 style="font-size:20px;margin:0 0 12px">Une session est déjà ouverte ici</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 12px">Ce navigateur est connecté à un autre compte. Pour ne pas le fermer, ce lien ne s’ouvre pas ici.</p>
<p style="font-size:15px;line-height:1.5;margin:0">Ouvrez-le dans une fenêtre privée ou sur le téléphone du client. Il reste valable 10 minutes, pour une seule ouverture.</p>
</main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 409,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

/**
 * Lien d’entrée : session client HttpOnly. Une session d’agence déjà ouverte garde ses cookies.
 * Si le compte ouvert est un collègue, `finishEntrySessionCookies` retire HttpOnly.
 */
async function cookieClient(response: NextResponse) {
  const cookieStore = await cookies();
  const { url, anonKey } = publicSupabaseEnv();
  const staffSession = sessionAudienceFromCookies(cookieStore.getAll()) === "staff";
  return createServerClient(url, anonKey, {
    cookieOptions: staffSession ? AUTH_COOKIE_OPTIONS : clientAuthCookieOptions(process.env.NODE_ENV === "production"),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, { ...AUTH_COOKIE_OPTIONS, ...options });
        });
      },
    },
  });
}

/** Collègue : cookies lisibles, comme le reste de l’agence. Client : on confirme HttpOnly et 400 jours. */
function finishEntrySessionCookies(response: NextResponse, staff: boolean) {
  const options = staff ? AUTH_COOKIE_OPTIONS : clientAuthCookieOptions(process.env.NODE_ENV === "production");
  for (const cookie of response.cookies.getAll()) {
    if (!isAuthSessionCookieName(cookie.name) || !cookie.value) continue;
    response.cookies.set(cookie.name, cookie.value, options);
  }
}

/** Session déjà ouverte sur ce navigateur, ou null. */
async function currentUser(supabase: SupabaseClient) {
  const { readVerifiedUser } = await import("@/lib/crm/verified-user");
  return readVerifiedUser(supabase);
}

async function verifyOn(supabase: SupabaseClient, tokenHash: string, type: string) {
  const verified = await verifyEntryOtp(supabase, tokenHash, type);
  return verified.user;
}

async function verifyEntryOtp(supabase: SupabaseClient, tokenHash: string, type: string) {
  const verified = await supabase.auth.verifyOtp({
    token_hash: tokenHash,
    type: safeOtpType(type) as EmailOtpType,
  });
  if (verified.error) return { user: null, banned: isUserBannedError(verified.error) };
  if (verified.data.user) return { user: verified.data.user, banned: false };
  if (!verified.data.session) return { user: null, banned: false };
  const { readVerifiedUser } = await import("@/lib/crm/verified-user");
  return { user: await readVerifiedUser(supabase), banned: false };
}

/** Une ouverture de plus, et la première date. Sans la migration, les colonnes manquent : on continue. */
async function markEntryOpened(code: string, link: LinkRow, now: Date) {
  try {
    const admin = entryAdmin();
    const { data, error } = await admin
      .from("crm_entry_links")
      .update({ used_at: link.used_at || now.toISOString(), open_count: (link.open_count ?? 0) + 1 })
      .eq("code", code)
      .select("code");
    if (!error && data && data.length > 0) return;
    if (error && (isMissingColumnError(error, "used_at") || isMissingColumnError(error, "open_count"))) return;
  } catch {
    /* La preview compte via la fonction. */
  }
  try {
    const { error } = await entryReader().rpc("crm_mark_entry_opened", { p_code: code });
    if (error) console.error("[entry] ouverture non comptée");
  } catch {
    console.error("[entry] ouverture non comptée");
  }
}

/** Le client a reçu et ouvert un message WhatsApp : consentement posé s’il manquait. */
async function stampWhatsappOptIn(userId: string, now: Date) {
  try {
    const admin = entryAdmin();
    const { error } = await admin
      .from("crm_customers")
      .update({ whatsapp_opt_in_at: now.toISOString() })
      .eq("auth_user_id", userId)
      .is("whatsapp_opt_in_at", null);
    if (error) console.error("[entry] opt-in WhatsApp non posé");
  } catch {
    console.error("[entry] opt-in WhatsApp non posé");
  }
}

async function freshOtpHash(email: string, type: "magiclink" | "recovery") {
  try {
    const admin = entryAdmin();
    const generated = await admin.auth.admin.generateLink({ type, email });
    return generated.data?.properties?.hashed_token || null;
  } catch {
    return null;
  }
}

function accountDisabledResponse() {
  return new NextResponse(accountDisabledPageHtml(), {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

async function stampMustSetPassword(userId: string) {
  try {
    const admin = entryAdmin();
    const { data } = await admin.auth.admin.getUserById(userId);
    const meta = data.user?.app_metadata || {};
    if (meta.must_set_password === true) return;
    await admin.auth.admin.updateUserById(userId, {
      app_metadata: { ...meta, must_set_password: true },
    });
  } catch {
    console.error("[entry] impossible de poser must_set_password");
  }
}

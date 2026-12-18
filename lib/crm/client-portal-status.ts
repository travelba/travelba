/**
 * Espace client et accès Hôtels, pour la lecture MCP.
 * Aucune écriture. Une date absente reste null : on ne la déduit pas.
 *
 * Activation :
 * - mot de passe : le plus ancien entre app_metadata.password_set_at
 *   et l’activité « A enregistré son mot de passe » (crm_customer_activity).
 *   Un changement de mot de passe réécrit password_set_at ; l’activité, non.
 * - première connexion : première ligne crm_customer_logins en password ou magiclink.
 * confirmed_at n’est pas une activation : le compte desk est confirmé à la création.
 * last_sign_in_at n’est la dernière connexion que s’il n’existe aucune ligne
 * de connexion (le backfill « precedent » couvre déjà l’historique). Il ne
 * devient pas la date d’activation : on sait seulement que le compte a servi.
 * Une ouverture agence (method desk) n’active pas le compte et n’est pas une connexion client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DbErrorLike } from "@/lib/crm/db-error";
import { hotelLeApiBooking } from "@/lib/crm/hotel-access";
import { HOTEL_OPTION_TEMPLATE_KEY } from "@/lib/crm/hotel-option-whatsapp";
import { queryWithOptionalColumn } from "@/lib/crm/optional-column";
import { businessAuditRows, withoutUiUsage } from "@/lib/crm/ui-usage";

export const PASSWORD_SAVED_SUMMARY = "A enregistré son mot de passe";
export const CONNEXION_TEMPLATE_KEY = "connexion";
export { HOTEL_OPTION_TEMPLATE_KEY };

const SENT = new Set(["sent", "delivered", "read"]);
const SPACE_METHODS = new Set(["password", "magiclink"]);

export type PortalChannel = "email" | "whatsapp";
export type ActivationKind = "mot_de_passe" | "premiere_connexion";
export type HotelMode = "reel" | "demonstration";

export type EspaceClientView = {
  invitation_envoyee: boolean;
  invitation_le: string | null;
  invitation_canal: PortalChannel | null;
  compte_active: boolean | null;
  active_le: string | null;
  activation: ActivationKind | null;
  derniere_connexion: string | null;
};

export type AccesHotelsView = {
  actif: boolean | null;
  mode: HotelMode | null;
  reservation_api: boolean | null;
  demande_en_attente: boolean | null;
  demande_le: string | null;
  active_le: string | null;
  annonce_le: string | null;
};

export type AccesHotelsListe = Pick<AccesHotelsView, "actif" | "mode" | "reservation_api" | "demande_en_attente">;

export type HotelFlags = {
  enabled: boolean;
  demo: boolean;
  live: boolean;
  /** null : la colonne n’est pas dans la réponse. */
  leApi: boolean | null;
};

export type EspaceClientInput = {
  /** La lecture de auth_user_id a réussi. */
  authKnown: boolean;
  authLinked: boolean;
  /** getUserById a répondu. */
  authRead: boolean;
  mustSetPassword: boolean;
  passwordSetAt: string | null;
  lastSignInAt: string | null;
  invitations: { at: string; canal: PortalChannel | null }[];
  /** Les lignes de connexion ont été lues. */
  loginsRead: boolean;
  /** Au moins une ligne, ouverture agence comprise. */
  anyLogin: boolean;
  /** Dernière connexion hors ouverture agence. */
  derniereClient: string | null;
  /** Première connexion password ou magiclink. */
  premiereEspace: string | null;
  passwordActivities: { at: string; summary: string }[];
};

type QueryResult<T> = { data: T; error?: DbErrorLike };

function iso(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString();
}

function earliestIso(values: (string | null | undefined)[]) {
  let best: string | null = null;
  let bestTime = Infinity;
  for (const value of values) {
    const stamp = iso(value);
    if (!stamp) continue;
    const time = Date.parse(stamp);
    if (time < bestTime) {
      best = stamp;
      bestTime = time;
    }
  }
  return best;
}

function latestIso(values: (string | null | undefined)[]) {
  let best: string | null = null;
  let bestTime = -Infinity;
  for (const value of values) {
    const stamp = iso(value);
    if (!stamp) continue;
    const time = Date.parse(stamp);
    if (time > bestTime) {
      best = stamp;
      bestTime = time;
    }
  }
  return best;
}

export function passwordActivationAt(input: { passwordSetAt: string | null; activities: { at: string; summary: string }[] }) {
  return earliestIso([
    input.passwordSetAt,
    ...input.activities.filter((row) => row.summary === PASSWORD_SAVED_SUMMARY).map((row) => row.at),
  ]);
}

/** Le modèle connexion sert aussi après le mot de passe. On ne le compte comme invitation qu’avant l’activation, ou tant que le compte n’est pas actif. */
export function connexionInviteStamps(input: {
  messages: { at: string; status: string; template: string }[];
  cutoff: string | null;
  activeWithoutDate: boolean;
}) {
  const cutoffTime = input.cutoff ? Date.parse(input.cutoff) : NaN;
  const stamps: { at: string; canal: PortalChannel }[] = [];
  for (const row of input.messages) {
    if (row.template !== CONNEXION_TEMPLATE_KEY || !SENT.has(row.status)) continue;
    const at = iso(row.at);
    if (!at) continue;
    if (Number.isFinite(cutoffTime)) {
      if (Date.parse(at) < cutoffTime) stamps.push({ at, canal: "whatsapp" });
      continue;
    }
    if (!input.activeWithoutDate) stamps.push({ at, canal: "whatsapp" });
  }
  return stamps;
}

function earliestInvite(rows: { at: string; canal: PortalChannel | null }[]) {
  let best: { at: string; canal: PortalChannel | null } | null = null;
  let bestTime = Infinity;
  for (const row of rows) {
    const stamp = iso(row.at);
    if (!stamp) continue;
    const time = Date.parse(stamp);
    if (time < bestTime) {
      best = { at: stamp, canal: row.canal };
      bestTime = time;
    }
  }
  return best;
}

export function espaceClientView(input: EspaceClientInput): EspaceClientView {
  const activeLePassword = passwordActivationAt({
    passwordSetAt: input.passwordSetAt,
    activities: input.passwordActivities,
  });
  const passwordKnown = Boolean(activeLePassword);
  const reachedByLogin = Boolean(iso(input.premiereEspace));
  const flagCleared = input.authKnown && input.authLinked && input.authRead && !input.mustSetPassword;
  const clientCame = input.loginsRead && Boolean(iso(input.derniereClient));

  let compte_active: boolean | null;
  if (passwordKnown || reachedByLogin) compte_active = true;
  else if (!input.authKnown) compte_active = null;
  else if (!input.authLinked) compte_active = false;
  else if (!input.authRead) compte_active = null;
  else if (input.mustSetPassword) compte_active = false;
  else if (!input.loginsRead) compte_active = null;
  else if (clientCame) compte_active = true;
  else if (flagCleared && iso(input.lastSignInAt) && !input.anyLogin) compte_active = true;
  else compte_active = false;

  let active_le: string | null = null;
  let activation: ActivationKind | null = null;
  if (passwordKnown) {
    active_le = activeLePassword;
    activation = "mot_de_passe";
  } else if (compte_active && reachedByLogin) {
    active_le = iso(input.premiereEspace);
    activation = "premiere_connexion";
  }

  let derniere_connexion = input.loginsRead ? iso(input.derniereClient) : null;
  if (!derniere_connexion && input.loginsRead && !input.anyLogin && flagCleared) {
    derniere_connexion = iso(input.lastSignInAt);
  }

  const invite = earliestInvite(input.invitations);
  const invitedByFlag = input.authKnown && input.authLinked && input.authRead && input.mustSetPassword && !passwordKnown;
  return {
    invitation_envoyee: Boolean(invite) || invitedByFlag,
    invitation_le: invite?.at ?? null,
    invitation_canal: invite?.canal ?? null,
    compte_active,
    active_le,
    activation,
    derniere_connexion,
  };
}

export function hotelMode(flags: HotelFlags | null): HotelMode | null {
  if (!flags) return null;
  if (flags.demo) return "demonstration";
  if (!flags.enabled) return null;
  return flags.live ? "reel" : "demonstration";
}

export function accesHotelsView(input: {
  flags: HotelFlags | null;
  pendingRead: boolean;
  pending: boolean;
  pendingAt: string | null;
  eventsRead: boolean;
  events: { at: string; enabled: boolean }[];
  announceRead: boolean;
  announcements: { at: string }[];
}): AccesHotelsView {
  const actif = input.flags ? input.flags.enabled : null;
  const reservation_api =
    input.flags == null
      ? null
      : input.flags.leApi === null
        ? null
        : hotelLeApiBooking({
            hotel_booking_enabled: input.flags.enabled,
            hotel_demo: input.flags.demo,
            hotel_direct_live: input.flags.live,
            hotel_le_api_booking: input.flags.leApi,
          });
  let active_le: string | null = null;
  if (actif === true && input.eventsRead) {
    active_le = latestIso(input.events.filter((row) => row.enabled).map((row) => row.at));
  }
  return {
    actif,
    mode: hotelMode(input.flags),
    reservation_api,
    demande_en_attente: input.pendingRead ? input.pending : null,
    demande_le: input.pendingRead && input.pending ? iso(input.pendingAt) : null,
    active_le,
    annonce_le: input.announceRead ? latestIso(input.announcements.map((row) => row.at)) : null,
  };
}

export function accesHotelsListe(view: AccesHotelsView): AccesHotelsListe {
  return {
    actif: view.actif,
    mode: view.mode,
    reservation_api: view.reservation_api,
    demande_en_attente: view.demande_en_attente,
  };
}

function boolOrNull(value: unknown) {
  return value === true || value === false ? value : null;
}

function asRows(data: unknown): Record<string, unknown>[] {
  if (!Array.isArray(data)) return [];
  return data.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
}

function flagsFromRow(row: Record<string, unknown> | null): { authUserId: string | null; flags: HotelFlags | null } {
  if (!row) return { authUserId: null, flags: null };
  const authUserId = typeof row.auth_user_id === "string" && row.auth_user_id.trim() ? row.auth_user_id : null;
  const enabled = boolOrNull(row.hotel_booking_enabled);
  const demo = boolOrNull(row.hotel_demo);
  const live = boolOrNull(row.hotel_direct_live);
  if (enabled === null || demo === null || live === null) return { authUserId, flags: null };
  return { authUserId, flags: { enabled, demo, live, leApi: boolOrNull(row.hotel_le_api_booking) } };
}

async function quiet<T>(run: () => PromiseLike<QueryResult<T>>): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    const result = await run();
    if (result?.error) return { ok: false };
    return { ok: true, data: result.data };
  } catch {
    return { ok: false };
  }
}

function canalOf(value: unknown): PortalChannel | null {
  return value === "email" || value === "whatsapp" ? value : null;
}

function detailCanal(detail: unknown) {
  if (!detail || typeof detail !== "object") return null;
  return canalOf((detail as { canal?: unknown }).canal);
}

type AuthUser = {
  confirmed_at?: string | null;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

async function readAuth(admin: SupabaseClient, authUserId: string | null) {
  if (!authUserId) return { read: true as const, mustSetPassword: false, passwordSetAt: null, lastSignInAt: null };
  const getter = (
    admin as {
      auth?: { admin?: { getUserById?: (id: string) => Promise<{ data: { user: AuthUser | null } | null; error: DbErrorLike }> } };
    }
  ).auth?.admin?.getUserById;
  if (typeof getter !== "function") return { read: false as const, mustSetPassword: false, passwordSetAt: null, lastSignInAt: null };
  try {
    const result = await getter(authUserId);
    const user = result.data?.user;
    if (result.error || !user) return { read: false as const, mustSetPassword: false, passwordSetAt: null, lastSignInAt: null };
    const meta = user.app_metadata || {};
    return {
      read: true as const,
      mustSetPassword: meta.must_set_password === true,
      passwordSetAt: typeof meta.password_set_at === "string" ? meta.password_set_at : null,
      lastSignInAt: typeof user.last_sign_in_at === "string" ? user.last_sign_in_at : null,
    };
  } catch {
    return { read: false as const, mustSetPassword: false, passwordSetAt: null, lastSignInAt: null };
  }
}

export async function loadClientPortal(
  admin: SupabaseClient,
  customer: { id: string; email?: string | null }
): Promise<{ espace_client: EspaceClientView; acces_hotels: AccesHotelsView }> {
  const email = (customer.email || "").trim();
  const emails = [...new Set([email, email.toLowerCase()].filter(Boolean))];
  const [flagRow, recent, premiere, activities, audits, links, messages, pending, events] = await Promise.all([
    quiet(() =>
      queryWithOptionalColumn(
        (columns) => admin.from("crm_customers").select(columns).eq("id", customer.id).maybeSingle(),
        "auth_user_id, hotel_booking_enabled, hotel_demo, hotel_direct_live",
        "hotel_le_api_booking"
      )
    ),
    quiet(() =>
      admin
        .from("crm_customer_logins")
        .select("created_at, method")
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .limit(80)
    ),
    quiet(() =>
      admin
        .from("crm_customer_logins")
        .select("created_at, method")
        .eq("customer_id", customer.id)
        .in("method", ["password", "magiclink"])
        .order("created_at", { ascending: true })
        .limit(1)
    ),
    quiet(() =>
      admin
        .from("crm_customer_activity")
        .select("created_at, summary")
        .eq("customer_id", customer.id)
        .eq("action", "password")
        .order("created_at", { ascending: true })
        .limit(10)
    ),
    quiet(() =>
      withoutUiUsage(
        admin
          .from("crm_audit_events")
          .select("created_at, summary, detail, entity_type, action")
          .eq("customer_id", customer.id)
          .eq("action", "invitation_client")
          .order("created_at", { ascending: true })
          .limit(10)
      )
    ),
    emails.length
      ? quiet(() =>
          admin
            .from("crm_entry_links")
            .select("created_at, channel, otp_type, email")
            .in("email", emails)
            .eq("otp_type", "invite")
            .order("created_at", { ascending: true })
            .limit(5)
        )
      : Promise.resolve({ ok: true as const, data: [] as unknown }),
    quiet(() =>
      admin
        .from("crm_whatsapp_messages")
        .select("created_at, template_key, status")
        .eq("customer_id", customer.id)
        .in("template_key", [CONNEXION_TEMPLATE_KEY, HOTEL_OPTION_TEMPLATE_KEY])
        .order("created_at", { ascending: true })
        .limit(40)
    ),
    quiet(() =>
      admin
        .from("crm_hotel_access_requests")
        .select("created_at, status")
        .eq("customer_id", customer.id)
        .eq("status", "pending")
        .limit(1)
    ),
    quiet(() =>
      admin
        .from("crm_hotel_access_events")
        .select("created_at, enabled")
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .limit(20)
    ),
  ]);

  const parsed = flagRow.ok ? flagsFromRow((flagRow.data || null) as Record<string, unknown> | null) : { authUserId: null, flags: null };
  const auth = await readAuth(admin, parsed.authUserId);
  const activityRows = activities.ok
    ? asRows(activities.data)
        .map((row) => ({ at: typeof row.created_at === "string" ? row.created_at : "", summary: typeof row.summary === "string" ? row.summary : "" }))
        .filter((row) => row.at)
    : [];
  const passwordSetAt = auth.read ? auth.passwordSetAt : null;
  const premiereEspace = premiere.ok
    ? earliestIso(
        asRows(premiere.data)
          .filter((row) => SPACE_METHODS.has(String(row.method || "")))
          .map((row) => (typeof row.created_at === "string" ? row.created_at : null))
      )
    : null;
  const recentRows = recent.ok ? asRows(recent.data) : [];
  const derniereClient = iso(
    recentRows.find((row) => row.method !== "desk" && typeof row.created_at === "string")?.created_at
  );
  const cutoff = passwordActivationAt({ passwordSetAt, activities: activityRows }) || premiereEspace;
  const activeWithoutDate =
    !cutoff &&
    flagRow.ok &&
    Boolean(parsed.authUserId) &&
    auth.read &&
    !auth.mustSetPassword &&
    recent.ok &&
    Boolean(derniereClient);
  const invitations: { at: string; canal: PortalChannel | null }[] = [];
  if (audits.ok) {
    for (const row of businessAuditRows(asRows(audits.data))) {
      if (row.summary !== "Invitation envoyée") continue;
      const at = iso(row.created_at);
      if (at) invitations.push({ at, canal: detailCanal(row.detail) });
    }
  }
  if (links.ok) {
    for (const row of asRows(links.data)) {
      if (row.otp_type !== "invite") continue;
      const at = iso(row.created_at);
      if (at) invitations.push({ at, canal: canalOf(row.channel) });
    }
  }
  const sentMessages = messages.ok ? asRows(messages.data).filter((row) => SENT.has(String(row.status || ""))) : [];
  invitations.push(
    ...connexionInviteStamps({
      messages: sentMessages.map((row) => ({
        at: typeof row.created_at === "string" ? row.created_at : "",
        status: typeof row.status === "string" ? row.status : "",
        template: typeof row.template_key === "string" ? row.template_key : "",
      })),
      cutoff,
      activeWithoutDate,
    })
  );
  const pendingRows = pending.ok ? asRows(pending.data).filter((row) => row.status === "pending") : [];
  const announceRows = sentMessages
    .filter((row) => row.template_key === HOTEL_OPTION_TEMPLATE_KEY)
    .map((row) => ({ at: typeof row.created_at === "string" ? row.created_at : "" }))
    .filter((row) => row.at);

  return {
    espace_client: espaceClientView({
      authKnown: flagRow.ok,
      authLinked: Boolean(parsed.authUserId),
      authRead: auth.read,
      mustSetPassword: auth.mustSetPassword,
      passwordSetAt,
      lastSignInAt: auth.read ? auth.lastSignInAt : null,
      invitations,
      loginsRead: recent.ok,
      anyLogin: recentRows.length > 0,
      derniereClient,
      premiereEspace,
      passwordActivities: activityRows,
    }),
    acces_hotels: accesHotelsView({
      flags: flagRow.ok ? parsed.flags : null,
      pendingRead: pending.ok,
      pending: pendingRows.length > 0,
      pendingAt: typeof pendingRows[0]?.created_at === "string" ? pendingRows[0].created_at : null,
      eventsRead: events.ok,
      events: events.ok
        ? asRows(events.data).map((row) => ({
            at: typeof row.created_at === "string" ? row.created_at : "",
            enabled: row.enabled === true,
          }))
        : [],
      announceRead: messages.ok,
      announcements: announceRows,
    }),
  };
}

export async function loadHotelAccessList(admin: SupabaseClient, ids: string[]) {
  const map = new Map<string, AccesHotelsListe>();
  if (!ids.length) return map;
  const [flags, pending] = await Promise.all([
    quiet(() =>
      queryWithOptionalColumn(
        (columns) => admin.from("crm_customers").select(columns).in("id", ids),
        "id, hotel_booking_enabled, hotel_demo, hotel_direct_live",
        "hotel_le_api_booking"
      )
    ),
    quiet(() => admin.from("crm_hotel_access_requests").select("customer_id, status").in("customer_id", ids).eq("status", "pending")),
  ]);
  const byId = new Map<string, HotelFlags | null>();
  if (flags.ok) {
    for (const row of asRows(flags.data)) {
      if (typeof row.id !== "string") continue;
      byId.set(row.id, flagsFromRow(row).flags);
    }
  }
  const pendingIds = new Set<string>();
  if (pending.ok) {
    for (const row of asRows(pending.data)) {
      if (typeof row.customer_id === "string") pendingIds.add(row.customer_id);
    }
  }
  for (const id of ids) {
    const known = flags.ok && byId.has(id);
    const view = accesHotelsView({
      flags: known ? (byId.get(id) ?? null) : null,
      pendingRead: pending.ok,
      pending: pendingIds.has(id),
      pendingAt: null,
      eventsRead: false,
      events: [],
      announceRead: false,
      announcements: [],
    });
    map.set(id, accesHotelsListe(view));
  }
  return map;
}

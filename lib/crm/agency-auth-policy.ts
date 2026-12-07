/**
 * TB-04 — L’équipe (admin, manager, agent, comptable, lecture) entre par Google seulement.
 * Le second facteur est la validation en deux étapes du Google Workspace travelba.fr, pas un MFA Supabase.
 * Le partenaire MyLER (`partner`) et le relecteur Ratehawk (`ratehawk_cert`) gardent le mot de passe.
 *
 * Pur : aucun accès réseau. Le mode vient de `AGENCY_GOOGLE_ONLY` :
 * - absent ou autre valeur : `log` (par défaut) — une session agence sans Google est journalisée, rien n’est bloqué ;
 * - `enforce` : une session agence sans Google est refusée, et la session Google vit au plus
 *   `AGENCY_SESSION_MAX_HOURS` heures (12 par défaut) depuis la connexion Google ;
 * - `off` : aucun contrôle (retour arrière d’urgence).
 */

import { isAgencyRole } from "./agency-access";

export type AgencyGoogleMode = "off" | "log" | "enforce";

export const AGENCY_GOOGLE_MODE_ENV = "AGENCY_GOOGLE_ONLY";
export const AGENCY_SESSION_MAX_HOURS_ENV = "AGENCY_SESSION_MAX_HOURS";
export const DEFAULT_AGENCY_SESSION_MAX_HOURS = 12;

/** Rôles qui gardent le mot de passe : ils n’ont pas de compte Google travelba.fr. */
export const PASSWORD_ROLES = ["partner", "ratehawk_cert"] as const;

/** Méthodes `amr` d’une connexion par fournisseur externe (OAuth Google, jeton d’identité Google). */
const GOOGLE_AMR_METHODS = new Set(["oauth", "id_token"]);

export function agencyGoogleMode(raw: string | null | undefined = process.env[AGENCY_GOOGLE_MODE_ENV]): AgencyGoogleMode {
  const value = (raw || "").trim().toLowerCase();
  if (value === "enforce") return "enforce";
  if (value === "off") return "off";
  return "log";
}

export function agencySessionMaxSeconds(raw: string | null | undefined = process.env[AGENCY_SESSION_MAX_HOURS_ENV]) {
  const hours = Number((raw || "").trim());
  const safe = Number.isFinite(hours) && hours >= 1 && hours <= 24 ? hours : DEFAULT_AGENCY_SESSION_MAX_HOURS;
  return Math.round(safe * 3600);
}

/** Rôle tenu d’entrer par Google. Un rôle inconnu ou partenaire ne l’est pas. */
export function roleNeedsGoogle(role: unknown) {
  return isAgencyRole(role);
}

export type AuthMethod = { method: string; timestamp: number | null };

/** `amr` du JWT Supabase : `[{ method, timestamp }]`. Une valeur inattendue donne une liste vide. */
export function authMethodsFromClaims(claims: { amr?: unknown } | null | undefined): AuthMethod[] {
  const raw = claims?.amr;
  if (!Array.isArray(raw)) return [];
  const out: AuthMethod[] = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry) {
      out.push({ method: entry, timestamp: null });
    } else if (entry && typeof entry === "object" && typeof (entry as { method?: unknown }).method === "string") {
      const ts = (entry as { timestamp?: unknown }).timestamp;
      out.push({ method: (entry as { method: string }).method, timestamp: typeof ts === "number" ? ts : null });
    }
  }
  return out;
}

function hasGoogleProvider(appMetadata: Record<string, unknown> | null | undefined) {
  if (!appMetadata) return false;
  if (appMetadata.provider === "google") return true;
  const providers = appMetadata.providers;
  return Array.isArray(providers) && providers.includes("google");
}

/**
 * La session en cours a été ouverte par Google : `amr` contient une connexion OAuth
 * et le compte porte une identité Google. `app_metadata.provider` seul ne suffit pas :
 * il dit quel fournisseur a créé le compte, pas comment cette session a été ouverte.
 */
export function isGoogleSession(input: { amr: AuthMethod[]; appMetadata?: Record<string, unknown> | null }) {
  if (!hasGoogleProvider(input.appMetadata)) return false;
  return input.amr.some((entry) => GOOGLE_AMR_METHODS.has(entry.method));
}

/** Heure (secondes) de la dernière connexion Google de la session, ou null. */
export function googleSignInAt(amr: AuthMethod[]) {
  let latest: number | null = null;
  for (const entry of amr) {
    if (!GOOGLE_AMR_METHODS.has(entry.method) || entry.timestamp == null) continue;
    if (latest == null || entry.timestamp > latest) latest = entry.timestamp;
  }
  return latest;
}

/**
 * Accès par jeton ou machine : JAMAIS soumis au contrôle Google ni à la durée de session agence.
 * - `/api/mcp` : serveur MCP du CRM (Grok Bot), jetons MCP d’environnement et clés `tbk_` ;
 * - `/api/cron` : tâches planifiées (secret cron) ;
 * - `/api/webhooks`, `/api/whatsapp` : appels signés des fournisseurs.
 * Le contrôle Google ne vise que les sessions navigateur (cookie Supabase) de l’agence.
 */
export const TOKEN_AUTH_PATH_PREFIXES = ["/api/mcp", "/api/cron", "/api/webhooks", "/api/whatsapp"] as const;

export function isTokenAuthPath(pathname: string | null | undefined) {
  const path = (pathname || "").split("?")[0];
  return TOKEN_AUTH_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Le contrôle Google s’applique : session navigateur (cookie) sur une route qui n’est pas un accès par jeton. */
export function googleCheckApplies(input: { path?: string | null; authorization?: string | null }) {
  if (isTokenAuthPath(input.path)) return false;
  return true;
}

export type AgencySessionReason = "non_google" | "expired";

export type AgencySessionDecision =
  | { verdict: "allow"; reason: null }
  | { verdict: "log"; reason: AgencySessionReason }
  | { verdict: "block"; reason: AgencySessionReason };

/**
 * Décision pour une session déjà authentifiée.
 * `log` : on laisse passer et on journalise. `block` : on refuse (mode `enforce` seulement).
 */
export function agencySessionDecision(input: {
  role: unknown;
  amr: AuthMethod[];
  appMetadata?: Record<string, unknown> | null;
  mode?: AgencyGoogleMode;
  nowSeconds?: number;
  maxSeconds?: number;
  /** Chemin demandé : un accès par jeton (MCP, `tbk_`, cron, webhooks) n’est jamais contrôlé. */
  path?: string | null;
}): AgencySessionDecision {
  const mode = input.mode ?? agencyGoogleMode();
  if (mode === "off" || !roleNeedsGoogle(input.role)) return { verdict: "allow", reason: null };
  if (input.path != null && !googleCheckApplies({ path: input.path })) return { verdict: "allow", reason: null };
  if (!isGoogleSession({ amr: input.amr, appMetadata: input.appMetadata })) {
    return mode === "enforce" ? { verdict: "block", reason: "non_google" } : { verdict: "log", reason: "non_google" };
  }
  if (mode === "enforce") {
    const signedIn = googleSignInAt(input.amr);
    const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
    const max = input.maxSeconds ?? agencySessionMaxSeconds();
    if (signedIn != null && now - signedIn > max) return { verdict: "block", reason: "expired" };
  }
  return { verdict: "allow", reason: null };
}

/** Code d’erreur de `/admin/login?error=` pour une session refusée. */
export function agencyLoginErrorCode(reason: AgencySessionReason) {
  return reason === "expired" ? "session-expiree" : "google-requis";
}

export const AGENCY_GOOGLE_REQUIRED_MESSAGE =
  "L’espace agence s’ouvre avec votre compte Google travelba.fr. Reconnectez-vous avec Google.";
export const AGENCY_SESSION_EXPIRED_MESSAGE = "Votre session agence a expiré. Reconnectez-vous avec Google.";

export function agencySessionMessage(reason: AgencySessionReason) {
  return reason === "expired" ? AGENCY_SESSION_EXPIRED_MESSAGE : AGENCY_GOOGLE_REQUIRED_MESSAGE;
}

/** Adresse du Google Workspace de l’agence. */
export function isAgencyGoogleEmail(email: string | null | undefined) {
  return /^[^\s@]+@travelba\.fr$/i.test((email || "").trim());
}

/** Le compte Auth porte une identité Google (liste `identities` de l’API admin). */
export function hasGoogleIdentity(user: { identities?: { provider?: string | null }[] | null } | null | undefined) {
  return Boolean(user?.identities?.some((identity) => identity.provider === "google"));
}

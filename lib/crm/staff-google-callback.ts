/**
 * Retour Google de l’agence. Hors `/auth/*` : l’association Apple de TBA-iOS
 * revendique `/auth/*`, et le filtre `?staff=google` n’est pas fiable
 * (cache AASA, redirection depuis supabase.co). Les liens magiques client
 * restent sur `/auth/callback`.
 */
export const STAFF_GOOGLE_CALLBACK_PATH = "/admin/auth/callback";

export function isStaffGoogleCallbackPath(pathname: string) {
  return pathname === STAFF_GOOGLE_CALLBACK_PATH;
}

/** Chemins où le code PKCE / le jeton d’e-mail doit rester, sans être renvoyé ailleurs. */
export function isAuthCallbackPath(pathname: string) {
  return pathname === "/auth/callback" || pathname.startsWith("/auth/callback/") || isStaffGoogleCallbackPath(pathname);
}

export function staffGoogleDefaultNext(pathname: string, staff: string | null | undefined) {
  if (isStaffGoogleCallbackPath(pathname) || staff === "google") return "/admin";
  return "/mon-compte";
}

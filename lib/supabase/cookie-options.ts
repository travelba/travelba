/** Session client : durée maximale acceptée par Chrome (400 jours). Au-delà, le navigateur raccourcit. */
export const AUTH_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/**
 * Session agence (TB-04) : 12 heures sans activité. Le client Supabase réécrit le cookie
 * à chaque renouvellement du jeton : un onglet ouvert reste connecté, un poste oublié se ferme.
 * En mode `AGENCY_GOOGLE_ONLY=enforce`, le serveur coupe aussi une session Google de plus de 12 h.
 */
export const AGENCY_AUTH_COOKIE_MAX_AGE = 12 * 60 * 60;

/**
 * Cookies Auth de l’agence (et du partenaire, du relecteur Ratehawk) : 12 heures, SameSite=Lax,
 * lisibles par le navigateur (le client Supabase du navigateur les lit).
 */
export const AUTH_COOKIE_OPTIONS = {
  path: "/",
  sameSite: "lax" as const,
  maxAge: AGENCY_AUTH_COOKIE_MAX_AGE,
};

/**
 * Session client, posée par le serveur.
 * `Expires` (date RFC) et `Max-Age` ensemble : un cookie qui n’a que `Max-Age`,
 * écrit par `document.cookie`, est traité comme un cookie de session par Safari
 * iOS dès que l’app ou l’onglet est fermé. Le mot de passe doit alors être ressaisi.
 */
export function clientAuthCookieOptions(secure: boolean, now = Date.now()) {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: true as const,
    secure,
    maxAge: AUTH_COOKIE_MAX_AGE,
    expires: new Date(now + AUTH_COOKIE_MAX_AGE * 1000),
  };
}

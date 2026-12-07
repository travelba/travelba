import { AGENCY_GOOGLE_DOMAIN } from "@/lib/crm/agency-access";
import { AGENCY_GOOGLE_REQUIRED_MESSAGE, AGENCY_SESSION_EXPIRED_MESSAGE } from "@/lib/crm/agency-auth-policy";

/** Message de `/admin/login?error=` : accès coupé, connexion Google refusée, ou Google exigé (TB-04). */
export function loginErrorMessage(code: string | null | undefined) {
  if (code === "desactive" || code === "google-desactive") return "Cet accès est désactivé.";
  if (code === "google-domaine") return `Utilisez votre compte Google ${AGENCY_GOOGLE_DOMAIN}.`;
  if (code === "google-inconnu") {
    return "Ce compte Google n’est pas encore invité ni relié à l’Équipe. Demandez à un administrateur « Relier à Google » sur votre ligne.";
  }
  if (code === "google-requis") return AGENCY_GOOGLE_REQUIRED_MESSAGE;
  if (code === "session-expiree") return AGENCY_SESSION_EXPIRED_MESSAGE;
  if (code === "auth") return "La connexion n’a pas abouti. Réessayez.";
  return null;
}

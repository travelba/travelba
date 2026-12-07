import { agencyGoogleMode, roleNeedsGoogle, type AgencyGoogleMode } from "./agency-auth-policy";

/**
 * Un lien de mot de passe agence part seulement pour un compte déjà dans l’équipe. Jamais de création.
 * TB-04 : en mode `enforce`, plus de lien pour les rôles agence (Google seulement).
 * Partner et ratehawk_cert gardent le mot de passe oublié.
 */
export function staffResetDecision(input: {
  userId: string | null;
  staffId: string | null;
  role?: string | null;
  mode?: AgencyGoogleMode;
}) {
  if (!input.userId || !input.staffId) return "silent" as const;
  const mode = input.mode ?? agencyGoogleMode();
  if (mode === "enforce" && roleNeedsGoogle(input.role)) return "silent" as const;
  return "send" as const;
}

/** Libellés français des demandes d’inscription et des invitations. */

export const SIGNUP_LABELS: Record<string, string> = {
  brouillon: "Brouillon",
  en_attente: "En attente",
  a_completer: "À compléter",
  validee: "Validée",
  refusee: "Refusée",
  envoyee: "Envoyée",
  ouverte: "Ouverte",
  demande_deposee: "Demande déposée",
  expiree: "Expirée",
};

const TONES = {
  brouillon: "navy",
  en_attente: "amber",
  a_completer: "gold",
  validee: "green",
  refusee: "red",
  envoyee: "sky",
  ouverte: "sky",
  demande_deposee: "green",
  expiree: "red",
} as const;

export type SignupStatusTone = (typeof TONES)[keyof typeof TONES];

export function signupStatusLabel(status: string) {
  return SIGNUP_LABELS[status] || status.replaceAll("_", " ");
}

export function signupStatusTone(status: string): SignupStatusTone {
  return TONES[status as keyof typeof TONES] || "navy";
}

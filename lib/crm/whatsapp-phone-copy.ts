/** Le numéro manque sur la fiche. La détection ne change pas : on dit seulement où l’ajouter. */
export const MISSING_CLIENT_WHATSAPP_PHONE =
  "Le numéro de téléphone de ce client n’est pas renseigné dans sa fiche. Ajoutez-le pour envoyer par WhatsApp.";

export const MISSING_STATEMENT_WHATSAPP_PHONE =
  "Le numéro de téléphone de ce client n’est pas renseigné dans sa fiche. Ajoutez-le pour envoyer le relevé par WhatsApp.";

export const MISSING_STATEMENT_WHATSAPP_PHONE_CLIENT =
  "Votre numéro de téléphone n’est pas renseigné. Ajoutez-le dans Vous pour recevoir le relevé par WhatsApp.";

export function isMissingClientPhoneMessage(text: string) {
  return text.includes("n’est pas renseigné");
}

export function clientPhoneFicheHref(customerId: string) {
  return `/admin/clients/${customerId}#telephone`;
}

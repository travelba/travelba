/** Intention d’annuler une réservation existante. Une question sur les conditions n’en est pas une. */

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

const CANCEL_VERB = /\b(annuler|annulez|annule|annules|cancel|cancelling)\b/;
const CANCEL_NOUN = /\b(annulation|cancellation)\b/;
const POLICY =
  /\b(conditions?|politique|policies|policy|frais|gratuit\w*|delai|penalit\w*|modalit\w*)\b.{0,40}\b(annulation|cancellation|annulable)\b|\b(annulation|cancellation)\b.{0,24}\b(conditions?|politique|frais|gratuit\w*)\b|\bannulable\b/;
const QUOTE = /\b(devis|tarif|tarifs|meilleur (?:tarif|prix)|quote|new trip|nouveau (?:sejour|voyage))\b/;
const EXISTING =
  /\b(mon|ma|mes|notre|nos|ce|cet|cette)\s+(sejour|voyage|vol|vols|hotel|reservation|dossier|chambre|transfert)\b|\b(sejour|hotel|vol|reservation|booking|stay|trip)\b/;

/** Vrai seulement si le client demande d’annuler une réservation, pas s’il parle des conditions. */
export function asksCancelIntent(message: string) {
  const text = fold(message);
  if (/לבטל|ביטול/.test(message)) return true;
  const withoutPolicy = text
    .replace(/\bconditions?\s+d[' ]?annulation\b/g, " ")
    .replace(/\b(cancellation|cancelation)\s+polic(?:y|ies)\b/g, " ")
    .replace(/\bannulable\b/g, " ");
  if (CANCEL_VERB.test(withoutPolicy)) return true;
  if (!CANCEL_NOUN.test(withoutPolicy)) return false;
  if (POLICY.test(text) && !CANCEL_VERB.test(withoutPolicy)) return false;
  if (QUOTE.test(text) && !CANCEL_VERB.test(withoutPolicy)) return false;
  return EXISTING.test(withoutPolicy) || /\b(demande|veux|voudrais|souhaite|please)\b.{0,40}\b(annulation|cancellation)\b/.test(withoutPolicy);
}

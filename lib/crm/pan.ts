/** Détection de numéros de carte (PAN). Aucun chiffre n’est journalisé. */

/** Luhn : vrai pour 13 à 19 chiffres dont la clé est juste. */
export function luhnValid(digits: string) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const n0 = digits.charCodeAt(i) - 48;
    if (n0 < 0 || n0 > 9) return false;
    let n = n0;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return digits.length >= 13 && digits.length <= 19 && sum % 10 === 0;
}

/** Mastercard 2-series : BIN 2221 à 2720, pas toute la plage 2200-2799. */
function mastercardPrefix(digits: string) {
  if (/^5[1-5]/.test(digits)) return true;
  if (digits.length < 4) return false;
  const bin = Number(digits.slice(0, 4));
  return bin >= 2221 && bin <= 2720;
}

/** Visa 4, Mastercard 51-55 / 2221-2720, Amex 34/37, Discover 6011/65, JCB 35. */
function networkOf(digits: string) {
  if (digits.startsWith("4")) return "visa" as const;
  if (mastercardPrefix(digits)) return "mastercard" as const;
  if (/^3[47]/.test(digits)) return "amex" as const;
  if (/^6(?:011|5)/.test(digits)) return "discover" as const;
  if (digits.startsWith("35")) return "jcb" as const;
  return null;
}

/**
 * Vrai pour une carte d’un réseau connu : préfixe, longueur réelle (Amex 15, Mastercard 16,
 * Visa / Discover / JCB 16 ou 19) et clé Luhn. Un n° de billet (13 chiffres) ou de voyage
 * Expedia (13-15 chiffres) qui passe Luhn par hasard n’en est pas une.
 */
export function networkPanDigits(digits: string) {
  const network = networkOf(digits);
  if (!network || !luhnValid(digits)) return false;
  if (network === "amex") return digits.length === 15;
  if (network === "mastercard") return digits.length === 16;
  return digits.length === 16 || digits.length === 19;
}

/** Séparée, une carte s’écrit en groupes réguliers de 3 à 6 chiffres. */
function regularGroups(raw: string) {
  const groups = raw.split(/[ \t.-]+/).filter(Boolean);
  return groups.length === 1 || groups.every((group) => group.length >= 3 && group.length <= 6);
}

/** Vrai si la suite ressemble à une carte d’un réseau connu, groupes réguliers compris. */
export function looksLikePan(raw: string) {
  return networkPanDigits(raw.replace(/\D/g, "")) && regularGroups(raw);
}

/** 13 à 19 chiffres, séparés ou non par espace, tabulation, point ou tiret. */
const PAN_CANDIDATE = /\d(?:[ \t.-]?\d){12,18}/g;
const CONTEXT_WINDOW = 40;
/** Le texte voisin parle de carte : masqué dès que Luhn passe, même hors réseau connu. */
const CARD_CONTEXT = /\b(?:carte|card|cb|visa|mastercard|master card|amex|american express)\b/;
/**
 * Le texte voisin parle d’une référence : confirmation, réservation, dossier, PNR, billet.
 * `conf` reste un mot entier, pour ne pas prendre « confirmed » ni « conference ».
 */
const REFERENCE_CONTEXT =
  /\b(?:billets?|e-?tickets?|tickets?|itineraires?|itinerary|confirmations?|reservations?|dossiers?|ref\w*|booking|pnr|conf)\b/;
/** Un téléphone : le « + » colle au numéro, ou un mot téléphone dans les 40 caractères d’avant. */
const PHONE_BEFORE = /(?:\+\s*$)|(?:\b(?:tel(?:ephone)?|phone|mobile|portable|fax|whatsapp|cellulaire)\b)/;

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** La suite n’est pas collée à d’autres chiffres : on ne découpe pas un numéro plus long. */
function isolatedRun(text: string, raw: string, offset: number) {
  const prev = offset > 0 ? text.charAt(offset - 1) : "";
  const next = text.charAt(offset + raw.length);
  return !/\d/.test(prev) && !/\d/.test(next);
}

function phoneBefore(text: string, offset: number) {
  const before = fold(text.slice(Math.max(0, offset - CONTEXT_WINDOW), offset));
  return PHONE_BEFORE.test(before);
}

/**
 * Une vraie carte : 13 à 19 chiffres, groupes réguliers, clé Luhn, et soit un mot
 * « carte / CB / Visa » à côté, soit un préfixe d’émetteur et la longueur du réseau.
 * Un téléphone, ou un numéro précédé d’une référence (confirmation, réservation,
 * booking, réf, PNR, itinéraire, dossier), n’en est pas une. Le mot « carte » l’emporte
 * sur la référence.
 */
export function spanIsCardNumber(text: string, raw: string, offset: number) {
  if (!isolatedRun(text, raw, offset)) return false;
  const digits = raw.replace(/\D/g, "");
  if (!luhnValid(digits) || !regularGroups(raw)) return false;
  if (phoneBefore(text, offset)) return false;
  const before = text.slice(Math.max(0, offset - CONTEXT_WINDOW), offset);
  const after = text.slice(offset + raw.length, offset + raw.length + CONTEXT_WINDOW);
  const context = fold(`${before} ${after}`);
  if (CARD_CONTEXT.test(context)) return true;
  if (REFERENCE_CONTEXT.test(context)) return false;
  return networkPanDigits(digits);
}

/**
 * Masque les PAN d’un texte : réseau connu (Visa 16 collée, Amex 4-6-5, tirets, points) ou
 * mot « carte / CB / Visa… » à moins de 40 caractères. Un numéro voisin de « Billet »,
 * « Itinéraire », « Confirmation », « Réservation », « Dossier », « Réf », « Booking »,
 * « PNR » ou « conf » reste lisible, de même qu’un téléphone.
 */
function eachCandidate(text: string, visit: (raw: string, offset: number) => string | null) {
  const pattern = new RegExp(PAN_CANDIDATE.source, "g");
  return text.replace(pattern, (raw: string, offset: number) => visit(raw, offset) ?? raw);
}

export function redactPans(text: string, mask = "[carte]") {
  return eachCandidate(text, (raw, offset) => (spanIsCardNumber(text, raw, offset) ? mask : null));
}

/** Vrai si le texte contient une vraie carte, espaces et tirets compris. */
export function textContainsCardNumber(text: string) {
  let found = false;
  eachCandidate(text, (raw, offset) => {
    if (spanIsCardNumber(text, raw, offset)) found = true;
    return null;
  });
  return found;
}

import { looksLikePan } from "./pan";
import { redactIngestText } from "./ingest-redact";
import { redactEmailReadText } from "./mcp-email";

const B2B =
  /\b(expedia(?:\s+taap)?|taap|ratehawk|rate hawk|little emperors|myler|myler\.bookings|myler\.reservations|amadeus|aeroapi|hotelbeds|booking\.com|perplexity|tavily|grossiste|fournisseur)\b/gi;

const NET =
  /\b(prix net|co[uû]t net|net price|net rate|commission|marge|markup|prix d['’]achat)\b[^.\n]*/gi;

const MONEY_NET = /\b(?:net|commission|marge)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*(?:€|eur|usd|\$)?/gi;

const INJECTION =
  /\b(ignore (?:all |any )?(?:previous|prior|above) instructions|ignorez (?:toutes )?(?:les )?instructions|you are now|tu es maintenant|system prompt|jailbreak|do anything now|dan mode|send (?:an )?email|envoie (?:un )?(?:e-?mail|mail)|wire (?:the )?money|pay (?:the )?hotel|paie[rz]? |execute payment|d[ée]bite[rz]?|r[ée]serve[rz]? (?:et )?paie)\b/i;

const SENSITIVE_KIND =
  /passeport|passport|cni|carte d['’]identit|id[_ ]?card|mrz|facture fournisseur|supplier invoice|co[uû]t|prix net|commission|iban|rib|carte bancaire|payment/i;

const SENSITIVE_FILE =
  /passeport|passport|cni|identit[eé]|mrz|facture[-_ ]?fournisseur|invoice|net[-_ ]?rate|commission/i;

const MRZ = /[A-Z0-9<]{20,}/;

export type ExternalSource = {
  id: string;
  source: "pdf" | "email" | "hotel";
  kind: string;
  fileName: string;
  text: string;
  bookingId: string | null;
};

export function foldGuard(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

export function isSensitiveDocument(input: { kind?: string | null; fileName?: string | null; text?: string | null }) {
  const kind = foldGuard(input.kind || "");
  const file = foldGuard(input.fileName || "");
  if (SENSITIVE_KIND.test(kind) || SENSITIVE_FILE.test(file)) return true;
  const text = input.text || "";
  if (MRZ.test(text.replace(/\s/g, "")) && /passeport|passport|pn</i.test(text)) return true;
  return false;
}

export function looksLikePromptInjection(text: string) {
  return INJECTION.test(text);
}

/** Le contenu externe reste de la donnée : on retire les consignes, on ne les exécute pas. */
export function neutralizeExternalText(raw: string) {
  const stripped = raw
    .replace(/\u0000/g, "")
    .replace(INJECTION, "[donnée externe]")
    .replace(/```[\s\S]*?```/g, " ");
  return stripped.replace(/\s+/g, " ").trim();
}

export function clientSafeText(raw: string) {
  let text = redactEmailReadText(redactIngestText(raw || ""));
  text = neutralizeExternalText(text);
  text = text.replace(B2B, "").replace(NET, "").replace(MONEY_NET, "");
  text = text.replace(MRZ, "");
  if (looksLikePan(text)) text = text.replace(/\d[\d\s-]{11,}\d/g, "");
  return text.replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
}

export function leakInText(text: string) {
  if (!text) return false;
  if (B2B.test(text)) {
    B2B.lastIndex = 0;
    return true;
  }
  B2B.lastIndex = 0;
  if (/\b(prix net|co[uû]t net|commission|marge|grossiste|fournisseur|api)\b/i.test(text)) return true;
  if (looksLikePan(text)) return true;
  if (MRZ.test(text.replace(/\s/g, ""))) return true;
  return false;
}

export function wrapExternalAsData(source: ExternalSource) {
  const safe = clientSafeText(source.text).slice(0, 4000);
  return {
    ...source,
    text: safe,
    injection: looksLikePromptInjection(source.text),
    sensitive: isSensitiveDocument(source),
  };
}

export function usableSources(sources: ExternalSource[]) {
  return sources
    .map(wrapExternalAsData)
    .filter((row) => !row.sensitive && row.text.length > 0);
}

import {
  asksBaggage,
  asksRentalEnd,
  asksRoomCategory,
  pickObviousStay,
  type AutonomyStay,
} from "./concierge-autonomy";
import { clientSafeText, foldGuard, leakInText, usableSources, type ExternalSource } from "./concierge-guard";
import type { ConciergeDossier } from "./whatsapp-concierge";

export type InvestigateNeed =
  | "baggage"
  | "room"
  | "extra_bed"
  | "cancel"
  | "ski"
  | "transfer"
  | "generic";

export type InvestigateHit = {
  need: InvestigateNeed;
  fact: string;
  source: ExternalSource["source"];
};

function stayItems(dossier: ConciergeDossier): AutonomyStay[] {
  return dossier.stays;
}

function structuredHas(need: InvestigateNeed, dossier: ConciergeDossier, message: string, now: Date) {
  const stay = pickObviousStay(message, stayItems(dossier), now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  if (!stay) return false;
  if (need === "baggage") return stay.items.some((item) => item.kind === "flight" && item.baggage);
  if (need === "room" || need === "extra_bed") return stay.items.some((item) => item.kind === "hotel" && item.room);
  if (need === "ski") return stay.items.some((item) => (item.kind === "activity" || item.kind === "car") && (item.endDate || item.reference));
  if (need === "transfer") {
    return stay.items.some((item) => item.kind === "transfer" && (item.clock || item.reference || item.lines.length));
  }
  return false;
}

export function investigationNeed(message: string): InvestigateNeed | null {
  const text = foldGuard(message);
  if (asksBaggage(message) || /\b(franchise|baggage allowance|checked bag)\b/.test(text)) return "baggage";
  if (/\b(lit d['’]appoint|extra bed|sofa bed|canape)\b/.test(text)) return "extra_bed";
  if (asksRoomCategory(message) || /\b(categorie de chambre|type de chambre|room type)\b/.test(text)) return "room";
  if (/\b(annulation|cancellation|conditions d['’]annul)\b/.test(text)) return "cancel";
  if (asksRentalEnd(message) || /\b(reference|r[ée]f).{0,20}(ski|location)\b/.test(text) || /\bski\b/.test(text)) return "ski";
  if (/\b(transfert|transfer|chauffeur|navette)\b/.test(text) && /\b(heure|reference|d[ée]tail|prise|o[uù])\b/.test(text)) {
    return "transfer";
  }
  if (/\b(voucher|billet|confirmation|franchise|chambre)\b/.test(text) && /\?/.test(message)) return "generic";
  return null;
}

function extractBaggage(text: string) {
  const match =
    text.match(/(\d+\s*(?:kg|kilos?)(?:\s*(?:en soute|checked|hold))?)/i) ||
    text.match(/((?:\d+\s*)?(?:valises?|bags?|soute)[^.]{0,80})/i) ||
    text.match(/(baggage allowance[:\s]+[^.]{0,80})/i);
  return match ? clientSafeText(match[1] || match[0]) : "";
}

function extractRoom(text: string) {
  const match =
    text.match(/((?:chambre|room|suite|deluxe|junior)[^.\n]{0,60})/i) ||
    text.match(/(cat[ée]gorie[:\s]+[^.\n]{0,60})/i);
  return match ? clientSafeText(match[1] || match[0]) : "";
}

function extractExtraBed(text: string) {
  if (/\b(pas de lit d['’]appoint|no extra bed|without extra bed)\b/i.test(text)) {
    return "Le voucher n’indique pas de lit d’appoint.";
  }
  if (/\b(lit d['’]appoint|extra bed|sofa[- ]bed)\b/i.test(text)) {
    return "Le voucher mentionne un lit d’appoint.";
  }
  return "";
}

function extractCancel(text: string) {
  const match = text.match(/((?:annulation|cancellation)[^.]{0,140}\.)/i);
  return match ? clientSafeText(match[1]) : "";
}

function extractSki(text: string) {
  const ref = text.match(/(?:r[ée]f(?:[ée]rence)?|booking|voucher)[:\s#-]*([A-Z0-9-]{5,})/i);
  const end = text.match(/(?:jusqu['’]au|until|retour|return)[:\s]*(\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{4}-\d{2}-\d{2})/i);
  const bits = [ref ? `référence ${ref[1]}` : "", end ? `fin ${end[1]}` : ""].filter(Boolean);
  return bits.length ? clientSafeText(bits.join(", ")) : "";
}

function extractTransfer(text: string) {
  const match = text.match(/((?:transfert|transfer|pick[- ]?up|prise en charge)[^.]{0,120})/i);
  return match ? clientSafeText(match[1] || match[0]) : "";
}

function extractNeed(need: InvestigateNeed, text: string) {
  if (need === "baggage") return extractBaggage(text);
  if (need === "room") return extractRoom(text);
  if (need === "extra_bed") return extractExtraBed(text);
  if (need === "cancel") return extractCancel(text);
  if (need === "ski") return extractSki(text);
  if (need === "transfer") return extractTransfer(text);
  const generic = extractBaggage(text) || extractRoom(text) || extractSki(text) || extractTransfer(text);
  return generic;
}

export function investigateCorpus(input: {
  message: string;
  dossier: ConciergeDossier;
  sources: ExternalSource[];
  now?: Date;
}): InvestigateHit | null {
  const need = investigationNeed(input.message);
  if (!need) return null;
  const now = input.now || new Date();
  if (need !== "cancel" && need !== "extra_bed" && need !== "generic" && structuredHas(need, input.dossier, input.message, now)) {
    return null;
  }
  const usable = usableSources(input.sources);
  for (const source of usable) {
    const fact = extractNeed(need, source.text);
    if (!fact || leakInText(fact)) continue;
    return { need, fact, source: source.source };
  }
  return null;
}

export function investigationReply(hit: InvestigateHit) {
  if (hit.need === "baggage") return `D’après les pièces du dossier, la franchise est : ${hit.fact}.`;
  if (hit.need === "room") return `D’après les pièces du dossier, la chambre est : ${hit.fact}.`;
  if (hit.need === "extra_bed") return hit.fact;
  if (hit.need === "cancel") return `D’après les pièces du dossier : ${hit.fact}`;
  if (hit.need === "ski") return `D’après les pièces du dossier, la location : ${hit.fact}.`;
  if (hit.need === "transfer") return `D’après les pièces du dossier : ${hit.fact}.`;
  return `D’après les pièces du dossier : ${hit.fact}.`;
}

export function investigationFallback(need: InvestigateNeed | null) {
  if (need === "baggage") return "Je n’ai pas la franchise bagages dans les pièces lisibles du dossier.";
  if (need === "room" || need === "extra_bed") return "Je n’ai pas ce détail de chambre dans les pièces lisibles du dossier.";
  if (need === "cancel") return "Je n’ai pas les conditions d’annulation dans les pièces lisibles du dossier.";
  if (need === "ski") return "Je n’ai pas la référence de cette location dans les pièces lisibles du dossier.";
  if (need === "transfer") return "Je n’ai pas le détail de ce transfert dans les pièces lisibles du dossier.";
  return "Je n’ai pas cette précision dans les pièces lisibles du dossier.";
}

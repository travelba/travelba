import { translateLeBenefit } from "@/lib/crm/le-included";
import { deskVipPerkBadges } from "./desk-rate-compare";

const LEGAL_LINE =
  /\b(vat|tva|israeli nationals|tourists are exempt|resort fee|city tax|taxe de sejour)\b/i;

function splitCopyParts(text: string) {
  return text
    .split(/\s*[·•|]\s*|\n+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function translateCopyPart(part: string) {
  const translated = translateLeBenefit(part);
  return (translated || part).replace(/\s+/g, " ").trim();
}

/**
 * Texte d’hôtel ou de pastille : français propre, sans doublon EN/FR.
 * Une phrase inconnue reste. Les pastilles ne sont pas coupées.
 */
export function cleanDeskVisibleCopy(text: string | null | undefined) {
  const raw = (text || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const avantages = raw.match(/^(.*?)(?:\s+)?Avantages\s*:\s*(.+)$/i);
  const head = avantages ? avantages[1]!.replace(/\s+$/, "").trim() : raw;
  const perkSource = avantages ? avantages[2]!.replace(/\.+$/, "") : "";
  const headParts = splitCopyParts(head).map(translateCopyPart);
  const perkParts = perkSource ? deskVipPerkBadges(splitCopyParts(perkSource)) : [];
  const seen = new Set<string>();
  const keptHead: string[] = [];
  for (const part of headParts) {
    const key = part.toLocaleLowerCase("fr-FR");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keptHead.push(part);
  }
  const keptPerks: string[] = [];
  for (const part of perkParts) {
    const key = part.toLocaleLowerCase("fr-FR");
    if (!key || seen.has(key) || LEGAL_LINE.test(part)) continue;
    seen.add(key);
    keptPerks.push(part);
  }
  const prose = keptHead.join(" · ");
  if (prose && keptPerks.length) return `${prose} Avantages : ${keptPerks.join(" · ")}.`;
  if (keptPerks.length) return `Avantages : ${keptPerks.join(" · ")}.`;
  return prose;
}

export function deskOccupancyLabel(adults: number, children: number, rooms = 1) {
  const adultLabel = `${adults} adulte${adults > 1 ? "s" : ""}`;
  const childLabel = children ? `, ${children} enfant${children > 1 ? "s" : ""}` : "";
  const roomLabel = rooms > 1 ? `${rooms} chambres` : "1 chambre";
  return `${adultLabel}${childLabel} · ${roomLabel}`;
}

export function deskStayGuestLabel(adults: number, children: number) {
  const adultLabel = `${adults} adulte${adults > 1 ? "s" : ""}`;
  if (!children) return adultLabel;
  return `${adultLabel}, ${children} enfant${children > 1 ? "s" : ""}`;
}

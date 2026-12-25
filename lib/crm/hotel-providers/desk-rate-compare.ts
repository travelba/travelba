import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { translateLeBenefit } from "@/lib/crm/le-included";
import { agencyComparedEurCents, type AgencyComparedRate } from "./ratehawk-agency-markup";
import {
  commissionText,
  formatDeskCancellationLabel,
  formatNet,
  providerLabel,
  ratehawkAgencyPriceNote,
} from "./desk-view";

const PARIS = "Europe/Paris";

const LEGAL_PERK =
  /\b(vat|tva|taxe|israeli nationals|tourists are exempt|resort fee|city tax|taxe de sejour)\b/;

export type DeskComparedRate = AgencyComparedRate & {
  currency: string;
  source?: string | null;
  commission?: { amountCents: number | null; percent: number | null } | null;
  commissionLabel?: string | null;
  perks?: string[];
  cancellation?: { text?: string | null; refundable?: boolean; freeUntil?: string | null } | null;
};

function parisParts(instant: Date) {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: PARIS,
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return {
    day: read("day"),
    month: read("month"),
    year: read("year"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

function parisOffsetMs(instant: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
  const asUtc = Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"), read("second"));
  return asUtc - instant.getTime();
}

/** Heure murale lue comme Europe/Paris. */
function instantFromParisWall(year: number, month: number, day: number, hour: number, minute: number, second: number) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const probe = new Date(utcGuess);
  const offset = parisOffsetMs(probe);
  const instant = new Date(utcGuess - offset);
  const again = parisOffsetMs(instant);
  return again === offset ? instant : new Date(utcGuess - again);
}

function deadlineIsDateOnly(value: string, source?: string | null) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
  if ((source || "").trim() === "ratehawk") return false;
  return /^\d{4}-\d{2}-\d{2}[T ]00:00:00(?:\.0+)?(?:Z|[+-]00:?00)?$/i.test(value);
}

/**
 * Instant d’une échéance normalisée.
 * RateHawk sans fuseau : UTC. Little Emperors sans fuseau : heure de Paris.
 * Une date seule, ou minuit pile, n’invente pas d’heure.
 */
export function deskDeadlineInstant(freeUntil: string | null | undefined, source?: string | null): Date | null {
  const raw = String(freeUntil || "").trim();
  if (!raw || deadlineIsDateOnly(raw, source)) return null;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const dated = new Date(raw);
    return Number.isNaN(dated.getTime()) ? null : dated;
  }
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || 0);
  if ((source || "").trim() === "ratehawk") {
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  }
  return instantFromParisWall(year, month, day, hour, minute, second);
}

function frenchCalendarDay(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const months = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
  ];
  const month = months[Number(match[2]) - 1];
  if (!month) return null;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

function parisDeadlineLabel(instant: Date) {
  const parts = parisParts(instant);
  return `${parts.day} ${parts.month} ${parts.year} à ${parts.hour}h${parts.minute} (Paris)`;
}

/** Annulation gratuite dès la liste, heure de Paris dès qu’une échéance existe. */
export function formatDeskRateCancellation(rate: {
  source?: string | null;
  cancellation?: { text?: string | null; refundable?: boolean; freeUntil?: string | null } | null;
}) {
  const cancellation = rate.cancellation;
  const freeUntil = (cancellation?.freeUntil || "").trim();
  if (cancellation?.refundable && freeUntil) {
    if (deadlineIsDateOnly(freeUntil, rate.source)) {
      const day = frenchCalendarDay(freeUntil);
      if (day) return `Annulation gratuite jusqu’au ${day}`;
    }
    const instant = deskDeadlineInstant(freeUntil, rate.source);
    if (instant) return `Annulation gratuite jusqu’au ${parisDeadlineLabel(instant)}`;
  }
  return formatDeskCancellationLabel(cancellation?.text, cancellation || undefined);
}

function perkLabel(raw: string) {
  const line = raw.replace(/\s+/g, " ").trim();
  const credit = line.match(/^([$£€])\s*(\d+(?:[.,]\d+)?)\s+food\s*(?:&|and)\s*beverage credit(?: per stay)?$/i)
    || line.match(/^(\d+(?:[.,]\d+)?)\s*([$£€])\s+food\s*(?:&|and)\s*beverage credit(?: per stay)?$/i);
  if (credit) {
    const symbolFirst = /^[$£€]/.test(credit[1] || "");
    const amount = (symbolFirst ? credit[2] : credit[1])!.replace(".", ",");
    const currency = symbolFirst ? credit[1] : credit[2];
    return `Crédit ${amount} ${currency} restauration par séjour`;
  }
  const hotelCredit =
    line.match(/^([$£€])\s*(\d+(?:[.,]\d+)?)\s+hotel credit(?: per stay)?$/i) ||
    line.match(/^(USD|GBP|EUR)\s+(\d+(?:[.,]\d+)?)\s+hotel credit(?: per stay)?$/i);
  if (hotelCredit) return `Crédit hôtel de ${hotelCredit[2]!.replace(".", ",")} ${hotelCredit[1]} par séjour`;
  if (/^hotel credit per stay$/i.test(line)) return "Crédit hôtel par séjour";
  if (/^priority upgrade at check-?in$/i.test(line)) return "Surclassement prioritaire à l'enregistrement";
  if (/^daily breakfast for two guests$/i.test(line)) return "Petit-déjeuner quotidien pour deux personnes";
  if (/^complimentary breakfast$/i.test(line)) return "Petit-déjeuner offert";
  if (/^early check[-\s]?in\s*\/\s*late check[-\s]?out$/i.test(line)) return "Enregistrement anticipé et départ tardif";
  const translated = translateLeBenefit(line);
  return translated || line;
}

function perkDedupeKey(label: string) {
  const folded = foldHotelLabel(label);
  if (/\bcredit\b/.test(folded) || /restauration/.test(folded)) {
    const amount = folded.match(/(\d+(?:[.,]\d+)?)/);
    if (amount) return `credit:${amount[1]}`;
  }
  return folded;
}

/** Pastilles VIP fournies par le tarif. Rien n’est inventé, les mentions légales restent dehors. */
export function deskVipPerkBadges(perks: string[] | null | undefined) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of perks || []) {
    const label = perkLabel(raw);
    if (!label) continue;
    const folded = perkDedupeKey(label);
    if (!folded || LEGAL_PERK.test(foldHotelLabel(label)) || seen.has(folded)) continue;
    seen.add(folded);
    out.push(label);
  }
  return out;
}

export function deskComparedEur(rate: DeskComparedRate) {
  return agencyComparedEurCents(rate);
}

/** Écart en euros par rapport au tarif le moins cher du sous-groupe. */
export function deskRateDeltaLabel(rate: DeskComparedRate, cheapest: DeskComparedRate) {
  const left = deskComparedEur(rate);
  const right = deskComparedEur(cheapest);
  if (left == null || right == null) return null;
  const delta = left - right;
  if (delta <= 0) return null;
  return `+${formatNet(delta, "EUR")}`;
}

export function deskCommissionCaption(rate: DeskComparedRate) {
  const text = commissionText({
    commission: rate.commission ?? null,
    commissionLabel: rate.commissionLabel ?? null,
    currency: rate.currency,
  });
  if (!text || text === "non communiquée") return "Commission non communiquée";
  if (/^commission\b/i.test(text)) return text;
  return `Commission ${text}`;
}

/** Prix d’appel de la carte hôtel : fournisseur, net, commission. */
export function deskStartingPriceMeta(rate: DeskComparedRate) {
  const provider = providerLabel(rate.source || "");
  if ((rate.source || "") === "ratehawk") {
    return {
      provider,
      netLine: ratehawkAgencyPriceNote(rate),
      commissionLine: null as string | null,
    };
  }
  return {
    provider,
    netLine: `${provider} · net fournisseur · séjour`,
    commissionLine: deskCommissionCaption(rate),
  };
}

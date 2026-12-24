import { countryName } from "@/lib/crm/countries";
import { FR_MONTHS } from "@/lib/crm/dates";
import { agencyProfilesForChoice, type AgencyPaymentTiming, type AgencyTravelPurpose } from "@/lib/crm/expedia/desk";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { formatMoney } from "@/lib/crm/money";
import {
  agencyComparedCents,
  agencyComparedEurCents,
  applyRatehawkAgencyMarkup,
  type AgencyComparedRate,
} from "./ratehawk-agency-markup";
import type { ProviderId } from "./types";

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  little_emperors: "Little Emperors",
  ratehawk: "RateHawk",
  expedia: "Expedia",
};

export const PROVIDER_STATUS_LABEL = {
  ok: "ok",
  desactive: "désactivé",
  erreur: "erreur",
  delai: "délai",
} as const;

const METHOD_LABEL: Record<string, string> = {
  geo_name: "Nom et coordonnées",
  name_city: "Même nom, même ville",
  manual: "Saisi par l’agence",
  import: "Import",
};

/** L’écran de recherche n’affiche plus de badge de revue : les liens douteux restent séparés. */
export function reviewBadge(lien?: string | null) {
  void lien;
  return null;
}

export function providerLabel(provider: string) {
  return PROVIDER_LABEL[provider as ProviderId] || provider;
}

export function providerStatusLabel(status: string) {
  return PROVIDER_STATUS_LABEL[status as keyof typeof PROVIDER_STATUS_LABEL] || status;
}

/** Prix net fournisseur. Pas de marge, pas de prix de vente. */
export function formatNet(cents: number, currency: string) {
  const amount = Number.isFinite(cents) ? cents / 100 : 0;
  return formatMoney(amount, currency || "EUR");
}

/** Prix comparé agence : RateHawk × 1,10, les autres fournisseurs au net. */
export function formatComparedNet(rate: AgencyComparedRate & { currency: string }) {
  const compared = agencyComparedCents(rate);
  const own = formatNet(compared, rate.currency);
  const code = (rate.currency || "EUR").trim().toUpperCase();
  const eur = agencyComparedEurCents(rate);
  if (code === "EUR" || eur == null) return own;
  return `${own} · environ ${formatNet(eur, "EUR")}`;
}

/** Prix / nuit du séjour, calculé sur le prix comparé. */
export function formatComparedNightly(rate: AgencyComparedRate & { currency: string }, nights: number) {
  if (!(nights > 0)) return null;
  const code = (rate.currency || "EUR").trim().toUpperCase();
  const total = agencyComparedEurCents(rate) ?? (code === "EUR" ? agencyComparedCents(rate) : null);
  if (total == null) return null;
  return formatNet(Math.round(total / nights), "EUR");
}

/** Sous le prix RateHawk : net fournisseur exact et commission d’affichage +10 %. */
export function ratehawkAgencyPriceNote(rate: AgencyComparedRate & { currency: string }) {
  const provider = (rate.source || rate.provider || "").trim();
  if (provider !== "ratehawk") return null;
  const marked = applyRatehawkAgencyMarkup(rate);
  return `Net RateHawk : ${formatNet(marked.supplierNetCents, rate.currency)} · Commission +10 % : ${formatNet(marked.commissionCents, rate.currency)} (10 %)`;
}

export function commissionText(input: {
  commission: { amountCents: number | null; percent: number | null } | null;
  commissionLabel: string | null;
  currency: string;
}) {
  if (input.commissionLabel) return input.commissionLabel;
  if (input.commission?.percent != null) {
    return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(input.commission.percent)} %`;
  }
  if (input.commission?.amountCents != null) return formatNet(input.commission.amountCents, input.currency);
  return "non communiquée";
}

export function methodLabel(method: string) {
  return METHOD_LABEL[method] || method;
}

/** Score 0–1 affiché en pourcentage. */
export function scoreLabel(confidence: number) {
  if (!Number.isFinite(confidence)) return "—";
  const percent = confidence <= 1 ? confidence * 100 : confidence;
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(percent)} %`;
}

export function distanceLabel(meters: number | null) {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return "Distance inconnue";
  if (meters < 1000) return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(meters)} m`;
  return `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(meters / 1000)} km`;
}

export function gpsLabel(lat: number | null, lng: number | null) {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return "Coordonnées inconnues";
  const format = (value: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 5, maximumFractionDigits: 5 }).format(value);
  return `${format(lat)}, ${format(lng)}`;
}

function addressSegmentCovered(haystack: string, needle: string) {
  const foldedNeedle = foldHotelLabel(needle);
  if (!foldedNeedle) return true;
  const foldedHaystack = foldHotelLabel(haystack);
  if (!foldedHaystack) return false;
  if (foldedHaystack === foldedNeedle) return true;
  return ` ${foldedHaystack} `.includes(` ${foldedNeedle} `);
}

/**
 * Adresse d’une carte hôtel agence : segments uniques, sans répéter
 * le code postal, la ville ou le pays déjà présents dans `address`.
 */
export function formatDeskHotelAddress(input: {
  address?: string | null;
  city?: string | null;
  countryCode?: string | null;
}) {
  const country = input.countryCode ? countryName(input.countryCode) : "";
  const raw = [input.address, input.city, country]
    .flatMap((part) => (part || "").split(","))
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const kept: string[] = [];
  for (const segment of raw) {
    if (kept.some((prev) => addressSegmentCovered(prev, segment))) continue;
    const shorter = kept.findIndex(
      (prev) => addressSegmentCovered(segment, prev) && foldHotelLabel(segment) !== foldHotelLabel(prev)
    );
    if (shorter >= 0) {
      kept[shorter] = segment;
      continue;
    }
    kept.push(segment);
  }
  return kept.join(", ");
}

function isoInText() {
  return /\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g;
}

function frenchDeskDeadline(raw: string, year: string, monthNum: string, dayNum: string, hour?: string, minute?: string) {
  const month = FR_MONTHS[Number(monthNum) - 1];
  const day = Number(dayNum);
  if (!month || day < 1 || day > 31) return raw;
  const date = `${day} ${month} ${year}`;
  if (!hour || (hour === "00" && minute === "00")) return date;
  return `${date} à ${hour}h${minute}`;
}

/**
 * Libellé d’annulation à l’écran agence.
 * Une date ISO RateHawk devient une date française. Un texte Little Emperors déjà formaté reste tel quel.
 */
export function formatDeskCancellationLabel(
  text: string | null | undefined,
  fallback?: { refundable?: boolean }
) {
  const raw = (text || "").replace(/\s+/g, " ").trim();
  if (!raw) return fallback?.refundable ? "Remboursable" : "Non remboursable";
  let replaced = false;
  const formatted = raw.replace(isoInText(), (iso, year, month, day, hour, minute) => {
    replaced = true;
    return frenchDeskDeadline(iso, year, month, day, hour, minute);
  });
  if (!replaced) return raw;
  return formatted.replace(/\.+$/, "").trim();
}

/** Confirmer ou rejeter. Les deux libellés de l’écran et de l’API. */
export function parseReviewDecision(value: unknown): "confirmed" | "rejected" | null {
  if (value === "confirm" || value === "confirmer" || value === "confirmed") return "confirmed";
  if (value === "reject" || value === "rejeter" || value === "rejected") return "rejected";
  return null;
}

export type ReviewFiche = {
  title: string;
  name: string;
  address: string | null;
  city: string;
  gps: string;
};

export type ProposedReviewRow = {
  id: string;
  score: string;
  method: string;
  distance: string;
  left: ReviewFiche;
  right: ReviewFiche;
};

export type SearchRoomDraft = { adults: number; ages: number[] };

export type SearchFormDraft = {
  destination: string;
  hotel: string;
  checkIn: string;
  checkOut: string;
  rooms: SearchRoomDraft[];
  lat: string;
  lng: string;
  countryCode?: string;
  purpose?: AgencyTravelPurpose;
  payment?: AgencyPaymentTiming;
  /** Ajoute les tarifs package à la recherche. Ce n’est pas l’engagement de réservation. */
  includePackage?: boolean;
};

/** Corps envoyé à la route agence. Les messages sont ceux de la recherche. */
export function searchRequestFromForm(form: SearchFormDraft): { ok: true; body: Record<string, unknown> } | { ok: false; message: string } {
  const destination = form.destination.replace(/\s+/g, " ").trim();
  const hotel = form.hotel.replace(/\s+/g, " ").trim();
  if (destination.length < 2 && hotel.length < 2) return { ok: false, message: "Indiquez une destination ou un hôtel." };
  if (!form.checkIn || !form.checkOut) return { ok: false, message: "Indiquez les dates du séjour." };
  if (!form.rooms.length) return { ok: false, message: "Indiquez les chambres, les adultes et l’âge de chaque enfant." };
  const rooms = form.rooms.map((room) => ({
    adults: room.adults,
    children: room.ages.map((age) => ({ age })),
  }));
  const lat = form.lat.trim();
  const lng = form.lng.trim();
  let coords: { lat: number; lng: number } | null = null;
  if (lat || lng) {
    const parsedLat = Number(lat.replace(",", "."));
    const parsedLng = Number(lng.replace(",", "."));
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) return { ok: false, message: "Les coordonnées sont illisibles." };
    coords = { lat: parsedLat, lng: parsedLng };
  }
  return {
    ok: true,
    body: {
      destination,
      hotel,
      checkIn: form.checkIn,
      checkOut: form.checkOut,
      rooms,
      coords,
      countryCode: (form.countryCode || "").trim().toUpperCase() || undefined,
      currency: "EUR",
      expediaProfiles: agencyProfilesForChoice({
        purpose: form.purpose === "business" ? "business" : "leisure",
        payment: form.payment === "prepaid" ? "prepaid" : "hotel",
        includePackage: Boolean(form.includePackage),
      }),
    },
  };
}

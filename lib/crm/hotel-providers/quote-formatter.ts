import { formatDateFr, formatDateTimeFr } from "@/lib/crm/dates";
import { deskStarBadge, rateHasBreakfast } from "./desk-filters";
import { formatComparedNet, formatDeskCancellationLabel } from "./desk-view";
import { agencyComparedCents, agencyComparedEurCents, type AgencyComparedRate } from "./ratehawk-agency-markup";

/** Au plus trois options dans un devis collé au client. */
export const MAX_HOTEL_QUOTE_OPTIONS = 3;

const INTERNAL_QUOTE_MARKERS = [
  "ratehawk",
  "rate hawk",
  "little emperors",
  "littleemperors",
  "expedia",
  "prix net",
  "net fournisseur",
  "net ratehawk",
  "commission",
  "marge",
];

export type HotelQuoteRate = AgencyComparedRate & {
  source: string;
  roomName: string;
  board: { code?: string; label: string };
  cancellation: { text: string; refundable: boolean; freeUntil: string | null };
  currency: string;
};

export type HotelQuoteHotel = {
  name: string;
  city: string;
  stars?: number | null;
  providers?: string[];
};

export type HotelQuoteStay = {
  checkIn: string;
  checkOut: string;
  rooms: { adults: number; children?: { age: number }[] }[];
};

export type HotelQuoteOption = {
  key: string;
  hotel: HotelQuoteHotel;
  rate: HotelQuoteRate;
  stay: HotelQuoteStay;
};

export function hotelQuoteNights(checkIn: string, checkOut: string) {
  const start = Date.parse(`${checkIn}T12:00:00Z`);
  const end = Date.parse(`${checkOut}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function hotelQuoteOccupancy(stay: HotelQuoteStay) {
  const rooms = stay.rooms.length || 1;
  const adults = stay.rooms.reduce((sum, room) => sum + (Number(room.adults) || 0), 0);
  const children = stay.rooms.reduce((sum, room) => sum + (room.children?.length || 0), 0);
  const roomLabel = rooms > 1 ? `${rooms} chambres` : "1 chambre";
  const adultLabel = `${adults} adulte${adults > 1 ? "s" : ""}`;
  const childLabel = children ? ` · ${children} enfant${children > 1 ? "s" : ""}` : "";
  return `${roomLabel} · ${adultLabel}${childLabel}`;
}

export function hotelQuoteStarsLabel(hotel: HotelQuoteHotel) {
  const badge = deskStarBadge(hotel.stars, hotel.providers || []);
  if (badge?.kind === "stars") {
    const count = Math.round(Number(hotel.stars) || 0);
    return count > 0 ? `${count} étoile${count > 1 ? "s" : ""}` : badge.label;
  }
  if (badge?.kind === "luxury") return badge.label;
  return "";
}

/** Prix montré au client : le prix comparé de la recherche, jamais le net. */
export function hotelQuoteClientPrice(rate: HotelQuoteRate) {
  return formatComparedNet(rate);
}

export function hotelQuoteClientAmount(rate: HotelQuoteRate) {
  const eur = agencyComparedEurCents(rate);
  if (eur != null) return { amount: eur / 100, currency: "EUR" };
  return { amount: agencyComparedCents(rate) / 100, currency: (rate.currency || "EUR").trim().toUpperCase() || "EUR" };
}

export function hotelQuoteBreakfastLabel(rate: Pick<HotelQuoteRate, "board">) {
  const label = (rate.board.label || "").replace(/\s+/g, " ").trim();
  if (rateHasBreakfast(rate)) {
    if (!label) return "Petit-déjeuner inclus";
    if (/inclus/i.test(label)) return label;
    return `${label} · petit-déjeuner inclus`;
  }
  if (label) return /non inclus/i.test(label) ? label : `${label} · petit-déjeuner non inclus`;
  if ((rate.board.code || "").trim()) return "Petit-déjeuner non inclus";
  return "";
}

function parisCancellationDeadline(freeUntil: string | null | undefined) {
  const raw = (freeUntil || "").trim();
  if (!raw) return "";
  if (raw.length === 10) return `${formatDateFr(raw)} (heure de Paris)`;
  const stamped = formatDateTimeFr(raw);
  return stamped ? `${stamped} (heure de Paris)` : "";
}

export function hotelQuoteCancellationLabel(rate: Pick<HotelQuoteRate, "cancellation">) {
  const text = formatDeskCancellationLabel(rate.cancellation.text, rate.cancellation);
  const deadline = parisCancellationDeadline(rate.cancellation.freeUntil);
  if (deadline && !/heure de Paris/i.test(text)) return `${text} · ${deadline}`;
  return text;
}

export function hotelQuoteSelectionLabel(count: number) {
  const n = Math.max(0, Math.min(MAX_HOTEL_QUOTE_OPTIONS, Math.round(count)));
  return `${n} / ${MAX_HOTEL_QUOTE_OPTIONS} option${MAX_HOTEL_QUOTE_OPTIONS > 1 ? "s" : ""} sélectionnée${n > 1 ? "s" : ""}`;
}

export function hotelQuoteOptionKey(input: {
  hotelId: string;
  source: string;
  providerHotelId: string;
  roomName: string;
  board: string;
  cancellation: string;
  netCents: number;
}) {
  return [
    input.hotelId,
    input.source,
    input.providerHotelId,
    input.roomName,
    input.board,
    input.cancellation,
    String(input.netCents),
  ].join("|");
}

export function hotelQuoteOptionFromDesk(input: {
  hotelId: string;
  hotel: HotelQuoteHotel;
  rate: HotelQuoteRate & { providerHotelId: string };
  stay: HotelQuoteStay;
}): HotelQuoteOption {
  return {
    key: hotelQuoteOptionKey({
      hotelId: input.hotelId,
      source: input.rate.source,
      providerHotelId: input.rate.providerHotelId,
      roomName: input.rate.roomName,
      board: input.rate.board.label,
      cancellation: input.rate.cancellation.text,
      netCents: input.rate.netCents,
    }),
    hotel: input.hotel,
    rate: input.rate,
    stay: input.stay,
  };
}

export function toggleHotelQuoteSelection<T extends { key: string }>(selected: T[], option: T) {
  const exists = selected.some((row) => row.key === option.key);
  if (exists) return selected.filter((row) => row.key !== option.key);
  if (selected.length >= MAX_HOTEL_QUOTE_OPTIONS) return selected;
  return [...selected, option];
}

function optionBlock(option: HotelQuoteOption, index: number, total: number) {
  const nights = hotelQuoteNights(option.stay.checkIn, option.stay.checkOut);
  const stars = hotelQuoteStarsLabel(option.hotel);
  const breakfast = hotelQuoteBreakfastLabel(option.rate);
  const lines = [
    total > 1 ? `Option ${index + 1}` : "",
    [option.hotel.name, stars].filter(Boolean).join(" · "),
    option.hotel.city,
    `Du ${formatDateFr(option.stay.checkIn)} au ${formatDateFr(option.stay.checkOut)}${nights ? ` · ${nights} nuit${nights > 1 ? "s" : ""}` : ""}`,
    hotelQuoteOccupancy(option.stay),
    option.rate.roomName ? `Chambre : ${option.rate.roomName}` : "",
    breakfast ? `Pension : ${breakfast}` : "",
    `Annulation : ${hotelQuoteCancellationLabel(option.rate)}`,
    `Prix : ${hotelQuoteClientPrice(option.rate)}`,
  ];
  return lines.filter(Boolean).join("\n");
}

/** Texte client, prêt à coller. Aucun net, aucune commission, aucun nom de fournisseur. */
export function formatHotelQuoteWhatsApp(options: HotelQuoteOption[]) {
  const kept = options.slice(0, MAX_HOTEL_QUOTE_OPTIONS);
  if (!kept.length) return "";
  const intro =
    kept.length > 1
      ? "Voici les propositions d’hôtel retenues pour votre séjour :"
      : "Voici la proposition d’hôtel pour votre séjour :";
  const body = kept.map((option, index) => optionBlock(option, index, kept.length)).join("\n\n");
  const text = `${intro}\n\n${body}\n\nLes disponibilités et les tarifs restent sujets à confirmation.`;
  return text;
}

export function hotelQuoteLeaksInternal(text: string) {
  const folded = text.toLocaleLowerCase("fr-FR");
  return INTERNAL_QUOTE_MARKERS.some((marker) => folded.includes(marker));
}


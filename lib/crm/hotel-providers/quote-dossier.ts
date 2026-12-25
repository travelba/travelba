import { withCardPriceMode } from "@/lib/crm/card-price";
import { isUuid } from "@/lib/crm/ids";
import { buildHotelCard } from "@/lib/crm/mcp-trip";
import {
  hotelQuoteBreakfastLabel,
  hotelQuoteCancellationLabel,
  hotelQuoteClientAmount,
  hotelQuoteClientPrice,
  type HotelQuoteOption,
} from "./quote-formatter";

export type HotelQuoteAttachInput = {
  dossierId: string;
  options: HotelQuoteOption[];
};

function textField(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function moneyCents(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.round(n) : null;
}

function parseStay(value: unknown): HotelQuoteOption["stay"] | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const checkIn = textField(row.checkIn, 10);
  const checkOut = textField(row.checkOut, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut) || checkOut <= checkIn) return null;
  const rooms = Array.isArray(row.rooms) ? row.rooms : [];
  const parsed = rooms
    .map((room) => {
      if (!room || typeof room !== "object") return null;
      const item = room as Record<string, unknown>;
      const adults = Number(item.adults);
      if (!Number.isFinite(adults) || adults < 1) return null;
      const children = Array.isArray(item.children)
        ? item.children
            .map((child) => {
              const age = child && typeof child === "object" ? Number((child as { age?: unknown }).age) : Number(child);
              return Number.isFinite(age) ? { age } : null;
            })
            .filter((child): child is { age: number } => Boolean(child))
        : [];
      return { adults, children };
    })
    .filter((room): room is { adults: number; children: { age: number }[] } => Boolean(room));
  if (!parsed.length) return null;
  return { checkIn, checkOut, rooms: parsed };
}

function parseRate(value: unknown): HotelQuoteOption["rate"] | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const source = textField(row.source, 40);
  const roomName = textField(row.roomName, 160);
  const netCents = moneyCents(row.netCents);
  const currency = textField(row.currency, 3).toUpperCase() || "EUR";
  if (!source || netCents == null || netCents < 0) return null;
  const boardRow = row.board && typeof row.board === "object" ? (row.board as Record<string, unknown>) : {};
  const cancelRow = row.cancellation && typeof row.cancellation === "object" ? (row.cancellation as Record<string, unknown>) : {};
  return {
    source,
    roomName,
    netCents,
    currency,
    eurCents: moneyCents(row.eurCents),
    board: { code: textField(boardRow.code, 8) || undefined, label: textField(boardRow.label, 80) },
    cancellation: {
      text: textField(cancelRow.text, 400),
      refundable: cancelRow.refundable === true,
      freeUntil: textField(cancelRow.freeUntil, 40) || null,
    },
  };
}

function parseHotel(value: unknown): HotelQuoteOption["hotel"] | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const name = textField(row.name, 160);
  if (!name) return null;
  const stars = row.stars == null || row.stars === "" ? null : Number(row.stars);
  return {
    name,
    city: textField(row.city, 80),
    stars: stars != null && Number.isFinite(stars) ? stars : null,
    providers: Array.isArray(row.providers) ? row.providers.map((item) => textField(item, 40)).filter(Boolean) : [],
  };
}

export function parseHotelQuoteOption(value: unknown): HotelQuoteOption | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const hotel = parseHotel(row.hotel);
  const rate = parseRate(row.rate);
  const stay = parseStay(row.stay);
  if (!hotel || !rate || !stay) return null;
  return { key: textField(row.key, 240) || hotel.name, hotel, rate, stay };
}

export function parseHotelQuoteAttach(value: unknown): { ok: true; input: HotelQuoteAttachInput } | { ok: false; message: string } {
  if (!value || typeof value !== "object") return { ok: false, message: "Demande illisible." };
  const row = value as Record<string, unknown>;
  const dossierId = textField(row.dossier_id ?? row.dossierId, 80);
  if (!isUuid(dossierId)) return { ok: false, message: "Choisissez un dossier." };
  const raw = Array.isArray(row.options) ? row.options : row.option ? [row.option] : [];
  const options = raw.map(parseHotelQuoteOption).filter((option): option is HotelQuoteOption => Boolean(option));
  if (!options.length) return { ok: false, message: "Choisissez au moins un tarif." };
  if (options.length > 3) return { ok: false, message: "Trois options au plus." };
  return { ok: true, input: { dossierId, options } };
}

/**
 * Carte hôtel de proposition : cachée, sans prix de vente, sans fournisseur.
 * Le prix proposé reste dans la note. Aucune réservation, aucun paiement.
 */
export function hotelQuoteProposalCard(option: HotelQuoteOption) {
  const priced = hotelQuoteClientAmount(option.rate);
  const breakfast = hotelQuoteBreakfastLabel(option.rate);
  const cancellation = hotelQuoteCancellationLabel(option.rate);
  const body = buildHotelCard({
    nom: option.hotel.name,
    ville: option.hotel.city || null,
    pays: null,
    arrivee: option.stay.checkIn,
    depart: option.stay.checkOut,
    chambre: option.rate.roomName || null,
    pension: breakfast || option.rate.board.label || null,
    inclus: [],
    confirmation: null,
    fournisseur: null,
    annulation: cancellation || null,
    price: {
      amount: null,
      ticketCount: null,
      documentAmount: null,
      documentCurrency: null,
      devise: priced.currency,
      amountIsTotal: false,
    },
    guests: [],
  });
  const net = option.rate.netCents / 100;
  const details = withCardPriceMode(
    {
      ...(body.details || {}),
      client_hidden: true,
      proposal: true,
      quoted_price: hotelQuoteClientPrice(option.rate),
      supplier_net: net,
      supplier_currency: option.rate.currency || "EUR",
      ...(option.rate.eurCents != null ? { supplier_net_eur: option.rate.eurCents / 100 } : option.rate.currency === "EUR" ? { supplier_net_eur: net } : {}),
    },
    "sans"
  );
  return {
    ...body,
    amount: null,
    supplier: null,
    visible_to_client: false,
    details,
  };
}

export function hotelQuoteAttachPreview(option: HotelQuoteOption, dossier: { reference: string; title: string | null }) {
  return {
    dossier: dossier.reference,
    titre: dossier.title,
    hotel: option.hotel.name,
    ville: option.hotel.city,
    arrivee: option.stay.checkIn,
    depart: option.stay.checkOut,
    chambre: option.rate.roomName,
    pension: hotelQuoteBreakfastLabel(option.rate),
    annulation: hotelQuoteCancellationLabel(option.rate),
    prix_propose: hotelQuoteClientPrice(option.rate),
    visible_to_client: false,
    reservation: false,
    paiement: false,
  };
}

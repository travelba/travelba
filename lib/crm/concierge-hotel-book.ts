/**
 * Réservation d’hôtel par le Concierge : même règles que l’espace client.
 * Le récapitulatif précède toujours le règlement. Rien n’est réservé sur une cotation.
 */

import { foldHotelLabel } from "./hotel-catalog";
import { hotelBookingEnabled, hotelLeApiBooking, type HotelAccessCustomer } from "./hotel-access";
import { offeredPayMethods, type PayMethod } from "./hotel-journey";
import { looksLikePan } from "./pan";
import {
  catalogMoney,
  displayRoomLabel,
  hotelConditionsCopy,
  stayDatesLabel,
  uniqueHotelCategories,
  type HotelStayOption,
} from "./concierge-hotel-search";
import { asksHotelRoomChoice, matchHotelRoomChoice } from "./concierge-hotel-carousel";

export const HOTEL_BOOK_WINDOW_MS = 15 * 60 * 1000;

export const HOTEL_PAY_QUESTION =
  "Souhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?";

export type HotelBookAccess = HotelAccessCustomer;

export type HotelBookPending = {
  hotelName: string;
  city: string;
  roomLabel: string;
  checkIn: string;
  checkOut: string;
  total: number;
  currency: string;
  benefits: string[];
  cancellation: string;
  askedAt: string;
  awaitingPay: boolean;
};

export type HotelBookPlan =
  | { kind: "pass" }
  | {
      kind: "recap";
      reply: string;
      pending: HotelBookPending;
      chosen: HotelStayOption;
    }
  | { kind: "ask-pay"; reply: string; pending: HotelBookPending }
  | { kind: "execute"; pay: PayMethod; pending: HotelBookPending }
  | { kind: "handoff"; reply: string }
  | { kind: "refuse-card"; reply: string }
  | { kind: "need-room"; reply: string };

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function hotelBookEligible(customer: HotelBookAccess | null | undefined) {
  return hotelLeApiBooking(customer);
}

export function hotelSpaceOpen(customer: HotelBookAccess | null | undefined) {
  return hotelBookingEnabled(customer);
}

export function asksHotelBook(message: string) {
  const text = fold(message);
  if (!text) return false;
  if (/\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) || /\bc est quelle chambre\b/.test(text)) {
    return false;
  }
  if (/\b(quel tarif|quels tarifs|disponib|combien|tarif pour)\b/.test(text) && !/\b(reserv|prend|prends|choisis)\b/.test(text)) {
    return false;
  }
  if (/\b(je choisis|choisir cette chambre|choose this room)\b/.test(text)) return true;
  if (/\b(reserv\w*|book)\b/.test(text) && /\b(chambre|suite|superieure|classique|deluxe|hotel)\b/.test(text)) return true;
  if (/\b(prends[- ]moi|prend[- ]moi|je prends|je prend|prenez)\b/.test(text)) return true;
  if (/\b(la|le|l)\s*[1-4]\b/.test(text) && /\b(reserv|prend|choisi)\b/.test(text)) return true;
  if (asksHotelRoomChoice(message)) return true;
  if (/\b(celle ci|celle la|je retiens)\b/.test(text)) return true;
  return false;
}

export function lastOutboundAskedHotelPay(history: { direction: string; body: string }[] | null | undefined) {
  for (let i = (history || []).length - 1; i >= 0; i -= 1) {
    const row = history?.[i];
    if (row?.direction !== "outbound") continue;
    return /par l['’]agence sur votre compte|carte bancaire \(CB\)|r[ée]gler cette r[ée]servation/i.test(row.body || "");
  }
  return false;
}

export function hotelFromHistory(
  history: { direction: string; body: string }[] | null | undefined,
  hotels: HotelStayOption[]
) {
  const rows = history || [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    if (!/par l['’]agence sur votre compte|carte bancaire \(CB\)|r[ée]gler cette r[ée]servation/i.test(row.body || "")) continue;
    const recap = (row.body || "").replace(/Pour la nuit déjà réservée[\s\S]*?(?=\n|$)/gi, "");
    const hit = matchQuotedHotelRoom(recap, hotels) || matchHotelRoom(recap, hotels);
    if (hit) return hit;
  }
  return null;
}

export function parseHotelPayChoice(message: string): PayMethod | "both" | null {
  const text = fold(message);
  if (!text) return null;
  const agency = /\b(compte agence|sur mon compte|par l agence|par lagence|l agence|agence|factur\w*|sur le compte)\b/.test(
    text
  );
  const card = /\b(carte bancaire|\bcb\b|par carte|ma carte|la carte)\b/.test(text);
  if (agency && card) return "both";
  if (agency) return "agency";
  if (card) return "card";
  return null;
}

export function hotelBookIdempotencyKey(input: {
  customerId: string;
  hotelName: string;
  roomLabel: string;
  checkIn: string;
  checkOut: string;
  nowMs?: number;
}) {
  const window = Math.floor((input.nowMs ?? Date.now()) / HOTEL_BOOK_WINDOW_MS);
  const hotel = foldHotelLabel(input.hotelName).replace(/\s+/g, "-");
  const room = foldHotelLabel(input.roomLabel).replace(/\s+/g, "-");
  return `concierge-hotel:${input.customerId}:${hotel}:${room}:${input.checkIn}:${input.checkOut}:${window}`;
}

export function pendingFromOption(
  hotel: HotelStayOption,
  stay: { checkIn: string; checkOut: string },
  now: Date
): HotelBookPending {
  return {
    hotelName: hotel.hotelName,
    city: hotel.city,
    roomLabel: hotel.roomLabel || hotel.hotelName,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    total: hotel.total,
    currency: hotel.currency,
    benefits: hotel.benefits.slice(0, 8),
    cancellation: hotel.cancellation,
    askedAt: now.toISOString(),
    awaitingPay: true,
  };
}

export function pendingStillOpen(pending: HotelBookPending | null | undefined, now: Date) {
  if (!pending?.awaitingPay) return false;
  const asked = Date.parse(pending.askedAt);
  if (!Number.isFinite(asked)) return false;
  return now.getTime() - asked <= HOTEL_BOOK_WINDOW_MS;
}

export function isHotelDemonstrative(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  const core = text
    .replace(/\b(svp|s il vous plait|merci|ok|oui|d accord|dac|alors)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!core) return false;
  if (/^(je (la |le )?prends|je prend|je la prends|je le prends)$/.test(core)) return true;
  return /^(je (la |le )?prends |je prend |ok pour |pour )?(celle|celui)( ci| la)?$/.test(core);
}

export function matchQuotedHotelRoom(quoted: string, hotels: HotelStayOption[]): HotelStayOption | null {
  const list = uniqueHotelCategories(hotels);
  if (!list.length || !(quoted || "").trim()) return null;
  const text = fold(quoted).replace(/\be+classique\b/g, "classique");
  const numbered = text.match(/(?:^|\s|\*)([1-4])\s*[.)]/);
  if (numbered) {
    const picked = list[Number(numbered[1]) - 1];
    if (picked) return picked;
  }
  const byName = matchHotelRoom(quoted, hotels);
  if (byName) return byName;
  const prices = [...text.matchAll(/(\d[\d\s]{0,6})\s*(?:€|eur)\b/g)]
    .map((row) => Number(String(row[1] || "").replace(/\s/g, "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  if (!prices.length) return null;
  const hits = list.filter((hotel) => prices.includes(Math.round(hotel.total)));
  return hits.length === 1 ? hits[0] || null : null;
}

export function matchHotelRoom(message: string, hotels: HotelStayOption[]): HotelStayOption | null {
  const list = uniqueHotelCategories(hotels);
  if (!list.length) return null;
  const text = fold(message).replace(/\be+classique\b/g, "classique");
  const numbered = text.match(/\b(?:la |l |option |le |numero |n°\s*)?([1-4])\b/);
  if (numbered) {
    const picked = list[Number(numbered[1]) - 1];
    if (picked) return picked;
  }
  const hits = list.filter((hotel) => {
    const room = fold(hotel.roomLabel || "");
    const name = fold(hotel.hotelName);
    if (room && room.length >= 4 && text.includes(room)) return true;
    const tokens = room.split(" ").filter((word) => word.length >= 5 && !/^(chambre|suite|room|deluxe)$/.test(word));
    if (tokens.length && tokens.every((word) => text.includes(word))) return true;
    if (/\bsuperieure\b/.test(room) && /\bsuperieure\b/.test(text)) return true;
    if (/\bclassique\b/.test(room) && /\bclassique\b/.test(text)) return true;
    if (name && text.includes(name) && list.length === 1) return true;
    return false;
  });
  if (hits.length === 1) return hits[0] || null;
  if (hits.length > 1) {
    hits.sort((a, b) => fold(b.roomLabel || "").length - fold(a.roomLabel || "").length);
    const best = hits[0];
    const second = hits[1];
    if (best && second && fold(best.roomLabel || "").length > fold(second.roomLabel || "").length) return best;
    return null;
  }
  if (list.length === 1 && asksHotelBook(message)) return list[0] || null;
  return matchHotelRoomChoice(message, list);
}

function money(amount: number, currency: string) {
  return catalogMoney(amount, currency);
}

export function hotelBookPayQuestion(methods: PayMethod[]) {
  const agency = methods.includes("agency");
  const card = methods.includes("card");
  if (agency && card) return HOTEL_PAY_QUESTION;
  if (agency) return "Souhaitez-vous régler cette réservation par l’agence sur votre compte ?";
  if (card) return "Souhaitez-vous régler cette réservation par carte bancaire (CB) ?";
  return "Je transmets cette demande à l’équipe Travel BA.";
}

export function hotelBookRecap(input: {
  hotel: Pick<HotelStayOption, "hotelName" | "city" | "roomLabel" | "total" | "currency" | "benefits" | "cancellation">;
  checkIn: string;
  checkOut: string;
  methods: PayMethod[];
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const room = displayRoomLabel(input.hotel.roomLabel || input.hotel.hotelName);
  const dates = stayDatesLabel(input.checkIn, input.checkOut, "fr");
  const privileges = input.hotel.benefits.filter(Boolean);
  const conditions = hotelConditionsCopy(input.hotel.cancellation, "fr");
  const bookedRoom = displayRoomLabel(input.bookedRoom || "");
  const bookedWhen = (input.bookedWhen || "").replace(/\s+/g, " ").trim();
  const lines = [
    `*${input.hotel.hotelName}*${input.hotel.city ? ` — ${input.hotel.city}` : ""}`,
    room,
    dates,
    money(input.hotel.total, input.hotel.currency),
  ];
  if (bookedRoom) {
    lines.push(
      bookedWhen
        ? `Pour la nuit déjà réservée ${bookedWhen}, vous avez une ${bookedRoom}.`
        : `La nuit déjà réservée est une ${bookedRoom}.`
    );
  }
  if (privileges.length) lines.push(`Inclus avec Travel BA : ${privileges.join(", ")}.`);
  if (conditions) lines.push(conditions);
  lines.push("", hotelBookPayQuestion(input.methods));
  return lines.join("\n");
}

export function hotelBookHandoffCopy(reason: "access" | "agency" | "guest") {
  if (reason === "guest") {
    return "Il me faut le prénom et le nom du voyageur pour finaliser. Je transmets à l’équipe Travel BA.";
  }
  if (reason === "agency") {
    return "Ce tarif se règle autrement. Je transmets à l’équipe Travel BA.";
  }
  return "La réservation d’hôtels en autonomie n’est pas ouverte sur votre compte. Je transmets à l’équipe Travel BA.";
}

export function hotelBookCardLinkCopy(url: string | null) {
  const lead =
    "Pour régler par carte bancaire, ouvrez ce lien sécurisé. Aucun numéro de carte n’est demandé dans cet échange.";
  if (url?.startsWith("https://")) return `${lead}\n${url}`;
  return "Pour régler par carte bancaire, ouvrez votre espace Travel BA, rubrique Hôtels. Aucun numéro de carte n’est demandé dans cet échange.";
}

export function hotelBookConfirmCopy(input: {
  hotelName: string;
  room: string;
  dates: string;
  amount: string;
  confirmation: string | null;
}) {
  const lines = [
    "Votre réservation est confirmée.",
    `*${input.hotelName}*`,
    input.room,
    input.dates,
    input.amount,
  ];
  if (input.confirmation) lines.push(`Confirmation ${input.confirmation}.`);
  return lines.filter(Boolean).join("\n");
}

export function hotelBookErrorCopy(message: string) {
  const raw = (message || "").replace(/\s+/g, " ").trim();
  const clean = raw
    .replace(/little emperors|myler|expedia|ratehawk|fournisseur|grossiste|\bapi\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/expir/i.test(raw) || /plus disponible/i.test(raw) || /n’est plus disponible/i.test(raw)) {
    return "Ce tarif n’est plus disponible. Je peux relancer la recherche, ou l’équipe Travel BA peut prendre le relais.";
  }
  if (/prix|tarif/i.test(raw) && /chang/i.test(raw)) {
    return "Le tarif a changé. Je peux relancer la recherche, ou l’équipe Travel BA peut prendre le relais.";
  }
  if (!clean || /little emperors|myler|expedia|ratehawk/i.test(raw)) {
    return "La réservation n’a pas abouti. Je peux relancer la recherche, ou l’équipe Travel BA peut prendre le relais.";
  }
  return `${clean} Je peux relancer la recherche, ou l’équipe Travel BA peut prendre le relais.`;
}

export function offeredHotelPays(input: { api: boolean; currency: string }) {
  return offeredPayMethods(input);
}

export const HOTEL_NEED_ROOM =
  "Quelle catégorie parmi les options proposées souhaitez-vous retenir ?";

export function planHotelBookTurn(input: {
  message: string;
  hotels: HotelStayOption[];
  chosen?: HotelStayOption | null;
  pending?: HotelBookPending | null;
  checkIn: string;
  checkOut: string;
  access: HotelBookAccess | null | undefined;
  now: Date;
  bookedRoom?: string;
  bookedWhen?: string;
  quoted?: string | null;
  history?: { direction: string; body: string }[];
}): HotelBookPlan {
  if (looksLikePan(input.message)) {
    return {
      kind: "refuse-card",
      reply: "Aucun numéro de carte n’est demandé dans cet échange. Le règlement par carte se fait sur le lien sécurisé.",
    };
  }

  const quotedHotel = input.quoted ? matchQuotedHotelRoom(input.quoted, input.hotels) : null;
  const demonstrative = isHotelDemonstrative(input.message);
  if (quotedHotel && demonstrative && input.checkIn && input.checkOut && hotelBookEligible(input.access)) {
    const methods = offeredHotelPays({ api: true, currency: quotedHotel.currency });
    if (!methods.length) return { kind: "handoff", reply: hotelBookHandoffCopy("agency") };
    return recapPlan(quotedHotel, input, methods);
  }

  const recovered =
    hotelFromHistory(input.history, input.hotels) ||
    input.chosen ||
    matchHotelRoom(input.message, input.hotels) ||
    null;
  let pendingOpen = pendingStillOpen(input.pending, input.now) ? input.pending : null;
  if (!pendingOpen && lastOutboundAskedHotelPay(input.history) && parseHotelPayChoice(input.message) && recovered && input.checkIn && input.checkOut) {
    pendingOpen = pendingFromOption(recovered, { checkIn: input.checkIn, checkOut: input.checkOut }, input.now);
  }
  if (pendingOpen) {
    const pay = parseHotelPayChoice(input.message);
    const methods = offeredHotelPays({ api: true, currency: pendingOpen.currency });
    if (pay === "both" || (pay && !methods.includes(pay))) {
      return { kind: "ask-pay", reply: hotelBookPayQuestion(methods), pending: pendingOpen };
    }
    if (pay === "agency" || pay === "card") {
      if (!hotelBookEligible(input.access)) {
        return { kind: "handoff", reply: hotelBookHandoffCopy("access") };
      }
      return { kind: "execute", pay, pending: pendingOpen };
    }
    if (asksHotelBook(input.message) || matchHotelRoom(input.message, input.hotels)) {
      const hotel =
        matchHotelRoom(input.message, input.hotels) ||
        input.hotels.find((row) => (row.roomLabel || row.hotelName) === pendingOpen.roomLabel) ||
        input.chosen ||
        null;
      if (hotel && input.checkIn && input.checkOut) {
        return recapPlan(hotel, input, methods);
      }
    }
    return { kind: "ask-pay", reply: hotelBookPayQuestion(methods), pending: pendingOpen };
  }

  const choosing = asksHotelBook(input.message) || Boolean(demonstrative && quotedHotel);
  const numberedPick = input.hotels.length > 0 && /^(la |l'|option )?[1-4]\.?$/i.test(input.message.trim());
  if (demonstrative && !quotedHotel && uniqueHotelCategories(input.hotels).length > 1) {
    return { kind: "need-room", reply: HOTEL_NEED_ROOM };
  }
  if (!choosing && !numberedPick) return { kind: "pass" };

  if (!hotelBookEligible(input.access)) {
    if (choosing && input.hotels.length) return { kind: "handoff", reply: hotelBookHandoffCopy("access") };
    return { kind: "pass" };
  }

  const hotel =
    quotedHotel ||
    matchHotelRoom(input.message, input.hotels) ||
    (numberedPick || demonstrative ? null : input.chosen) ||
    null;
  if (!hotel) {
    if (input.hotels.length) {
      return { kind: "need-room", reply: HOTEL_NEED_ROOM };
    }
    return { kind: "pass" };
  }
  if (!input.checkIn || !input.checkOut) return { kind: "pass" };
  const methods = offeredHotelPays({ api: true, currency: hotel.currency });
  if (!methods.length) return { kind: "handoff", reply: hotelBookHandoffCopy("agency") };
  return recapPlan(hotel, input, methods);
}

function recapPlan(
  hotel: HotelStayOption,
  input: { checkIn: string; checkOut: string; now: Date; bookedRoom?: string; bookedWhen?: string },
  methods: PayMethod[]
): HotelBookPlan {
  const pending = pendingFromOption(hotel, { checkIn: input.checkIn, checkOut: input.checkOut }, input.now);
  return {
    kind: "recap",
    reply: hotelBookRecap({
      hotel,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      methods,
      bookedRoom: input.bookedRoom,
      bookedWhen: input.bookedWhen,
    }),
    pending,
    chosen: hotel,
  };
}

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
  hotelBenefitsBlock,
  hotelConditionsCopy,
  hotelOfferForBookedCategory,
  sameHotelRoomCategory,
  stayDatesLabel,
  stayDatesSpoken,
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
  quotedTotal?: number;
  payChosen?: PayMethod | null;
  awaitingPriceConfirm?: boolean;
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
  | { kind: "price-changed"; reply: string; pending: HotelBookPending }
  | { kind: "execute"; pay: PayMethod; pending: HotelBookPending }
  | { kind: "handoff"; reply: string }
  | { kind: "refuse-card"; reply: string }
  | { kind: "need-room"; reply: string }
  | { kind: "price-declined"; reply: string };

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

const HOTEL_PAY_ASK =
  /souhaitez-vous r[ée]gler cette r[ée]servation|confirmez-vous ce nouveau tarif|carte bancaire \(CB\)/i;
const HOTEL_BOOKED = /votre r[ée]servation est confirm[ée]e/i;

export function asksHotelBookFollowup(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  if (/\b(table|restaurant|vol|avion|taxi|transfert|voiture|train)\b/.test(text)) return false;
  if (/\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) || /\bc est quelle chambre\b/.test(text)) {
    return false;
  }
  if (/\b(tu peux|peux tu|pouvez vous|vous pouvez|tu pourrais|pourriez vous)\b.{0,28}\breserv/.test(text)) return true;
  if (/\b(tu confirmes|vous confirmez|confirme[sz]?)\b.{0,28}\breserv/.test(text)) return true;
  if (/^(go\s+)?(reserv(e|er|ez)?|book)(\s+(la|le|moi|cette chambre|la chambre))?$/.test(text)) return true;
  return false;
}

/** Relance courte après un récapitulatif hôtel : « Tu peux ? », « Vas-y ». */
export function isHotelBookNudge(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  if (/\b(table|restaurant|vol|avion|taxi|transfert|voiture|train)\b/.test(text)) return false;
  return /^(tu peux|peux tu|pouvez vous|vous pouvez|tu pourrais|pourriez vous|vas y|allez y|go)$/.test(text);
}

export function hotelBookResumeAsk(message: string) {
  return asksHotelBookFollowup(message) || isHotelBookNudge(message);
}

export function isHotelPriceConfirm(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if ((message || "").trim() === "hotel:price:confirm") return true;
  return /^(oui|ok|d accord|dac|je confirme|confirme|c est bon|vas y|go|oui confirme)$/.test(text);
}

export function isHotelPriceDecline(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if ((message || "").trim() === "hotel:price:other") return true;
  return /^(autre choix|annuler|non|non merci|pas maintenant)$/.test(text);
}

export function isHotelOtherDateAsk(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if ((message || "").trim() === "hotel:night:other") return true;
  return /^(autre date|une autre date)$/.test(text);
}

export function asksHotelNightBooking(message: string) {
  if (asksHotelBook(message) || asksHotelBookFollowup(message) || isHotelBookNudge(message)) return true;
  const text = fold(message);
  if (/\bnuit du\b/.test(text) && /\b(souhaite|voudrais|rajouter|ajouter|reserver|reserve)\b/.test(text)) return true;
  return /\b(rajouter|ajouter|reserver|reserve)\b/.test(text) && /\b(nuit|nuits|reservation)\b/.test(text);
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
  if (asksHotelBookFollowup(message)) return true;
  if (/\b(je choisis|choisir cette chambre|choose this room)\b/.test(text)) return true;
  if (/\b(reserv\w*|book)\b/.test(text) && /\b(chambre|suite|superieure|classique|deluxe|hotel)\b/.test(text)) return true;
  if (/\b(prends[- ]moi|prend[- ]moi|je prends|je prend|prenez)\b/.test(text)) return true;
  if (/\b(la|le|l)\s*[1-4]\b/.test(text) && /\b(reserv|prend|choisi)\b/.test(text)) return true;
  if (asksHotelRoomChoice(message)) return true;
  if (/\b(celle ci|celle la|je retiens)\b/.test(text)) return true;
  if (asksSameBookedCategory(message)) return true;
  return false;
}

/** « la même », « prend la même », « même catégorie », « identique à ma réservation ». */
export function asksSameBookedCategory(message: string) {
  const text = fold(message)
    .replace(/[-–—?!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  if (/\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) || /\bc est quelle chambre\b/.test(text)) {
    return false;
  }
  if (/\bmeme categorie\b/.test(text)) return true;
  if (/\bidentique a (ma |la |cette )?reservation\b/.test(text)) return true;
  if (/\bla meme\b/.test(text) && /\b(categorie|chambre|reservation|deja faite|deja reservee?)\b/.test(text)) {
    return true;
  }
  if (/\b(prend[s]?|prenez|je prends|je prend)\b/.test(text) && /\bla meme\b/.test(text)) return true;
  if (/^(ok |oui )?(donc )?(la meme|prend[s]? la meme|prenez la meme)$/.test(text)) return true;
  return false;
}

export function bookedRoomFromHistory(history: { direction: string; body: string }[] | null | undefined) {
  const rows = history || [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    const body = row.body || "";
    const hit =
      body.match(/vous avez une ([A-Za-zÀ-ÿŒœ'’ \-]+?)(?:\.|$)/i) ||
      body.match(/vous avez la ([A-Za-zÀ-ÿŒœ'’ \-]+?)(?:\.|$)/i) ||
      body.match(/you have a ([A-Za-z' \-]+?)(?:\.|$)/i);
    const room = (hit?.[1] || "").replace(/\s+/g, " ").trim();
    if (room.length >= 4) return room;
  }
  return "";
}

function hotelOptionLine(hotel: HotelStayOption) {
  const title = displayRoomLabel(hotel.roomLabel || hotel.hotelName);
  const area = (hotel.roomArea || "").replace(/\s+/g, " ").trim().replace(/m2/gi, "m²");
  const named = area && !title.includes(area) ? `${title} (${area})` : title;
  return `*${named} à ${catalogMoney(hotel.total, hotel.currency)}*`;
}

export function hotelSameCategoryUnavailableCopy(input: {
  bookedRoom: string;
  checkIn: string;
  checkOut: string;
  hotels: HotelStayOption[];
}) {
  const room = displayRoomLabel(input.bookedRoom);
  const when =
    input.checkIn && input.checkOut ? stayDatesSpoken(input.checkIn, input.checkOut, "fr") : "";
  const options = uniqueHotelCategories(input.hotels);
  const first = options[0];
  const lines = [
    `La ${room} n’est malheureusement plus disponible${when ? ` pour la nuit ${when}` : ""}.`,
    "Voici les catégories disponibles :",
    ...options.map((hotel) => hotelOptionLine(hotel)),
  ];
  if (first) {
    lines.push(`Souhaitez-vous retenir la ${displayRoomLabel(first.roomLabel || first.hotelName)} ?`);
  }
  return lines.join("\n");
}

function recapMatchesStay(recap: string, checkIn?: string, checkOut?: string) {
  if (!checkIn || !checkOut) return true;
  const label = stayDatesLabel(checkIn, checkOut, "fr");
  const spoken = stayDatesSpoken(checkIn, checkOut, "fr");
  return recap.includes(label) || recap.includes(spoken) || (recap.includes(checkIn) && recap.includes(checkOut));
}

export function lastHotelPayRecap(
  history: { direction: string; body: string }[] | null | undefined,
  stay?: { checkIn?: string; checkOut?: string }
) {
  const rows = history || [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    if (HOTEL_BOOKED.test(row.body || "")) return null;
    if (HOTEL_PAY_ASK.test(row.body || "") && /\*[^*]+\*/.test(row.body || "")) {
      const body = row.body || "";
      if (!recapMatchesStay(body, stay?.checkIn, stay?.checkOut)) return null;
      return body;
    }
  }
  return null;
}

export function lastOutboundAskedHotelPay(history: { direction: string; body: string }[] | null | undefined) {
  return Boolean(lastHotelPayRecap(history));
}

export function hotelPayFromHistory(
  history: { direction: string; body: string }[] | null | undefined,
  stay?: { checkIn?: string; checkOut?: string }
): PayMethod | null {
  const rows = history || [];
  let recapAt = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    if (HOTEL_BOOKED.test(row.body || "")) return null;
    if (HOTEL_PAY_ASK.test(row.body || "") && /\*[^*]+\*/.test(row.body || "")) {
      if (!recapMatchesStay(row.body || "", stay?.checkIn, stay?.checkOut)) return null;
      recapAt = i;
      break;
    }
  }
  if (recapAt < 0) return null;
  for (let i = recapAt + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row?.direction !== "inbound") continue;
    const pay = parseHotelPayChoice(row.body || "");
    if (pay === "agency" || pay === "card") return pay;
  }
  return null;
}

export function quotedHotelTotalFromHistory(
  history: { direction: string; body: string }[] | null | undefined,
  stay?: { checkIn?: string; checkOut?: string }
) {
  const recap = lastHotelPayRecap(history, stay);
  if (!recap) return null;
  const prices = recap
    .split(/\n/)
    .flatMap((line) => [...line.matchAll(/(\d[\d ]{0,6})\s*(?:€|EUR)/gi)])
    .map((row) => Number(String(row[1] || "").replace(/\s/g, "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  return prices.length ? prices[prices.length - 1] || null : null;
}

export function hotelNameFromHistory(history: { direction: string; body: string }[] | null | undefined) {
  const recap = lastHotelPayRecap(history) || "";
  const starred = recap.match(/\*([^*]+)\*/);
  if (starred?.[1]) return starred[1].split("—")[0]?.trim() || starred[1].trim();
  return "";
}

export function matchHotelRoomFromRecap(quoted: string, hotels: HotelStayOption[]): HotelStayOption | null {
  const list = uniqueHotelCategories(hotels);
  if (!list.length || !(quoted || "").trim()) return null;
  const text = fold(quoted).replace(/\be+classique\b/g, "classique");
  const hits = list.filter((hotel) => {
    const room = fold(hotel.roomLabel || "");
    return Boolean(room && room.length >= 4 && text.includes(room));
  });
  if (hits.length === 1) return hits[0] || null;
  if (hits.length > 1) {
    hits.sort((a, b) => fold(b.roomLabel || "").length - fold(a.roomLabel || "").length);
    const best = hits[0];
    const second = hits[1];
    if (best && second && fold(best.roomLabel || "").length > fold(second.roomLabel || "").length) return best;
  }
  const prices = [...text.matchAll(/(\d[\d\s]{0,6})\s*(?:€|eur)\b/g)]
    .map((row) => Number(String(row[1] || "").replace(/\s/g, "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  if (!prices.length) return hits[0] || null;
  const byPrice = list.filter((hotel) => prices.includes(Math.round(hotel.total)));
  return byPrice.length === 1 ? byPrice[0] || null : hits[0] || null;
}

export function hotelFromHistory(
  history: { direction: string; body: string }[] | null | undefined,
  hotels: HotelStayOption[],
  stay?: { checkIn?: string; checkOut?: string }
) {
  const recapRaw = lastHotelPayRecap(history, stay);
  if (!recapRaw) return null;
  const recap = recapRaw.replace(/Pour la nuit déjà réservée[\s\S]*?(?=\n|$)/gi, "");
  return matchHotelRoomFromRecap(recap, hotels) || matchQuotedHotelRoom(recap, hotels) || matchHotelRoom(recap, hotels);
}

export function parseHotelPayChoice(message: string): PayMethod | "both" | null {
  const raw = (message || "").trim();
  if (raw === "hotel:pay:agency") return "agency";
  if (raw === "hotel:pay:card") return "card";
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
  return /^(je (la |le )?prends |je prend |prend[s]? |prenez |ok pour |pour )?(celle|celui)( ci| la)?$/.test(core);
}

export function lastOutboundHotelBody(history: { direction: string; body: string }[] | null | undefined) {
  const rows = history || [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    return (row.body || "").replace(/\nLe Concierge - Travel BA\s*$/i, "").trim();
  }
  return "";
}

function hotelRoomMentioned(text: string, hotel: HotelStayOption) {
  const folded = fold(text);
  const label = fold(displayRoomLabel(hotel.roomLabel || hotel.hotelName));
  if (label.length >= 4 && folded.includes(label)) return true;
  const raw = fold(hotel.roomLabel || "");
  return Boolean(raw.length >= 4 && folded.includes(raw));
}

function hotelRoomDeclaredUnavailable(text: string, hotel: HotelStayOption) {
  const sentences = (text || "").split(/(?<=[.!?])\s+|\n+/);
  return sentences.some((sentence) => {
    if (!hotelRoomMentioned(sentence, hotel)) return false;
    return /\b(pas disponible|plus disponible|indisponible|n est toutefois plus disponible)\b/.test(fold(sentence));
  });
}

/** Dernière proposition : une seule catégorie disponible, hors celle déclarée indisponible. */
export function uniqueHotelRoomFromLastOutbound(
  history: { direction: string; body: string }[] | null | undefined,
  hotels: HotelStayOption[]
) {
  const body = lastOutboundHotelBody(history);
  const list = uniqueHotelCategories(hotels);
  if (!body || !list.length) return null;
  if (/^\*\d+\.\s/.test(body.trim())) return null;
  const mentioned = list.filter((hotel) => hotelRoomMentioned(body, hotel));
  const available = mentioned.filter((hotel) => !hotelRoomDeclaredUnavailable(body, hotel));
  if (available.length === 1) return available[0] || null;
  const proposed = body.match(
    /(?:premi[eè]re cat[ée]gorie disponible est la|souhaitez-vous retenir la|je vous propose la)\s+([A-Za-zÀ-ÿŒœ'’ \-]+?)(?:\s+à|\s+\(|[.?]|$)/i
  );
  const named = (proposed?.[1] || "").replace(/\s+/g, " ").trim();
  if (!named) return null;
  const hits = list.filter((hotel) => sameHotelRoomCategory(named, hotel.roomLabel || hotel.hotelName));
  return hits.length === 1 ? hits[0] || null : null;
}

function uniqueHotelRoomFromBody(body: string, hotels: HotelStayOption[]) {
  return uniqueHotelRoomFromLastOutbound([{ direction: "outbound", body }], hotels);
}

/** Catégorie encore en discussion : dernier message utile, en sautant la question générique. */
export function hotelRoomInDiscussion(
  history: { direction: string; body: string }[] | null | undefined,
  hotels: HotelStayOption[]
) {
  const rows = history || [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.direction !== "outbound") continue;
    const body = (row.body || "").replace(/\nLe Concierge - Travel BA\s*$/i, "").trim();
    if (!body) continue;
    if (/quelle catégorie parmi les options proposées/i.test(body) && !/première catégorie disponible|souhaitez-vous retenir la/i.test(body)) {
      continue;
    }
    if (/^\*\d+\.\s/.test(body.trim())) continue;
    const unique = uniqueHotelRoomFromBody(body, hotels);
    if (unique) return unique;
    if (uniqueHotelCategories(hotels).filter((hotel) => hotelRoomMentioned(body, hotel)).length > 1) return null;
  }
  return null;
}

export function asksHotelFrustration(message: string) {
  const text = fold(message);
  if (!text) return false;
  return /\b(tu comprends rien|tu comprends pas|vous comprenez rien|vous ne comprenez (rien|pas)|je comprends (rien|pas)|n importe quoi|tu te trompes|vous vous trompez)\b/.test(
    text
  );
}

export function hotelBookRepairCopy(input: {
  hotels: HotelStayOption[];
  history?: { direction: string; body: string }[];
  pending?: HotelBookPending | null;
  chosen?: HotelStayOption | null;
  checkIn: string;
  checkOut: string;
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const pendingRoom =
    input.pending?.roomLabel
      ? uniqueHotelCategories(input.hotels).find((hotel) =>
          sameHotelRoomCategory(input.pending?.roomLabel || "", hotel.roomLabel || hotel.hotelName)
        ) || null
      : null;
  const discussed =
    pendingRoom ||
    hotelRoomInDiscussion(input.history, input.hotels) ||
    input.chosen ||
    null;
  const lines = ["Pardon, je reprends."];
  if (discussed && input.checkIn && input.checkOut) {
    lines.push(
      hotelBookRecap({
        hotel: discussed,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        methods: offeredHotelPays({ api: true, currency: discussed.currency }),
        bookedRoom: input.bookedRoom,
        bookedWhen: input.bookedWhen,
      })
    );
    return lines.join("\n");
  }
  if (discussed) {
    lines.push(`Nous parlions de la ${displayRoomLabel(discussed.roomLabel || discussed.hotelName)}.`);
  }
  lines.push(
    uniqueHotelCategories(input.hotels).length
      ? HOTEL_NEED_ROOM
      : "Souhaitez-vous que je vous repropose les catégories disponibles ?"
  );
  return lines.join("\n");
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
  askPay?: boolean;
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
  const inclus = hotelBenefitsBlock(privileges, "fr");
  if (inclus) lines.push(inclus);
  if (conditions) lines.push(conditions);
  if (input.askPay !== false) lines.push("", hotelBookPayQuestion(input.methods));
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
  reference?: string | null;
  payMethod?: "agency" | "card" | null;
}) {
  const lines = ["Votre réservation est confirmée."];
  if (input.reference && /^TB-\d{4}-\d+/i.test(input.reference)) {
    lines.push(`Dossier ${input.reference.toUpperCase()}.`);
  }
  lines.push(`*${input.hotelName}*`, displayRoomLabel(input.room) || input.room, input.dates, displayConfirmAmount(input.amount));
  if (input.payMethod === "agency") lines.push("Règlement par l’agence sur votre compte.");
  if (input.payMethod === "card") lines.push("Règlement par carte bancaire.");
  if (input.confirmation) lines.push(`Confirmation ${input.confirmation}.`);
  return lines.filter(Boolean).join("\n");
}

export function hotelBookPriceChangedCopy(input: {
  hotel: Pick<HotelStayOption, "hotelName" | "city" | "roomLabel" | "total" | "currency" | "benefits" | "cancellation">;
  checkIn: string;
  checkOut: string;
  previousTotal: number;
  methods: PayMethod[];
  payChosen?: PayMethod | null;
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const recap = hotelBookRecap({
    hotel: input.hotel,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    methods: input.methods,
    bookedRoom: input.bookedRoom,
    bookedWhen: input.bookedWhen,
    askPay: !input.payChosen,
  });
  const previous = money(input.previousTotal, input.hotel.currency);
  const next = money(input.hotel.total, input.hotel.currency);
  const lead = `Le tarif a changé : ${next} au lieu de ${previous}.`;
  if (input.payChosen === "agency") {
    return `${lead}\n${recap}\n\nConfirmez-vous ce nouveau tarif pour réserver sur votre compte agence ?`;
  }
  if (input.payChosen === "card") {
    return `${lead}\n${recap}\n\nConfirmez-vous ce nouveau tarif pour régler par carte bancaire ?`;
  }
  return `${lead}\n${recap}`;
}

export function hotelBookCategoryChangedCopy(input: {
  previousRoom: string;
  hotel: Pick<HotelStayOption, "hotelName" | "city" | "roomLabel" | "total" | "currency" | "benefits" | "cancellation">;
  checkIn: string;
  checkOut: string;
  methods: PayMethod[];
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const previous = displayRoomLabel(input.previousRoom);
  const next = displayRoomLabel(input.hotel.roomLabel || input.hotel.hotelName);
  const recap = hotelBookRecap({
    hotel: input.hotel,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    methods: input.methods,
    bookedRoom: input.bookedRoom,
    bookedWhen: input.bookedWhen,
  });
  return `La ${previous} n’est plus proposée pour ces dates. Voici la ${next}.\n${recap}`;
}

export function hotelAlreadyBookedCopy(input: {
  reference: string;
  hotelName: string;
  city?: string;
  room: string;
  checkIn: string;
  checkOut: string;
  previousNight?: { checkIn: string; checkOut: string } | null;
}) {
  const room = displayRoomLabel(input.room);
  const dates = stayDatesLabel(input.checkIn, input.checkOut, "fr");
  const spoken = stayDatesSpoken(input.checkIn, input.checkOut, "fr");
  const lines = [
    `La nuit ${spoken} est déjà réservée.`,
    input.reference ? `Dossier ${input.reference}.` : "",
    `*${input.hotelName}*${input.city ? ` — ${input.city}` : ""}`,
    room,
    dates,
  ].filter(Boolean);
  if (input.previousNight) {
    lines.push(
      "",
      `Souhaitez-vous plutôt ajouter la nuit ${stayDatesSpoken(input.previousNight.checkIn, input.previousNight.checkOut, "fr")}, ou une autre date ?`
    );
  } else {
    lines.push("", "Souhaitez-vous une autre date ?");
  }
  return lines.join("\n");
}

function displayConfirmAmount(amount: string) {
  const raw = (amount || "").replace(/\s/g, " ").trim();
  const match = raw.match(/(\d[\d\s]*)(?:[,.](\d{1,2}))?/);
  if (!match) return raw;
  const whole = Number(String(match[1] || "").replace(/\s/g, ""));
  const cents = match[2] ? Number(match[2].padEnd(2, "0")) : 0;
  if (!Number.isFinite(whole)) return raw;
  const currency = /\$|USD/i.test(raw) ? "USD" : /£|GBP/i.test(raw) ? "GBP" : "EUR";
  return catalogMoney(whole + cents / 100, currency);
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

  if (asksHotelFrustration(input.message) && (input.hotels.length || input.pending || input.chosen)) {
    const discussed = hotelRoomInDiscussion(input.history, input.hotels);
    const pendingRoom = input.pending?.awaitingPay ? input.pending : null;
    if ((pendingRoom || discussed) && input.checkIn && input.checkOut && hotelBookEligible(input.access)) {
      const hotel =
        discussed ||
        uniqueHotelCategories(input.hotels).find((row) =>
          sameHotelRoomCategory(pendingRoom?.roomLabel || "", row.roomLabel || row.hotelName)
        ) ||
        input.chosen ||
        null;
      if (hotel) {
        const methods = offeredHotelPays({ api: true, currency: hotel.currency });
        if (methods.length) {
          const recap = recapPlan(hotel, input, methods);
          if (recap.kind === "recap") {
            return { ...recap, reply: `Pardon, je reprends.\n${recap.reply}` };
          }
        }
      }
    }
    return {
      kind: "need-room",
      reply: hotelBookRepairCopy({
        hotels: input.hotels,
        history: input.history,
        pending: input.pending,
        chosen: input.chosen,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        bookedRoom: input.bookedRoom,
        bookedWhen: input.bookedWhen,
      }),
    };
  }

  const stay = { checkIn: input.checkIn, checkOut: input.checkOut };
  if (input.pending?.awaitingPriceConfirm && isHotelPriceDecline(input.message)) {
    return {
      kind: "price-declined",
      reply: "Très bien. Souhaitez-vous une autre catégorie, ou une autre date ?",
    };
  }
  const recovered =
    hotelFromHistory(input.history, input.hotels, stay) ||
    input.chosen ||
    matchHotelRoom(input.message, input.hotels) ||
    null;
  const payNow = parseHotelPayChoice(input.message);
  const payHist = hotelPayFromHistory(input.history, stay);
  const priceConfirm = isHotelPriceConfirm(input.message);
  const pendingHot = pendingStillOpen(input.pending, input.now);
  const hotelContext = Boolean(
    pendingHot ||
      input.pending?.awaitingPay ||
      input.pending?.awaitingPriceConfirm ||
      lastHotelPayRecap(input.history, stay) ||
      payHist ||
      input.chosen
  );
  const followup = asksHotelBookFollowup(input.message) || (isHotelBookNudge(input.message) && hotelContext);
  const resume =
    pendingHot ||
    Boolean(payNow) ||
    followup ||
    Boolean(input.pending?.awaitingPriceConfirm && priceConfirm);
  let pendingOpen = pendingHot ? input.pending : null;
  if (!pendingOpen && resume && recovered && input.checkIn && input.checkOut) {
    pendingOpen = {
      ...(input.pending?.awaitingPay
        ? input.pending
        : pendingFromOption(recovered, { checkIn: input.checkIn, checkOut: input.checkOut }, input.now)),
      quotedTotal:
        input.pending?.quotedTotal ??
        quotedHotelTotalFromHistory(input.history, stay) ??
        input.pending?.total ??
        input.chosen?.total ??
        recovered.total,
      payChosen: input.pending?.payChosen || payHist,
    };
  }
  if (!pendingOpen && resume && input.pending?.awaitingPay && input.checkIn && input.checkOut) {
    pendingOpen = {
      ...input.pending,
      quotedTotal: input.pending.quotedTotal ?? input.pending.total,
      payChosen: input.pending.payChosen || payHist,
    };
  }
  if (pendingOpen && resume) {
    const pendingLive =
      matchHotelRoom(pendingOpen.roomLabel, input.hotels) ||
      hotelOfferForBookedCategory(pendingOpen.roomLabel, input.hotels);
    if (!pendingLive && input.hotels.length && pendingOpen.roomLabel && (followup || pendingHot || payNow)) {
      return {
        kind: "need-room",
        reply: hotelSameCategoryUnavailableCopy({
          bookedRoom: pendingOpen.roomLabel,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          hotels: input.hotels,
        }),
      };
    }
    const liveHotel =
      pendingLive ||
      recovered ||
      input.hotels.find((row) => fold(row.roomLabel || row.hotelName) === fold(pendingOpen.roomLabel)) ||
      null;
    const livePending = liveHotel
      ? {
          ...pendingFromOption(liveHotel, { checkIn: input.checkIn, checkOut: input.checkOut }, input.now),
          quotedTotal: pendingOpen.quotedTotal ?? pendingOpen.total,
          payChosen: pendingOpen.payChosen || payHist,
          awaitingPriceConfirm: pendingOpen.awaitingPriceConfirm,
        }
      : pendingOpen;
    const methods = offeredHotelPays({ api: true, currency: livePending.currency });
    const quotedTotal = livePending.quotedTotal ?? pendingOpen.total;
    const sameLiveCategory = Boolean(
      liveHotel && sameHotelRoomCategory(pendingOpen.roomLabel, liveHotel.roomLabel || liveHotel.hotelName)
    );
    const priceChanged =
      sameLiveCategory &&
      quotedTotal != null &&
      Math.round(liveHotel?.total || 0) !== Math.round(quotedTotal) &&
      !pendingOpen.awaitingPriceConfirm;
    const categoryChanged =
      Boolean(liveHotel) &&
      !sameLiveCategory &&
      Boolean(pendingOpen.roomLabel) &&
      !pendingOpen.awaitingPriceConfirm;
    const pay =
      payNow === "agency" || payNow === "card"
        ? payNow
        : pendingOpen.awaitingPriceConfirm && priceConfirm
          ? pendingOpen.payChosen || payHist
          : followup
            ? pendingOpen.payChosen || payHist
            : null;
    if (
      payNow === "both" ||
      (payNow === "agency" && !methods.includes("agency")) ||
      (payNow === "card" && !methods.includes("card"))
    ) {
      return { kind: "ask-pay", reply: hotelBookPayQuestion(methods), pending: livePending };
    }
    if (priceChanged && liveHotel && (pay || followup || pendingHot)) {
      return {
        kind: "price-changed",
        reply: hotelBookPriceChangedCopy({
          hotel: liveHotel,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          previousTotal: quotedTotal,
          methods,
          payChosen: pay === "agency" || pay === "card" ? pay : livePending.payChosen,
          bookedRoom: input.bookedRoom,
          bookedWhen: input.bookedWhen,
        }),
        pending: {
          ...livePending,
          total: liveHotel.total,
          quotedTotal,
          payChosen: pay === "agency" || pay === "card" ? pay : livePending.payChosen,
          awaitingPriceConfirm: true,
          awaitingPay: true,
        },
      };
    }
    if (categoryChanged && liveHotel && (pay || followup || pendingHot) && input.checkIn && input.checkOut) {
      const pending = pendingFromOption(liveHotel, { checkIn: input.checkIn, checkOut: input.checkOut }, input.now);
      return {
        kind: "recap",
        reply: hotelBookCategoryChangedCopy({
          previousRoom: pendingOpen.roomLabel,
          hotel: liveHotel,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          methods,
          bookedRoom: input.bookedRoom,
          bookedWhen: input.bookedWhen,
        }),
        pending,
        chosen: liveHotel,
      };
    }
    if (pay === "agency" || pay === "card") {
      if (!hotelBookEligible(input.access)) {
        return { kind: "handoff", reply: hotelBookHandoffCopy("access") };
      }
      return { kind: "execute", pay, pending: { ...livePending, total: liveHotel?.total ?? livePending.total, awaitingPriceConfirm: false } };
    }
    if (followup || asksHotelBook(input.message) || matchHotelRoom(input.message, input.hotels)) {
      const hotel =
        matchHotelRoom(input.message, input.hotels) ||
        liveHotel ||
        input.hotels.find((row) => (row.roomLabel || row.hotelName) === pendingOpen.roomLabel) ||
        input.chosen ||
        null;
      if (hotel && input.checkIn && input.checkOut) {
        return recapPlan(hotel, input, methods);
      }
    }
    if (pendingHot || followup || payNow) {
      return { kind: "ask-pay", reply: hotelBookPayQuestion(methods), pending: livePending };
    }
  }

  const sameCategory = asksSameBookedCategory(input.message);
  const choosing = asksHotelBook(input.message) || Boolean(demonstrative && quotedHotel) || sameCategory;
  const numberedPick = input.hotels.length > 0 && /^(la |l'|option )?[1-4]\.?$/i.test(input.message.trim());
  const lastOffer = !quotedHotel ? uniqueHotelRoomFromLastOutbound(input.history, input.hotels) : null;
  if (demonstrative && !quotedHotel && lastOffer && input.checkIn && input.checkOut && hotelBookEligible(input.access)) {
    const methods = offeredHotelPays({ api: true, currency: lastOffer.currency });
    if (!methods.length) return { kind: "handoff", reply: hotelBookHandoffCopy("agency") };
    return recapPlan(lastOffer, input, methods);
  }
  if (demonstrative && !quotedHotel && uniqueHotelCategories(input.hotels).length > 1) {
    return { kind: "need-room", reply: HOTEL_NEED_ROOM };
  }
  if (!choosing && !numberedPick) return { kind: "pass" };

  if (!hotelBookEligible(input.access)) {
    if (choosing && input.hotels.length) return { kind: "handoff", reply: hotelBookHandoffCopy("access") };
    return { kind: "pass" };
  }

  if (sameCategory && input.hotels.length) {
    const bookedRoom = (input.bookedRoom || "").trim() || bookedRoomFromHistory(input.history);
    if (bookedRoom) {
      const matched = hotelOfferForBookedCategory(bookedRoom, input.hotels);
      if (matched && input.checkIn && input.checkOut) {
        const methods = offeredHotelPays({ api: true, currency: matched.currency });
        if (!methods.length) return { kind: "handoff", reply: hotelBookHandoffCopy("agency") };
        return recapPlan(matched, input, methods);
      }
      return {
        kind: "need-room",
        reply: hotelSameCategoryUnavailableCopy({
          bookedRoom,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          hotels: input.hotels,
        }),
      };
    }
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

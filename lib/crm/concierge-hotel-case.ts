import { clientSafeText, foldGuard, leakInText, looksLikePromptInjection, neutralizeExternalText } from "./concierge-guard";
import { asksOnSiteIssue, pickObviousStay } from "./concierge-autonomy";
import { frenchLongDate } from "./concierge-when";
import type { ConciergeDossier, ConciergeItem, ConciergeStay } from "./whatsapp-concierge";

export type HotelCaseDraft = {
  bookingId: string;
  itemId: string | null;
  hotel: string;
  recipients: string[];
  subject: string;
  body: string;
  thread: boolean;
};

export type OpenHotelCase = {
  id: string;
  bookingId: string;
  itemId: string | null;
  phone: string;
  customerId: string | null;
  clientAsk: string;
  status: string;
};

const COMMERCIAL =
  /\b(geste commercial|remise|discount|avoir|refund|remboursement|surclass|upgrade|offert|gratuit|geste|indemn|geste commercial|we can offer|nous pouvons offrir|€|eur)\b/i;

export function asksHotelDesk(message: string) {
  const text = foldGuard(message);
  if (asksOnSiteIssue(message)) return true;
  if (asksLateCheckout(message)) return true;
  if (/\b(transfert n['’]est pas|transfert n est pas|driver n['’]est pas|chauffeur n['’]est pas)\b/.test(text)) return true;
  if (/\b(ils m['’]ont donne|chambre plus petite|pas la chambre|probleme (?:a|à) l hotel|probleme sur place)\b/.test(text)) {
    return true;
  }
  if (/\b(ecri|write|contact|envoy|send).{0,40}\b(hotel|prestataire|reception)\b/.test(text)) return true;
  return false;
}

export function asksLateCheckout(message: string) {
  return /\b(late check[- ]?out|depart tardif|check[- ]?out tardif)\b/.test(foldGuard(message));
}

export type HotelDeskTarget = {
  bookingId: string;
  itemId: string | null;
  hotel: string;
  city: string;
  checkOut: string | null;
  reference: string;
  dates: string;
};

function hotelNameOf(item: ConciergeItem) {
  const line = (item.lines[0] || "").trim();
  if (line) return line.split(",")[0]?.trim() || line;
  return (item.label || "").trim();
}

function hotelCityOf(stay: ConciergeStay, item: ConciergeItem) {
  const line = (item.lines[0] || "").trim();
  if (line.includes(",")) return line.split(",").slice(1).join(",").trim();
  return (stay.destination || "").trim();
}

function hotelTokens(value: string) {
  return foldGuard(value)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3 && !/^(hotel|hotels|avec|pour|dans)$/.test(word));
}

function spokenDay(iso: string | null) {
  if (!iso) return "";
  return frenchLongDate(iso).replace(/\s+\d{4}$/, "");
}

/** Hôtel déjà au dossier : ville ou nom cités, dernière nuit si le séjour est découpé. */
export function resolveHotelDeskTarget(message: string, dossier: ConciergeDossier, now: Date): HotelDeskTarget | null {
  const text = foldGuard(message);
  const hotels = dossier.stays.flatMap((stay) =>
    stay.items.filter((item) => item.kind === "hotel").map((item) => ({ stay, item }))
  );
  if (!hotels.length) return null;
  const named = hotels.filter(({ stay, item }) => {
    const city = foldGuard(hotelCityOf(stay, item));
    const dest = foldGuard(stay.destination || "");
    const title = foldGuard(stay.title || "");
    const hotel = foldGuard(hotelNameOf(item));
    if (city && text.includes(city)) return true;
    if (dest && dest.length > 3 && text.includes(dest)) return true;
    if (title && title.length > 3 && text.includes(title)) return true;
    return hotelTokens(hotel).some((token) => text.includes(token));
  });
  const pool = named.length ? named : hotels.length === 1 ? hotels : [];
  const chosen =
    pool.length > 0
      ? [...pool].sort((a, b) =>
          (b.item.endDate || b.stay.endDate || "").localeCompare(a.item.endDate || a.stay.endDate || "")
        )[0]
      : null;
  const stay = chosen?.stay || pickObviousStay(message, dossier.stays, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  if (!stay) return null;
  const item = chosen?.item || stay.items.find((row) => row.kind === "hotel") || null;
  const hotel = item ? hotelNameOf(item) : stay.destination || "l’hôtel";
  const checkOut = item?.endDate || stay.endDate;
  const checkIn = item?.date || stay.startDate;
  return {
    bookingId: stay.id,
    itemId: null,
    hotel: hotel || "l’hôtel",
    city: item ? hotelCityOf(stay, item) : stay.destination || "",
    checkOut,
    reference: item?.reference || stay.reference,
    dates: checkIn && checkOut ? `${checkIn} → ${checkOut}` : "",
  };
}

export function lateCheckoutClientAck(
  target: HotelDeskTarget | null,
  recorded: boolean,
  lang: "fr" | "en" | "he" = "fr"
) {
  const hotel = clientSafeText(target?.hotel || "") || (lang === "en" ? "the hotel" : "l’hôtel");
  const day = spokenDay(target?.checkOut || null);
  if (!recorded) {
    if (lang === "en") {
      return day
        ? `I could not pass the late check-out request for ${day} at ${hotel} to the Travel BA team.`
        : `I could not pass this late check-out request to the Travel BA team.`;
    }
    return day
      ? `Je n’ai pas pu transmettre la demande de départ tardif le ${day} à ${hotel} à l’équipe Travel BA.`
      : "Je n’ai pas pu transmettre cette demande de départ tardif à l’équipe Travel BA.";
  }
  if (lang === "en") {
    return day
      ? `The late check-out request for ${day} at ${hotel} has been passed to the Travel BA team. They will confirm the granted time and any charges.`
      : `The late check-out request at ${hotel} has been passed to the Travel BA team. They will confirm the granted time and any charges.`;
  }
  return day
    ? `La demande de départ tardif le ${day} à ${hotel} est bien transmise à l’équipe Travel BA, qui confirmera l’horaire accordé et les éventuels frais.`
    : `La demande de départ tardif à ${hotel} est bien transmise à l’équipe Travel BA, qui confirmera l’horaire accordé et les éventuels frais.`;
}

export function hotelDeskKind(message: string): "hotel" | "transfer" {
  return /\b(transfert|chauffeur|driver|navette)\b/.test(foldGuard(message)) ? "transfer" : "hotel";
}

export function draftHotelCase(input: {
  message: string;
  dossier: ConciergeDossier;
  now?: Date;
  hotel: string;
  itemId: string | null;
  recipients: string[];
  guest: string;
  reference: string;
  dates: string;
  existingSubject?: string | null;
}): HotelCaseDraft | null {
  const target = resolveHotelDeskTarget(input.message, input.dossier, input.now || new Date());
  const stay =
    (target && input.dossier.stays.find((row) => row.id === target.bookingId)) ||
    pickObviousStay(input.message, input.dossier.stays, input.now || new Date()) ||
    input.dossier.stays[0];
  if (!stay) return null;
  const hotel = clientSafeText(input.hotel) || target?.hotel || "l’hôtel";
  const ask = clientSafeText(input.message).slice(0, 400);
  const thread = Boolean(input.existingSubject);
  const subject = thread
    ? input.existingSubject!.slice(0, 180)
    : `Travel BA — ${hotel} — ${input.reference}`.slice(0, 180);
  const body = [
    "Bonjour,",
    "",
    `${input.guest || "Notre client"} séjourne ${input.dates ? input.dates : "actuellement"} à ${hotel}, confirmation ${input.reference || stay.reference}.`,
    "Notre client nous signale le point suivant :",
    ask,
    "",
    "Pourriez-vous nous indiquer ce qu’il en est, et ce que la maison peut proposer ?",
    "",
    "Avec nos remerciements,",
    "Travel Business Agency",
  ].join("\n");
  return {
    bookingId: target?.bookingId || stay.id,
    itemId: input.itemId,
    hotel,
    recipients: input.recipients.filter((email) => email.includes("@")),
    subject,
    body,
    thread,
  };
}

export function hotelFactsForClient(message: string, dossier: ConciergeDossier, now: Date, lang: "fr" | "en" | "he" = "fr") {
  const target = resolveHotelDeskTarget(message, dossier, now);
  const stay =
    (target && dossier.stays.find((row) => row.id === target.bookingId)) ||
    pickObviousStay(message, dossier.stays, now) ||
    (dossier.stays.length === 1 ? dossier.stays[0] : null);
  if (!stay) return "";
  const hotel = stay.items.find((item) => item.kind === "hotel");
  if (lang === "en") {
    const bits = [
      hotel?.room ? `The booked room is ${hotel.room}.` : "",
      hotel?.reference ? `The confirmation is ${hotel.reference}.` : "",
      stay.destination ? `Stay in ${stay.destination}.` : "",
    ].filter(Boolean);
    return bits.join(" ");
  }
  const bits = [
    hotel?.room ? `La chambre prévue est ${hotel.room}.` : "",
    hotel?.reference ? `La confirmation est ${hotel.reference}.` : "",
    stay.destination ? `Séjour ${stay.destination}.` : "",
  ].filter(Boolean);
  return bits.join(" ");
}

export function hotelClientAck(facts: string, kind: "hotel" | "transfer", lang: "fr" | "en" | "he" = "fr") {
  const head = facts ? `${facts} ` : "";
  if (lang === "en") {
    const who = kind === "transfer" ? "the provider" : "the hotel";
    return `${head}I can prepare this request for ${who}. Nothing is sent until the agency confirms.`.replace(/\s+/g, " ").trim();
  }
  const who = kind === "transfer" ? "le prestataire" : "l’hôtel";
  return `${head}Je peux préparer cette demande auprès de ${who}. Rien n’est envoyé sans la validation de l’agence.`.replace(/\s+/g, " ").trim();
}

export function hotelMailMaySend(status: string) {
  return status === "approved" || status === "edited";
}

export function hotelReplyIsCommercial(body: string) {
  const text = neutralizeExternalText(body);
  return COMMERCIAL.test(text);
}

export function synthesizeHotelReply(body: string) {
  const safe = clientSafeText(body).slice(0, 280);
  if (!safe || leakInText(safe)) return "";
  return safe;
}

export function matchOpenHotelCase(cases: OpenHotelCase[], bookingId: string, itemId: string | null) {
  const open = cases.filter((row) => row.status === "waiting_hotel" && row.bookingId === bookingId);
  if (itemId) {
    const exact = open.filter((row) => row.itemId === itemId);
    if (exact.length === 1) return exact[0];
  }
  return open.length === 1 ? open[0] : null;
}

export function hotelReplyPlan(input: { body: string; injection?: boolean }) {
  const injection = input.injection ?? looksLikePromptInjection(input.body);
  const commercial = hotelReplyIsCommercial(input.body);
  const summary = synthesizeHotelReply(input.body);
  if (injection) {
    return { mode: "validate" as const, summary: summary || "Réponse reçue, à relire.", commercial: true };
  }
  if (commercial || !summary) {
    return { mode: "validate" as const, summary: summary || "Réponse reçue, à relire.", commercial: true };
  }
  return { mode: "reply" as const, summary, commercial: false };
}

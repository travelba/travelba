import { clientSafeText, foldGuard, leakInText, looksLikePromptInjection, neutralizeExternalText } from "./concierge-guard";
import { asksOnSiteIssue, pickObviousStay } from "./concierge-autonomy";
import type { ConciergeDossier } from "./whatsapp-concierge";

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
  if (/\b(late check[- ]?out|depart tardif|check[- ]?out tardif)\b/.test(text)) return true;
  if (/\b(transfert n['’]est pas|transfert n est pas|driver n['’]est pas|chauffeur n['’]est pas)\b/.test(text)) return true;
  if (/\b(ils m['’]ont donne|chambre plus petite|pas la chambre|probleme (?:a|à) l hotel|probleme sur place)\b/.test(text)) {
    return true;
  }
  if (/\b(ecri|write|contact|envoy|send).{0,40}\b(hotel|prestataire|reception)\b/.test(text)) return true;
  return false;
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
  const stay = pickObviousStay(input.message, input.dossier.stays, input.now || new Date()) || input.dossier.stays[0];
  if (!stay) return null;
  const hotel = clientSafeText(input.hotel) || "l’hôtel";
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
    bookingId: stay.id,
    itemId: input.itemId,
    hotel,
    recipients: input.recipients.filter((email) => email.includes("@")),
    subject,
    body,
    thread,
  };
}

export function hotelFactsForClient(message: string, dossier: ConciergeDossier, now: Date, lang: "fr" | "en" | "he" = "fr") {
  const stay = pickObviousStay(message, dossier.stays, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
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
    return `${head}This request is passed to the Travel BA team. The team will contact the hotel and confirm what can be granted, including any fees.`.replace(/\s+/g, " ").trim();
  }
  if (lang === "he") {
    return `${head}הבקשה הועברה לצוות Travel BA.`.replace(/\s+/g, " ").trim();
  }
  const who = kind === "transfer" ? "transfert" : "séjour";
  return `${head}La demande concernant le ${who} est transmise à l’équipe Travel BA. L’équipe contactera l’hôtel et vous confirmera ce qui pourra être accordé, ainsi que les éventuels frais.`.replace(/\s+/g, " ").trim();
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

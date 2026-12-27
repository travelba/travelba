import { foldHotelLabel } from "./hotel-catalog";
import {
  catalogMoney,
  displayRoomLabel,
  hotelCatalogBubble,
  hotelCatalogClosing,
  hotelCatalogIntro,
  hotelCategoriesWithPhoto,
  hotelCategoryPhoto,
  roomDetail,
  uniqueHotelCategories,
  type HotelStayOption,
} from "./concierge-hotel-search";
import { asksHotelPhotos, publicHotelPhoto } from "./concierge-whatsapp-format";
import { twilioAcceptedSend, twilioFromNumber, twilioStatusCallbackUrl } from "./whatsapp";
import { productionOnlySecret } from "./preview-secrets";

export const HOTEL_CAROUSEL_BUTTON = "Choisir";
export const HOTEL_CAROUSEL_BUTTON_EN = "Choose";
const TITLE_BODY_MAX = 160;
const BUTTON_MAX = 20;
const BODY_MAX = 1024;
const ID_MAX = 200;
const CONTENT_URL = "https://content.twilio.com/v1/Content";
const CARD_FALLBACK_BODY = "Catégorie proposée pour ces dates.";

export type HotelCarouselCard = {
  title: string;
  body: string;
  media: string;
  slug: string;
  roomLabel: string;
  hotel: HotelStayOption;
};

export type HotelCatalogPlan = {
  intro: string;
  cards: HotelCarouselCard[];
  fallback: { intro: string; bubbles: { body: string; mediaUrl: string }[] };
  closing: string;
  hotels: HotelStayOption[];
  checkIn: string;
  checkOut: string;
  lang: "fr" | "en";
};

export type HotelCarouselPayload = {
  friendly_name: string;
  language: string;
  types: {
    "twilio/text": { body: string };
    "twilio/carousel": {
      body: string;
      cards: {
        title: string;
        body: string;
        media: string;
        actions: { type: "QUICK_REPLY"; title: string; id: string }[];
      }[];
    };
  };
};

function areaLabel(area?: string) {
  const raw = (area || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.replace(/m2/gi, "m²");
}

export function hotelRoomSlug(hotel: Pick<HotelStayOption, "roomLabel" | "hotelName" | "id">) {
  const raw = foldHotelLabel(hotel.roomLabel || hotel.hotelName || hotel.id || "chambre")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);
  return raw || "chambre";
}

export function hotelChoicePayload(hotel: Pick<HotelStayOption, "roomLabel" | "hotelName" | "id">) {
  return `choisir_${hotelRoomSlug(hotel)}`;
}

/** Coupe sans casser un mot. */
export function clipHotelWords(value: string, max: number) {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  const kept = (space >= Math.floor(max * 0.5) ? cut.slice(0, space) : cut).trim();
  return kept.replace(/[.,;:–-]+$/, "").trim();
}

export function hotelCarouselTitle(hotel: HotelStayOption) {
  const title = hotel.roomLabel ? displayRoomLabel(hotel.roomLabel) : hotel.hotelName;
  const area = areaLabel(hotel.roomArea);
  const named = area && !title.includes(area) ? `${title} (${area})` : title;
  return `${named} — ${catalogMoney(hotel.total, hotel.currency)}`;
}

export function hotelCarouselCardBody(hotel: HotelStayOption, title: string) {
  const detail = roomDetail(hotel) || CARD_FALLBACK_BODY;
  const room = Math.max(8, TITLE_BODY_MAX - title.length);
  return clipHotelWords(detail, room) || CARD_FALLBACK_BODY;
}

export function hotelCarouselJournal(plan: HotelCatalogPlan) {
  const lines = [
    plan.intro,
    "",
    ...plan.cards.map((card, index) => `${index + 1}. ${card.title}`),
    "",
    `Bouton : ${plan.lang === "en" ? HOTEL_CAROUSEL_BUTTON_EN : HOTEL_CAROUSEL_BUTTON}`,
  ];
  return lines.join("\n").trim();
}

function uniqueSlugs(hotels: HotelStayOption[]) {
  const used = new Set<string>();
  return hotels.map((hotel) => {
    let slug = hotelRoomSlug(hotel);
    let n = 2;
    while (used.has(slug)) {
      slug = `${hotelRoomSlug(hotel).slice(0, 36)}-${n}`;
      n += 1;
    }
    used.add(slug);
    return slug;
  });
}

export function planHotelCatalog(input: {
  hotels: HotelStayOption[];
  destination: string;
  checkIn: string;
  checkOut: string;
  lang?: "fr" | "en";
  rooms?: number;
  adults?: number;
  bookedRoom?: string;
  bookedWhen?: string;
}): HotelCatalogPlan | null {
  const lang = input.lang || "fr";
  const pictured = hotelCategoriesWithPhoto(input.hotels).slice(0, 10);
  if (pictured.length < 2 || !input.checkIn || !input.checkOut) return null;
  const slugs = uniqueSlugs(pictured);
  const cards: HotelCarouselCard[] = pictured.map((hotel, index) => {
    const title = hotelCarouselTitle(hotel);
    return {
      title,
      body: hotelCarouselCardBody(hotel, title),
      media: hotelCategoryPhoto(hotel),
      slug: slugs[index] || hotelRoomSlug(hotel),
      roomLabel: hotel.roomLabel ? displayRoomLabel(hotel.roomLabel) : hotel.hotelName,
      hotel,
    };
  });
  const intro = hotelCatalogIntro({
    destination: input.destination,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    hotels: uniqueHotelCategories(input.hotels),
    lang,
    rooms: input.rooms,
    adults: input.adults,
    bookedRoom: input.bookedRoom,
    bookedWhen: input.bookedWhen,
  });
  const closing = hotelCatalogClosing({ lang, bookedRoom: input.bookedRoom });
  return {
    intro,
    cards,
    fallback: {
      intro,
      bubbles: pictured.map((hotel, index) => ({
        body: hotelCatalogBubble(hotel, index + 1),
        mediaUrl: hotelCategoryPhoto(hotel),
      })),
    },
    closing,
    hotels: pictured,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    lang,
  };
}

/** WhatsApp refuse les sauts de ligne consécutifs dans certains champs du carrousel. */
export function carouselSafeText(value: string) {
  return value
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function hotelCarouselContentCreateBody(plan: HotelCatalogPlan): HotelCarouselPayload {
  const button = clipHotelWords(plan.lang === "en" ? HOTEL_CAROUSEL_BUTTON_EN : HOTEL_CAROUSEL_BUTTON, BUTTON_MAX);
  const rawBody =
    plan.intro.length <= BODY_MAX ? carouselSafeText(plan.intro) : carouselSafeText(clipHotelWords(plan.intro, BODY_MAX));
  const body = rawBody || carouselSafeText(plan.cards[0]?.title || "Voici les catégories.");
  const journal = hotelCarouselJournal(plan);
  return {
    friendly_name: `hotel_chambres_${Date.now()}`,
    language: plan.lang,
    types: {
      "twilio/text": { body: journal.slice(0, BODY_MAX) },
      "twilio/carousel": {
        body,
        cards: plan.cards.map((card) => {
          const title = clipHotelWords(carouselSafeText(card.title), TITLE_BODY_MAX - 8);
          const room = Math.max(8, TITLE_BODY_MAX - title.length);
          return {
            title,
            body: clipHotelWords(carouselSafeText(card.body) || CARD_FALLBACK_BODY, room) || CARD_FALLBACK_BODY,
            media: card.media,
            actions: [
              {
                type: "QUICK_REPLY" as const,
                title: button,
                id: `choisir_${card.slug}`.slice(0, ID_MAX),
              },
            ],
          };
        }),
      },
    },
  };
}

/** Le carrousel part par défaut. `CONCIERGE_WHATSAPP_CAROUSEL=0` le coupe. */
export function conciergeWhatsappCarouselEnabled(env: Record<string, string | undefined> = process.env) {
  const raw = (env.CONCIERGE_WHATSAPP_CAROUSEL || "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

export function hotelCarouselPayloadIssues(payload: HotelCarouselPayload) {
  const issues: string[] = [];
  if (!payload.types["twilio/text"]?.body?.trim()) issues.push("text-fallback");
  const carousel = payload.types["twilio/carousel"];
  if (!carousel.body.trim() || carousel.body.length > BODY_MAX) issues.push("body");
  if (carousel.body.includes("\n\n")) issues.push("body-breaks");
  const cards = carousel.cards;
  if (cards.length < 2 || cards.length > 10) issues.push("cards");
  const titles = cards.map((card) => card.actions.map((action) => `${action.type}:${action.title}`).join("|"));
  if (new Set(titles).size !== 1) issues.push("actions");
  const rooms = new Set<string>();
  const ids = new Set<string>();
  for (const card of cards) {
    if (!card.title.trim() || !card.body.trim()) issues.push("card-text");
    if ((card.title + card.body).length > TITLE_BODY_MAX) issues.push("title-body");
    if (card.title.includes("\n\n") || card.body.includes("\n\n")) issues.push("card-breaks");
    if (/\p{Extended_Pictographic}/u.test(`${card.title}${card.body}${carousel.body}`)) issues.push("emoji");
    if (!publicHotelPhoto(card.media)) issues.push("media");
    if (card.actions.length !== 1 || card.actions[0]?.type !== "QUICK_REPLY") issues.push("button");
    if ((card.actions[0]?.title || "").length > BUTTON_MAX) issues.push("button-title");
    const id = card.actions[0]?.id || "";
    if (!id || id.length > ID_MAX) issues.push("button-id");
    if (ids.has(id)) issues.push("button-id");
    ids.add(id);
    const key = foldHotelLabel(card.title.split("—")[0] || card.title);
    if (rooms.has(key)) issues.push("doublon");
    rooms.add(key);
  }
  return issues;
}

function foldRoomChoice(value: string) {
  return foldHotelLabel(value)
    .replace(/\be+classique\b/g, "classique")
    .replace(/\bclassiq\w*\b/g, "classique")
    .replace(/\bsuperieure?\b/g, "superieure")
    .replace(/\bexecuti[fv]e?\b/g, "executive");
}

function roomChoiceTokens(label: string) {
  return foldRoomChoice(label)
    .split(" ")
    .filter((token) => token.length > 2 && !/^(chambre|suite|room|the|une|pour)$/.test(token));
}

/** Choix d’une chambre déjà cotée : texte, faute de frappe, ou bouton `choisir_`. */
export function asksHotelRoomChoice(message: string) {
  const text = foldCatalogAsk(message);
  if (asksBookedHotelFact(message) || asksHotelCatalogFormat(message)) return false;
  if (
    /\bchoisir_/.test(text) ||
    /\bhotel:room:/.test(text) ||
    /^choisir$/.test(text.trim()) ||
    /^choose$/.test(text.trim()) ||
    /^choisir cette chambre$/.test(text.trim()) ||
    /^choose this room$/.test(text.trim())
  ) {
    return true;
  }
  if (/\b(je choisis|je prends|je retiens|celle[- ]ci|celle[- ]la)\b/.test(text)) return true;
  if (/\b(prend[s]?[- ]moi|prends moi|reserve[rz]?[- ]moi|reserver)\b/.test(text) && /\b(chambre|suite|classique|superieure|executive|deluxe)\b/.test(text)) {
    return true;
  }
  if (/\brefai[ts]\b/.test(text) && /\b(reservation|reserver)\b/.test(text) && /\b(chambre|classique|suite)\b/.test(text)) {
    return true;
  }
  return false;
}

export function matchHotelRoomChoice(message: string, hotels: HotelStayOption[] | null | undefined) {
  const rows = uniqueHotelCategories(hotels || []);
  if (!rows.length) return null;
  const text = foldRoomChoice(message);
  const numbered = text.match(/\b(?:la |l'|option |le |numero |n°\s*)?([1-9])\b/);
  if (numbered && asksHotelRoomChoice(message)) {
    const picked = rows[Number(numbered[1]) - 1];
    if (picked) return picked;
  }
  const hits = rows.filter((hotel) => {
    const tokens = roomChoiceTokens(hotel.roomLabel || hotel.hotelName);
    return tokens.length > 0 && tokens.every((token) => text.includes(token));
  });
  if (hits.length === 1) return hits[0];
  const loose = rows.filter((hotel) => {
    const tokens = roomChoiceTokens(hotel.roomLabel || "");
    return tokens.some((token) => token.length > 4 && text.includes(token));
  });
  return loose.length === 1 ? loose[0] : null;
}

export function parseHotelChoice(input: {
  body?: string | null;
  buttonText?: string | null;
  buttonPayload?: string | null;
  hotels?: HotelStayOption[] | null;
}) {
  const payload = (input.buttonPayload || "").trim();
  const text = `${input.buttonText || ""} ${input.body || ""}`.trim();
  const slug = payload.startsWith("choisir_")
    ? payload.slice("choisir_".length)
    : payload.startsWith("hotel:room:")
      ? payload.slice("hotel:room:".length)
      : "";
  const hotels = uniqueHotelCategories(input.hotels || []);
  const bySlug = slug ? hotels.find((hotel) => hotelRoomSlug(hotel) === slug) : null;
  if (bySlug) {
    return {
      hotel: bySlug,
      message: `Je choisis ${bySlug.roomLabel || bySlug.hotelName}.`,
    };
  }
  if (slug) {
    const label = slug.replace(/-/g, " ").trim();
    return { hotel: null, message: label ? `Je choisis ${label}.` : text };
  }
  if (
    /^choisir$/i.test(text) ||
    /^choose$/i.test(text) ||
    /^choisir cette chambre$/i.test(text) ||
    /^choose this room$/i.test(text)
  ) {
    return { hotel: null, message: text };
  }
  if (asksHotelRoomChoice(text)) {
    const hotel = matchHotelRoomChoice(text, hotels);
    if (hotel) {
      return {
        hotel,
        message: `Je choisis ${hotel.roomLabel || hotel.hotelName}.`,
      };
    }
  }
  return null;
}

function foldCatalogAsk(message: string) {
  return message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

/** Question factuelle sur une réservation déjà au dossier : pas une cotation. */
export function asksBookedHotelFact(message: string) {
  const text = foldCatalogAsk(message);
  if (asksHotelPhotos(message)) return false;
  if (/\b(tarif|tarifs|prix|disponib|combien|proposition|propositions|nuit de plus|nuit supplementaire|nuit en plus|autre chambre|autres chambres|photos?)\b/.test(text)) {
    return false;
  }
  if (/\b(carrousel|carousel|catalogue|catalog)\b/.test(text)) return false;
  const reservation = /\b((ma|mon|mes|notre)\s+reservation|reservation du)\b/.test(text);
  const roomFact =
    /\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) ||
    /\bc'?est quelle chambre\b/.test(text) ||
    /\bcategorie de chambre\b/.test(text) ||
    /\btype de chambre\b/.test(text);
  const clock =
    /\b(check[- ]?in|check[- ]?out)\b/.test(text) &&
    /\b(heure|quand|quelle)\b/.test(text) &&
    !/\b(late|early|ecrire|demande|prepar)\b/.test(text);
  return roomFact || clock || (reservation && /\b(chambre|check[- ]?in|check[- ]?out|hotel)\b/.test(text));
}

/** Reformulation du récapitulatif, sans redemander les photos. */
export function asksHotelCatalogFormat(message: string) {
  const text = foldCatalogAsk(message);
  if (asksHotelPhotos(message) || asksBookedHotelFact(message)) return false;
  if (/\b(photo|photos|carrousel|carousel|catalogue|catalog)\b/.test(text)) return false;
  return /\b(puces?|liste a puces?|avantages?|mise en forme|reformul|typograph|plus lisible)\b/.test(text);
}

export function asksHotelCatalogRedo(message: string) {
  const text = foldCatalogAsk(message);
  if (asksBookedHotelFact(message) || asksHotelCatalogFormat(message) || asksHotelRoomChoice(message)) return false;
  if (/\b(carrousel|carousel|catalogue|catalog)\b/.test(text)) return true;
  if (/\b(pas (tres |très )?clair|pas clair|plus clair|autre format|autre presentation)\b/.test(text)) return true;
  if (/\b(refait|refais|renvoie|renvoyez|remontre)\b/.test(text) && /\b(proposition|propositions|chambre|chambres|photo|photos)\b/.test(text)) {
    return true;
  }
  return false;
}

/** Le catalogue photo ne part que pour une cotation, des photos, ou une relance de proposition. */
export function asksHotelCatalogSend(message: string, tools: string[] = []) {
  if (asksBookedHotelFact(message) || asksHotelCatalogFormat(message) || asksHotelRoomChoice(message)) return false;
  if (asksHotelPhotos(message) || asksHotelCatalogRedo(message)) return true;
  const text = foldCatalogAsk(message);
  if (/\b(montre|montrer|montrez|envoie|envoyer|voir|presente|presenter)\b/.test(text) && /\b(chambre|chambres|suite|suites)\b/.test(text)) {
    return true;
  }
  if (/\b(tarif|tarifs|prix|disponib|combien|proposition|nuit de plus|nuit supplementaire|nuit en plus)\b/.test(text)) return true;
  return tools.includes("recherche_hotels");
}

export function isPassiveHotelFormatReply(text: string) {
  return /vous avez raison|les photos doivent|en carrousel|comme un catalogue|la presentation n.etait pas claire/i.test(
    text.normalize("NFD").replace(/\p{M}/gu, "")
  );
}

function twilioAuth() {
  const sid = productionOnlySecret(process.env.TWILIO_ACCOUNT_SID);
  const token = productionOnlySecret(process.env.TWILIO_AUTH_TOKEN);
  const from = twilioFromNumber();
  if (!sid || !token || !from) return null;
  return { sid, token, from, header: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` };
}

async function deleteContent(sid: string, auth: string, fetchImpl: typeof fetch) {
  try {
    await fetchImpl(`${CONTENT_URL}/${sid}`, {
      method: "DELETE",
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    /* best-effort : le compte Twilio n’attend pas cette suppression */
  }
}

export async function sendHotelCarousel(input: {
  to: string;
  plan: HotelCatalogPlan;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; sid: string; mediaUrl: string; body: string } | { ok: false; detail?: string }> {
  const auth = twilioAuth();
  if (!auth) return { ok: false, detail: "not_configured" };
  const payload = hotelCarouselContentCreateBody(input.plan);
  if (hotelCarouselPayloadIssues(payload).length) return { ok: false, detail: "payload" };
  const fetchImpl = input.fetchImpl ?? fetch;
  let created: Response;
  try {
    created = await fetchImpl(CONTENT_URL, {
      method: "POST",
      headers: { Authorization: auth.header, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return { ok: false, detail: "create" };
  }
  const content = (await created.json().catch(() => null)) as { sid?: string; message?: string } | null;
  const contentSid = content?.sid || "";
  if (!created.ok || !contentSid) return { ok: false, detail: content?.message || "create" };
  const params = new URLSearchParams({
    From: auth.from,
    To: input.to,
    ContentSid: contentSid,
    ContentVariables: "{}",
  });
  const messaging = (process.env.TWILIO_MESSAGING_SERVICE_SID || "").trim();
  if (messaging) params.set("MessagingServiceSid", messaging);
  const callback = twilioStatusCallbackUrl();
  if (callback) params.set("StatusCallback", callback);
  let sent: Response;
  try {
    sent = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${auth.sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: auth.header, "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    void deleteContent(contentSid, auth.header, fetchImpl);
    return { ok: false, detail: "send" };
  }
  const message = (await sent.json().catch(() => null)) as {
    sid?: string;
    error_code?: number | null;
    status?: string;
    message?: string;
  } | null;
  const accepted = twilioAcceptedSend(message);
  if (!sent.ok || !accepted.ok) {
    void deleteContent(contentSid, auth.header, fetchImpl);
    const code = message?.error_code != null ? String(message.error_code) : "";
    return { ok: false, detail: [code, message?.message, accepted.ok ? "" : accepted.detail].filter(Boolean).join(" ") };
  }
  return {
    ok: true,
    sid: accepted.sid,
    mediaUrl: input.plan.cards[0]?.media || "",
    body: hotelCarouselJournal(input.plan),
  };
}

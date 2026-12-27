import { foldHotelLabel } from "./hotel-catalog";
import {
  hotelCatalogBubble,
  hotelCatalogIntro,
  hotelCategoriesWithPhoto,
  hotelCategoryPhoto,
  roomDetail,
  uniqueHotelCategories,
  type HotelStayOption,
} from "./concierge-hotel-search";
import { formatMoney } from "./money";
import { publicHotelPhoto } from "./concierge-whatsapp-format";
import { CONCIERGE_CHAT_SIGNATURE, twilioAcceptedSend, twilioFromNumber, twilioStatusCallbackUrl } from "./whatsapp";
import { productionOnlySecret } from "./preview-secrets";

export const HOTEL_CAROUSEL_BUTTON = "Choisir cette chambre";
export const HOTEL_CAROUSEL_BUTTON_EN = "Choose this room";
const TITLE_BODY_MAX = 160;
const BUTTON_MAX = 25;
const BODY_MAX = 1024;
const CONTENT_URL = "https://content.twilio.com/v1/Content";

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
  hotels: HotelStayOption[];
  checkIn: string;
  checkOut: string;
  lang: "fr" | "en";
};

export type HotelCarouselPayload = {
  friendly_name: string;
  language: string;
  types: {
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

function money(amount: number, currency: string) {
  return formatMoney(amount, currency).replace(/\s/g, " ");
}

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
  const title = hotel.roomLabel || hotel.hotelName;
  const area = areaLabel(hotel.roomArea);
  const named = area && !title.includes(area) ? `${title} (${area})` : title;
  return `${named} — ${money(hotel.total, hotel.currency)}`;
}

export function hotelCarouselCardBody(hotel: HotelStayOption, title: string) {
  const detail = roomDetail(hotel) || (hotel.roomArea ? areaLabel(hotel.roomArea) : "") || "Catégorie proposée pour ces dates.";
  const room = Math.max(8, TITLE_BODY_MAX - title.length);
  return clipHotelWords(detail, room);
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
      roomLabel: hotel.roomLabel || hotel.hotelName,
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
    hotels: pictured,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    lang,
  };
}

/** WhatsApp refuse les sauts de ligne consécutifs dans certains champs du carrousel. */
export function carouselSafeText(value: string) {
  return value.replace(/\n{2,}/g, "\n").trim();
}

export function hotelCarouselContentCreateBody(plan: HotelCatalogPlan): HotelCarouselPayload {
  const button = clipHotelWords(plan.lang === "en" ? HOTEL_CAROUSEL_BUTTON_EN : HOTEL_CAROUSEL_BUTTON, BUTTON_MAX);
  const signed = carouselSafeText(`${plan.intro}\n${CONCIERGE_CHAT_SIGNATURE}`);
  const body =
    signed.length <= BODY_MAX
      ? signed
      : carouselSafeText(`${clipHotelWords(plan.intro, BODY_MAX - CONCIERGE_CHAT_SIGNATURE.length - 1)}\n${CONCIERGE_CHAT_SIGNATURE}`);
  return {
    friendly_name: `hotel_chambres_${Date.now()}`,
    language: plan.lang,
    types: {
      "twilio/carousel": {
        body,
        cards: plan.cards.map((card) => ({
          title: carouselSafeText(card.title),
          body: carouselSafeText(card.body),
          media: card.media,
          actions: [{ type: "QUICK_REPLY" as const, title: button, id: `choisir_${card.slug}` }],
        })),
      },
    },
  };
}

/** Le carrousel Meta n’est tenté que si `CONCIERGE_WHATSAPP_CAROUSEL=1`. */
export function conciergeWhatsappCarouselEnabled(env: Record<string, string | undefined> = process.env) {
  return (env.CONCIERGE_WHATSAPP_CAROUSEL || "").trim() === "1";
}

export function hotelCarouselPayloadIssues(payload: HotelCarouselPayload) {
  const issues: string[] = [];
  const cards = payload.types["twilio/carousel"].cards;
  if (cards.length < 2 || cards.length > 10) issues.push("cards");
  const titles = cards.map((card) => card.actions.map((action) => `${action.type}:${action.title}`).join("|"));
  if (new Set(titles).size !== 1) issues.push("actions");
  const rooms = new Set<string>();
  for (const card of cards) {
    if ((card.title + card.body).length > TITLE_BODY_MAX) issues.push("title-body");
    if (!publicHotelPhoto(card.media)) issues.push("media");
    if (card.actions.length !== 1 || card.actions[0]?.type !== "QUICK_REPLY") issues.push("button");
    if ((card.actions[0]?.title || "").length > BUTTON_MAX) issues.push("button-title");
    const key = foldHotelLabel(card.title.split("—")[0] || card.title);
    if (rooms.has(key)) issues.push("doublon");
    rooms.add(key);
  }
  return issues;
}

export function parseHotelChoice(input: {
  body?: string | null;
  buttonText?: string | null;
  buttonPayload?: string | null;
  hotels?: HotelStayOption[] | null;
}) {
  const payload = (input.buttonPayload || "").trim();
  const text = `${input.buttonText || ""} ${input.body || ""}`.trim();
  const slug = payload.startsWith("choisir_") ? payload.slice("choisir_".length) : "";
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
  if (/^choisir cette chambre$/i.test(text) || /^choose this room$/i.test(text)) {
    return { hotel: null, message: text };
  }
  return null;
}

export function asksHotelCatalogRedo(message: string) {
  const text = message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  if (/\b(carrousel|carousel|catalogue|catalog)\b/.test(text)) return true;
  if (/\b(pas (tres |très )?clair|pas clair|plus clair|autre format|autre presentation)\b/.test(text)) return true;
  if (/\b(refait|refais|renvoie|renvoyez|remontre)\b/.test(text) && /\b(proposition|propositions|chambre|chambres|photo|photos)\b/.test(text)) {
    return true;
  }
  return false;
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
    body: payload.types["twilio/carousel"].body,
  };
}

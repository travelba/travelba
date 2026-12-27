/**
 * Boutons WhatsApp du Concierge, dans la fenêtre de 24 h.
 * twilio/quick-reply (1 à 3), twilio/list-picker (4 à 10). Pas d’approbation Meta.
 * Chaque contenu porte un repli twilio/text. Un échec Content retombe sur le texte.
 */

import { foldHotelLabel } from "./hotel-catalog";
import { catalogMoney, displayRoomLabel, uniqueHotelCategories, type HotelStayOption } from "./concierge-hotel-search";
import { hotelRoomSlug } from "./concierge-hotel-carousel";
import type { FlightOption } from "./concierge-flight-search";
import type { FlightPickState } from "./concierge-flight-pick";
import { offeredHotelPays, type HotelBookPending } from "./concierge-hotel-book";
import { CONCIERGE_CHAT_SIGNATURE, twilioAcceptedSend, twilioFromNumber, twilioStatusCallbackUrl, withConciergeSignature } from "./whatsapp";
import { productionOnlySecret } from "./preview-secrets";

export const QUICK_REPLY_MAX = 3;
export const QUICK_REPLY_TITLE_MAX = 20;
export const QUICK_REPLY_BODY_MAX = 1024;
export const LIST_PICKER_MIN = 4;
export const LIST_PICKER_MAX = 10;
export const LIST_ITEM_MAX = 24;
export const LIST_DESCRIPTION_MAX = 72;
export const LIST_BUTTON_MAX = 20;
export const INTERACTIVE_ID_MAX = 200;

export const HOTEL_PAY_AGENCY_ID = "hotel:pay:agency";
export const HOTEL_PAY_CARD_ID = "hotel:pay:card";
export const HOTEL_PRICE_CONFIRM_ID = "hotel:price:confirm";
export const HOTEL_PRICE_OTHER_ID = "hotel:price:other";
export const HOTEL_NIGHT_OTHER_ID = "hotel:night:other";
export const HOTEL_NIGHT_PREFIX = "hotel:night:";
export const HOTEL_ROOM_PREFIX = "hotel:room:";
export const FLIGHT_ALLER_PREFIX = "vol:aller:";
export const FLIGHT_RETOUR_PREFIX = "vol:retour:";

const CONTENT_URL = "https://content.twilio.com/v1/Content";

export type QuickReplyAction = { type: "QUICK_REPLY"; title: string; id: string };
export type ListPickerItem = { item: string; description: string; id: string };

export type ConciergeInteractive =
  | {
      kind: "quick-reply";
      body: string;
      actions: QuickReplyAction[];
      journal: string;
    }
  | {
      kind: "list-picker";
      body: string;
      button: string;
      items: ListPickerItem[];
      journal: string;
    };

export type InteractiveContentPayload = {
  friendly_name: string;
  language: string;
  types: {
    "twilio/text": { body: string };
    "twilio/quick-reply"?: { body: string; actions: QuickReplyAction[] };
    "twilio/list-picker"?: { body: string; button: string; items: ListPickerItem[] };
  };
};

export type WhatsappInteractiveFields = {
  body: string;
  buttonText: string;
  buttonPayload: string;
  listId: string;
  listTitle: string;
  listDescription: string;
};

function clipChars(value: string, max: number) {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  const kept = (space >= Math.floor(max * 0.5) ? cut.slice(0, space) : cut).trim();
  return kept.replace(/[.,;:–-]+$/, "").trim() || text.slice(0, max);
}

function clipBody(value: string, max: number) {
  const text = value.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length <= max) return text;
  return clipChars(text.replace(/\n/g, " "), max);
}

function signedInteractiveBody(value: string, max: number) {
  const signed = withConciergeSignature(value);
  if (signed.length <= max) return signed;
  const tail = `\n\n${CONCIERGE_CHAT_SIGNATURE}`;
  const head = clipBody(value, Math.max(1, max - tail.length));
  return `${head}${tail}`.slice(0, max);
}

function clockPad(local: string) {
  const match = local.match(/T(\d{2}):(\d{2})/) || local.match(/(\d{1,2}):(\d{2})/);
  if (!match) return local;
  return `${match[1].padStart(2, "0")}h${match[2]}`;
}

export function readWhatsappInteractive(params: Record<string, string>): WhatsappInteractiveFields {
  return {
    body: (params.Body || "").trim(),
    buttonText: (params.ButtonText || params.ButtonTitle || "").trim(),
    buttonPayload: (params.ButtonPayload || params.ButtonId || "").trim(),
    listId: (params.ListId || params.ListItemId || "").trim(),
    listTitle: (params.ListTitle || params.ListItem || "").trim(),
    listDescription: (params.ListDescription || "").trim(),
  };
}

export function interactiveInboundText(fields: WhatsappInteractiveFields) {
  return fields.body || fields.buttonText || fields.listTitle || "";
}

export function interactivePayloadId(fields: WhatsappInteractiveFields) {
  return fields.listId || fields.buttonPayload || "";
}

export function hotelPayInteractive(input: {
  body: string;
  methods: Array<"agency" | "card">;
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  const actions: QuickReplyAction[] = [];
  if (input.methods.includes("agency")) {
    actions.push({
      type: "QUICK_REPLY",
      title: lang === "en" ? "Agency account" : "Compte agence",
      id: HOTEL_PAY_AGENCY_ID,
    });
  }
  if (input.methods.includes("card")) {
    actions.push({
      type: "QUICK_REPLY",
      title: lang === "en" ? "Bank card" : "Carte bancaire",
      id: HOTEL_PAY_CARD_ID,
    });
  }
  return quickReplyPlan(input.body, actions);
}

export function hotelPriceConfirmInteractive(body: string, lang: "fr" | "en" = "fr"): ConciergeInteractive | null {
  return quickReplyPlan(body, [
    { type: "QUICK_REPLY", title: lang === "en" ? "I confirm" : "Je confirme", id: HOTEL_PRICE_CONFIRM_ID },
    { type: "QUICK_REPLY", title: lang === "en" ? "Other choice" : "Autre choix", id: HOTEL_PRICE_OTHER_ID },
  ]);
}

export function hotelAlreadyBookedInteractive(input: {
  body: string;
  previousNight?: { checkIn: string; checkOut: string } | null;
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  const actions: QuickReplyAction[] = [];
  if (input.previousNight?.checkIn) {
    const day = Number(input.previousNight.checkIn.slice(8, 10));
    const title = lang === "en" ? `Night of ${day}` : `Nuit du ${day}`;
    actions.push({
      type: "QUICK_REPLY",
      title: clipChars(title, QUICK_REPLY_TITLE_MAX),
      id: `${HOTEL_NIGHT_PREFIX}${input.previousNight.checkIn}`,
    });
  }
  actions.push({
    type: "QUICK_REPLY",
    title: lang === "en" ? "Other date" : "Autre date",
    id: HOTEL_NIGHT_OTHER_ID,
  });
  return quickReplyPlan(input.body, actions);
}

export function hotelRoomInteractive(input: {
  body: string;
  hotels: HotelStayOption[];
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  const rows = uniqueHotelCategories(input.hotels).slice(0, LIST_PICKER_MAX);
  if (rows.length < 1) return null;
  if (rows.length <= QUICK_REPLY_MAX) {
    const used = new Set<string>();
    const actions = rows.map((hotel, index) => {
      const label = displayRoomLabel(hotel.roomLabel || hotel.hotelName);
      let title = clipChars(label, QUICK_REPLY_TITLE_MAX);
      if (!title || used.has(title.toLowerCase())) title = clipChars(`${index + 1}. ${label}`, QUICK_REPLY_TITLE_MAX);
      used.add(title.toLowerCase());
      return { type: "QUICK_REPLY" as const, title, id: `${HOTEL_ROOM_PREFIX}${hotelRoomSlug(hotel)}` };
    });
    return quickReplyPlan(input.body, actions);
  }
  const items = rows.map((hotel) => {
    const label = displayRoomLabel(hotel.roomLabel || hotel.hotelName);
    const area = (hotel.roomArea || "").replace(/m2/gi, "m²");
    const price = catalogMoney(hotel.total, hotel.currency);
    return {
      item: clipChars(label, LIST_ITEM_MAX),
      description: clipChars([area, price].filter(Boolean).join(" · ") || hotel.hotelName, LIST_DESCRIPTION_MAX),
      id: `${HOTEL_ROOM_PREFIX}${hotelRoomSlug(hotel)}`,
    };
  });
  return listPickerPlan(input.body, lang === "en" ? "Choose" : "Choisir", items);
}

export function flightChoiceInteractive(input: {
  body: string;
  flights: FlightOption[];
  leg: "aller" | "retour";
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  const rows = input.flights.slice(0, LIST_PICKER_MAX);
  if (!rows.length) return null;
  const prefix = input.leg === "retour" ? FLIGHT_RETOUR_PREFIX : FLIGHT_ALLER_PREFIX;
  if (rows.length <= QUICK_REPLY_MAX) {
    const actions = rows.map((flight, index) => ({
      type: "QUICK_REPLY" as const,
      title: clipChars(clockPad(flight.departLocal) || `${index + 1}`, QUICK_REPLY_TITLE_MAX),
      id: `${prefix}${index + 1}`,
    }));
    return quickReplyPlan(input.body, actions);
  }
  const items = rows.map((flight, index) => {
    const hop = flight.stops === 0 ? (lang === "en" ? "direct" : "direct") : lang === "en" ? "stop" : "escale";
    const fare = flight.fare != null ? `${flight.fare} €` : "";
    return {
      item: clipChars(`${clockPad(flight.departLocal)} ${flight.flightNumber}`, LIST_ITEM_MAX),
      description: clipChars(
        [flight.airline, `${clockPad(flight.departLocal)} → ${clockPad(flight.arriveLocal)}`, hop, fare]
          .filter(Boolean)
          .join(" · "),
        LIST_DESCRIPTION_MAX
      ),
      id: `${prefix}${index + 1}`,
    };
  });
  return listPickerPlan(input.body, lang === "en" ? "See options" : "Voir les options", items);
}

export function planHotelBookInteractive(input: {
  kind: "recap" | "ask-pay" | "price-changed" | "need-room";
  reply: string;
  pending?: HotelBookPending | null;
  hotels?: HotelStayOption[] | null;
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  if (input.kind === "need-room") {
    return hotelRoomInteractive({ body: input.reply, hotels: input.hotels || [], lang });
  }
  if (input.kind === "price-changed") {
    if (input.pending?.payChosen) return hotelPriceConfirmInteractive(input.reply, lang);
    const methods = offeredHotelPays({ api: true, currency: input.pending?.currency || "EUR" });
    return hotelPayInteractive({ body: input.reply, methods, lang });
  }
  const methods = offeredHotelPays({ api: true, currency: input.pending?.currency || "EUR" });
  return hotelPayInteractive({ body: input.reply, methods, lang });
}

function quickReplyPlan(body: string, actions: QuickReplyAction[]): ConciergeInteractive | null {
  const clipped = actions
    .map((action) => ({
      type: "QUICK_REPLY" as const,
      title: clipChars(action.title, QUICK_REPLY_TITLE_MAX),
      id: action.id.slice(0, INTERACTIVE_ID_MAX),
    }))
    .filter((action) => action.title && action.id);
  if (!clipped.length || clipped.length > QUICK_REPLY_MAX) return null;
  const text = signedInteractiveBody(body, QUICK_REPLY_BODY_MAX);
  if (!text) return null;
  return {
    kind: "quick-reply",
    body: text,
    actions: clipped,
    journal: interactiveJournal({ kind: "quick-reply", body: text, actions: clipped }),
  };
}

function listPickerPlan(body: string, button: string, items: ListPickerItem[]): ConciergeInteractive | null {
  const clipped = items
    .map((item) => ({
      item: clipChars(item.item, LIST_ITEM_MAX),
      description: clipChars(item.description || item.item, LIST_DESCRIPTION_MAX),
      id: item.id.slice(0, INTERACTIVE_ID_MAX),
    }))
    .filter((item) => item.item && item.id && item.description);
  if (clipped.length < LIST_PICKER_MIN || clipped.length > LIST_PICKER_MAX) return null;
  const text = signedInteractiveBody(body, QUICK_REPLY_BODY_MAX);
  if (!text) return null;
  const label = clipChars(button, LIST_BUTTON_MAX) || "Choisir";
  return {
    kind: "list-picker",
    body: text,
    button: label,
    items: clipped,
    journal: interactiveJournal({ kind: "list-picker", body: text, button: label, items: clipped }),
  };
}

export function interactiveJournal(
  plan:
    | { kind: "quick-reply"; body: string; actions: { title: string }[] }
    | { kind: "list-picker"; body: string; button: string; items: { item: string; description: string }[] }
) {
  if (plan.kind === "quick-reply") {
    return [plan.body, "", `Boutons : ${plan.actions.map((action) => action.title).join(" · ")}`].join("\n");
  }
  return [
    plan.body,
    "",
    `${plan.button} :`,
    ...plan.items.map((item) => `• ${item.item} — ${item.description}`),
  ].join("\n");
}

export function interactiveContentCreateBody(plan: ConciergeInteractive, lang: "fr" | "en" = "fr"): InteractiveContentPayload {
  const fallback = plan.journal || plan.body;
  if (plan.kind === "quick-reply") {
    return {
      friendly_name: `concierge_qr_${Date.now()}`,
      language: lang,
      types: {
        "twilio/text": { body: fallback },
        "twilio/quick-reply": { body: plan.body, actions: plan.actions },
      },
    };
  }
  return {
    friendly_name: `concierge_lp_${Date.now()}`,
    language: lang,
    types: {
      "twilio/text": { body: fallback },
      "twilio/list-picker": { body: plan.body, button: plan.button, items: plan.items },
    },
  };
}

export function interactivePayloadIssues(payload: InteractiveContentPayload) {
  const issues: string[] = [];
  if (!payload.types["twilio/text"]?.body?.trim()) issues.push("text-fallback");
  const quick = payload.types["twilio/quick-reply"];
  const list = payload.types["twilio/list-picker"];
  if (quick) {
    if (!quick.body.trim() || quick.body.length > QUICK_REPLY_BODY_MAX) issues.push("body");
    if (quick.actions.length < 1 || quick.actions.length > QUICK_REPLY_MAX) issues.push("actions");
    for (const action of quick.actions) {
      if (!action.title || action.title.length > QUICK_REPLY_TITLE_MAX) issues.push("title");
      if (!action.id || action.id.length > INTERACTIVE_ID_MAX) issues.push("id");
      if (/\p{Extended_Pictographic}/u.test(action.title)) issues.push("emoji");
    }
  }
  if (list) {
    if (!list.body.trim() || list.body.length > QUICK_REPLY_BODY_MAX) issues.push("body");
    if (!list.button || list.button.length > LIST_BUTTON_MAX) issues.push("button");
    if (list.items.length < 1 || list.items.length > LIST_PICKER_MAX) issues.push("items");
    for (const item of list.items) {
      if (!item.item || item.item.length > LIST_ITEM_MAX) issues.push("item");
      if (!item.description || item.description.length > LIST_DESCRIPTION_MAX) issues.push("description");
      if (!item.id || item.id.length > INTERACTIVE_ID_MAX) issues.push("id");
    }
  }
  if (!quick && !list) issues.push("type");
  return issues;
}

function foldChoice(value: string) {
  return foldHotelLabel(value);
}

export function resolveConciergeInteractive(input: {
  fields: WhatsappInteractiveFields;
  hotels?: HotelStayOption[] | null;
  flightPick?: FlightPickState | null;
}): { message: string } | null {
  const id = interactivePayloadId(input.fields);
  if (id === HOTEL_PAY_AGENCY_ID) return { message: "Compte agence" };
  if (id === HOTEL_PAY_CARD_ID) return { message: "Carte bancaire" };
  if (id === HOTEL_PRICE_CONFIRM_ID) return { message: "Je confirme" };
  if (id === HOTEL_PRICE_OTHER_ID) return { message: "Autre choix" };
  if (id === HOTEL_NIGHT_OTHER_ID) return { message: "Autre date" };
  const night = id.match(/^hotel:night:(\d{4}-\d{2}-\d{2})$/);
  if (night?.[1]) {
    const day = Number(night[1].slice(8, 10));
    const month = Number(night[1].slice(5, 7));
    const months = ["", "janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
    return { message: `Je souhaite la nuit du ${day} ${months[month] || ""} ${night[1].slice(0, 4)}.`.replace(/\s+/g, " ").trim() };
  }
  const roomSlug = id.startsWith(HOTEL_ROOM_PREFIX)
    ? id.slice(HOTEL_ROOM_PREFIX.length)
    : id.startsWith("choisir_")
      ? id.slice("choisir_".length)
      : "";
  if (roomSlug) {
    const hotels = uniqueHotelCategories(input.hotels || []);
    const hotel = hotels.find((row) => hotelRoomSlug(row) === roomSlug);
    const label = hotel ? displayRoomLabel(hotel.roomLabel || hotel.hotelName) : roomSlug.replace(/-/g, " ");
    return { message: `Je choisis ${label}.` };
  }
  const flight = id.match(/^vol:(aller|retour):([1-9]|10)$/);
  if (flight) {
    const index = Number(flight[2]);
    const pick = input.flightPick;
    const options = flight[1] === "retour" ? pick?.inbound || [] : pick?.outbound || [];
    const chosen = options[index - 1];
    if (chosen) {
      return { message: `${index}. ${chosen.airline} ${chosen.flightNumber} ${clockPad(chosen.departLocal)}` };
    }
    return { message: `option ${index}` };
  }
  const title = interactiveInboundText(input.fields);
  if (/^compte agence$/i.test(title)) return { message: "Compte agence" };
  if (/^carte bancaire$/i.test(title)) return { message: "Carte bancaire" };
  if (/^je confirme$/i.test(title) || /^i confirm$/i.test(title)) return { message: "Je confirme" };
  if (/^autre choix$/i.test(title) || /^other choice$/i.test(title)) return { message: "Autre choix" };
  if (/^autre date$/i.test(title) || /^other date$/i.test(title)) return { message: "Autre date" };
  if (title && input.hotels?.length) {
    const hotels = uniqueHotelCategories(input.hotels);
    const hits = hotels.filter((hotel) => foldChoice(displayRoomLabel(hotel.roomLabel || hotel.hotelName)) === foldChoice(title));
    if (hits.length === 1) {
      return { message: `Je choisis ${displayRoomLabel(hits[0]!.roomLabel || hits[0]!.hotelName)}.` };
    }
  }
  return null;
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
    /* le compte Twilio n’attend pas cette suppression */
  }
}

export async function sendConciergeInteractive(input: {
  to: string;
  plan: ConciergeInteractive;
  lang?: "fr" | "en";
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; sid: string; body: string } | { ok: false; detail?: string }> {
  const auth = twilioAuth();
  if (!auth) return { ok: false, detail: "not_configured" };
  const payload = interactiveContentCreateBody(input.plan, input.lang || "fr");
  if (interactivePayloadIssues(payload).length) return { ok: false, detail: "payload" };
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
  return { ok: true, sid: accepted.sid, body: input.plan.journal };
}

export function conciergeInteractiveEnabled(env: Record<string, string | undefined> = process.env) {
  const raw = (env.CONCIERGE_WHATSAPP_INTERACTIVE || "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

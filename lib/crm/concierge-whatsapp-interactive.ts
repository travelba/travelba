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
export const FLIGHT_CHOICE_PREFIX = "vol:choix:";
export const FLIGHT_EARLIER_ID = "vol:plus-tot";
export const FLIGHT_LATER_ID = "vol:plus-tard";
export const FLIGHT_OTHER_ID = "vol:autre";
export const CHOICE_YES_ID = "choix:oui";
export const CHOICE_NO_ID = "choix:non";
export const CHOICE_EDIT_ID = "choix:modifier";
export const CHOICE_MORNING_ID = "choix:matin";
export const CHOICE_AFTERNOON_ID = "choix:apres-midi";
export const CHOICE_EVENING_ID = "choix:soir";
export const CHOICE_OPTION_PREFIX = "choix:opt:";
export const AGENCY_TRANSMIT_YES_ID = "agence:transmettre:oui";
export const AGENCY_TRANSMIT_NO_ID = "agence:transmettre:non";
export const SELF_FLIGHT_CANCEL_ID = "vol:annonce:annuler";
export const SELF_FLIGHT_KEEP_ID = "vol:annonce:garder";
export const SELF_FLIGHT_UPDATE_ID = "vol:annonce:maj";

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

export function asksAgencyTransmit(text: string) {
  return /souhaitez-vous que je transmette cette demande à l['’]agence/i.test(text);
}

function alreadyToldTeam(text: string) {
  return /(?:c['’]est|est|a été) transmis(?:e)? à l['’]équipe|transmis(?:e)? à l['’]équipe|demande .{0,80} est envoyée/i.test(
    text
  );
}

export function agencyTransmitInteractive(body: string, lang: "fr" | "en" = "fr"): ConciergeInteractive | null {
  if (!asksAgencyTransmit(body)) return null;
  if (alreadyToldTeam(body)) return null;
  return quickReplyPlan(body, [
    { type: "QUICK_REPLY", title: lang === "en" ? "Yes, forward" : "Oui, transmettre", id: AGENCY_TRANSMIT_YES_ID },
    { type: "QUICK_REPLY", title: lang === "en" ? "No thanks" : "Non merci", id: AGENCY_TRANSMIT_NO_ID },
  ]);
}

export function selfBookedFlightInteractive(body: string, lang: "fr" | "en" = "fr"): ConciergeInteractive | null {
  return quickReplyPlan(body, [
    { type: "QUICK_REPLY", title: lang === "en" ? "Cancel flight" : "Annuler le vol", id: SELF_FLIGHT_CANCEL_ID },
    { type: "QUICK_REPLY", title: lang === "en" ? "Keep as is" : "Garder tel quel", id: SELF_FLIGHT_KEEP_ID },
    { type: "QUICK_REPLY", title: lang === "en" ? "Update file" : "Mettre à jour", id: SELF_FLIGHT_UPDATE_ID },
  ]);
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

export type OfferedFlight = {
  depart: string;
  arrive: string;
  airline: string;
  flightNumber: string;
  from?: string;
  to?: string;
  stops?: number;
  fare?: number | null;
  leg?: "aller" | "retour" | null;
};

function offeredFromOption(flight: FlightOption): OfferedFlight {
  return {
    depart: clockPad(flight.departLocal),
    arrive: clockPad(flight.arriveLocal),
    airline: flight.airline,
    flightNumber: flight.flightNumber.replace(/\s+/g, "").toUpperCase(),
    from: flight.from,
    to: flight.to,
    stops: flight.stops,
    fare: flight.fare,
  };
}

function flightHour(depart: string) {
  const match = depart.match(/(\d{1,2})h/);
  return match ? Number(match[1]) : 12;
}

function flightButtonTitle(flight: OfferedFlight) {
  return clipChars(`${flight.depart} ${flight.flightNumber}`, QUICK_REPLY_TITLE_MAX);
}

function flightChoiceId(flight: OfferedFlight) {
  return `${FLIGHT_CHOICE_PREFIX}${flight.flightNumber}:${flight.depart.replace("h", "")}`.slice(0, INTERACTIVE_ID_MAX);
}

function flightListItem(flight: OfferedFlight) {
  return clipChars(`${flight.depart} → ${flight.arrive} · ${flight.flightNumber}`, LIST_ITEM_MAX);
}

function flightListDescription(flight: OfferedFlight, lang: "fr" | "en") {
  const hop =
    flight.stops == null ? "" : flight.stops === 0 ? (lang === "en" ? "direct" : "direct") : lang === "en" ? "stop" : "escale";
  const route = flight.from && flight.to ? `${flight.from} → ${flight.to}` : flight.from || "";
  const fare = flight.fare != null ? `${flight.fare} €` : "";
  return clipChars([flight.airline, route, hop, fare].filter(Boolean).join(" · ") || flight.flightNumber, LIST_DESCRIPTION_MAX);
}

function extraFlightAction(flights: OfferedFlight[], lang: "fr" | "en"): QuickReplyAction | null {
  if (flights.length !== 2) return null;
  const hours = flights.map((flight) => flightHour(flight.depart));
  if (hours.every((hour) => hour < 12)) {
    return { type: "QUICK_REPLY", title: lang === "en" ? "Later" : "Plus tard", id: FLIGHT_LATER_ID };
  }
  if (hours.every((hour) => hour >= 17)) {
    return { type: "QUICK_REPLY", title: lang === "en" ? "Earlier" : "Plus tôt", id: FLIGHT_EARLIER_ID };
  }
  return { type: "QUICK_REPLY", title: lang === "en" ? "Other time" : "Autre horaire", id: FLIGHT_OTHER_ID };
}

export function offeredFlightsInteractive(input: {
  body: string;
  flights: OfferedFlight[];
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  const lang = input.lang || "fr";
  const rows = input.flights.slice(0, LIST_PICKER_MAX);
  if (!rows.length) return null;
  const body = input.body;
  if (rows.length === 1) {
    const flight = rows[0]!;
    const yes = clipChars(
      lang === "en" ? `Yes, ${flight.depart} ${flight.flightNumber}` : `Oui, ${flight.depart} ${flight.flightNumber}`,
      QUICK_REPLY_TITLE_MAX
    );
    return quickReplyPlan(body, [
      { type: "QUICK_REPLY", title: yes, id: flightChoiceId(flight) },
      { type: "QUICK_REPLY", title: lang === "en" ? "Earlier" : "Plus tôt", id: FLIGHT_EARLIER_ID },
      { type: "QUICK_REPLY", title: lang === "en" ? "Later" : "Plus tard", id: FLIGHT_LATER_ID },
    ]);
  }
  if (rows.length <= QUICK_REPLY_MAX) {
    const used = new Set<string>();
    const actions: QuickReplyAction[] = rows.map((flight) => {
      let title = flightButtonTitle(flight);
      if (used.has(title.toLowerCase())) title = clipChars(`${flight.depart} ${flight.flightNumber}`.slice(0, QUICK_REPLY_TITLE_MAX), QUICK_REPLY_TITLE_MAX);
      used.add(title.toLowerCase());
      return { type: "QUICK_REPLY" as const, title, id: flightChoiceId(flight) };
    });
    const extra = extraFlightAction(rows, lang);
    if (extra) actions.push(extra);
    return quickReplyPlan(body, actions);
  }
  const items: ListPickerItem[] = rows.map((flight) => ({
    item: flightListItem(flight),
    description: flightListDescription(flight, lang),
    id: flightChoiceId(flight),
  }));
  if (items.length < LIST_PICKER_MAX) {
    items.push({
      item: lang === "en" ? "Other time" : "Autre horaire",
      description: lang === "en" ? "See other departure times" : "Voir d’autres horaires",
      id: FLIGHT_OTHER_ID,
    });
  }
  return listPickerPlan(body, lang === "en" ? "Choose a flight" : "Choisir un vol", items);
}

export function flightChoiceInteractive(input: {
  body: string;
  flights: FlightOption[];
  leg: "aller" | "retour";
  lang?: "fr" | "en";
}): ConciergeInteractive | null {
  return offeredFlightsInteractive({
    body: input.body,
    flights: input.flights.map((flight) => ({ ...offeredFromOption(flight), leg: input.leg })),
    lang: input.lang,
  });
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
  if (id === AGENCY_TRANSMIT_YES_ID) return { message: "oui" };
  if (id === AGENCY_TRANSMIT_NO_ID) return { message: "non" };
  if (id === SELF_FLIGHT_CANCEL_ID) return { message: "Je souhaite annuler le vol initial." };
  if (id === SELF_FLIGHT_KEEP_ID) return { message: "Le vol au dossier reste tel quel." };
  if (id === SELF_FLIGHT_UPDATE_ID) return { message: "Mettez le dossier à jour." };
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
      return { message: `${chosen.flightNumber} ${clockPad(chosen.departLocal)}` };
    }
    return { message: `option ${index}` };
  }
  const picked = id.match(/^vol:choix:([A-Z0-9]+):(\d{3,4})$/i);
  if (picked) {
    const clock = picked[2]!.padStart(4, "0");
    return { message: `${picked[1]!.toUpperCase()} ${clock.slice(0, 2)}h${clock.slice(2)}` };
  }
  if (id === FLIGHT_EARLIER_ID) return { message: "Plus tôt" };
  if (id === FLIGHT_LATER_ID) return { message: "Plus tard" };
  if (id === FLIGHT_OTHER_ID) return { message: "Autre horaire" };
  if (id === CHOICE_YES_ID) return { message: "Oui" };
  if (id === CHOICE_NO_ID) return { message: "Non" };
  if (id === CHOICE_EDIT_ID) return { message: "Modifier" };
  if (id === CHOICE_MORNING_ID) return { message: "Matin" };
  if (id === CHOICE_AFTERNOON_ID) return { message: "Après-midi" };
  if (id === CHOICE_EVENING_ID) return { message: "Soir" };
  if (id.startsWith(CHOICE_OPTION_PREFIX)) {
    const title = interactiveInboundText(input.fields);
    return { message: title || id.slice(CHOICE_OPTION_PREFIX.length).replace(/-/g, " ") };
  }
  const title = interactiveInboundText(input.fields);
  if (/^compte agence$/i.test(title)) return { message: "Compte agence" };
  if (/^carte bancaire$/i.test(title)) return { message: "Carte bancaire" };
  if (/^je confirme$/i.test(title) || /^i confirm$/i.test(title)) return { message: "Je confirme" };
  if (/^autre choix$/i.test(title) || /^other choice$/i.test(title)) return { message: "Autre choix" };
  if (/^autre date$/i.test(title) || /^other date$/i.test(title)) return { message: "Autre date" };
  if (/^plus t[oô]t$/i.test(title) || /^earlier$/i.test(title)) return { message: "Plus tôt" };
  if (/^plus tard$/i.test(title) || /^later$/i.test(title)) return { message: "Plus tard" };
  if (/^autre horaire$/i.test(title) || /^other time$/i.test(title)) return { message: "Autre horaire" };
  if (/^oui, transmettre$/i.test(title) || /^yes, forward$/i.test(title)) return { message: "oui" };
  if (/^non merci$/i.test(title) || /^no thanks$/i.test(title)) return { message: "non" };
  if (/^annuler le vol$/i.test(title) || /^cancel flight$/i.test(title)) return { message: "Je souhaite annuler le vol initial." };
  if (/^garder tel quel$/i.test(title) || /^keep as is$/i.test(title)) return { message: "Le vol au dossier reste tel quel." };
  if (/^mettre à jour$/i.test(title) || /^update file$/i.test(title)) return { message: "Mettez le dossier à jour." };
  if (/^oui\b/i.test(title) && /[A-Z]{2}\s?\d{2,4}/i.test(title)) {
    const flightNo = title.match(/([A-Z]{2}\s?\d{2,4})/i)?.[1]?.replace(/\s+/g, "").toUpperCase();
    const clock = title.match(/(\d{1,2}h\d{2})/)?.[1];
    if (flightNo && clock) return { message: `${flightNo} ${clock}` };
  }
  const titledFlight = title.match(/^(\d{1,2}h\d{2})\s+([A-Z]{2}\s?\d{2,4})$/i);
  if (titledFlight) {
    return { message: `${titledFlight[2]!.replace(/\s+/g, "").toUpperCase()} ${titledFlight[1]}` };
  }
  if (title && input.hotels?.length) {
    const hotels = uniqueHotelCategories(input.hotels);
    const hits = hotels.filter((hotel) => foldChoice(displayRoomLabel(hotel.roomLabel || hotel.hotelName)) === foldChoice(title));
    if (hits.length === 1) {
      return { message: `Je choisis ${displayRoomLabel(hits[0]!.roomLabel || hits[0]!.hotelName)}.` };
    }
  }
  return null;
}

const FLIGHT_LINE =
  /^(?:[•\-–*]|\d+[.)])\s*(\d{1,2}h\d{2})\s*(?:→|->|–|-)\s*(\d{1,2}h\d{2})\s*[·•.\-–]\s*(.+)$/i;
const OPTION_LINE = /^(?:[•\-–*]|\d+[.)])\s+(.+)$/;

function foldAsk(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

function unsignedBody(text: string) {
  return text.replace(/\n+Le Concierge - Travel BA\s*$/i, "").trim();
}

function lastQuestion(text: string) {
  const lines = unsignedBody(text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index]!.includes("?")) return lines[index]!;
  }
  return "";
}

function parseFlightTail(tail: string): Pick<OfferedFlight, "airline" | "flightNumber" | "from"> | null {
  const clean = tail.replace(/\s*·\s*(escale|direct|\d+\s*€).*$/i, "").trim();
  const match = clean.match(/^(.*?)(?:\s+)([A-Z]{2}\s?\d{2,4})(?:\s*\(([A-Z]{3})\))?$/i);
  if (!match) return null;
  const airline = match[1]!.replace(/\s+/g, " ").trim();
  const flightNumber = match[2]!.replace(/\s+/g, "").toUpperCase();
  if (!airline || !flightNumber) return null;
  return { airline, flightNumber, from: match[3]?.toUpperCase() };
}

export function parseOfferedFlights(text: string): OfferedFlight[] {
  const rows: OfferedFlight[] = [];
  let leg: "aller" | "retour" | null = null;
  for (const raw of unsignedBody(text).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const folded = foldAsk(line.replace(/\*/g, ""));
    if (/\bretour\b|\breturn\b/.test(folded) && !FLIGHT_LINE.test(line)) leg = "retour";
    else if (/\baller\b|\boutbound\b/.test(folded) && !FLIGHT_LINE.test(line)) leg = "aller";
    const match = line.match(FLIGHT_LINE);
    if (!match) continue;
    const parsed = parseFlightTail(match[3] || "");
    if (!parsed) continue;
    rows.push({
      depart: match[1]!.replace(/^(\d)h/, "0$1h"),
      arrive: match[2]!.replace(/^(\d)h/, "0$1h"),
      airline: parsed.airline,
      flightNumber: parsed.flightNumber,
      from: parsed.from,
      leg,
    });
  }
  return rows;
}

function flightsForQuestion(text: string, flights: OfferedFlight[]) {
  if (!flights.length) return [];
  const question = foldAsk(lastQuestion(text) || unsignedBody(text));
  const hasRetour = flights.some((flight) => flight.leg === "retour");
  const hasAller = flights.some((flight) => flight.leg === "aller");
  if (hasRetour && (/\bretour\b|\breturn\b/.test(question) || /retenu l'aller|outbound kept/.test(foldAsk(text)))) {
    return flights.filter((flight) => flight.leg === "retour" || !flight.leg);
  }
  if (hasAller && /\baller\b|\boutbound\b/.test(question)) {
    return flights.filter((flight) => flight.leg === "aller" || !flight.leg);
  }
  if (hasRetour && hasAller) return flights.filter((flight) => flight.leg === "retour");
  return flights;
}

function parseListedOptions(text: string) {
  const options: string[] = [];
  for (const raw of unsignedBody(text).split("\n")) {
    const line = raw.trim();
    if (!line || FLIGHT_LINE.test(line)) continue;
    if (/^\*(matin|apres-midi|après-midi|soir|aller|retour)/i.test(line.replace(/\*/g, ""))) continue;
    const match = line.match(OPTION_LINE);
    if (!match) continue;
    const label = match[1]!.replace(/\s+/g, " ").trim();
    if (!label || /^(aller|retour)\s*:/i.test(label)) continue;
    options.push(label);
  }
  return options;
}

function optionSlug(label: string, index: number) {
  const slug = foldAsk(label)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${CHOICE_OPTION_PREFIX}${slug || index + 1}`;
}

function listedOptionsInteractive(body: string, options: string[], lang: "fr" | "en"): ConciergeInteractive | null {
  const rows = options.slice(0, LIST_PICKER_MAX);
  if (rows.length < 2) return null;
  if (rows.length <= QUICK_REPLY_MAX) {
    const used = new Set<string>();
    const actions = rows.map((label, index) => {
      let title = clipChars(label, QUICK_REPLY_TITLE_MAX);
      if (!title || used.has(title.toLowerCase())) title = clipChars(`${index + 1}. ${label}`, QUICK_REPLY_TITLE_MAX);
      used.add(title.toLowerCase());
      return { type: "QUICK_REPLY" as const, title, id: optionSlug(label, index) };
    });
    return quickReplyPlan(body, actions);
  }
  return listPickerPlan(
    body,
    lang === "en" ? "Choose" : "Choisir",
    rows.map((label, index) => ({
      item: clipChars(label, LIST_ITEM_MAX),
      description: clipChars(label, LIST_DESCRIPTION_MAX),
      id: optionSlug(label, index),
    }))
  );
}

export function planChoiceInteractiveFromText(text: string, lang: "fr" | "en" = "fr"): ConciergeInteractive | null {
  const body = unsignedBody(text);
  if (!body) return null;
  const question = lastQuestion(body);
  const folded = foldAsk(question || body);
  const flights = flightsForQuestion(body, parseOfferedFlights(body));
  if (flights.length && (question || /\b(horaire|vol|flight|convient|choisissez|preferez)\b/.test(folded))) {
    return offeredFlightsInteractive({ body, flights, lang });
  }
  if (
    question &&
    /(regler|reglement|paiement|pay)/.test(folded) &&
    /(compte|agence|carte|card|cb)/.test(folded)
  ) {
    const methods: Array<"agency" | "card"> = [];
    if (/(compte|agence|agency)/.test(folded)) methods.push("agency");
    if (/(carte|card|\bcb\b)/.test(folded)) methods.push("card");
    return hotelPayInteractive({ body, methods: methods.length ? methods : ["agency", "card"], lang });
  }
  if (
    question &&
    !flights.length &&
    /\bmatin\b/.test(folded) &&
    /(apres-midi|soir)/.test(folded)
  ) {
    return quickReplyPlan(body, [
      { type: "QUICK_REPLY", title: lang === "en" ? "Morning" : "Matin", id: CHOICE_MORNING_ID },
      { type: "QUICK_REPLY", title: lang === "en" ? "Afternoon" : "Après-midi", id: CHOICE_AFTERNOON_ID },
      { type: "QUICK_REPLY", title: lang === "en" ? "Evening" : "Soir", id: CHOICE_EVENING_ID },
    ]);
  }
  const options = parseListedOptions(body);
  if (
    question &&
    options.length >= 2 &&
    /(laquelle|lequel|quelle|quel|choisissez|preferez|retenir|souhaitez|which|prefer)/.test(folded)
  ) {
    return listedOptionsInteractive(body, options, lang);
  }
  if (asksAgencyTransmit(body) && !alreadyToldTeam(body)) {
    return agencyTransmitInteractive(body, lang);
  }
  if (
    question &&
    !/\b(quels?|quelles?|combien|ou|quand|comment|pourquoi|lequel|laquelle)\b/.test(folded) &&
    /(souhaitez-vous|voulez-vous|dois-je|puis-je|confirmez|vous convient|c'est bien|je transmets|shall i|would you|do you want)/.test(
      folded
    )
  ) {
    const actions: QuickReplyAction[] = [
      { type: "QUICK_REPLY", title: lang === "en" ? "Yes" : "Oui", id: CHOICE_YES_ID },
      { type: "QUICK_REPLY", title: lang === "en" ? "No" : "Non", id: CHOICE_NO_ID },
    ];
    if (/(modifier|changer|autre choix|edit)/.test(folded)) {
      actions.push({ type: "QUICK_REPLY", title: lang === "en" ? "Edit" : "Modifier", id: CHOICE_EDIT_ID });
    }
    return quickReplyPlan(body, actions);
  }
  return null;
}

export function attachChoiceInteractive<T extends { text: string; interactive?: ConciergeInteractive | null; hotelCatalog?: unknown }>(
  turn: T,
  lang: "fr" | "en" = "fr"
): T {
  if (turn.interactive || turn.hotelCatalog) return turn;
  const interactive = planChoiceInteractiveFromText(turn.text, lang);
  return interactive ? { ...turn, interactive } : turn;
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

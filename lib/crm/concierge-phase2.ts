import type { ConciergeDossier, ConciergePending, ConciergeTurn, ReplyLang } from "@/lib/crm/whatsapp-concierge";
import { asksAddonService, contestsOffTopic, isServiceQuote, messageLanguage } from "@/lib/crm/whatsapp-concierge";

import { planConciergeConversation, type ConciergeGenerator, type ConciergeHistoryTurn } from "@/lib/crm/whatsapp-conversation";
import { inTripHelp, planFollowups, type PlannedFollowup, type ProposalDraft, type TripBrief } from "@/lib/crm/concierge-journey";
import { parseNaturalDates, planTravelAsk, type HeldStay } from "@/lib/crm/concierge-travel-ask";
import { addIsoDays } from "@/lib/crm/dates";
import type { FlightSearchFn } from "@/lib/crm/concierge-flight-search";
import type { HotelStaySearchFn } from "@/lib/crm/concierge-hotel-search";
import { factsFromDossier } from "@/lib/crm/concierge-touchpoints";
import { paymentDraft, serviceDraft } from "@/lib/crm/concierge-proposals";
import { rankKnowledge, knowledgePrompt, type KnowledgeChunk } from "@/lib/crm/concierge-knowledge";
import { qualityMarks, type QualityMark } from "@/lib/crm/concierge-quality";
import type { SearchMode } from "@/lib/crm/concierge-search";
import { foldHotelLabel, type HotelDirectoryEntry } from "@/lib/crm/hotel-catalog";
import { planConciergeAgent, type AgentAction, type AgentContext } from "@/lib/crm/concierge-agent";
import { asksHotelDesk } from "@/lib/crm/concierge-hotel-case";
import { stayForAction } from "@/lib/crm/concierge-act";
import { isNewTripTurn, planNewStayTurn, stayIdForNewTrip } from "@/lib/crm/concierge-new-trip";
import { stripConfirmContradiction } from "@/lib/crm/concierge-actions";
import { conciergeEngineCanSpeak, conciergeEngineMode, runConciergeEngine, type EngineGenerate } from "@/lib/crm/concierge-engine";
import { activeConciergeBrief } from "@/lib/crm/concierge-brief";
import { orderStays, type EngineCheckin, type EngineTraveler } from "@/lib/crm/concierge-engine-dossier";
import type { ConciergeMemoryFact, HistoryHit } from "@/lib/crm/concierge-memory";
import { resolveWebProvider, webProviderLogName, type WebProvider } from "@/lib/crm/concierge-engine-web";
import { conciergeOpening, packBubbles } from "@/lib/concierge/bubbles";
import { leakInText } from "@/lib/crm/concierge-guard";
import { answerStayQuestion } from "@/lib/crm/concierge-trip-facts";
import { withConciergeSignature } from "@/lib/crm/whatsapp";
import {
  asksHotelPhotos,
  isShortAck,
  lastOutboundAskedConfirm,
} from "@/lib/crm/concierge-whatsapp-format";
import {
  catalogMoney,
  displayRoomLabel,
  hotelOfferText,
  hotelPhotoCaptions,
  hotelPhotosFromOptions,
  stayDatesLabel,
  stayDatesSpoken,
} from "@/lib/crm/concierge-hotel-search";
import {
  asksBookedHotelFact,
  asksHotelCatalogFormat,
  asksHotelCatalogRedo,
  asksHotelCatalogSend,
  isPassiveHotelFormatReply,
  planHotelCatalog,
} from "@/lib/crm/concierge-hotel-carousel";
import {
  asksHotelBookFollowup,
  asksHotelNightBooking,
  hotelAlreadyBookedCopy,
  hotelBookConfirmCopy,
  hotelBookEligible,
  hotelBookResumeAsk,
  hotelNameFromHistory,
  hotelPayFromHistory,
  isHotelBookNudge,
  isHotelOtherDateAsk,
  isHotelPriceDecline,
  lastHotelPayRecap,
  parseHotelPayChoice,
  pendingStillOpen,
  planHotelBookTurn,
  type HotelBookAccess,
  type HotelBookPending,
} from "@/lib/crm/concierge-hotel-book";
import { agencyTransmitInteractive, attachChoiceInteractive, hotelAlreadyBookedInteractive, hotelRoomInteractive, planHotelBookInteractive, selfBookedFlightInteractive } from "@/lib/crm/concierge-whatsapp-interactive";
import {
  givesSelfBookedFlightDetails,
  selfBookedFlightDetailsReply,
  selfBookedFlightReply,
  shouldHandleSelfBookedFlight,
} from "@/lib/crm/concierge-self-flight";
import type { HotelBookRunResult } from "@/lib/crm/concierge-hotel-book-run";

export type Phase2Result = {
  turn: ConciergeTurn;
  brief: TripBrief | null;
  proposal: ProposalDraft | null;
  followups: PlannedFollowup[];
  marks: QualityMark[];
  knowledge: string;
  actions: AgentAction[];
  hotelCase: boolean;
  webProvider: string;
};

const HOTEL_NAME_STOP = new Set(["hotel", "hotels", "the", "le", "la", "les", "de", "du", "des", "resort", "and"]);

function hotelNameTokens(value: string) {
  return foldHotelLabel(value)
    .split(" ")
    .filter((token) => token && !HOTEL_NAME_STOP.has(token));
}

function hotelNamesMatch(quoted: string, booked: string) {
  const left = hotelNameTokens(quoted);
  const right = hotelNameTokens(booked);
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.every((token) => longer.includes(token));
}

function hotelItemName(item: ConciergeDossier["stays"][number]["items"][number]) {
  const head = (item.lines[0] || "").split(",")[0]?.trim() || "";
  return head;
}

function hotelItemCity(item: ConciergeDossier["stays"][number]["items"][number], stayDestination: string | null) {
  if (item.toPlace) return item.toPlace;
  const comma = (item.lines[0] || "").split(",")[1]?.trim() || "";
  return comma || stayDestination || "";
}

function datesNearby(start: string | null, end: string | null, checkIn: string, checkOut: string) {
  if (!start || !checkIn) return false;
  const bookedStart = start;
  const bookedEnd = end || start;
  const quoteEnd = checkOut || checkIn;
  if (bookedStart <= quoteEnd && checkIn <= bookedEnd) return true;
  const day = 86_400_000;
  const a = Date.parse(`${bookedStart}T12:00:00Z`);
  const b = Date.parse(`${checkIn}T12:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 3 * day;
}

/** Chambre déjà réservée : tous les dossiers, uniquement l’hôtel coté (nom, ou ville + dates proches). */
export function bookedHotelNote(
  dossier: ConciergeDossier,
  hotelName: string,
  city = "",
  checkIn = "",
  checkOut = "",
  lang: "fr" | "en" = "fr"
) {
  const quotedCity = foldHotelLabel(city);
  let best: { room: string; when: string; score: number } | null = null;
  for (const stay of dossier.stays) {
    for (const item of stay.items) {
      if (item.kind !== "hotel" || !item.room) continue;
      const name = hotelItemName(item);
      const itemCity = hotelItemCity(item, stay.destination);
      const nameHit = hotelNamesMatch(hotelName, name);
      const cityHit = Boolean(quotedCity) && foldHotelLabel(itemCity) === quotedCity;
      const near = datesNearby(item.date, item.endDate, checkIn, checkOut);
      if (!nameHit && !(cityHit && near)) continue;
      const score = (nameHit ? 4 : 0) + (cityHit ? 2 : 0) + (near ? 1 : 0);
      const when = item.date && item.endDate ? stayDatesSpoken(item.date, item.endDate, lang) : "";
      if (!best || score > best.score) best = { room: item.room, when, score };
    }
  }
  return best ? { room: best.room, when: best.when } : { room: "", when: "" };
}

function confirmedHotelStay(
  dossier: ConciergeDossier,
  hotelName: string,
  checkIn: string,
  checkOut: string
) {
  if (!hotelName || !checkIn || !checkOut) return null;
  for (const stay of dossier.stays) {
    for (const item of stay.items) {
      if (item.kind !== "hotel") continue;
      const name = hotelItemName(item);
      if (!hotelNamesMatch(hotelName, name) && !hotelNamesMatch(hotelName, stay.title || "")) continue;
      const start = item.date || stay.startDate || "";
      const end = item.endDate || stay.endDate || "";
      if (start !== checkIn || end !== checkOut) continue;
      return {
        reference: stay.reference,
        hotelName: name || hotelName,
        room: item.room || "",
        dates: stayDatesLabel(checkIn, checkOut, "fr"),
        amount: catalogMoney(item.amount ?? stay.totalAmount ?? 0, stay.currency || "EUR"),
        confirmation: item.reference || null,
      };
    }
  }
  return null;
}

function hotelNightFromMessage(message: string, now: Date) {
  const folded = message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  if (
    !/\b\d{1,2}(?:er)?\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/.test(folded) &&
    !/\b\d{4}-\d{2}-\d{2}\b/.test(message)
  ) {
    return null;
  }
  const dates = parseNaturalDates(message, now);
  if (!dates?.start || dates.monthOnly) return null;
  const checkIn = dates.start;
  const checkOut = dates.end && dates.end > dates.start ? dates.end : addIsoDays(checkIn, 1);
  return checkOut ? { checkIn, checkOut } : null;
}

function nightCovered(start: string, end: string, checkIn: string, checkOut: string) {
  return Boolean(start && end && checkIn && checkOut && start < checkOut && checkIn < end);
}

function bookedHotelNight(dossier: ConciergeDossier, checkIn: string, checkOut: string, city = "") {
  const quotedCity = foldHotelLabel(city);
  for (const stay of dossier.stays) {
    for (const item of stay.items) {
      if (item.kind !== "hotel") continue;
      const start = item.date || stay.startDate || "";
      const end = item.endDate || stay.endDate || "";
      if (!nightCovered(start, end, checkIn, checkOut)) continue;
      const itemCity = hotelItemCity(item, stay.destination);
      if (quotedCity && foldHotelLabel(itemCity) && foldHotelLabel(itemCity) !== quotedCity) continue;
      return {
        reference: stay.reference,
        hotelName: hotelItemName(item) || stay.title,
        city: itemCity,
        room: item.room || "",
        checkIn: start,
        checkOut: end,
      };
    }
  }
  return null;
}

function previousHotelNight(checkIn: string) {
  const prev = addIsoDays(checkIn, -1);
  return prev ? { checkIn: prev, checkOut: checkIn } : null;
}

function namedNightCity(message: string) {
  const hit = message.match(/\b(?:à|a)\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]{2,})/);
  return hit?.[1] || "";
}

function hotelContextHint(input: { brief: TripBrief | null; history: ConciergeHistoryTurn[] }) {
  return Boolean(
    input.brief?.hotelBook ||
      input.brief?.hotelPick?.length ||
      lastHotelPayRecap(input.history) ||
      hotelPayFromHistory(input.history)
  );
}

function attachHotelCatalog(input: {
  turn: ConciergeTurn;
  brief: TripBrief | null;
  dossier: ConciergeDossier;
  message: string;
  lang: "fr" | "en";
}): ConciergeTurn {
  const hotels = input.brief?.hotelPick || [];
  const presenting =
    hotels.length >= 2 &&
    !(input.turn.tools || []).includes("reserver_hotel") &&
    asksHotelCatalogSend(input.message, input.turn.tools || []);
  if (!presenting) return input.turn;
  const booked = bookedHotelNote(
    input.dossier,
    hotels[0]?.hotelName || "",
    hotels[0]?.city || input.brief?.destination || "",
    input.brief?.start || "",
    input.brief?.end || "",
    input.lang
  );
  const catalog = planHotelCatalog({
    hotels,
    destination: input.brief?.destination || hotels[0]?.city || hotels[0]?.hotelName || "",
    checkIn: input.brief?.start || "",
    checkOut: input.brief?.end || "",
    lang: input.lang,
    adults: input.brief?.travellers || 2,
    bookedRoom: booked.room,
    bookedWhen: booked.when,
  });
  if (!catalog) {
    if (hotels.length >= 2 && hotels.length <= 10) {
      const interactive = hotelRoomInteractive({
        body: input.turn.text,
        hotels,
        lang: input.lang,
      });
      return interactive ? { ...input.turn, interactive } : input.turn;
    }
    return input.turn;
  }
  const passive = asksHotelCatalogRedo(input.message) || isPassiveHotelFormatReply(input.turn.text);
  return {
    ...input.turn,
    hotelCatalog: catalog,
    text: passive ? catalog.intro : input.turn.text,
    messages: passive ? [catalog.intro] : input.turn.messages,
    cover: null,
    mediaUrls: [],
    photoCaptions: [],
  };
}

function signedFactTurn(text: string, bookingId: string | null, tools: string[]): ConciergeTurn {
  const signed = withConciergeSignature(text);
  return {
    handoff: null,
    bookingId,
    text: signed,
    messages: [signed],
    cover: null,
    mediaUrls: [],
    photoCaptions: [],
    optOut: false,
    access: false,
    tools,
    hotelCatalog: null,
  };
}

async function applyHotelBook(input: {
  message: string;
  brief: TripBrief | null;
  access: HotelBookAccess | null | undefined;
  now: Date;
  stayId: string | null;
  bookHotel?: (input: { pending: HotelBookPending; pay: "agency" | "card" }) => Promise<HotelBookRunResult>;
  lang: "fr" | "en";
  firstName: string;
  history: ConciergeHistoryTurn[];
  dossier: ConciergeDossier;
  quoted?: string | null;
  searchHotels?: HotelStaySearchFn;
}): Promise<{ turn: ConciergeTurn; brief: TripBrief | null } | null> {
  if (asksBookedHotelFact(input.message)) return null;
  let brief = input.brief;
  let hotels = brief?.hotelPick || [];
  const namedNight = hotelNightFromMessage(input.message, input.now);
  const nightAsk = Boolean(namedNight && asksHotelNightBooking(input.message));
  if (isHotelOtherDateAsk(input.message) && hotelContextHint({ brief, history: input.history })) {
    const reply = "Pour quelle nuit souhaitez-vous que je regarde ?";
    const packed = packBubbles({
      text: reply,
      opening: conciergeOpening(input.history, input.now),
      firstName: input.firstName,
      lang: input.lang,
    });
    const body = packed.length ? packed : [withConciergeSignature(reply)];
    return {
      turn: {
        handoff: null,
        bookingId: input.stayId,
        text: body.join("\n\n"),
        messages: body,
        cover: null,
        mediaUrls: [],
        optOut: false,
        access: false,
        tools: ["reserver_hotel"],
      },
      brief: brief ? { ...brief, hotelBook: null } : brief,
    };
  }
  if (nightAsk && namedNight) {
    const city = brief?.destination || namedNightCity(input.message) || "";
    const booked = bookedHotelNight(input.dossier, namedNight.checkIn, namedNight.checkOut, city);
    if (booked) {
      const previous = previousHotelNight(namedNight.checkIn);
      const previousFree =
        previous && !bookedHotelNight(input.dossier, previous.checkIn, previous.checkOut, booked.city || city)
          ? previous
          : null;
      const reply = hotelAlreadyBookedCopy({
        reference: booked.reference,
        hotelName: booked.hotelName,
        city: booked.city,
        room: booked.room,
        checkIn: booked.checkIn,
        checkOut: booked.checkOut,
        previousNight: previousFree,
      });
      const packed = packBubbles({
        text: reply,
        opening: conciergeOpening(input.history, input.now),
        firstName: input.firstName,
        lang: input.lang,
      });
      const body = packed.length ? packed : [withConciergeSignature(reply)];
      const interactive = hotelAlreadyBookedInteractive({
        body: body[0] || reply,
        previousNight: previousFree,
        lang: input.lang === "en" ? "en" : "fr",
      });
      return {
        turn: {
          handoff: null,
          bookingId: input.stayId,
          text: body.join("\n\n"),
          messages: body,
          cover: null,
          mediaUrls: [],
          optOut: false,
          access: false,
          tools: ["reserver_hotel"],
          interactive,
        },
        brief: brief
          ? { ...brief, hotelBook: null, start: namedNight.checkIn, end: namedNight.checkOut }
          : brief,
      };
    }
    if (!brief || brief.start !== namedNight.checkIn || brief.end !== namedNight.checkOut) {
      brief = {
        phone: brief?.phone || "",
        destination: brief?.destination || city || null,
        start: namedNight.checkIn,
        end: namedNight.checkOut,
        travellers: brief?.travellers || 2,
        budget: brief?.budget || null,
        wishes: brief?.wishes || null,
        stage: "ready",
        origin: brief?.origin,
        flightPick: brief?.flightPick,
        hotelPick: undefined,
        hotelChosen: null,
        hotelBook: null,
      };
      hotels = [];
    }
  }
  const hotelContext = Boolean(
    brief?.hotelBook ||
      brief?.hotelChosen ||
      brief?.hotelPick?.length ||
      lastHotelPayRecap(input.history) ||
      hotelPayFromHistory(input.history)
  );
  const followup = asksHotelBookFollowup(input.message) || (isHotelBookNudge(input.message) && hotelContext);
  const payNow = parseHotelPayChoice(input.message);
  const pendingExpired = Boolean(brief?.hotelBook && !pendingStillOpen(brief.hotelBook, input.now));
  const shouldRefresh = Boolean(
    input.searchHotels &&
      brief?.start &&
      brief?.end &&
      (followup || payNow || pendingExpired || brief?.hotelBook?.awaitingPriceConfirm || nightAsk)
  );
  if (shouldRefresh && input.searchHotels && brief?.start && brief.end) {
    const destination =
      hotels[0]?.hotelName ||
      brief.hotelChosen?.hotelName ||
      brief.hotelBook?.hotelName ||
      hotelNameFromHistory(input.history) ||
      brief.destination ||
      "";
    if (destination) {
      try {
        const found = await input.searchHotels({
          destination,
          city: hotels[0]?.city || brief.hotelBook?.city || brief.destination || undefined,
          checkIn: brief.start,
          checkOut: brief.end,
          rooms: [{ adults: brief.travellers || 2, children: [] }],
        });
        if (found.ok && found.hotels.length) hotels = found.hotels;
      } catch {
        /* le catalogue déjà coté reste le repli */
      }
    }
  }
  const hotelName =
    hotels[0]?.hotelName ||
    brief?.hotelChosen?.hotelName ||
    brief?.hotelBook?.hotelName ||
    hotelNameFromHistory(input.history) ||
    "";
  const already = confirmedHotelStay(
    input.dossier,
    hotelName,
    brief?.start || brief?.hotelBook?.checkIn || "",
    brief?.end || brief?.hotelBook?.checkOut || ""
  );
  if (already && (followup || payNow || hotelBookResumeAsk(input.message))) {
    const reply = hotelBookConfirmCopy({
      hotelName: already.hotelName,
      room: displayRoomLabel(already.room) || already.room,
      dates: already.dates,
      amount: already.amount,
      confirmation: already.confirmation,
      reference: already.reference,
      payMethod: payNow === "card" || hotelPayFromHistory(input.history) === "card" ? "card" : "agency",
    });
    const packed = packBubbles({
      text: reply,
      opening: conciergeOpening(input.history, input.now),
      firstName: input.firstName,
      lang: input.lang,
    });
    const body = packed.length ? packed : [withConciergeSignature(reply)];
    return {
      turn: {
        handoff: null,
        bookingId: input.stayId,
        text: body.join("\n\n"),
        messages: body,
        cover: null,
        mediaUrls: [],
        optOut: false,
        access: false,
        tools: ["reserver_hotel"],
      },
      brief: brief ? { ...brief, hotelBook: null } : brief,
    };
  }
  const booked = bookedHotelNote(
    input.dossier,
    hotels[0]?.hotelName || brief?.hotelChosen?.hotelName || "",
    hotels[0]?.city || brief?.destination || "",
    brief?.start || "",
    brief?.end || "",
    input.lang
  );
  const plan = planHotelBookTurn({
    message: input.message,
    hotels,
    chosen: brief?.hotelChosen,
    pending: brief?.hotelBook,
    checkIn: brief?.start || "",
    checkOut: brief?.end || "",
    access: input.access,
    now: input.now,
    bookedRoom: booked.room,
    bookedWhen: booked.when,
    quoted: input.quoted,
    history: input.history,
  });
  if (plan.kind === "pass" && nightAsk && hotels.length && brief?.start && brief.end) {
    const reply = hotelOfferText({
      destination: brief.destination || hotels[0]?.city || hotels[0]?.hotelName || "",
      checkIn: brief.start,
      checkOut: brief.end,
      hotels,
      lang: input.lang === "en" ? "en" : "fr",
      adults: brief.travellers || 2,
      bookedRoom: booked.room,
      bookedWhen: booked.when,
    });
    const packed = packBubbles({
      text: reply,
      opening: conciergeOpening(input.history, input.now),
      firstName: input.firstName,
      lang: input.lang,
    });
    const body = packed.length ? packed : [withConciergeSignature(reply)];
    return {
      turn: {
        handoff: null,
        bookingId: input.stayId,
        text: body.join("\n\n"),
        messages: body,
        cover: null,
        mediaUrls: [],
        optOut: false,
        access: false,
        tools: ["recherche_hotels"],
        interactive: hotelRoomInteractive({
          body: body[0] || reply,
          hotels,
          lang: input.lang === "en" ? "en" : "fr",
        }),
      },
      brief: {
        phone: brief.phone || "",
        destination: brief.destination || null,
        start: brief.start,
        end: brief.end,
        travellers: brief.travellers || 2,
        budget: brief.budget || null,
        wishes: brief.wishes || null,
        stage: "ready",
        origin: brief.origin,
        flightPick: brief.flightPick,
        hotelPick: hotels,
        hotelChosen: null,
        hotelBook: null,
      },
    };
  }
  if (plan.kind === "pass") return null;
  const baseBrief = (patch: Partial<TripBrief>): TripBrief => ({
    phone: brief?.phone || "",
    destination: brief?.destination || null,
    start: brief?.start || null,
    end: brief?.end || null,
    travellers: brief?.travellers || null,
    budget: brief?.budget || null,
    wishes: brief?.wishes || null,
    stage: "ready",
    origin: brief?.origin,
    flightPick: brief?.flightPick,
    hotelPick: hotels.length ? hotels : brief?.hotelPick,
    hotelChosen: brief?.hotelChosen,
    hotelBook: brief?.hotelBook,
    ...patch,
  });
  const signed = (
    text: string,
    handoff: ConciergeTurn["handoff"] = null,
    interactive: ConciergeTurn["interactive"] = null
  ): ConciergeTurn => {
    const packed = packBubbles({
      text,
      opening: conciergeOpening(input.history, input.now),
      firstName: input.firstName,
      lang: input.lang,
    });
    const body = packed.length ? packed : [withConciergeSignature(text)];
    return {
      handoff,
      bookingId: input.stayId,
      text: body.join("\n\n"),
      messages: body,
      cover: null,
      mediaUrls: [],
      optOut: false,
      access: false,
      tools: ["reserver_hotel"],
      interactive,
    };
  };
  if (plan.kind === "refuse-card" || plan.kind === "need-room" || plan.kind === "ask-pay") {
    const interactive =
      plan.kind === "need-room" || plan.kind === "ask-pay"
        ? planHotelBookInteractive({
            kind: plan.kind,
            reply: plan.reply,
            pending: plan.kind === "ask-pay" ? plan.pending : brief?.hotelBook,
            hotels,
            lang: input.lang === "en" ? "en" : "fr",
          })
        : null;
    return {
      turn: signed(plan.reply, null, interactive),
      brief: plan.kind === "ask-pay" ? baseBrief({ hotelBook: plan.pending, hotelPick: hotels.length ? hotels : brief?.hotelPick }) : brief,
    };
  }
  if (plan.kind === "price-declined") {
    return { turn: signed(plan.reply), brief: brief ? { ...brief, hotelBook: null } : brief };
  }
  if (plan.kind === "price-changed") {
    return {
      turn: signed(
        plan.reply,
        null,
        planHotelBookInteractive({
          kind: "price-changed",
          reply: plan.reply,
          pending: plan.pending,
          hotels,
          lang: input.lang === "en" ? "en" : "fr",
        })
      ),
      brief: baseBrief({ hotelBook: plan.pending, hotelPick: hotels.length ? hotels : brief?.hotelPick }),
    };
  }
  if (plan.kind === "handoff") {
    return { turn: signed(plan.reply, "question"), brief };
  }
  if (plan.kind === "recap") {
    return {
      turn: signed(
        plan.reply,
        null,
        planHotelBookInteractive({
          kind: "recap",
          reply: plan.reply,
          pending: plan.pending,
          hotels,
          lang: input.lang === "en" ? "en" : "fr",
        })
      ),
      brief: baseBrief({ hotelChosen: plan.chosen, hotelBook: plan.pending }),
    };
  }
  if (plan.kind === "execute") {
    if (!hotelBookEligible(input.access) || !input.bookHotel) {
      return { turn: signed("Je transmets à l’équipe Travel BA.", "question"), brief };
    }
    const done = await input.bookHotel({ pending: plan.pending, pay: plan.pay });
    if (done.priceChanged && done.pending) {
      return {
        turn: signed(
          done.reply,
          null,
          planHotelBookInteractive({
            kind: "price-changed",
            reply: done.reply,
            pending: done.pending,
            hotels,
            lang: input.lang === "en" ? "en" : "fr",
          })
        ),
        brief: baseBrief({ hotelBook: done.pending, hotelPick: hotels.length ? hotels : brief?.hotelPick }),
      };
    }
    if (!done.booked && done.pending) {
      return {
        turn: signed(
          done.reply,
          null,
          planHotelBookInteractive({
            kind: "recap",
            reply: done.reply,
            pending: done.pending,
            hotels,
            lang: input.lang === "en" ? "en" : "fr",
          })
        ),
        brief: baseBrief({ hotelBook: done.pending, hotelPick: hotels.length ? hotels : brief?.hotelPick }),
      };
    }
    return {
      turn: signed(done.reply, done.ok ? null : "question"),
      brief: baseBrief({ hotelBook: done.booked || plan.pay === "card" ? null : plan.pending }),
    };
  }
  return null;
}

function foreignReference(message: string, dossier: ConciergeDossier) {
  const known = new Set(dossier.stays.map((stay) => stay.reference.toUpperCase()));
  const refs = message.match(/TB-\d{4}-\d+/gi) || [];
  return refs.some((ref) => !known.has(ref.toUpperCase()));
}

export async function planPhase2(input: {
  phone: string;
  message: string;
  dossier: ConciergeDossier;
  history?: ConciergeHistoryTurn[];
  brief?: TripBrief | null;
  generate?: ConciergeGenerator;
  knowledge?: KnowledgeChunk[];
  mode?: SearchMode;
  catalog?: HotelDirectoryEntry[];
  balance?: number | null;
  currency?: string;
  stayStart?: string | null;
  stayEnd?: string | null;
  now?: Date;
  lastInbound?: Date | null;
  pending?: ConciergePending[];
  agent?: AgentContext | null;
  engineGenerate?: EngineGenerate;
  engineEnv?: Record<string, string | undefined>;
  web?: WebProvider;
  heldStays?: HeldStay[];
  searchFlights?: FlightSearchFn;
  flightEnv?: Record<string, string | undefined>;
  searchHotels?: HotelStaySearchFn;
  hotelEnv?: Record<string, string | undefined>;
  travelers?: EngineTraveler[];
  checkins?: EngineCheckin[];
  memory?: ConciergeMemoryFact[];
  searchHistory?: (input: {
    query?: string;
    destination?: string;
    depuis?: string;
    jusqua?: string;
  }) => Promise<HistoryHit[]>;
  saveMemory?: (row: { kind: string; fact: string; source?: string }) => Promise<{ saved: boolean }>;
  hotelAccess?: HotelBookAccess | null;
  customerId?: string | null;
  bookHotel?: (input: { pending: HotelBookPending; pay: "agency" | "card" }) => Promise<HotelBookRunResult>;
  quoted?: string | null;
}): Promise<Phase2Result> {
  const now = input.now || new Date();
  const lang: ReplyLang = messageLanguage(input.message);
  const history = input.history || [];
  const briefIn = activeConciergeBrief({
    brief: input.brief,
    message: input.message,
    dossier: input.dossier,
    now,
  });
  const snippets = rankKnowledge(input.knowledge || [], input.message, 3);
  const facts = knowledgePrompt(snippets.filter((item) => !item.toneOnly));
  let turn: ConciergeTurn;
  let brief: TripBrief | null = briefIn;
  let proposal: ProposalDraft | null = null;
  let actions: AgentAction[] = [];
  let hotelCase = false;
  let webProvider = "none";

  const engineOff = conciergeEngineMode(input.engineEnv) === "off";
  const live = !engineOff && (Boolean(input.engineGenerate) || conciergeEngineCanSpeak(input.engineEnv));
  const newTrip = isNewTripTurn(input.message, history) || planNewStayTurn({ message: input.message, history, dossier: input.dossier, now });
  const stayId = newTrip
    ? stayIdForNewTrip(input.message, history, input.dossier, now)
    : stayForAction(input.message, input.dossier, now)?.id || orderStays(input.dossier.stays, now)[0]?.id || null;

  const booked = await applyHotelBook({
    message: input.message,
    brief: briefIn,
    access: input.hotelAccess,
    now,
    stayId,
    bookHotel: input.bookHotel,
    lang: lang === "en" ? "en" : "fr",
    firstName: input.dossier.firstName,
    history,
    dossier: input.dossier,
    quoted: input.quoted,
    searchHotels: input.searchHotels,
  });
  if (booked) {
    return {
      turn: attachChoiceInteractive(booked.turn, lang === "en" ? "en" : "fr"),
      brief: booked.brief,
      proposal: null,
      followups: [],
      marks: qualityMarks({
        phone: input.phone,
        message: input.message,
        handoff: booked.turn.handoff,
        foreignReference: foreignReference(input.message, input.dossier),
        at: now.toISOString(),
      }),
      knowledge: knowledgePrompt(snippets),
      actions: [],
      hotelCase: false,
      webProvider: "none",
    };
  }

  if (asksBookedHotelFact(input.message)) {
    const fact = answerStayQuestion(input.message, input.dossier, now);
    if (fact) {
      turn = signedFactTurn(fact, stayId, ["faits_dossier"]);
    }
  }

  const tripTurn = planNewStayTurn({ message: input.message, history, dossier: input.dossier, now });
  if (!turn! && tripTurn) {
    turn = tripTurn;
  }

  if (turn!) {
    /* question factuelle sur le dossier : un seul message, sans catalogue */
  } else if (live) {
    const engine = await runConciergeEngine({
      message: input.message,
      dossier: input.dossier,
      history,
      now,
      generate: input.engineGenerate,
      web: input.web || resolveWebProvider(input.engineEnv || process.env),
      travelers: input.travelers,
      checkins: input.checkins,
      pieces: input.agent?.sources,
      documents: input.agent?.documents,
      memory: input.memory,
      searchHistory: input.searchHistory,
      saveMemory: input.saveMemory,
      searchFlights: input.searchFlights,
      flightEnv: input.flightEnv || input.engineEnv,
      searchHotels: input.searchHotels,
      hotelEnv: input.hotelEnv || input.engineEnv,
      hotelPick: briefIn?.hotelPick,
      hotelAccess: input.hotelAccess,
      quoted: input.quoted,
      hotelStay:
        briefIn?.start && briefIn?.end
          ? { checkIn: briefIn.start, checkOut: briefIn.end, rooms: 1, adults: briefIn.travellers || 2 }
          : null,
      hotelBook: briefIn?.hotelBook || null,
      hotelChosen: briefIn?.hotelChosen || null,
      bookHotel: input.bookHotel,
      bookedRoom: bookedHotelNote(
        input.dossier,
        briefIn?.hotelPick?.[0]?.hotelName || briefIn?.hotelChosen?.hotelName || "",
        briefIn?.hotelPick?.[0]?.city || briefIn?.destination || "",
        briefIn?.start || "",
        briefIn?.end || "",
        lang === "en" ? "en" : "fr"
      ).room,
      bookedWhen: bookedHotelNote(
        input.dossier,
        briefIn?.hotelPick?.[0]?.hotelName || briefIn?.hotelChosen?.hotelName || "",
        briefIn?.hotelPick?.[0]?.city || briefIn?.destination || "",
        briefIn?.start || "",
        briefIn?.end || "",
        lang === "en" ? "en" : "fr"
      ).when,
    });
    webProvider = webProviderLogName(engine.webProvider);
    actions = engine.actions || [];
    if (engine.optOut || engine.access) {
      turn = {
        handoff: null,
        bookingId: stayId,
        text: withConciergeSignature(engine.reply || "Je vous écoute."),
        messages: [withConciergeSignature(engine.reply || "Je vous écoute.")],
        cover: null,
        optOut: engine.optOut,
        access: engine.access,
        tools: engine.tools,
      };
    } else {
      const usable =
        (engine.hotelBooked && Boolean(engine.reply.trim()) && !leakInText(engine.reply)) ||
        (Boolean(engine.reply.trim()) && !engine.blocked && !engine.skipped && !leakInText(engine.reply));
      if (usable) {
        const packed = packBubbles({
          text: engine.reply,
          opening: conciergeOpening(history, now),
          firstName: input.dossier.firstName,
          lang,
        });
        const photos = asksHotelPhotos(input.message)
          ? (engine.mediaUrls.length ? engine.mediaUrls : hotelPhotosFromOptions(engine.hotels.length ? engine.hotels : briefIn?.hotelPick || [], 4))
          : engine.mediaUrls;
        const signed = packed.length ? packed : [withConciergeSignature(engine.reply)];
        turn = {
          handoff: engine.handoff,
          bookingId: engine.bookingId || stayId,
          text: signed.join("\n\n"),
          messages: signed,
          cover: photos[0] || null,
          mediaUrls: photos.slice(0, 4),
          photoCaptions: hotelPhotoCaptions(photos.slice(0, 4), engine.hotels.length ? engine.hotels : briefIn?.hotelPick || [], lang === "en" ? "en" : "fr"),
          optOut: false,
          access: false,
          tools: engine.tools,
        };
        if (engine.hotels.length && (engine.tools || []).includes("recherche_hotels")) {
          brief = {
            phone: input.phone,
            destination: briefIn?.destination || engine.hotels[0]?.city || engine.hotels[0]?.hotelName || null,
            start: engine.hotelStay?.checkIn || briefIn?.start || null,
            end: engine.hotelStay?.checkOut || briefIn?.end || null,
            travellers: engine.hotelStay?.adults || briefIn?.travellers || 2,
            budget: briefIn?.budget || null,
            wishes: briefIn?.wishes || null,
            stage: "ready",
            origin: briefIn?.origin,
            flightPick: briefIn?.flightPick,
            hotelPick: engine.hotels,
            hotelChosen: briefIn?.hotelChosen || null,
            hotelBook: briefIn?.hotelBook || null,
          };
          const afterSearch = await applyHotelBook({
            message: input.message,
            brief,
            access: input.hotelAccess,
            now,
            stayId,
            bookHotel: input.bookHotel,
            lang: lang === "en" ? "en" : "fr",
            firstName: input.dossier.firstName,
            history,
            dossier: input.dossier,
            quoted: input.quoted,
            searchHotels: input.searchHotels,
          });
          if (afterSearch) {
            turn = afterSearch.turn;
            brief = afterSearch.brief;
          }
        } else if (briefIn) {
          brief = briefIn;
        }
        if (engine.hotelBook) {
          brief = {
            phone: input.phone,
            destination: brief?.destination || briefIn?.destination || engine.hotelBook.city || engine.hotelBook.hotelName,
            start: engine.hotelBook.checkIn || brief?.start || briefIn?.start || null,
            end: engine.hotelBook.checkOut || brief?.end || briefIn?.end || null,
            travellers: brief?.travellers || briefIn?.travellers || 2,
            budget: brief?.budget || briefIn?.budget || null,
            wishes: brief?.wishes || briefIn?.wishes || null,
            stage: "ready",
            origin: brief?.origin || briefIn?.origin,
            flightPick: brief?.flightPick || briefIn?.flightPick,
            hotelPick: brief?.hotelPick || briefIn?.hotelPick || engine.hotels,
            hotelChosen: brief?.hotelChosen || briefIn?.hotelChosen || null,
            hotelBook: engine.hotelBooked ? null : engine.hotelBook,
          };
        } else if (engine.hotelBooked && brief) {
          brief = { ...brief, hotelBook: null };
        }
        if (engine.hotelBooked) {
          turn = { ...turn, handoff: null };
        }
      } else {
        const fact = answerStayQuestion(input.message, input.dossier, now);
        if (fact) {
          const packed = packBubbles({
            text: fact,
            opening: conciergeOpening(history, now),
            firstName: input.dossier.firstName,
            lang,
          });
          const text = packed.join("\n\n") || withConciergeSignature(fact);
          turn = {
            handoff: null,
            bookingId: stayId,
            text,
            messages: packed.length ? packed : [text],
            cover: null,
            optOut: false,
            access: false,
            tools: ["faits_dossier"],
          };
        } else {
          turn = await planConciergeConversation({
            message: input.message,
            dossier: input.dossier,
            history,
            generate: input.generate,
            knowledge: facts,
            now,
            pending: input.pending,
            quoted: input.quoted,
          });
        }
      }
    }
    if (isShortAck(input.message) && lastOutboundAskedConfirm(history) && !turn.handoff) {
      turn = { ...turn, handoff: "question" };
    }
    if (asksHotelDesk(input.message)) {
      const hotel = await planConciergeAgent({
        message: input.message,
        dossier: input.dossier,
        now,
        context: input.agent,
      });
      if (hotel?.hotelCase) {
        hotelCase = true;
        proposal = hotel.proposal;
        actions = [...actions, ...hotel.actions];
      }
    }
  } else {
    const agent = await planConciergeAgent({
      message: input.message,
      dossier: input.dossier,
      now,
      context: input.agent,
    });
    const travel =
      agent || asksAddonService(input.message)
        ? null
        : await planTravelAsk({
            phone: input.phone,
            message: input.message,
            dossier: input.dossier,
            history,
            brief: briefIn,
            heldStays: input.heldStays,
            now,
            searchFlights: input.searchFlights,
            flightEnv: input.flightEnv || input.engineEnv,
            searchHotels: input.searchHotels,
            hotelEnv: input.hotelEnv || input.engineEnv,
          });

    if (agent) {
      turn = agent.turn;
      proposal = agent.proposal;
      actions = agent.actions;
      hotelCase = agent.hotelCase;
    } else if (travel) {
      brief = travel.brief;
      proposal = travel.proposal;
      turn = travel.turn;
    } else {
      const fact = answerStayQuestion(input.message, input.dossier, now);
      if (fact) {
        const packed = packBubbles({
          text: fact,
          opening: conciergeOpening(history, now),
          firstName: input.dossier.firstName,
          lang,
        });
        const text = packed.join("\n\n") || withConciergeSignature(fact);
        turn = {
          handoff: null,
          bookingId: stayId,
          text,
          messages: packed.length ? packed : [text],
          cover: null,
          optOut: false,
          access: false,
          tools: ["faits_dossier"],
        };
      } else {
        turn = await planConciergeConversation({
          message: input.message,
          dossier: input.dossier,
          history,
          generate: input.generate,
          knowledge: facts,
          now,
          pending: input.pending,
          quoted: input.quoted,
        });
      }
      if (turn.handoff === "quote" && !isServiceQuote(input.message) && !contestsOffTopic(input.message)) {
        const late = await planTravelAsk({
          phone: input.phone,
          message: input.message,
          dossier: input.dossier,
          history,
          brief: briefIn,
          heldStays: input.heldStays,
          now,
          searchFlights: input.searchFlights,
          flightEnv: input.flightEnv || input.engineEnv,
          searchHotels: input.searchHotels,
          hotelEnv: input.hotelEnv || input.engineEnv,
        });
        if (late) {
          brief = late.brief;
          proposal = late.proposal;
          turn = late.turn;
        }
      }
    }
  }

  if (
    hotelBookEligible(input.hotelAccess) &&
    !(turn.tools || []).includes("reserver_hotel") &&
    (hotelBookResumeAsk(input.message) ||
      parseHotelPayChoice(input.message) ||
      isHotelPriceDecline(input.message) ||
      isHotelOtherDateAsk(input.message) ||
      asksHotelNightBooking(input.message) ||
      Boolean(brief?.hotelBook?.awaitingPriceConfirm))
  ) {
    const lateBook = await applyHotelBook({
      message: input.message,
      brief: brief || briefIn,
      access: input.hotelAccess,
      now,
      stayId,
      bookHotel: input.bookHotel,
      lang: lang === "en" ? "en" : "fr",
      firstName: input.dossier.firstName,
      history,
      dossier: input.dossier,
      quoted: input.quoted,
      searchHotels: input.searchHotels,
    });
    if (lateBook) {
      turn = lateBook.turn;
      brief = lateBook.brief;
    }
  }

  if (turn.handoff === "payment") {
    proposal = paymentDraft({
      balance: input.balance ?? input.dossier.balances[0]?.balance ?? null,
      currency: input.currency || input.dossier.balances[0]?.currency || "EUR",
      phone: input.phone,
    });
  }
  const help = turn.handoff || asksAddonService(input.message) || live ? null : inTripHelp(input.message);
  if (help === "delay" || help === "transfer" || help === "restaurant") {
    const kind = help === "restaurant" ? "restaurant" : help === "transfer" ? "transfer" : "help";
    if (!proposal) proposal = serviceDraft(kind, input.message);
    if (!turn.handoff) {
      turn = { ...turn, handoff: help === "transfer" ? "chauffeur" : "question" };
    }
  }

  if (asksHotelCatalogFormat(input.message) && (brief?.hotelPick || []).length) {
    const recap = hotelOfferText({
      destination: brief?.destination || brief?.hotelPick?.[0]?.city || "",
      checkIn: brief?.start || "",
      checkOut: brief?.end || "",
      hotels: brief?.hotelPick || [],
      lang: lang === "en" ? "en" : "fr",
      adults: brief?.travellers || 2,
    });
    turn = signedFactTurn(recap, stayId, ["format_catalogue"]);
  }

  turn = attachHotelCatalog({
    turn,
    brief,
    dossier: input.dossier,
    message: input.message,
    lang: lang === "en" ? "en" : "fr",
  });
  if (turn.handoff === "quote" || newTrip) {
    const cleaned = stripConfirmContradiction(turn.text, { dropReserved: true, dropAsk: true });
    turn = { ...turn, text: cleaned, messages: [cleaned], interactive: null };
  }

  turn = attachChoiceInteractive(turn, lang === "en" ? "en" : "fr");

  if (shouldHandleSelfBookedFlight(input.message, input.dossier, now)) {
    const reply = selfBookedFlightReply({ message: input.message, dossier: input.dossier, now });
    if (reply) {
      const signed = withConciergeSignature(reply);
      const interactive = selfBookedFlightInteractive(signed, lang === "en" ? "en" : "fr");
      turn = {
        ...turn,
        handoff: "change",
        bookingId: stayId,
        text: signed,
        messages: [signed],
        cover: null,
        tools: [...new Set([...(turn.tools || []), "ouvrir_demande"])],
        interactive,
      };
    }
  } else if (givesSelfBookedFlightDetails(input.message, input.dossier, now, history)) {
    const reply = selfBookedFlightDetailsReply({ message: input.message, dossier: input.dossier, now });
    if (reply) {
      const signed = withConciergeSignature(reply);
      turn = {
        ...turn,
        handoff: "change",
        bookingId: stayId,
        text: signed,
        messages: [signed],
        cover: null,
        tools: [...new Set([...(turn.tools || []), "ouvrir_demande"])],
        interactive: null,
      };
    }
  }

  if (
    givesSelfBookedFlightDetails(input.message, input.dossier, now, history) ||
    /(?:c['’]est|est|a été) transmis(?:e)?|transmis(?:e)? à l['’]équipe/i.test(turn.text)
  ) {
    const cleaned = withConciergeSignature(stripConfirmContradiction(turn.text, { dropReserved: true, dropAsk: true }));
    turn = {
      ...turn,
      text: cleaned,
      messages: [cleaned],
      interactive:
        turn.interactive && /souhaitez-vous que je transmette/i.test(turn.interactive.body || "")
          ? null
          : turn.interactive,
    };
  }

  if (!turn.interactive && !turn.hotelCatalog) {
    const transmit = agencyTransmitInteractive(turn.text, lang === "en" ? "en" : "fr");
    if (transmit) turn = { ...turn, interactive: transmit };
  }

  const touch = factsFromDossier(input.dossier, now);
  const followups = planFollowups({
    now,
    lastInbound: input.lastInbound ?? null,
    stayStart: input.stayStart ?? touch?.stay.startDate ?? null,
    stayEnd: input.stayEnd ?? touch?.stay.endDate ?? null,
    briefOpen: Boolean(brief && brief.stage !== "ready"),
    firstName: touch?.firstName,
    stay: touch?.stay,
    lang: touch?.lang,
    facts: touch?.facts,
    slot: touch?.bookingId,
    bookingId: touch?.bookingId,
  });
  return {
    turn,
    brief,
    proposal,
    followups,
    marks: qualityMarks({
      phone: input.phone,
      message: input.message,
      handoff: turn.handoff,
      foreignReference: foreignReference(input.message, input.dossier),
      at: now.toISOString(),
    }),
    knowledge: knowledgePrompt(snippets),
    actions,
    hotelCase,
    webProvider,
  };
}

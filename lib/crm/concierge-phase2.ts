import type { ConciergeDossier, ConciergePending, ConciergeTurn, ReplyLang } from "@/lib/crm/whatsapp-concierge";
import { asksAddonService, contestsOffTopic, isServiceQuote, messageLanguage } from "@/lib/crm/whatsapp-concierge";

import { planConciergeConversation, type ConciergeGenerator, type ConciergeHistoryTurn } from "@/lib/crm/whatsapp-conversation";
import { inTripHelp, planFollowups, type PlannedFollowup, type ProposalDraft, type TripBrief } from "@/lib/crm/concierge-journey";
import { planTravelAsk, type HeldStay } from "@/lib/crm/concierge-travel-ask";
import type { FlightSearchFn } from "@/lib/crm/concierge-flight-search";
import type { HotelStaySearchFn } from "@/lib/crm/concierge-hotel-search";
import { factsFromDossier } from "@/lib/crm/concierge-touchpoints";
import { paymentDraft, serviceDraft } from "@/lib/crm/concierge-proposals";
import { rankKnowledge, knowledgePrompt, type KnowledgeChunk } from "@/lib/crm/concierge-knowledge";
import { qualityMarks, type QualityMark } from "@/lib/crm/concierge-quality";
import type { SearchMode } from "@/lib/crm/concierge-search";
import type { HotelDirectoryEntry } from "@/lib/crm/hotel-catalog";
import { planConciergeAgent, type AgentAction, type AgentContext } from "@/lib/crm/concierge-agent";
import { asksHotelDesk } from "@/lib/crm/concierge-hotel-case";
import { stayForAction } from "@/lib/crm/concierge-act";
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
import { hotelPhotoCaptions, hotelPhotosFromOptions } from "@/lib/crm/concierge-hotel-search";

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
  const stayId =
    stayForAction(input.message, input.dossier, now)?.id || orderStays(input.dossier.stays, now)[0]?.id || null;

  if (live) {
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
      const usable = Boolean(engine.reply.trim()) && !engine.blocked && !engine.skipped && !leakInText(engine.reply);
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
        if (engine.hotels.length) {
          brief = {
            phone: input.phone,
            destination: briefIn?.destination || engine.hotels[0]?.city || engine.hotels[0]?.hotelName || null,
            start: briefIn?.start || null,
            end: briefIn?.end || null,
            travellers: briefIn?.travellers ?? 2,
            budget: briefIn?.budget || null,
            wishes: briefIn?.wishes || null,
            stage: "ready",
            origin: briefIn?.origin,
            flightPick: briefIn?.flightPick,
            hotelPick: engine.hotels,
            hotelChosen: briefIn?.hotelChosen || null,
          };
        } else if (briefIn) {
          brief = briefIn;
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

import type { ConciergeDossier, ConciergePending, ConciergeTurn, ReplyLang } from "@/lib/crm/whatsapp-concierge";
import { asksAddonService, classifyHandoff, contestsOffTopic, isServiceQuote, messageLanguage } from "@/lib/crm/whatsapp-concierge";
import { planConciergeConversation, type ConciergeGenerator, type ConciergeHistoryTurn } from "@/lib/crm/whatsapp-conversation";
import { advanceJourney, inTripHelp, planFollowups, type PlannedFollowup, type ProposalDraft, type TripBrief } from "@/lib/crm/concierge-journey";
import { factsFromDossier } from "@/lib/crm/concierge-touchpoints";
import { paymentDraft, serviceDraft } from "@/lib/crm/concierge-proposals";
import { rankKnowledge, knowledgePrompt, type KnowledgeChunk } from "@/lib/crm/concierge-knowledge";
import { qualityMarks, type QualityMark } from "@/lib/crm/concierge-quality";
import type { SearchMode } from "@/lib/crm/concierge-search";
import type { HotelDirectoryEntry } from "@/lib/crm/hotel-catalog";
import { planConciergeAgent, type AgentAction, type AgentContext } from "@/lib/crm/concierge-agent";
import { conciergeEngineCanSpeak, runConciergeEngine, type EngineGenerate } from "@/lib/crm/concierge-engine";
import { conciergeOpening, packBubbles } from "@/lib/concierge/bubbles";
import { leakInText } from "@/lib/crm/concierge-guard";
import { answerStayQuestion } from "@/lib/crm/concierge-trip-facts";
import { withConciergeSignature } from "@/lib/crm/whatsapp";

export type Phase2Result = {
  turn: ConciergeTurn;
  brief: TripBrief | null;
  proposal: ProposalDraft | null;
  followups: PlannedFollowup[];
  marks: QualityMark[];
  knowledge: string;
  actions: AgentAction[];
  hotelCase: boolean;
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
}): Promise<Phase2Result> {
  const now = input.now || new Date();
  const lang: ReplyLang = messageLanguage(input.message);
  const history = input.history || [];
  const act = classifyHandoff(input.message);
  const briefOpen = Boolean(input.brief && input.brief.stage !== "ready");
  const discovering = input.message.trim().length > 0 && (act === "quote" || (briefOpen && !act));
  const snippets = rankKnowledge(input.knowledge || [], input.message, 3);
  const facts = knowledgePrompt(snippets.filter((item) => !item.toneOnly));
  let turn: ConciergeTurn;
  let brief: TripBrief | null = input.brief || null;
  let proposal: ProposalDraft | null = null;
  let actions: AgentAction[] = [];
  let hotelCase = false;

  const agent = discovering
    ? null
    : await planConciergeAgent({
        message: input.message,
        dossier: input.dossier,
        now,
        context: input.agent,
      });

  if (agent) {
    turn = agent.turn;
    proposal = agent.proposal;
    actions = agent.actions;
    hotelCase = agent.hotelCase;
  } else if (discovering && act !== "quote") {
    const step = await advanceJourney({
      phone: input.phone,
      message: input.message,
      brief: input.brief,
      lang,
      mode: input.mode,
      catalog: input.catalog,
      now,
    });
    brief = step.brief;
    proposal = step.proposal;
    turn = {
      handoff: "quote",
      bookingId: null,
      text: step.reply,
      messages: [step.reply],
      cover: null,
      optOut: false,
      access: false,
    };
  } else {
    const live = Boolean(input.engineGenerate) || conciergeEngineCanSpeak(input.engineEnv);
    let engineTurn: ConciergeTurn | null = null;
    if (live) {
      const engine = await runConciergeEngine({
        message: input.message,
        dossier: input.dossier,
        history,
        now,
        generate: input.engineGenerate,
      });
      const usable =
        Boolean(engine.reply.trim()) &&
        !engine.blocked &&
        !engine.skipped &&
        !engine.access &&
        !engine.optOut &&
        !leakInText(engine.reply);
      if (usable) {
        const packed = packBubbles({
          text: engine.reply,
          opening: conciergeOpening(history, now),
          firstName: input.dossier.firstName,
          lang,
        });
        engineTurn = {
          handoff: engine.handoff,
          bookingId: input.dossier.stays.length === 1 ? input.dossier.stays[0].id : null,
          text: packed.join("\n\n"),
          messages: packed,
          cover: null,
          optOut: false,
          access: false,
          tools: engine.tools,
        };
      }
    }
    const fact = engineTurn ? null : answerStayQuestion(input.message, input.dossier, now);
    if (engineTurn) {
      turn = engineTurn;
    } else if (fact) {
      const packed = packBubbles({
        text: fact,
        opening: conciergeOpening(history, now),
        firstName: input.dossier.firstName,
        lang,
      });
      const text = packed.join("\n\n") || withConciergeSignature(fact);
      turn = {
        handoff: null,
        bookingId: input.dossier.stays.length === 1 ? input.dossier.stays[0].id : null,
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
      const step = await advanceJourney({
        phone: input.phone,
        message: input.message,
        brief: input.brief,
        lang,
        mode: input.mode,
        catalog: input.catalog,
        now,
      });
      brief = step.brief;
      proposal = step.proposal;
      turn = { ...turn, text: step.reply, messages: [step.reply], cover: null };
    }
  }

  if (!agent && turn.handoff === "payment") {
    proposal = paymentDraft({
      balance: input.balance ?? input.dossier.balances[0]?.balance ?? null,
      currency: input.currency || input.dossier.balances[0]?.currency || "EUR",
      phone: input.phone,
    });
  }
  const help = agent || turn.handoff || asksAddonService(input.message) ? null : inTripHelp(input.message);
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
  };
}

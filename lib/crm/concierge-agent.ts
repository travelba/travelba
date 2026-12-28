import { withConciergeSignature } from "./whatsapp";
import { isConciergeStop, isSimpleThanks, messageLanguage, type ConciergeDossier, type ConciergeTurn } from "./whatsapp-concierge";
import type { ProposalDraft } from "./concierge-journey";
import { leakInText, type ExternalSource } from "./concierge-guard";
import {
  investigateCorpus,
  investigationFallback,
  investigationNeed,
  investigationReply,
} from "./concierge-investigate";
import {
  classifyAgentAction,
  flightForAction,
  flightStatusFallback,
  matchShareCompanion,
  pickResendDocuments,
  sensitiveResendAsked,
  stayForAction,
  type AgentDocument,
  type FlightLookup,
  type ShareCompanion,
} from "./concierge-act";
import {
  asksHotelDesk,
  asksLateCheckout,
  draftHotelCase,
  hotelClientAck,
  hotelDeskKind,
  hotelFactsForClient,
  lateCheckoutClientAck,
  resolveHotelDeskTarget,
} from "./concierge-hotel-case";
import { commercialClientReply, commercialDraftBody, commercialKind, qualifyCommercial } from "./concierge-commercial";

export type AgentHotelHint = {
  hotel: string;
  itemId: string | null;
  recipients: string[];
  guest: string;
  reference: string;
  dates: string;
  existingSubject?: string | null;
};

export type AgentContext = {
  sources: ExternalSource[];
  documents: AgentDocument[];
  companions: ShareCompanion[];
  hotel?: AgentHotelHint | null;
  lookupFlight?: FlightLookup;
  flightApiConfigured?: boolean;
};

export type AgentAction =
  | { kind: "resend_ticket"; bookingId: string; documentIds: string[] }
  | { kind: "resend_boarding"; bookingId: string; documentIds: string[] }
  | { kind: "share_stay"; bookingId: string; companionId: string }
  | { kind: "audit"; summary: string; bookingId: string | null };

export type AgentPlan = {
  turn: ConciergeTurn;
  proposal: (ProposalDraft & { payload?: Record<string, unknown> }) | null;
  actions: AgentAction[];
  hotelCase: boolean;
};

function signedTurn(text: string, bookingId: string | null, tools: string[], handoff: ConciergeTurn["handoff"] = null): ConciergeTurn {
  const body = withConciergeSignature(text);
  return {
    handoff,
    bookingId,
    text: body,
    messages: [body],
    cover: null,
    optOut: false,
    access: false,
    tools,
  };
}

function safeClient(text: string) {
  if (!leakInText(text)) return text;
  return "Je n’ai pas cette précision dans votre dossier.";
}

export async function planConciergeAgent(input: {
  message: string;
  dossier: ConciergeDossier;
  now?: Date;
  context?: AgentContext | null;
}): Promise<AgentPlan | null> {
  const message = input.message.trim();
  if (!message || isConciergeStop(message) || isSimpleThanks(message)) return null;
  const now = input.now || new Date();
  const context = input.context || { sources: [], documents: [], companions: [] };
  const stay = stayForAction(message, input.dossier, now);

  if (sensitiveResendAsked(message)) {
    return {
      turn: signedTurn("Je ne renvoie ni pièce d’identité ni document financier depuis ici.", stay?.id || null, ["refus_piece"]),
      proposal: null,
      actions: [{ kind: "audit", summary: "Renvoi refusé : pièce sensible.", bookingId: stay?.id || null }],
      hotelCase: false,
    };
  }

  const action = classifyAgentAction(message);
  if (action === "resend_access") return null;

  if (action === "resend_ticket" || action === "resend_boarding") {
    if (!stay) {
      return {
        turn: signedTurn("Sur quel séjour dois-je renvoyer ce document ?", null, ["renvoi_piece"]),
        proposal: null,
        actions: [],
        hotelCase: false,
      };
    }
    const docs = pickResendDocuments(action === "resend_boarding" ? "boarding" : "ticket", context.documents, stay.id);
    if (!docs.length) return null;
    const label = action === "resend_boarding" ? "carte d’embarquement" : "billet";
    return {
      turn: signedTurn(`Je vous renvoie votre ${label} déjà déposé sur le dossier.`, stay.id, [
        action === "resend_boarding" ? "renvoyer_carte" : "renvoyer_billet",
      ]),
      proposal: null,
      actions: [
        {
          kind: action,
          bookingId: stay.id,
          documentIds: docs.map((doc) => doc.id),
        },
        { kind: "audit", summary: `Renvoi ${label} demandé par le client.`, bookingId: stay.id },
      ],
      hotelCase: false,
    };
  }

  if (action === "share_stay") {
    const companion = matchShareCompanion(message, context.companions, stay?.id || null);
    if (companion === "ambiguous") {
      return {
        turn: signedTurn("Plusieurs accompagnants correspondent. Lequel dois-je ajouter ?", stay?.id || null, ["partager_sejour"]),
        proposal: null,
        actions: [],
        hotelCase: false,
      };
    }
    if (companion && companion.phone && stay) {
      return {
        turn: signedTurn(`Je partage le séjour avec ${companion.firstName}.`, stay.id, ["partager_sejour"]),
        proposal: null,
        actions: [
          { kind: "share_stay", bookingId: stay.id, companionId: companion.companionId },
          { kind: "audit", summary: `Partage du séjour avec ${companion.firstName}.`, bookingId: stay.id },
        ],
        hotelCase: false,
      };
    }
    return {
      turn: signedTurn(
        "Je peux partager le séjour dès que ce proche est rattaché au dossier avec un numéro. Indiquez son nom et son téléphone, je prépare la fiche pour l’agence.",
        stay?.id || null,
        ["partager_sejour"],
        "question"
      ),
      proposal: {
        kind: "help",
        draftBody: `Partage de séjour : proche sans numéro ou sans fiche. Message : ${message.slice(0, 240)}`,
        amounts: { currency: "EUR", net: null, sell: null, lines: [] },
        simulated: false,
      },
      actions: [{ kind: "audit", summary: "Partage impossible : proche sans numéro.", bookingId: stay?.id || null }],
      hotelCase: false,
    };
  }

  if (action === "flight_status") {
    const flight = flightForAction(message, stay, input.dossier);
    if (!flight) return null;
    let live: Awaited<ReturnType<FlightLookup>> = context.flightApiConfigured ? "error" : "off";
    if (context.lookupFlight && flight.flightNumber) {
      try {
        live = await context.lookupFlight({ ident: flight.flightNumber, date: flight.date });
      } catch {
        live = "error";
      }
    } else if (!context.flightApiConfigured) {
      live = "off";
    }
    const text = flightStatusFallback({
      flightNumber: flight.flightNumber,
      terminal: flight.terminal,
      gate: flight.gate,
      live,
      lang: messageLanguage(message),
    });
    return {
      turn: signedTurn(safeClient(text), stay?.id || null, ["statut_vol"]),
      proposal: null,
      actions: [{ kind: "audit", summary: "Statut de vol consulté.", bookingId: stay?.id || null }],
      hotelCase: false,
    };
  }

  if (asksHotelDesk(message)) {
    const lang = messageLanguage(message);
    const facts = hotelFactsForClient(message, input.dossier, now, lang);
    const kind = hotelDeskKind(message);
    const target = resolveHotelDeskTarget(message, input.dossier, now);
    const hint = context.hotel;
    const hintFits =
      Boolean(hint?.hotel) &&
      Boolean(target?.hotel) &&
      hint!.hotel.trim().toLowerCase() === target!.hotel.trim().toLowerCase();
    const hotelStay = (target && input.dossier.stays.find((row) => row.id === target.bookingId)) || stay;
    const draft = hotelStay || target
      ? draftHotelCase({
          message,
          dossier: input.dossier,
          now,
          hotel: target?.hotel || hint?.hotel || hotelStay?.items.find((item) => item.kind === "hotel")?.lines[0]?.split(",")[0] || hotelStay?.destination || "l’hôtel",
          itemId: hintFits ? hint!.itemId : target?.itemId || null,
          recipients: hintFits ? hint!.recipients : [],
          guest: hintFits ? hint!.guest || input.dossier.firstName || "Notre client" : input.dossier.firstName || "Notre client",
          reference: target?.reference || (hintFits ? hint!.reference : "") || hotelStay?.reference || "",
          dates: target?.dates || (hintFits ? hint!.dates : "") || (hotelStay?.startDate && hotelStay.endDate ? `du ${hotelStay.startDate} au ${hotelStay.endDate}` : ""),
          existingSubject: hintFits ? hint!.existingSubject : null,
        })
      : null;
    const recorded = Boolean(draft);
    const ack = asksLateCheckout(message)
      ? lateCheckoutClientAck(target, recorded, lang)
      : hotelClientAck(facts, kind, lang);
    return {
      turn: signedTurn(safeClient(ack), draft?.bookingId || target?.bookingId || stay?.id || null, ["brouillon_hotel"]),
      proposal: draft
        ? {
            kind: "hotel_mail",
            draftBody: draft.body,
            amounts: { currency: "EUR", net: null, sell: null, lines: [] },
            simulated: false,
            payload: {
              channel: "email",
              bookingId: draft.bookingId,
              itemId: draft.itemId,
              recipients: draft.recipients,
              subject: draft.subject,
              hotel: draft.hotel,
              thread: draft.thread,
            },
          }
        : null,
      actions: [{ kind: "audit", summary: "Brouillon hôtel préparé, envoi en attente de validation.", bookingId: draft?.bookingId || stay?.id || null }],
      hotelCase: true,
    };
  }

  const commercial = commercialKind(message);
  if (commercial) {
    const request = qualifyCommercial(message, input.dossier, now);
    if (!request) return null;
    return {
      turn: signedTurn(commercialClientReply(request), request.bookingId, ["demande_commerciale"]),
      proposal: {
        kind: "commercial",
        draftBody: commercialDraftBody(request),
        amounts: { currency: "EUR", net: null, sell: null, lines: [] },
        simulated: false,
        payload: { ...request, paiement: false, reservation: false },
      },
      actions: [{ kind: "audit", summary: `Demande commerciale ${request.kind} préparée, sans paiement.`, bookingId: request.bookingId }],
      hotelCase: false,
    };
  }

  const need = investigationNeed(message);
  if (!need) return null;
  const hit = investigateCorpus({ message, dossier: input.dossier, sources: context.sources, now });
  if (hit) {
    return {
      turn: signedTurn(safeClient(investigationReply(hit)), stay?.id || null, ["enquete_piece"]),
      proposal: null,
      actions: [{ kind: "audit", summary: "Enquête dans les pièces du dossier.", bookingId: stay?.id || null }],
      hotelCase: false,
    };
  }
  if (context.sources.length) {
    return {
      turn: signedTurn(investigationFallback(need), stay?.id || null, ["enquete_piece"]),
      proposal: null,
      actions: [],
      hotelCase: false,
    };
  }
  return null;
}

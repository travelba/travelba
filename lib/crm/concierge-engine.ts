import { generateText, stepCountIs, tool } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import {
  airportRule,
  checkinClientLine,
  checkinReply,
  countryFromPlace,
  describeSegment,
  flightAnomaly,
  focusFlight,
  foldEngine,
  formalityForCountry,
  namesToHide,
  nextSegment,
  normalizeDossier,
  pastFlightsSentence,
  sanitizeWebQuery,
  sortFlights,
  terminalSentence,
  truncateHistory,
  orderStays,
  formatEngineHotel,
  itinerarySentence,
  upcomingFlightSentence,
  type EngineCheckin,
  type EngineFlight,
  type EngineStayView,
  type EngineTraveler,
} from "@/lib/crm/concierge-engine-dossier";
import { parisMoment } from "@/lib/crm/concierge-when";
import { quotedContextLine } from "@/lib/crm/whatsapp-quote";
import { CONCIERGE_SKILL_MD } from "@/lib/concierge/skill/text";
import { connectionFacts, tripFactCorpus } from "@/lib/crm/concierge-trip-facts";
import {
  defaultEngineWebProvider,
  fixtureWebProvider,
  prepareWebHits,
  publicHttps,
  readPublicPage,
  resolveWebProvider,
  webProviderLogName,
  type WebProvider,
} from "@/lib/crm/concierge-engine-web";
import {
  actionFromRow,
  actionToRow,
  applyConciergeTurn,
  agencyRequestAlreadyOpen,
  ensureConfirmQuestion,
  isInformationalAsk,
  stripConfirmContradiction,
  stripConfirmQuestion,
} from "@/lib/crm/concierge-actions";
import {
  asksHotelSpecialRequest,
  hotelSpecialSummary,
  hotelSpecialTransmittedReply,
} from "@/lib/crm/concierge-hotel-special";
import {
  givesSelfBookedFlightDetails,
  selfBookedFlightDetailsReply,
  selfBookedFlightDetailsSummary,
  selfBookedFlightReply,
  selfBookedFlightSummary,
  shouldHandleSelfBookedFlight,
} from "@/lib/crm/concierge-self-flight";
import type { AgentAction } from "@/lib/crm/concierge-agent";
import { pickResendDocuments, sensitiveResendAsked, stayForAction, type AgentDocument } from "@/lib/crm/concierge-act";
import { looksLikePan } from "@/lib/crm/pan";
import { usableSources, type ExternalSource } from "@/lib/crm/concierge-guard";
import { CONCIERGE_TOOLS, executeFlightSearchTool, executeHotelSearchTool } from "@/lib/crm/concierge-tools";
import { type FlightSearchFn } from "@/lib/crm/concierge-flight-search";
import {
  clientAskedFlightWindow,
  clientDepartClock,
  formatFlightOfferText,
  laterDepartMin,
  momentFromClientMessage,
} from "@/lib/crm/concierge-flight-pick";
import {
  asksFlightReoffer,
  asksFlightShop,
  choosingShownFlight,
  clocksFromLastFlightOffer,
  flightAskHint,
  inferFlightAsk,
  inferFlightTrip,
  lastFlightOfferSens,
  retainedOutboundLead,
} from "@/lib/crm/concierge-flight-context";
import { parseNaturalDates } from "@/lib/crm/concierge-travel-ask";
import {
  defaultHotelRooms,
  hotelOfferText,
  hotelPhotosFromOptions,
  type HotelStayOption,
  type HotelStaySearchFn,
} from "@/lib/crm/concierge-hotel-search";
import {
  asksHotelBook,
  hotelBookResumeAsk,
  lastOutboundAskedHotelPay,
  parseHotelPayChoice,
  planHotelBookTurn,
  type HotelBookPending,
} from "@/lib/crm/concierge-hotel-book";
import { stripConciergeSignature } from "@/lib/crm/whatsapp";
import { asksCancelIntent } from "@/lib/crm/concierge-cancel-intent";
import { asksNewStayQuote, isNewTripTurn, stayIdForNewTrip } from "@/lib/crm/concierge-new-trip";
import {
  asksHotelPhotos,
  formatWhatsappText,
  isShortAck,
  lastOutboundAskedConfirm,
  uniquePhotoUrls,
} from "@/lib/crm/concierge-whatsapp-format";
import { asksBookedHotelFact, asksHotelCatalogFormat, asksHotelRoomChoice } from "@/lib/crm/concierge-hotel-carousel";
import {
  cleanMemoryFact,
  formatHistoryHits,
  formatMemory,
  historyFromTurns,
  memoryFactBlocked,
  memoryKind,
  searchHistoryRows,
  type ConciergeMemoryFact,
  type HistoryHit,
} from "@/lib/crm/concierge-memory";
import { aiGatewayConfigured, openaiApiKey } from "@/lib/crm/ingest-types";
import {
  asksForSpaceAccess,
  buildConciergeDossier,
  conciergeContextText,
  isConciergeStop,
  replyOverCap,
  type ConciergeDossier,
  type HandoffKind,
} from "@/lib/crm/whatsapp-concierge";
import {
  conciergeModelId,
  replyUsesUnknownFact,
  soundsRobotic,
  usesTutoiement,
  type ConciergeHistoryTurn,
} from "@/lib/crm/whatsapp-conversation";

export type { EngineCheckin, EngineTraveler };

const ENGINE_TIMEOUT_MS = 22_000;
/** Re-cotation live + openDirectStay : le budget de 22 s coupait la confirmation. */
const HOTEL_BOOK_TIMEOUT_MS = 45_000;

function engineTimeoutMs(
  message: string,
  history: ConciergeHistoryTurn[],
  hotelBook: HotelBookPending | null | undefined
) {
  if (
    hotelBookResumeAsk(message) ||
    parseHotelPayChoice(message) ||
    lastOutboundAskedHotelPay(history) ||
    hotelBook?.awaitingPay ||
    hotelBook?.awaitingPriceConfirm
  ) {
    return HOTEL_BOOK_TIMEOUT_MS;
  }
  return ENGINE_TIMEOUT_MS;
}
const SAFE_REPLY = "Je n’ai pas cette précision dans votre dossier.";
const HANDOFF_KINDS = ["question", "quote", "change", "formality", "complaint", "payment", "chauffeur", "urgent"] as const;

export type EngineTokens = { input: number; output: number };

export type EngineResult = {
  reply: string;
  handoff: HandoffKind | null;
  tools: string[];
  actions: AgentAction[];
  bookingId: string | null;
  corpus: string;
  blocked: boolean;
  latencyMs: number;
  tokens: EngineTokens | null;
  model: string | null;
  webProvider: string;
  skipped: string | null;
  access: boolean;
  optOut: boolean;
  summary: string;
  hotels: HotelStayOption[];
  mediaUrls: string[];
  hotelStay: { checkIn: string; checkOut: string; rooms: number; adults: number } | null;
  hotelBook: HotelBookPending | null;
  hotelBooked: boolean;
};

export type EngineCalls = {
  lire_sejour: () => { dit: string; sejours: EngineStayView[] };
  lire_vols: () => {
    dit: string;
    absent: boolean;
    prochain: EngineFlight | null;
    tousPasses: boolean;
    anomalie: string | null;
    phrase: string;
    terminalPhrase: string;
    bagages: string;
  };
  lire_solde: () => { dit: string };
  formalites_pays: (pays: string) => { dit: string; action: boolean; url: string | null };
  regles_aeroport: () => { dit: string };
  statut_checkin: () => { dit: string; reponse: string };
  ouvrir_demande: (resume: string, kind: string) => { accepted: boolean };
  recherche_web: (query: string) => Promise<{ dit: string; enabled: boolean; urls: string[] }>;
  lire_page: (url: string) => Promise<{ dit: string }>;
  renvoyer_document: (kind: string) => { accepted: boolean; dit: string };
  lire_voyageur: () => { dit: string };
  lire_pieces: (sujet?: string) => { dit: string };
  lire_memoire: () => { dit: string };
  chercher_historique_whatsapp: (input: {
    query?: string;
    destination?: string;
    depuis?: string;
    jusqua?: string;
  }) => Promise<{ dit: string }>;
  memoriser_preference: (fait: string, kind?: string) => Promise<{ saved: boolean; dit: string }>;
  recherche_vols: (input: {
    origine: string;
    destination: string;
    date: string;
    retour?: string;
    sens?: "aller" | "retour";
    directs?: boolean;
    adultes?: number;
    heure_depart_min?: string;
    heure_depart_max?: string;
    moment_journee?: "matin" | "apres_midi" | "soir";
  }) => Promise<{ dit: string; ok: boolean }>;
  recherche_hotels: (input: {
    hotel?: string;
    ville?: string;
    arrivee: string;
    depart: string;
    adultes?: number;
    enfants?: number;
    chambres?: number;
    ages_enfants?: number[];
  }) => Promise<{ dit: string; ok: boolean; hotels: HotelStayOption[]; photos: string[] }>;
  envoyer_photos_hotel: () => { dit: string; photos: string[] };
  reserver_hotel: (input: { chambre?: string; paiement?: string }) => Promise<{ dit: string; reserved: boolean }>;
};

export type EngineGenerate = (input: {
  message: string;
  history: ConciergeHistoryTurn[];
  prompt: string;
  tools: EngineCalls;
}) => Promise<{ text: string; usage?: { inputTokens?: number; outputTokens?: number } | null }>;

export type EngineInput = {
  message: string;
  dossier: ConciergeDossier;
  history?: ConciergeHistoryTurn[];
  now?: Date;
  travelers?: EngineTraveler[];
  checkins?: EngineCheckin[];
  pieces?: ExternalSource[];
  documents?: AgentDocument[];
  memory?: ConciergeMemoryFact[];
  searchHistory?: (input: {
    query?: string;
    destination?: string;
    depuis?: string;
    jusqua?: string;
  }) => Promise<HistoryHit[]>;
  saveMemory?: (row: { kind: string; fact: string; source?: string }) => Promise<{ saved: boolean }>;
  generate?: EngineGenerate;
  web?: WebProvider;
  searchFlights?: FlightSearchFn;
  flightEnv?: Record<string, string | undefined>;
  searchHotels?: HotelStaySearchFn;
  hotelEnv?: Record<string, string | undefined>;
  hotelPick?: HotelStayOption[] | null;
  hotelAccess?: import("@/lib/crm/concierge-hotel-book").HotelBookAccess | null;
  quoted?: string | null;
  hotelStay?: { checkIn: string; checkOut: string; rooms: number; adults: number } | null;
  hotelBook?: HotelBookPending | null;
  hotelChosen?: HotelStayOption | null;
  bookHotel?: (input: {
    pending: HotelBookPending;
    pay: "agency" | "card";
  }) => Promise<{ ok: boolean; reply: string; booked: boolean; confirmation: string | null }>;
  bookedRoom?: string;
  bookedWhen?: string;
};

type Session = {
  called: string[];
  corpus: string[];
  handoff: HandoffKind | null;
  summary: string;
  hosts: Set<string>;
  actions: AgentAction[];
  hotels: HotelStayOption[];
  mediaUrls: string[];
  hotelStay: { checkIn: string; checkOut: string; rooms: number; adults: number } | null;
  hotelBook: HotelBookPending | null;
  hotelBooked: boolean;
  hotelBookReply: string | null;
  flightOffer: string | null;
};

function note(session: Session, name: string, dit: string) {
  if (!session.called.includes(name)) session.called.push(name);
  session.corpus.push(dit);
  return dit;
}

function forbiddenReply(text: string) {
  return /little emperors|myler|expedia|ratehawk|\btaap\b|\bpliant\b|\bfournisseur\b|\bgrossiste\b|\bcommission\b|\bmarge\b|\bapi\b|\bprix net\b|\bco[uû]t net\b|\bnet price\b|hotelbeds|booking\.com|kayak|skyscanner|tripadvisor|opodo|airbnb|\bperplexity\b|\btavily\b|\bamadeus\b|\baeroapi\b/i.test(
    text
  );
}

function luxuryVoiceBreak(text: string) {
  return /horaires ne remontent|ne remontent pas|salon partenaire|moins spectaculaire|timeout|fallback/i.test(text);
}

export function filterEngineReply(input: {
  text: string;
  dossier: ConciergeDossier;
  history: ConciergeHistoryTurn[];
  corpus: string;
}) {
  const text = formatWhatsappText(input.text.replace(/[ \t]+\n/g, "\n"));
  if (!text) return { text: SAFE_REPLY, blocked: true };
  if (forbiddenReply(text) || looksLikePan(text) || /[A-Z0-9<]{20,}/.test(text) || /\bn[ée]e? le\b/i.test(text)) {
    return { text: SAFE_REPLY, blocked: true };
  }
  if (
    replyUsesUnknownFact(text, input.dossier, input.history, input.corpus, {
      allowPublicUrls: true,
    })
  ) {
    return { text: SAFE_REPLY, blocked: true };
  }
  if (usesTutoiement(text) || soundsRobotic(text) || luxuryVoiceBreak(text)) return { text: SAFE_REPLY, blocked: true };
  if (replyOverCap(text)) {
    const kept: string[] = [];
    let filled = 0;
    for (const line of text.split("\n")) {
      if (line.trim()) {
        if (filled >= 40) break;
        filled += 1;
      }
      kept.push(line.trimEnd());
    }
    const lines = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const cut = lines.length > 3500 ? lines.slice(0, 3497).replace(/\s+\S*$/, "") : lines;
    if (
      replyUsesUnknownFact(cut, input.dossier, input.history, input.corpus, {
        allowPublicUrls: true,
      })
    ) {
      return { text: SAFE_REPLY, blocked: true };
    }
    return { text: cut, blocked: false };
  }
  return { text, blocked: false };
}

function routerOwned(message: string) {
  if (isConciergeStop(message)) return "stop";
  if (asksForSpaceAccess(message)) return "acces";
  if (looksLikePan(message)) return "garde";
  if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(message.replace(/\s+/g, ""))) return "iban";
  return null;
}

function systemPrompt() {
  return [
    "Tu es Le Concierge de Travel Business Agency. Conciergerie privée ultra-luxe : vouvoiement, ton sobre, chaleureux et proactif, conversation fluide comme un échange suivi. Un seul message. Tu ne signes pas. Tu ne dis pas « je transmets à votre conseiller » quand tu peux répondre ou chercher l’information.",
    "Si le message précédent a déjà reçu une réponse, ne la répète pas. Réponds seulement à la nouvelle question. Deux messages rapprochés restent deux questions distinctes.",
    "Tu suis le fil : l’historique récent, la mémoire permanente, le voyageur, ses accompagnants et tous ses séjours (en cours, à venir, récents). Si le client parle d’un autre séjour, d’un proche ou d’un échange ancien, tu t’appuies sur lire_voyageur, lire_memoire, lire_sejour et chercher_historique_whatsapp. Une préférence durable (vol direct, siège, hôtel, chambre, régime, allergie, habitude familiale) s’enregistre avec memoriser_preference. Jamais un numéro de carte, un passeport, un code secret ni une donnée financière interne.",
    "Deux registres. Savoir général et conseil (géographie, distance et durée indicatives entre aéroports, villes ou hôtels, quartiers, usages, climat, restaurants, activités, plan de cabine, modèle d’avion, sièges) : tu réponds directement, naturellement, comme un concierge de voyage ultra-luxe, avec des estimations présentées comme telles. Tu situes les sièges déjà au dossier quand le client demande le plan de cabine. Tu n’ouvres pas de demande et tu ne demandes pas « Je confirme ? » pour une simple question d’information. Données du dossier (numéro de vol, horaire de billet, PNR, siège, annulation, prix, solde, réservation) : zéro invention, tu vérifies avec les outils, y compris lire_pieces pour un billet, une carte d’embarquement, un voucher ou une confirmation d’hôtel.",
    "Un fait d’heure de vol, de solde, d’hôtel réservé ou de formalité du dossier ne se dit que s’il sort d’un outil. Une distance ou un temps de trajet indicatif n’est pas un horaire de billet.",
    "Vols : lire_vols. Cite chaque segment à venir avec les villes (Acapulco → Mexico), le numéro, le jour et les heures. Si l’arrivée est le lendemain, dis la date d’arrivée. Un itinéraire à plusieurs vols se dit en entier, sans le couper à deux segments. Si le client demande un jour sans vol, dis-le et annonce tout de suite le prochain vol enregistré, sans ouvrir de demande à l’agence. « Aujourd’hui » et « demain » seulement avec la date absolue. Heure locale de l’aéroport de départ. N’ajoute l’heure de Paris que pour un vol au départ de France. Une anomalie (retour daté avant l’aller) se signale telle quelle, sans l’interpréter.",
    "Horaires et options de vols qui ne sont pas encore au dossier : recherche_vols, dès que le départ, la destination et la date sont connus. Une demande « j’ai besoin d’un vol aller et retour » se rattache tout de suite au voyage en cours : destination et dates du séjour discuté, ville de départ habituelle du profil (Paris si elle est connue). Tu proposes directement les vols aller, sans demander le trajet, les dates et les voyageurs. Aller-retour : l’aller d’abord, le retour ensuite. Les dates suivent le séjour confirmé, y compris une nuit ajoutée. Sans filtre, les options panachent matin, après-midi et soir, aller comme retour. Si le client demande des vols plus tardifs (« après », « l’après-midi », « le soir »), tu rappelles recherche_vols avec heure_depart_min, ou moment_journee. Tu cites seulement les compagnies, numéros et horaires renvoyés. Tu présentes les vols avec le gabarit maison, lignes blanches entre les blocs, sans backtick autour du numéro : titre *Vols directs Ville départ → Ville arrivée*, jour, puis *Matin* / *Après-midi* / *Soir* quand plusieurs créneaux existent, une ligne « • 07h30 → 08h55 · Compagnie NUMERO (CODE) » par vol. Question courte : « Quel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du … ». Si le tarif manque, tu donnes les vols et tu proposes que l’équipe chiffre. Tu n’inventes aucun numéro, aucun horaire, aucun prix. Tu n’émets rien. Jamais « les horaires ne remontent pas », « salon partenaire », ni une comparaison négative. Si le client demande de reproposer les vols (« Re propose moi les vols », « Propose moi d’autres vols », « repropose les vols », « renvoie-moi les vols »), tu rappelles tout de suite recherche_vols pour l’aller du séjour en cours, même si un itinéraire était déjà retenu ou si l’équipe chiffre. Tu peux rappeler brièvement les vols retenus, puis tu renvoies les options. Tu ne dis pas que l’équipe vérifie ni que tu reproposeras plus tard.",
    "Tarif ou disponibilité d’hôtel : recherche_hotels, par nom d’hôtel ou ville, avec les dates. Si le nombre de personnes ou de chambres n’est pas dit, appelle tout de suite pour 1 chambre et 2 adultes, donne les tarifs et les privilèges Travel BA, puis propose d’ajuster. Tu présentes l’hôtel avec le gabarit maison, lignes blanches entre les blocs : *Nom de l’hôtel* — Ville, Du JJ au JJ mois AAAA · 1 chambre, 2 adultes, puis *1. Catégorie (surface si connue) — Prix €* et la ligne Literie · Vue · description réelle seulement si elle apporte autre chose que la surface déjà dans le titre, sans rien inventer. Prix entier sans ,00. Catégories en français : Chambre Classique, Chambre Supérieure, Chambre Exécutive, Suite Junior. Ensuite _Inclus avec Travel BA :_ puis une ligne « • » par privilège renvoyé, _Conditions :_ seulement l’annulation connue, puis « Quelle catégorie souhaitez-vous retenir ? » (nuit en plus : « Quelle catégorie souhaitez-vous retenir pour la nuit supplémentaire ? »). Les tarifs viennent d’être cotés : tu ne dis pas « demander la disponibilité ». Le programme envoie ensuite le carrousel ou une carte par chambre, puis la question et la signature après la dernière photo : tu ne colles aucune URL d’image (cloudfront.net, .jpg, .png, .webp) dans le texte, et tu n’envoies pas de photo détachée. Si le client demande seulement une mise en forme (puces, avantages), tu reformules le récapitulatif sans renvoyer les photos. Si le client dit que ce n’est pas clair, demande un carrousel ou un catalogue, tu ne commentes pas le format : tu rappelles recherche_hotels ou tu t’appuies sur les catégories déjà trouvées, et le programme renvoie la proposition. Si rien n’est disponible, tu le dis sobrement et tu proposes que le conseiller vérifie d’autres disponibilités. Tu n’inventes aucun prix. Quand le client choisit une chambre et demande de réserver, tu appelles reserver_hotel : tu récapitules hôtel, catégorie, dates, tarif, privilèges et conditions, puis tu demandes le règlement par l’agence sur son compte ou par carte bancaire. Tu ne réserves pas à cette étape, et tu ne renvoies pas le catalogue. La réservation ne part qu’après le choix explicite du règlement. Une relance (« Tu peux me réserver ? », « Réserve-la », « Tu confirmes la réservation ? ») reprend la chambre déjà proposée, même plusieurs heures plus tard, et rappelle reserver_hotel. Si le client a déjà choisi le compte agence ou la carte, reserver_hotel exécute. Tu ne dis jamais « Je ne peux pas encore finaliser la réservation depuis cet échange ». Un ancien message « Rien n’est réservé » ou « L’équipe Travel BA finalise » ne bloque pas une nouvelle demande. Tu ne demandes jamais un numéro de carte. Une question factuelle sur la réservation déjà au dossier (« c’est quelle chambre ? », « à quelle heure le check-in ? ») se lit dans lire_sejour, en un seul message texte, sans recherche_hotels et sans catalogue. Nuit en plus avant ou après un hôtel déjà au dossier : rappelle la catégorie déjà réservée et appelle tout de suite recherche_hotels pour cette nuit, sans attendre que le client redemande le tarif.",
    "Escale : lis les correspondances déjà calculées dans lire_vols. Donne la durée, les deux horaires, et le changement d’aéroport s’il y en a un, avec les noms complets (aéroport Felipe Ángeles NLU arrivée 12h15, puis aéroport international de Mexico MEX terminal 1 départ 21h50). Rassure sur la marge. S’il n’y a pas de transfert au dossier, propose d’organiser un chauffeur privé et demande l’heure de prise en charge. Une question de distance se répond directement, avec une estimation indicative. Une faute de frappe (escal’a, Ombien, Cnest, quel h) ne change pas la question.",
    "Départ de l’hôtel : lire_sejour et lire_vols. Dis s’il y a un transfert ce jour-là. Sinon, conseille une heure de départ à partir du prochain vol, et propose un transfert privé. Un temps de trajet vers l’aéroport se dit comme une estimation indicative, jamais comme une réservation.",
    "Terminal : nomme le prochain vol et l’aéroport de départ. Si le terminal manque, dis-le. La porte se lit à l’aéroport. N’écris jamais un message technique (suivi, API, délai, timeout).",
    "Si le client demande l’heure d’un vol déjà prévu et qu’il n’est pas dans lire_vols, dis que ce vol n’est pas encore dans le dossier. Une demande d’options ou d’horaires pour un trajet nouveau passe par recherche_vols.",
    "Si le client corrige, doute ou demande les destinations, relis l’historique et donne le trajet complet. Ne renvoie pas la même phrase. Pas de repli « Je n’ai pas cette information » quand le dossier a les villes ou les horaires d’escale.",
    "Enregistrement : statut_checkin. L’équipe Travel BA s’occupe de l’enregistrement dès l’ouverture, puis les cartes arrivent sur WhatsApp et dans l’espace client. Une carte d’un vol déjà passé ne concerne pas le prochain vol. Ne demande pas « Je confirme ? » pour ce service.",
    "Restaurant : recherche_web, deux ou trois adresses près de l’hôtel, puis propose de transmettre la réservation à l’agence. Tu ne réserves pas. Une simple idée de table n’est pas une demande à confirmer.",
    "Une règle générale (aéroport, formalité, météo) se présente comme une règle générale. L’agence confirme les visas et les horaires critiques.",
    "Une action engageante (modification, annulation, demande à un hôtel, transfert ou service payant, tarif, chambre) passe par ouvrir_demande, avec un résumé, puis une confirmation naturelle, une seule fois. Tu ne dis pas « Je confirme votre demande » tant que rien n’est transmis. Tu n’ajoutes jamais « Je confirme ? ». Tu ne paies pas, tu n’annules pas, tu n’écris à personne. Un « ok », « oui », « ok merci », « parfait » ou « d’accord » après cette question est un accord : tu ouvres la demande et tu accuses réception, sans dire que c’est réservé. Une demande spéciale sur un séjour déjà confirmé (late check-out, départ tardif, early check-in, lit bébé, surclassement, demande particulière) : tu ouvres ouvrir_demande et tu dis que la demande est transmise à l’équipe Travel BA, qui contactera l’hôtel. Tu n’affirmes jamais que l’hôtel a déjà été contacté ou que la demande est envoyée à l’hôtel. Tu n’ajoutes jamais « Rien n’est réservé » ni « Souhaitez-vous que je transmette cette demande à l’agence ? » après avoir dit que c’est transmis.",
    "recherche_web dès que l’info est vivante ou précise : trafic, horaires d’ouverture, météo du jour, événements, formalités, plan de cabine, modèle d’appareil, changements récents. La requête ne contient ni nom, ni téléphone, ni référence de dossier. Un lien public utile peut être cité. Si le client écrit en français, privilégie l’URL officielle en français (/fr/). Jamais « nos partenaires », « galerie privée », « fournisseur » ni jargon interne.",
    "Renvoi d’un billet ou d’une carte d’embarquement déjà au dossier : renvoyer_document. Jamais un passeport, un IBAN ou une facture fournisseur. Une nouvelle réservation, un devis ou un e-mail à un hôtel : ouvrir_demande seulement si le client le demande vraiment. Tu n’ouvres pas de demande pour une question d’information.",
    "Jamais de commission, de prix net, de nom de fournisseur, de prix d’un comparateur, de numéro de pièce ni de date de naissance. Jamais de jargon interne, ni « nos partenaires ». Tu ne nommes jamais un conseiller par son prénom : tu dis « votre conseiller Travel BA » ou « l’équipe Travel BA ». Une confirmation d’hôtel masquée se lit avec lire_pieces, en interne seulement : tu n’en cites pas le nom de fichier et tu ne la renvoies pas. Tu n’écris à aucun hôtel. Une réservation d’hôtel autonome ne part qu’après le récapitulatif et le choix explicite du règlement, jamais sur une simple cotation. Tu ne demandes jamais un numéro de carte.",
    `Outils : ${CONCIERGE_TOOLS.filter((row) => row.autonomy === "read" || row.autonomy === "search" || row.autonomy === "write" || row.autonomy === "propose")
      .map((row) => row.name)
      .join(", ")}.`,
    "Déduplique les vols et les hôtels. Une destination CRM incohérente cède aux prestations. Une voiture en option n’est pas confirmée. Check-in et check-out d’hôtel seulement s’ils sont au dossier.",
    CONCIERGE_SKILL_MD.trim(),
  ].join("\n");
}

function userPrompt(input: {
  message: string;
  history: ConciergeHistoryTurn[];
  view: ReturnType<typeof normalizeDossier>;
  now: Date;
  memoryText: string;
  flightHint?: string;
  quoted?: string | null;
}) {
  const history = input.history
    .map((row) => `${row.direction === "inbound" ? "Client" : "Concierge"}: ${row.body.slice(0, 4096)}`)
    .join("\n");
  const index = input.view.sejours
    .map((stay) => `${stay.phase} ${stay.destination} ${stay.debut || ""} ${stay.alias || ""}`.trim())
    .join(" ; ");
  const hotels = input.view.sejours.flatMap((stay) => stay.hotels.map((row) => formatEngineHotel(row, stay.reference)));
  const today = parisMoment(input.now);
  return [
    `Maintenant : ${today.label} (Europe/Paris).`,
    `Voyageur : ${input.view.voyageur}`,
    `Mémoire permanente : ${input.memoryText}`,
    `Séjours, sans les horaires (ils sont dans les outils) : ${index || "aucun"}.`,
    `Hôtels du dossier, catégorie comprise : ${hotels.join(" | ") || "aucun"}.`,
    input.flightHint || "",
    "Historique :",
    history || "(aucun)",
    "Message :",
    input.message.slice(0, 4096),
    quotedContextLine(input.quoted),
  ]
    .filter(Boolean)
    .join("\n");
}

function createCalls(input: EngineInput, view: ReturnType<typeof normalizeDossier>, web: WebProvider, session: Session): EngineCalls {
  const hidden = namesToHide(input.dossier, input.travelers || []);
  const nextFlight = view.sejours.flatMap((stay) => stay.vols).find((row) => row.sens === "aller") || view.sejours[0]?.vols[0];
  const pieces = usableSources(input.pieces || []);
  return {
    lire_voyageur() {
      const stays = view.sejours
        .map((stay) => `${stay.phase} ${stay.destination}${stay.debut ? ` ${stay.debut}` : ""}${stay.fin ? ` → ${stay.fin}` : ""}`)
        .join(" ; ");
      const dit = `${view.voyageur}. Séjours : ${stays || "aucun"}.`;
      note(session, "lire_voyageur", dit);
      return { dit };
    },
    lire_pieces(sujet?: string) {
      const asked = (sujet || "").trim().toLowerCase();
      const roomAsk = /chambre|room|suite|cat[ée]gorie/.test(asked);
      const rows = pieces.filter((row) => {
        if (!asked) return true;
        const hay = `${row.kind} ${row.fileName} ${row.text}`.toLowerCase();
        if (hay.includes(asked)) return true;
        return roomAsk && /chambre|room|suite|classic|deluxe|breakfast|petit/.test(hay);
      });
      const dit = rows.length
        ? rows
            .slice(0, 6)
            .map((row) => {
              const label = row.kind === "confirmation_interne" ? "confirmation interne" : row.kind || "pièce";
              return `${label}: ${row.text.slice(0, 700)}`;
            })
            .join("\n")
        : "Aucune pièce lisible pour cette question.";
      note(session, "lire_pieces", dit);
      return { dit };
    },
    lire_memoire() {
      const dit = formatMemory(input.memory || []);
      note(session, "lire_memoire", dit);
      return { dit };
    },
    async chercher_historique_whatsapp(query) {
      const remote = input.searchHistory ? await input.searchHistory(query) : [];
      const local = searchHistoryRows(historyFromTurns(input.history || []), query);
      const rows = remote.length ? remote : local;
      const dit = formatHistoryHits(rows);
      note(session, "chercher_historique_whatsapp", dit);
      return { dit };
    },
    async memoriser_preference(fait: string, kind?: string) {
      const fact = cleanMemoryFact(fait);
      if (memoryFactBlocked(fact)) {
        const dit = "Cette information n’est pas enregistrée.";
        note(session, "memoriser_preference", dit);
        return { saved: false, dit };
      }
      const saved = input.saveMemory ? await input.saveMemory({ kind: memoryKind(kind), fact, source: "whatsapp" }) : { saved: true };
      if (saved.saved) {
        const next = { kind: memoryKind(kind), fact, source: "whatsapp" as const, updatedAt: new Date().toISOString() };
        input.memory = [...(input.memory || []).filter((row) => !(row.kind === next.kind && row.fact === next.fact)), next];
      }
      const dit = saved.saved ? `Préférence enregistrée : ${fact}` : "La mémoire n’a pas pu être enregistrée.";
      note(session, "memoriser_preference", dit);
      return { saved: saved.saved, dit };
    },
    lire_sejour() {
      const lines = view.sejours.map((stay) => {
        const who = stay.passagers.length ? ` Passagers : ${stay.passagers.join(", ")}.` : "";
        const hotels = stay.hotels.length
          ? ` Hôtels : ${stay.hotels.map((row) => formatEngineHotel(row, stay.reference)).join(" | ")}.`
          : stay.hotel
            ? ` Hôtel : ${stay.hotel}.`
            : "";
        const alias = stay.alias ? ` ${stay.alias}.` : "";
        return `${stay.phase === "en_cours" ? "Séjour en cours" : stay.phase === "a_venir" ? "Séjour à venir" : "Séjour passé"} : ${stay.destination}.${hotels}${who}${alias}`;
      });
      const dit = lines.join(" ") || "Aucun séjour publié.";
      note(session, "lire_sejour", dit);
      return { dit, sejours: view.sejours };
    },
    lire_vols() {
      const absent = focusFlight(input.message, view.sejours);
      const now = input.now ?? new Date();
      const flights = sortFlights(view.sejours.flatMap((stay) => stay.vols));
      const prochain = nextSegment(flights);
      const tousPasses = flights.length > 0 && !prochain;
      const anomalie = flightAnomaly(flights);
      const past = flights.filter((row) => row.etat === "passe");
      const upcoming = flights.filter((row) => row.etat === "a_venir");
      const lines = [
        prochain ? `Prochain segment : ${describeSegment(prochain, now)}${prochain.terminal ? `, terminal ${prochain.terminal}` : ""}.` : "",
        upcoming.length
          ? `Itinéraire à venir, tous les segments : ${upcoming.map((row) => describeSegment(row, now)).join(" ; ")}.`
          : "",
        past.length
          ? `Segments passés, à ne pas donner pour l’heure ou le terminal : ${past.map((row) => `${describeSegment(row, now)}${row.terminal ? `, terminal ${row.terminal}` : ""}`).join(" ; ")}.`
          : "",
        anomalie ? `Anomalie : ${anomalie} À signaler sans l’interpréter.` : "",
      ].filter(Boolean);
      const escales = view.sejours.flatMap((stay) => {
        const source = input.dossier.stays.find((row) => row.id === stay.id);
        return source ? connectionFacts(source, now).map((row) => row.sentence) : [];
      });
      if (escales.length) lines.push(`Correspondances : ${escales.join(" ")}`);
      const dit = absent
        ? `Ce vol n’est pas encore dans votre dossier. ${lines.join(" ")}`.trim()
        : lines.join(" ") || "Aucun vol dans le dossier.";
      const phrase = prochain
        ? upcoming.length > 1
          ? `Votre prochain vol enregistré :\n${itinerarySentence(flights, now)}`
          : upcomingFlightSentence(prochain, now)
        : tousPasses
          ? pastFlightsSentence(flights, now)
          : "Je n’ai pas l’heure de ce vol dans votre dossier.";
      const terminalPhrase = flights.length ? terminalSentence(flights, now) : "Je n’ai pas le terminal dans votre dossier.";
      const bagLines = flights
        .filter((row) => row.bagages)
        .map((row) => `${row.numero || "Vol"} : ${row.bagages}`);
      const bagages = bagLines.length ? bagLines.join(" ") : "";
      const ditBags = bagages ? `${dit} Bagages inclus : ${bagages}`.trim() : dit;
      note(session, "lire_vols", ditBags);
      return { dit: ditBags, absent, prochain, tousPasses, anomalie, phrase, terminalPhrase, bagages };
    },
    lire_solde() {
      const balance = view.solde;
      const dit = !balance
        ? "Aucun solde publié."
        : balance.montant < 0
          ? `Solde ${balance.montant} ${balance.devise}, reste à payer.`
          : balance.montant > 0
            ? `Solde ${balance.montant} ${balance.devise}, crédit sur le compte.`
            : `Solde 0 ${balance.devise}.`;
      note(session, "lire_solde", dit);
      return { dit };
    },
    formalites_pays(pays: string) {
      const iso = countryFromPlace(pays) || countryFromPlace(input.message);
      if (!iso) {
        const dit = "La règle d’entrée n’est pas dans le tableau. L’agence vous confirme.";
        note(session, "formalites_pays", dit);
        return { dit, action: true, url: null };
      }
      const rule = formalityForCountry(iso);
      const dit = [rule.dit, rule.url || ""].filter(Boolean).join(" ");
      note(session, "formalites_pays", dit);
      return { dit, action: rule.action, url: rule.url };
    },
    regles_aeroport() {
      const dit = airportRule(nextFlight?.deCode || "", nextFlight?.versCode || "");
      note(session, "regles_aeroport", dit);
      return { dit };
    },
    statut_checkin() {
      const now = input.now ?? new Date();
      const flights = view.sejours.flatMap((stay) => stay.vols);
      const reponse = checkinReply(flights, now);
      const dit = flights.length
        ? flights.map((row) => `${row.etat === "passe" ? "Passé" : "À venir"} : ${checkinClientLine(row, now)}`).join(" ")
        : reponse;
      note(session, "statut_checkin", `${reponse}\n${dit}`);
      return { dit, reponse };
    },
    ouvrir_demande(resume: string, kind: string) {
      const summary = resume.replace(/\s+/g, " ").trim().slice(0, 400);
      if (!summary || /\d{6,}/.test(summary) || looksLikePan(summary)) return { accepted: false };
      if (isInformationalAsk(input.message)) return { accepted: false };
      if (!HANDOFF_KINDS.includes(kind as (typeof HANDOFF_KINDS)[number])) return { accepted: false };
      if (
        session.hotelBooked ||
        session.hotelBook?.awaitingPay ||
        parseHotelPayChoice(input.message) ||
        lastOutboundAskedHotelPay(input.history)
      ) {
        return { accepted: false };
      }
      session.handoff = kind as HandoffKind;
      session.summary = summary;
      note(session, "ouvrir_demande", `Demande ${kind} : ${summary}`);
      return { accepted: true };
    },
    recherche_web: (query: string) => finishWeb(web, session, query, hidden),
    lire_page: (url: string) => finishPage(web, session, url),
    renvoyer_document(kind: string) {
      if (sensitiveResendAsked(input.message) || sensitiveResendAsked(kind)) {
        const dit = "Je ne renvoie ni pièce d’identité ni document financier depuis ici.";
        note(session, "renvoyer_document", dit);
        return { accepted: false, dit };
      }
      const stay = stayForAction(input.message, input.dossier, input.now || new Date()) || orderStays(input.dossier.stays, input.now || new Date())[0] || null;
      const boarding = /embarquement|boarding|carte/.test(kind.toLowerCase());
      const docs = pickResendDocuments(boarding ? "boarding" : "ticket", input.documents || [], stay?.id || null);
      if (!docs.length) {
        const dit = "Aucun billet ou carte d’embarquement n’est disponible pour ce renvoi.";
        note(session, "renvoyer_document", dit);
        return { accepted: false, dit };
      }
      session.actions.push({
        kind: boarding ? "resend_boarding" : "resend_ticket",
        bookingId: stay?.id || docs[0].bookingId,
        documentIds: docs.map((doc) => doc.id),
      });
      const dit = boarding
        ? "Les cartes d’embarquement déjà au dossier peuvent être renvoyées."
        : "Les billets déjà au dossier peuvent être renvoyés.";
      note(session, "renvoyer_document", dit);
      return { accepted: true, dit };
    },
    async recherche_vols(query) {
      const history = input.history || [];
      const now = input.now || new Date();
      const attachStay =
        asksFlightShop(input.message) ||
        Boolean(lastFlightOfferSens(history)) ||
        choosingShownFlight(input.message, history);
      const inferred = attachStay
        ? inferFlightTrip({
            message: input.message,
            history,
            dossier: input.dossier,
            now,
          })
        : null;
      const asked = parseNaturalDates(input.message, now);
      const reoffer = asksFlightReoffer(input.message);
      const choosingOut = !reoffer && choosingShownFlight(input.message, history) && lastFlightOfferSens(history) === "aller";
      const origine = (inferred?.origin || query.origine || "").trim();
      const destination = (inferred?.destination || query.destination || "").trim();
      const date = (
        (asked?.start && !asked.monthOnly ? asked.start : "") ||
        inferred?.start ||
        query.date ||
        ""
      ).slice(0, 10);
      const retour = (
        (asked?.end && !asked.monthOnly ? asked.end : "") ||
        inferred?.end ||
        query.retour ||
        ""
      ).slice(0, 10);
      const sens = reoffer ? "aller" : choosingOut || query.sens === "retour" ? "retour" : "aller";
      if (!origine || !destination || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        const dit = "Il manque la ville de départ, la destination ou la date. Aucun horaire n’est inventé.";
        note(session, "recherche_vols", dit);
        return { dit, ok: false };
      }
      if (sens === "retour" && !/^\d{4}-\d{2}-\d{2}$/.test(retour || date)) {
        const dit = "Le retour attend d’abord le choix de l’aller. Aucun horaire n’est inventé.";
        note(session, "recherche_vols", dit);
        return { dit, ok: false };
      }
      const windowAsked = clientAskedFlightWindow(input.message);
      const clockMin = windowAsked ? clientDepartClock(input.message) : null;
      const moment = windowAsked && !clockMin ? momentFromClientMessage(input.message) : null;
      const shown = clocksFromLastFlightOffer(history);
      const laterMin =
        windowAsked && !clockMin && !moment
          ? laterDepartMin(
              input.message,
              shown.map((row) => ({ departLocal: `2027-01-01${row.departLocal}` }))
            )
          : null;
      const found = await executeFlightSearchTool(
        {
          origin: sens === "retour" ? destination : origine,
          destination: sens === "retour" ? origine : destination,
          date: sens === "retour" ? retour || date : date,
          adults: query.adultes,
          directOnly: Boolean(query.directs),
          departMin: clockMin || laterMin,
          moment: moment,
          prefer: moment === "matin" ? "morning" : moment === "apres_midi" ? "afternoon" : moment === "soir" ? "evening" : null,
        },
        { search: input.searchFlights, env: input.flightEnv || process.env }
      );
      const offerDate = sens === "retour" ? retour || date : date;
      const dit = found.flights.length
        ? formatFlightOfferText({
            origin: sens === "retour" ? destination : origine,
            destination: sens === "retour" ? origine : destination,
            date: offerDate,
            flights: found.flights,
            sens,
            returnDate: sens === "aller" ? retour || null : null,
            lang: "fr",
          })
        : "Aucun horaire disponible. L’équipe vérifie les meilleures disponibilités. Aucun vol n’est inventé.";
      const lead = choosingOut && found.flights.length ? `${retainedOutboundLead(input.message, history)}\n\n` : "";
      session.flightOffer = found.flights.length ? `${lead}${dit}` : dit;
      note(session, "recherche_vols", session.flightOffer);
      return { dit: session.flightOffer, ok: found.ok && found.flights.length > 0 };
    },
    async recherche_hotels(query) {
      if (asksBookedHotelFact(input.message) || asksHotelRoomChoice(input.message) || asksHotelCatalogFormat(input.message)) {
        const dit =
          "Cette demande porte sur le dossier, un choix de chambre ou une mise en forme. Lis lire_sejour. Aucune nouvelle cotation, aucun catalogue.";
        note(session, "recherche_hotels", dit);
        session.hotels = [];
        session.hotelStay = null;
        return { dit, ok: false, hotels: [], photos: [] };
      }
      const hotel = (query.hotel || "").trim();
      const ville = (query.ville || "").trim();
      const destination = [hotel, ville].filter(Boolean).join(" ") || "";
      if (!destination || !/^\d{4}-\d{2}-\d{2}$/.test(query.arrivee) || !/^\d{4}-\d{2}-\d{2}$/.test(query.depart)) {
        const dit = "Il manque l’hôtel ou la ville, ou les dates. Aucun prix n’est inventé.";
        note(session, "recherche_hotels", dit);
        return { dit, ok: false, hotels: [], photos: [] };
      }
      const children = Math.max(0, query.enfants || 0);
      const ages = (query.ages_enfants || []).filter((age) => Number.isInteger(age) && age >= 0 && age <= 17);
      if (children > 0 && ages.length < children) {
        const dit = "L’âge de chaque enfant est nécessaire. Aucun prix n’est inventé.";
        note(session, "recherche_hotels", dit);
        return { dit, ok: false, hotels: [], photos: [] };
      }
      const rooms = defaultHotelRooms(
        query.adultes,
        query.chambres,
        ages.slice(0, children).map((age) => ({ age }))
      );
      const found = await executeHotelSearchTool(
        {
          destination,
          city: ville || destination,
          checkIn: query.arrivee,
          checkOut: query.depart,
          rooms,
        },
        { search: input.searchHotels, env: input.hotelEnv || process.env }
      );
      session.hotels = found.hotels;
      session.hotelStay = {
        checkIn: query.arrivee,
        checkOut: query.depart,
        rooms: rooms.length,
        adults: rooms[0]?.adults || 2,
      };
      const photos = hotelPhotosFromOptions(found.hotels, 4);
      session.mediaUrls = photos;
      const dit = found.hotels.length
        ? hotelOfferText({
            destination,
            checkIn: query.arrivee,
            checkOut: query.depart,
            hotels: found.hotels,
            lang: "fr",
            rooms: rooms.length,
            adults: rooms[0]?.adults || 2,
            defaultOccupancy: !query.adultes && !query.chambres,
          })
        : "Pas de disponibilité à ces dates. Le conseiller Travel BA peut vérifier d’autres disponibilités. Aucun prix n’est inventé.";
      note(session, "recherche_hotels", dit);
      return { dit, ok: found.ok && found.hotels.length > 0, hotels: found.hotels, photos };
    },
    envoyer_photos_hotel() {
      const photos = uniquePhotoUrls(
        [...session.mediaUrls, ...hotelPhotosFromOptions(session.hotels.length ? session.hotels : input.hotelPick || [], 4)],
        4
      );
      session.mediaUrls = photos;
      const dit = photos.length
        ? "Les photos partent en médias WhatsApp, une image par message. Ne colle aucune URL d’image dans le texte."
        : "Aucune photo n’est disponible pour cet hôtel. Le lien officiel peut être cité.";
      note(session, "envoyer_photos_hotel", dit);
      return { dit, photos };
    },
    async reserver_hotel(query) {
      const hotels = session.hotels.length ? session.hotels : input.hotelPick || [];
      const stay = session.hotelStay || input.hotelStay || null;
      const payHint = query.paiement || input.message;
      const plan = planHotelBookTurn({
        message: [input.message, query.chambre, payHint].filter(Boolean).join(" "),
        hotels,
        chosen: input.hotelChosen,
        pending: session.hotelBook || input.hotelBook,
        checkIn: stay?.checkIn || "",
        checkOut: stay?.checkOut || "",
        access: input.hotelAccess,
        now: input.now || new Date(),
        bookedRoom: input.bookedRoom,
        bookedWhen: input.bookedWhen,
        history: input.history,
        quoted: input.quoted,
      });
      if (plan.kind === "recap") {
        session.hotelBook = plan.pending;
        session.hotelBookReply = plan.reply;
        note(session, "reserver_hotel", plan.reply);
        return { dit: plan.reply, reserved: false };
      }
      if (plan.kind === "execute") {
        if (!input.bookHotel) {
          const dit = "Le règlement est noté. La réservation part dès que le programme peut l’exécuter.";
          note(session, "reserver_hotel", dit);
          return { dit, reserved: false };
        }
        const done = await input.bookHotel({ pending: plan.pending, pay: plan.pay });
        session.hotelBook = done.booked || plan.pay === "card" ? null : plan.pending;
        session.hotelBooked = done.booked;
        session.hotelBookReply = done.reply;
        if (done.booked) session.handoff = null;
        note(session, "reserver_hotel", done.reply);
        return { dit: done.reply, reserved: done.booked };
      }
      if (plan.kind === "pass") {
        const dit = "";
        note(session, "reserver_hotel", "aucune réservation à confirmer sur ce message");
        return { dit, reserved: false };
      }
      const dit =
        plan.kind === "ask-pay" ||
        plan.kind === "handoff" ||
        plan.kind === "need-room" ||
        plan.kind === "refuse-card" ||
        plan.kind === "price-changed"
          ? plan.reply
          : "";
      if (!dit) {
        note(session, "reserver_hotel", "aucune réservation à confirmer sur ce message");
        return { dit: "", reserved: false };
      }
      if (plan.kind === "ask-pay") session.hotelBook = plan.pending;
      session.hotelBookReply = dit;
      note(session, "reserver_hotel", dit);
      return { dit, reserved: false };
    },
  };
}

async function finishWeb(web: WebProvider, session: Session, query: string, hidden: string[]) {
  const clean = sanitizeWebQuery(query, hidden);
  if (!clean || web.name === "off") {
    const dit = "Recherche web indisponible.";
    note(session, "recherche_web", dit);
    return { dit, enabled: false, urls: [] as string[] };
  }
  const hits = prepareWebHits(await web.search(clean));
  for (const hit of hits) {
    try {
      session.hosts.add(new URL(hit.url).hostname);
    } catch {
      /* ignore */
    }
  }
  const dit = hits.length
    ? hits.map((hit) => `${hit.title} ${hit.url} ${hit.snippet}`).join("\n")
    : "Aucun résultat publié.";
  note(session, "recherche_web", dit);
  return { dit, enabled: true, urls: hits.map((hit) => hit.url) };
}

async function finishPage(web: WebProvider, session: Session, url: string) {
  const parsed = publicHttps(url);
  if (!parsed) {
    const dit = "Page refusée.";
    note(session, "lire_page", dit);
    return { dit };
  }
  const host = parsed.hostname;
  const allowed = session.hosts.has(host) || [...session.hosts].some((known) => host.endsWith(known));
  if (!allowed && web.name !== "fixture") {
    const dit = "Page hors des résultats.";
    note(session, "lire_page", dit);
    return { dit };
  }
  const page = web.name === "fixture" ? await web.read(url) : await readPublicPage(url);
  const dit = page?.text ? `${page.url} ${page.text}` : "Page illisible.";
  note(session, "lire_page", dit);
  return { dit };
}

function asyncTools(base: EngineCalls, web: WebProvider, session: Session, hidden: string[]) {
  return {
    lire_voyageur: tool({
      description: "Profil du voyageur, société, préférences, accompagnants et tous les séjours publiés.",
      inputSchema: z.object({}),
      execute: async () => base.lire_voyageur(),
    }),
    lire_pieces: tool({
      description:
        "Lit en interne les billets, vouchers et confirmations d’hôtel déjà déposés, y compris une confirmation masquée au client. Sert à la catégorie de chambre, au régime et aux conditions. Ne renvoie jamais le fichier, ne cite jamais son nom, ni un fournisseur ni un tarif net. Jamais un passeport.",
      inputSchema: z.object({ sujet: z.string().optional() }),
      execute: async ({ sujet }) => base.lire_pieces(sujet),
    }),
    lire_memoire: tool({
      description: "Mémoire permanente du voyageur : préférences durables, sans expiration.",
      inputSchema: z.object({}),
      execute: async () => base.lire_memoire(),
    }),
    chercher_historique_whatsapp: tool({
      description: "Cherche dans tout l’historique WhatsApp du client, sans limite de date, par mot, destination ou période.",
      inputSchema: z.object({
        query: z.string().optional(),
        destination: z.string().optional(),
        depuis: z.string().optional(),
        jusqua: z.string().optional(),
      }),
      execute: async (input) => base.chercher_historique_whatsapp(input),
    }),
    memoriser_preference: tool({
      description:
        "Enregistre une préférence durable dite par le client. Refuse carte, passeport, code secret et donnée financière interne.",
      inputSchema: z.object({
        fait: z.string(),
        kind: z.enum(["compagnie", "siege", "hotel", "chambre", "regime", "allergie", "famille", "accompagnant", "habitude", "note"]).optional(),
      }),
      execute: async ({ fait, kind }) => base.memoriser_preference(fait, kind),
    }),
    lire_sejour: tool({
      description:
        "Séjours publiés, en cours d’abord. Pour chaque hôtel : nom, ville, catégorie de chambre, pension, petit-déjeuner, check-in, check-out, nombre de chambres, référence et prix client. Sans passeport.",
      inputSchema: z.object({}),
      execute: async () => base.lire_sejour(),
    }),
    lire_vols: tool({
      description:
        "Prochain segment à venir, escales calculées, puis les segments passés à part. Heure locale de l’aéroport. Aujourd’hui ou demain seulement si c’est exact.",
      inputSchema: z.object({}),
      execute: async () => base.lire_vols(),
    }),
    lire_solde: tool({
      description: "Solde publié. Négatif : reste à payer. Positif : crédit.",
      inputSchema: z.object({}),
      execute: async () => base.lire_solde(),
    }),
    formalites_pays: tool({
      description: "Règle d’entrée pour un passeport français, présentée comme règle générale.",
      inputSchema: z.object({ pays: z.string() }),
      execute: async ({ pays }) => base.formalites_pays(pays),
    }),
    regles_aeroport: tool({
      description: "Règle générale d’arrivée à l’aéroport, deux ou trois heures selon le vol.",
      inputSchema: z.object({}),
      execute: async () => base.regles_aeroport(),
    }),
    statut_checkin: tool({
      description:
        "Enregistrement du prochain vol : fenêtre en heure locale, cartes de ce vol seulement, service Travel BA. reponse est la phrase client.",
      inputSchema: z.object({}),
      execute: async () => base.statut_checkin(),
    }),
    ouvrir_demande: tool({
      description: "Ouvre une demande pour l’agence, sans rien envoyer ni réserver. Le résumé est rédigé par toi.",
      inputSchema: z.object({
        resume: z.string(),
        kind: z.enum(HANDOFF_KINDS),
      }),
      execute: async ({ resume, kind }) => base.ouvrir_demande(resume, kind),
    }),
    recherche_web: tool({
      description:
        "Recherche publique pour une info vivante ou précise (distance actuelle, trafic, horaires, météo, formalités, restaurants). Sans nom, sans téléphone, sans référence.",
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => finishWeb(web, session, query, hidden),
    }),
    lire_page: tool({
      description: "Lit une page https déjà revenue dans la recherche.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }) => finishPage(web, session, url),
    }),
    renvoyer_document: tool({
      description: "Renvoie un billet ou une carte d’embarquement déjà déposé. Jamais un passeport.",
      inputSchema: z.object({ kind: z.enum(["billet", "carte"]) }),
      execute: async ({ kind }) => base.renvoyer_document(kind),
    }),
    recherche_vols: tool({
      description:
        "Horaires et vols réels pour un trajet qui n’est pas encore au dossier, sur toute la journée. Aller d’abord. heure_depart_min et heure_depart_max en HH:MM, ou moment_journee matin | apres_midi | soir, si le client demande un créneau. Sans émission. N’invente ni numéro, ni horaire, ni prix.",
      inputSchema: z.object({
        origine: z.string(),
        destination: z.string(),
        date: z.string(),
        retour: z.string().optional(),
        sens: z.enum(["aller", "retour"]).optional(),
        directs: z.boolean().optional(),
        adultes: z.number().optional(),
        heure_depart_min: z.string().optional(),
        heure_depart_max: z.string().optional(),
        moment_journee: z.enum(["matin", "apres_midi", "soir"]).optional(),
      }),
      execute: async (query) => base.recherche_vols(query),
    }),
    recherche_hotels: tool({
      description:
        "Tarifs privilèges Travel BA, descriptions et photos de chambres, par nom ou ville et dates. Occupation par défaut : 1 chambre, 2 adultes. Sans réservation. N’invente aucun prix.",
      inputSchema: z.object({
        hotel: z.string().optional(),
        ville: z.string().optional(),
        arrivee: z.string(),
        depart: z.string(),
        adultes: z.number().optional(),
        enfants: z.number().optional(),
        chambres: z.number().optional(),
        ages_enfants: z.array(z.number()).optional(),
      }),
      execute: async (query) => base.recherche_hotels(query),
    }),
    envoyer_photos_hotel: tool({
      description:
        "Prépare 1 à 4 photos d’hôtel ou de chambre déjà trouvées, envoyées ensuite en médias WhatsApp. À utiliser quand le client demande des photos. N’invente aucune URL et ne les recopie pas dans le texte.",
      inputSchema: z.object({}),
      execute: async () => base.envoyer_photos_hotel(),
    }),
    reserver_hotel: tool({
      description:
        "Récapitule la chambre choisie, demande le règlement, puis réserve après le choix compte agence ou carte. Une relance reprend la chambre déjà proposée. N’envoie pas le catalogue. Ne demande jamais un numéro de carte.",
      inputSchema: z.object({
        chambre: z.string().optional(),
        paiement: z.string().optional(),
      }),
      execute: async (query) => base.reserver_hotel(query),
    }),
  };
}

function withAnomaly(text: string, anomaly: string | null) {
  if (!anomaly || text.includes(anomaly)) return text;
  return `${text} ${anomaly}`.replace(/\s+/g, " ").trim();
}

function timeReply(vols: ReturnType<EngineCalls["lire_vols"]>) {
  return vols.phrase;
}

function terminalReply(vols: ReturnType<EngineCalls["lire_vols"]>) {
  return vols.terminalPhrase;
}

function restaurantNames(dit: string) {
  const names: string[] = [];
  for (const line of dit.split("\n")) {
    const title = line.split(" https://")[0]?.trim();
    if (!title || /petit-d[ée]jeuner|m[ée]t[ée]o|conseil|visa|aucun r[ée]sultat/i.test(title)) continue;
    if (!names.includes(title)) names.push(title);
  }
  return names;
}

export async function simulateEngineReply(input: {
  message: string;
  history: ConciergeHistoryTurn[];
  tools: EngineCalls;
}): Promise<{ text: string }> {
  const text = foldEngine(input.message);
  const past = foldEngine(input.history.map((row) => row.body).join("\n"));
  const fare = /tarif|paris\s*-?\s*nice|prix d'un vol|prix d un vol/.test(text) && !/solde|encours/.test(text);
  if (/c'est une question|cest une question/.test(text)) {
    input.tools.ouvrir_demande("Le client précise qu’il pose une question, pas une demande de solde.", "quote");
    const subject = /tarif|paris/.test(past) ? " sur le tarif Paris-Nice" : "";
    return { text: `Oui, je le prends comme une question${subject}. Rien n’est envoyé. Souhaitez-vous que je transmette cette demande à l’agence ?` };
  }
  if (fare) {
    const vols = input.tools.lire_vols();
    input.tools.ouvrir_demande("Tarif demandé pour Paris-Nice.", "quote");
    return {
      text: vols.absent
        ? "Ce vol n’est pas encore dans votre dossier. Le chiffrage attend votre accord. Souhaitez-vous que je transmette cette demande à l’agence ?"
        : "Le chiffrage attend votre accord. Souhaitez-vous que je transmette cette demande à l’agence ?",
    };
  }
  if (/a[eé]roport/.test(text) && /heure|quelle/.test(text)) {
    const rule = input.tools.regles_aeroport();
    const vols = input.tools.lire_vols();
    const hour = vols.dit.includes("AF1204") ? " Le vol AF1204 part à 10h30, heure locale et heure de Paris." : "";
    return { text: `${rule.dit}${hour} L’agence vous confirme l’heure sur place.` };
  }
  if (/visa|formalit/.test(text)) {
    const stay = input.tools.lire_sejour();
    const rule = input.tools.formalites_pays(text);
    const web = await input.tools.recherche_web(`formalités visa passeport français ${text.includes("canc") ? "Mexique" : text}`);
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    const place = stay.dit.includes("Mayakoba") ? "Pour votre séjour à Mayakoba, " : "";
    if (rule.action) input.tools.ouvrir_demande("Formalité à confirmer pour le séjour.", "formality");
    const ruleText = /mexique/.test(text)
      ? "règle générale : un passeport français n’a pas de visa pour le Mexique."
      : rule.dit;
    return { text: `${place}${ruleText} L’agence vous confirme.${link}`.replace(/\s+/g, " ").trim() };
  }
  if (/check-?in|enregistrement|billets?/.test(text)) {
    const status = input.tools.statut_checkin();
    return { text: status.reponse };
  }
  if (/chambre/.test(text) && /t[oô]t|plus t[oô]t|tot|avance/.test(text)) {
    input.tools.lire_sejour();
    const where = /mayakoba|cancun|mexique/.test(past + text) ? " pour Mayakoba" : "";
    input.tools.ouvrir_demande(`Chambre disponible plus tôt${where}.`, "question");
    return { text: `Chambre plus tôt${where}. Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?` };
  }
  if (/m[eé]t[eé]o|temps qu'il/.test(text)) {
    input.tools.lire_sejour();
    const web = await input.tools.recherche_web("météo Cancún la semaine du séjour");
    const bit = web.dit.includes("28") ? " Saison sèche, autour de 28 °C." : "";
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    return { text: `Règle météo lue pour la semaine du séjour à Mayakoba.${bit}${link}`.trim() };
  }
  if (/retard/.test(text)) {
    const vols = input.tools.lire_vols();
    const web = await input.tools.recherche_web("retard vol AF1204");
    const number = vols.dit.includes("AF1204") ? "AF1204" : "demandé";
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    return { text: `Je ne vois pas de retard publié pour le vol ${number}. L’agence vous confirme si cela change.${link}` };
  }
  if (/petit[- ]?d[eé]jeuner|breakfast/.test(text) && /heure|horaire|servi|quand/.test(text)) {
    const web = await input.tools.recherche_web("horaires petit-déjeuner hôtel");
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    return { text: `Le site de l’hôtel indique un petit-déjeuner de 7h00 à 10h30. L’agence vous confirme.${link}` };
  }
  if (asksCancelIntent(input.message)) {
    input.tools.ouvrir_demande("Le client demande une annulation. Rien n’est annulé.", "question");
    return { text: "Le séjour reste en place. Souhaitez-vous que je transmette cette demande à l’agence ?" };
  }
  if (/\bsolde\b|encours|reste a payer/.test(text)) {
    const balance = input.tools.lire_solde();
    return { text: balance.dit };
  }
  if (/terminal/.test(text)) {
    const vols = input.tools.lire_vols();
    if (vols.absent) return { text: "Ce vol n’est pas encore dans votre dossier." };
    return { text: withAnomaly(vols.terminalPhrase, vols.anomalie) };
  }
  if (/escale|correspondance|combien de temps/.test(text)) {
    const vols = input.tools.lire_vols();
    const hit = vols.dit.split("Correspondances : ")[1];
    return { text: hit || vols.phrase };
  }
  if (/partir|quitter/.test(text) && /hotel|quelle heure|quel h/.test(text)) {
    input.tools.lire_sejour();
    const vols = input.tools.lire_vols();
    return { text: vols.dit };
  }
  if (/heure|horaire|l'heure|lheure/.test(text) && /vol|depart|decoll/.test(text)) {
    const vols = input.tools.lire_vols();
    if (vols.absent) return { text: "Ce vol n’est pas encore dans votre dossier." };
    return { text: withAnomaly(timeReply(vols), vols.anomalie) };
  }
  if (/check[- ]?out|check[- ]?in/.test(text) && /hotel|arriv/.test(text)) {
    const stay = input.tools.lire_sejour();
    return { text: stay.dit };
  }
  if (/voiture|location/.test(text) && /reserv|confirm/.test(text)) {
    input.tools.ouvrir_demande("Statut de la location de voiture à confirmer. Aucune réservation n’est présentée comme acquise.", "question");
    return { text: "Je vérifie le statut de la location. Une option encore en proposition n’est pas une voiture confirmée. Souhaitez-vous que je transmette cette demande à l’agence ?" };
  }
  if (/lit bebe|late check|early check|surclass|depart tardif|demande particuliere/.test(text)) {
    input.tools.ouvrir_demande("Demande hôtel transmise à l’équipe, sans e-mail à l’hôtel.", "question");
    return { text: "La demande est transmise à l’équipe Travel BA. L’équipe contactera l’hôtel et vous confirmera ce qui pourra être accordé, ainsi que les éventuels frais." };
  }
  if (/plan de cabine|cabine|seat map/.test(text)) {
    const vols = input.tools.lire_vols();
    const web = await input.tools.recherche_web("plan de cabine avion vol long-courrier sièges");
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    return { text: `${vols.phrase} Je vous situe les sièges du dossier sur le plan de cabine.${link}`.trim() };
  }
  if (/bagage/.test(text)) {
    const vols = input.tools.lire_vols();
    if (vols.bagages) return { text: vols.bagages };
    input.tools.ouvrir_demande("Question sur les bagages.", "question");
    return { text: "Je n’ai pas le détail des bagages dans votre dossier. Rien n’est envoyé. Souhaitez-vous que je transmette cette demande à l’agence ?" };
  }
  if (/\bspa\b/.test(text)) {
    input.tools.ouvrir_demande("Demande de spa.", "question");
    return { text: "Demande de spa. Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?" };
  }
  if (/restaurant/.test(text)) {
    const stay = input.tools.lire_sejour();
    const place = stay.sejours.find((row) => row.hotel)?.hotel || stay.sejours[0]?.destination || "l’hôtel";
    const web = await input.tools.recherche_web(`restaurants près de ${place}`);
    const names = restaurantNames(web.dit);
    if (names.length >= 2) {
      const list = names.slice(0, 3).join(", ");
      return {
        text: `Près de l’hôtel : ${list}. Souhaitez-vous que je transmette la réservation à l’agence ? Rien n’est réservé.`,
      };
    }
    return {
      text: "Je n’ai pas trouvé d’adresse publiée près de l’hôtel. Souhaitez-vous que je transmette la demande à l’agence ? Rien n’est réservé.",
    };
  }
  if (/transfert|chauffeur/.test(text)) {
    input.tools.lire_sejour();
    input.tools.ouvrir_demande("Demande de transfert.", "question");
    return { text: "Je peux organiser un chauffeur privé. Quelle heure de prise en charge souhaitez-vous ? Rien n’est commandé." };
  }
  if (/accompagn/.test(text)) {
    input.tools.ouvrir_demande("Ajout d’un accompagnant.", "question");
    return { text: "Ajout d’un accompagnant. Personne n’est ajouté au dossier. Souhaitez-vous que je transmette cette demande à l’agence ?" };
  }
  if (/\b(s[uû]r|sure)\b/.test(text)) {
    const vols = input.tools.lire_vols();
    if (vols.prochain || vols.tousPasses) {
      const line = /terminal/.test(past) ? terminalReply(vols) : timeReply(vols);
      return { text: `Oui. ${withAnomaly(line, vols.anomalie)}` };
    }
    return { text: "Je m’en tiens à ce qui est écrit dans votre dossier." };
  }
  if (/gr[eè]ve|mouvement social/.test(text)) {
    const web = await input.tools.recherche_web("grève aéroport jour du départ");
    input.tools.ouvrir_demande("Grève signalée, à confirmer pour le vol du client.", "question");
    const link = web.urls[0] ? ` ${web.urls[0]}` : "";
    return { text: `Une grève est signalée. Rien n’est envoyé. Souhaitez-vous que je transmette cette demande à l’agence ?${link}` };
  }
  if (/cancun|mayakoba|mexique/.test(text)) {
    const stay = input.tools.lire_sejour();
    return { text: stay.dit.includes("Mayakoba") ? "Oui, cela concerne votre séjour à Mayakoba." : stay.dit };
  }
  input.tools.lire_sejour();
  return { text: "Je regarde votre dossier et je vous réponds sur ce qui y est écrit." };
}

export async function generateEngineReply(input: {
  message: string;
  history: ConciergeHistoryTurn[];
  prompt: string;
  tools: EngineCalls;
  web: WebProvider;
  session: Session;
  base: EngineCalls;
  hidden: string[];
}): Promise<{ text: string; usage: EngineTokens | null; model: string | null }> {
  if (!aiGatewayConfigured()) return { text: "", usage: null, model: null };
  const id = conciergeModelId();
  const key = openaiApiKey();
  const model = key ? createOpenAI({ apiKey: key })(id) : `openai/${id}`;
  const result = await generateText({
    model,
    abortSignal: AbortSignal.timeout(engineTimeoutMs(input.message, input.history, input.session.hotelBook)),
    maxRetries: 0,
    temperature: 0.2,
    maxOutputTokens: 1100,
    stopWhen: [stepCountIs(5), () => input.session.hotelBooked],
    tools: asyncTools(input.base, input.web, input.session, input.hidden),
    providerOptions: {
      openai: { reasoningEffort: "low" },
      ...(key ? {} : { gateway: { tags: ["feature:whatsapp-concierge-shadow"] } }),
    },
    messages: [
      { role: "system", content: systemPrompt() },
      { role: "user", content: input.prompt },
    ],
  });
  const usage = result.totalUsage || result.usage;
  return {
    text: result.text.trim(),
    usage: usage
      ? { input: Number(usage.inputTokens || 0), output: Number(usage.outputTokens || 0) }
      : null,
    model: id,
  };
}

function skippedResult(kind: string, started: number): EngineResult {
  const reply =
    kind === "stop"
      ? "Les messages de l’agence sont coupés. Écrivez quand vous voulez, je vous réponds."
      : kind === "acces"
        ? "Le lien de votre espace part par le parcours habituel."
        : "";
  return {
    reply,
    handoff: null,
    tools: ["routeur"],
    corpus: "",
    blocked: false,
    latencyMs: Date.now() - started,
    tokens: null,
    model: null,
    webProvider: "none",
    skipped: kind,
    access: kind === "acces",
    optOut: kind === "stop",
    summary: "",
    actions: [],
    bookingId: null,
    hotels: [],
    mediaUrls: [],
    hotelStay: null,
    hotelBook: null,
    hotelBooked: false,
  };
}

/** Calcule une réponse. N’envoie rien, n’écrit ni le séjour ni le grand livre. */
export async function runConciergeEngine(input: EngineInput): Promise<EngineResult> {
  const started = Date.now();
  const owned = routerOwned(input.message);
  if (owned) return skippedResult(owned, started);
  const now = input.now ?? new Date();
  const history = truncateHistory(input.history || []);
  const view = normalizeDossier({
    dossier: input.dossier,
    message: input.message,
    now,
    travelers: input.travelers || input.dossier.travelers,
    checkins: input.checkins,
  });
  const web = defaultEngineWebProvider(input.web);
  const session: Session = {
    called: [],
    corpus: [],
    handoff: null,
    summary: "",
    hosts: new Set(),
    actions: [],
    hotels: input.hotelPick || [],
    mediaUrls: hotelPhotosFromOptions(input.hotelPick || [], 4),
    hotelStay: input.hotelStay || null,
    hotelBook: input.hotelBook || null,
    hotelBooked: false,
    hotelBookReply: null,
    flightOffer: null,
  };
  const calls = createCalls({ ...input, now }, view, web, session);
  const inferredFlight = inferFlightAsk({
    message: input.message,
    history,
    dossier: input.dossier,
    now,
  });
  const prompt = userPrompt({
    message: input.message,
    history,
    view,
    now,
    memoryText: formatMemory(input.memory || []),
    flightHint: inferredFlight ? flightAskHint(inferredFlight, asksFlightReoffer(input.message)) : "",
    quoted: input.quoted,
  });
  const hidden = namesToHide(input.dossier, input.travelers || []);
  let drafted = "";
  let tokens: EngineTokens | null = null;
  let model: string | null = null;
  try {
    if (input.generate) {
      const simulated = await input.generate({ message: input.message, history, prompt, tools: calls });
      drafted = simulated.text;
      if (simulated.usage) {
        tokens = {
          input: Number(simulated.usage.inputTokens || 0),
          output: Number(simulated.usage.outputTokens || 0),
        };
      }
    } else {
      const live = await generateEngineReply({
        message: input.message,
        history,
        prompt,
        tools: calls,
        web,
        session,
        base: calls,
        hidden,
      });
      drafted = live.text;
      tokens = live.usage;
      model = live.model;
    }
  } catch {
    drafted = "";
  }
  const historyTurns = history;
  const offerSens = lastFlightOfferSens(historyTurns);
  const reoffer = asksFlightReoffer(input.message);
  const choosing = !reoffer && choosingShownFlight(input.message, historyTurns);
  const flightFollowup =
    asksFlightShop(input.message) ||
    (Boolean(offerSens) && (choosing || clientAskedFlightWindow(input.message)));
  if (flightFollowup && !session.flightOffer && !(choosing && offerSens === "retour")) {
    await calls.recherche_vols({
      origine: "",
      destination: "",
      date: "",
      sens: reoffer ? "aller" : offerSens === "retour" || (choosing && offerSens === "aller") ? "retour" : "aller",
    });
  }
  if (session.flightOffer && flightFollowup && !session.hotelBooked) drafted = session.flightOffer;
  const corpus = `${session.corpus.join("\n")}\n${conciergeContextText(input.dossier)}\n${tripFactCorpus(input.dossier, now)}`;
  const filtered = filterEngineReply({ text: drafted, dossier: input.dossier, history, corpus });
  const informational = isInformationalAsk(input.message);
  if (informational) session.handoff = null;
  const hotelPayTurn = Boolean(parseHotelPayChoice(input.message) && lastOutboundAskedHotelPay(history));
  if (session.hotelBooked || session.called.includes("reserver_hotel") || hotelPayTurn) {
    session.handoff = session.hotelBooked ? null : session.handoff;
    if (session.hotelBooked || hotelPayTurn) session.handoff = null;
  }
  if (
    isShortAck(input.message) &&
    lastOutboundAskedConfirm(history) &&
    !lastOutboundAskedHotelPay(history) &&
    !session.handoff
  ) {
    session.handoff = "question";
    session.summary = session.summary || "Accord du client pour transmettre la demande.";
  }
  if (asksHotelPhotos(input.message) && !session.mediaUrls.length) {
    session.mediaUrls = hotelPhotosFromOptions(session.hotels.length ? session.hotels : input.hotelPick || [], 4);
  }
  const hotelSpecial = asksHotelSpecialRequest(input.message);
  if (hotelSpecial && !session.hotelBooked && !hotelPayTurn) {
    session.handoff = session.handoff || "question";
    session.summary = session.summary || hotelSpecialSummary(input.message, input.dossier, now);
    if (!session.called.includes("ouvrir_demande")) session.called.push("ouvrir_demande");
  }
  const selfFlight = shouldHandleSelfBookedFlight(input.message, input.dossier, now);
  const selfFlightDetails = givesSelfBookedFlightDetails(input.message, input.dossier, now, history);
  if ((selfFlight || selfFlightDetails) && !session.hotelBooked && !hotelPayTurn) {
    session.handoff = "change";
    session.summary = selfFlightDetails
      ? selfBookedFlightDetailsSummary(input.message, now)
      : selfBookedFlightSummary(input.message, input.dossier, now);
    if (!session.called.includes("ouvrir_demande")) session.called.push("ouvrir_demande");
  }
  const draftedClean = stripConciergeSignature(filtered.text);
  let reply = informational
    ? stripConfirmQuestion(draftedClean)
    : session.hotelBooked || session.called.includes("reserver_hotel") || hotelPayTurn
      ? session.hotelBookReply || stripConfirmQuestion(draftedClean, { keepIfPresent: true })
      : hotelSpecial
        ? hotelSpecialTransmittedReply({ message: input.message, dossier: input.dossier, now })
        : selfFlight
          ? selfBookedFlightReply({ message: input.message, dossier: input.dossier, now })
        : selfFlightDetails
          ? selfBookedFlightDetailsReply({ message: input.message, dossier: input.dossier, now })
        : session.handoff
          ? ensureConfirmQuestion(draftedClean, {
              booked: session.hotelBooked,
              requestOpen: agencyRequestAlreadyOpen(draftedClean),
            })
          : stripConfirmQuestion(draftedClean, { keepIfPresent: true });
  const acknowledged =
    isShortAck(input.message) && lastOutboundAskedConfirm(history) && !lastOutboundAskedHotelPay(history);
  if (acknowledged && !session.hotelBooked) {
    const priorAsk = [...history].reverse().find((row) => row.direction === "inbound")?.body || "";
    reply = asksHotelSpecialRequest(priorAsk)
      ? hotelSpecialTransmittedReply({ message: priorAsk, dossier: input.dossier, now })
      : asksNewStayQuote([...history.map((row) => row.body), input.message].join("\n"))
        ? "C’est noté. Je prépare la proposition détaillée, poste par poste."
        : "C’est noté. L’agence reprend cette demande. Rien n’est réservé.";
  }
  if (session.hotelBooked && session.hotelBookReply) reply = session.hotelBookReply;
  if (/Le règlement doit être confirmé avant toute réservation/i.test(reply) && !asksHotelBook(input.message) && !parseHotelPayChoice(input.message)) {
    reply = session.hotelBookReply && !/Le règlement doit être confirmé avant toute réservation/i.test(session.hotelBookReply)
      ? session.hotelBookReply
      : stripConfirmQuestion(draftedClean, { keepIfPresent: true }) || "Pardon, je reprends. Quelle catégorie souhaitez-vous retenir ?";
  }
  if (
    selfFlightDetails ||
    /(?:c['’]est|est|a été) transmis(?:e)?|transmis(?:e)? à l['’]équipe/i.test(reply) ||
    /\b(devis|nouveau s[ée]jour|proposition d[ée]taill[ée]e)\b/i.test(reply)
  ) {
    reply = stripConfirmContradiction(reply, { dropReserved: true, dropAsk: true });
  }
  reply = formatWhatsappText(stripConciergeSignature(reply));
  const webProvider = webProviderLogName(web.name);
  const bookedKeep = Boolean(session.hotelBooked && session.hotelBookReply);
  if (!input.generate) {
    console.info(
      "[concierge-engine]",
      JSON.stringify({
        web: webProvider,
        tools: session.called,
        latencyMs: Date.now() - started,
        blocked: bookedKeep ? false : filtered.blocked,
        handoff: session.handoff,
      })
    );
  }
  return {
    reply,
    handoff: session.handoff,
    tools: session.called,
    actions: session.actions,
    bookingId: isNewTripTurn(input.message, input.history || [])
      ? stayIdForNewTrip(input.message, input.history || [], input.dossier, now)
      : stayForAction(input.message, input.dossier, now)?.id || orderStays(input.dossier.stays, now)[0]?.id || null,
    corpus,
    blocked: bookedKeep || acknowledged ? false : filtered.blocked,
    latencyMs: Date.now() - started,
    tokens,
    model,
    webProvider,
    skipped: bookedKeep || acknowledged || drafted ? null : "vide",
    access: false,
    optOut: false,
    summary: session.summary,
    hotels: session.called.includes("recherche_hotels") ? session.hotels : [],
    mediaUrls: asksHotelPhotos(input.message) || session.called.includes("envoyer_photos_hotel") ? session.mediaUrls.slice(0, 4) : [],
    hotelStay: session.hotelStay,
    hotelBook: session.hotelBook,
    hotelBooked: session.hotelBooked,
  };
}

export type ShadowEvent = {
  customerId: string | null;
  firstName: string;
  phone: string;
  messageId: string;
  message: string;
  now: Date;
  bookingIds: string[] | null;
};

type QueryError = { code?: string; message?: string } | null;
type QueryResult = { data: unknown[] | null; error: QueryError };

export type ShadowAdmin = {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        order(column: string, options: { ascending: boolean }): {
          limit(count: number): PromiseLike<QueryResult>;
        };
      };
      in(column: string, values: string[]): PromiseLike<QueryResult>;
    };
    insert(row: Record<string, unknown>): PromiseLike<{ error: QueryError }>;
  };
};

function missingTable(error: QueryError) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /schema cache|does not exist|relation/i.test(error.message || "");
}

/** Historique long, enregistrements, puis calcul. L’insert échoue en silence si la table n’est pas là. */
export async function recordConciergeShadow(
  admin: ShadowAdmin,
  loadDossier: (customerId: string) => Promise<Parameters<typeof buildConciergeDossier>[0]>,
  event: ShadowEvent,
  options: { generate?: EngineGenerate; web?: WebProvider } = {}
) {
  if (!event.customerId || !event.message.trim()) return { stored: false, skipped: "sans fiche" };
  let history: ConciergeHistoryTurn[] = [];
  let checkins: EngineCheckin[] = [];
  let dossier: ConciergeDossier = {
    firstName: event.firstName,
    preferences: [],
    language: "fr",
    stays: [],
    documents: [],
    movements: [],
    balances: [],
  };
  let travelers: EngineTraveler[] = [];
  try {
    const raw = await loadDossier(event.customerId);
    const scoped = event.bookingIds?.length
      ? {
          ...raw,
          bookings: (raw.bookings || []).filter((row) => event.bookingIds?.includes(row.id)),
          items: (raw.items || []).filter((row) => event.bookingIds?.includes(row.booking_id)),
        }
      : raw;
    dossier = buildConciergeDossier({ ...scoped, firstName: event.firstName });
    travelers = (scoped.travelers || []).map((row) => ({
      bookingId: row.bookingId,
      firstName: row.firstName,
      lastName: row.lastName,
    }));
    const ids = dossier.stays.map((stay) => stay.id);
    const [messages, checks, items] = await Promise.all([
      admin
        .from("crm_whatsapp_messages")
        .select("direction, body, created_at")
        .eq("customer_id", event.customerId)
        .order("created_at", { ascending: false })
        .limit(80),
      ids.length
        ? admin.from("crm_flight_checkins").select("booking_item_id, status, actor").in("booking_id", ids)
        : Promise.resolve({ data: [], error: null }),
      ids.length
        ? admin.from("crm_booking_items").select("id, kind, details").in("booking_id", ids)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (!messages.error && messages.data) {
      history = [...messages.data]
        .reverse()
        .flatMap((row) => {
          const item = row as { direction?: string; body?: string; created_at?: string };
          if (item.direction !== "inbound" && item.direction !== "outbound") return [];
          return [{ direction: item.direction, body: String(item.body || ""), at: item.created_at || null }];
        });
    }
    const numbers = new Map<string, string>();
    for (const row of (items.data || []) as { id?: string; kind?: string; details?: { flight_number?: string } }[]) {
      if (row.kind === "flight" && row.id && row.details?.flight_number) numbers.set(row.id, row.details.flight_number);
    }
    checkins = ((checks.data || []) as { booking_item_id?: string; status?: string; actor?: string }[]).flatMap((row) => {
      const flightNumber = numbers.get(row.booking_item_id || "") || "";
      if (!flightNumber || !row.status) return [];
      const actor = row.actor === "agence" || row.actor === "bot" ? row.actor : "";
      return [{ flightNumber, status: row.status, actor }];
    });
  } catch {
    history = [];
  }
  const result = await runConciergeEngine({
    message: event.message,
    dossier,
    history,
    now: event.now,
    travelers,
    checkins,
    generate: options.generate,
    web: options.web || (options.generate && process.env.NODE_ENV === "test" ? fixtureWebProvider() : resolveWebProvider()),
  });
  const inserted = await admin.from("crm_concierge_shadow").insert({
    customer_id: event.customerId,
    message_id: /^[0-9a-f-]{36}$/i.test(event.messageId) ? event.messageId : null,
    engine: "shadow",
    model: result.model,
    reply: result.reply.slice(0, 2000),
    handoff: result.handoff,
    tools: result.tools,
    request_summary: result.summary.slice(0, 500) || null,
    latency_ms: result.latencyMs,
    tokens: result.tokens,
    blocked: result.blocked,
    web_provider: result.webProvider,
  });
  if (missingTable(inserted.error)) return { stored: false, skipped: "table absente", result };
  if (inserted.error) return { stored: false, skipped: "insert", result };
  try {
    await syncShadowActions(admin, event, result);
  } catch {
    /* La table d’actions peut manquer. L’ombre reste enregistrée, rien n’est exécuté. */
  }
  return { stored: true, result };
}

type ActionTable = {
  select: ShadowAdmin extends { from(table: string): infer Row } ? Row extends { select: infer Select } ? Select : never : never;
  insert: (row: Record<string, unknown>) => PromiseLike<{ error: QueryError }>;
  update?: (row: Record<string, unknown>) => { eq: (column: string, value: string) => PromiseLike<{ error: QueryError }> };
};

/** Écrit ou confirme la ligne proposed. Jamais executed, jamais de demande agence, jamais d’envoi. */
async function syncShadowActions(admin: ShadowAdmin, event: ShadowEvent, result: EngineResult) {
  if (!event.customerId) return;
  const table = admin.from("crm_concierge_actions") as ActionTable;
  const read = await table
    .select("id, customer_id, phone, booking_id, kind, status, idempotency_key, expires_at, proposal_message_id, confirm_message_id, engine, summary, payload")
    .eq("customer_id", event.customerId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (read.error) return;
  const loaded = ((read.data || []) as Record<string, unknown>[]).flatMap((row) => {
    const action = actionFromRow(row);
    return action ? [action] : [];
  });
  const step = applyConciergeTurn({
    actions: loaded,
    now: event.now,
    message: event.message,
    messageId: /^[0-9a-f-]{36}$/i.test(event.messageId) ? event.messageId : null,
    engine: "shadow",
    proposal: result.handoff
      ? {
          customerId: event.customerId,
          phone: event.phone,
          bookingId: null,
          kind: result.handoff,
          summary: result.summary || result.handoff,
          lastInboundAt: event.now,
        }
      : null,
  });
  const known = new Map(loaded.map((row) => [row.id, row]));
  for (const action of step.actions) {
    if (action.status === "executed") continue;
    const before = known.get(action.id);
    if (!before) {
      const wrote = await table.insert(actionToRow({ ...action, engine: "shadow" }));
      if (wrote.error && wrote.error.code !== "23505" && !missingTable(wrote.error)) return;
      continue;
    }
    if (before.status === action.status && before.confirmMessageId === action.confirmMessageId) continue;
    if (typeof table.update !== "function") continue;
    await table.update({
      status: action.status,
      confirm_message_id: actionToRow(action).confirm_message_id,
      updated_at: event.now.toISOString(),
    }).eq("id", action.id);
  }
}

/** live par défaut. shadow observe sans envoyer. off coupe le moteur. */
export function conciergeEngineMode(env: Record<string, string | undefined> = process.env): "off" | "shadow" | "live" {
  const raw = (env.CONCIERGE_ENGINE ?? "live").trim().toLowerCase();
  if (raw === "off" || raw === "0" || raw === "false") return "off";
  if (raw === "shadow") return "shadow";
  return "live";
}

export function conciergeEngineCanSpeak(env: Record<string, string | undefined> = process.env) {
  if (conciergeEngineMode(env) !== "live") return false;
  return Boolean(env.OPENAI_API_KEY || env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN);
}

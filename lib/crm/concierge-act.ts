import { asksPublishedResend, asksForSpaceAccess } from "./whatsapp-concierge";
import { asksShareAccess, asksTerminalFact, pickObviousStay } from "./concierge-autonomy";
import { foldGuard, isSensitiveDocument } from "./concierge-guard";
import type { ConciergeDossier } from "./whatsapp-concierge";

export type AgentActionKind =
  | "resend_ticket"
  | "resend_boarding"
  | "resend_access"
  | "share_stay"
  | "flight_status";

export type AgentDocument = {
  id: string;
  bookingId: string;
  kind: string;
  fileName: string;
};

export type ShareCompanion = {
  companionId: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  bookingId: string;
};

export type FlightLive = {
  status: string;
  terminal: string;
  gate: string;
  delayed: boolean;
};

export type FlightLookup = (input: { ident: string; date: string | null }) => Promise<FlightLive | null | "timeout" | "error" | "off">;

export function classifyAgentAction(message: string): AgentActionKind | null {
  const text = foldGuard(message);
  if (/passeport|passport|\bcni\b|carte d'identit|facture fournisseur|iban|rib/.test(text) && /renvoy|envoy|send/.test(text)) {
    return "resend_ticket";
  }
  if (/carte d'embarquement|boarding pass/.test(text) && /renvoy|envoy|send|recevoir|avoir/.test(text)) return "resend_boarding";
  const published = asksPublishedResend(message);
  if (published === "flight") return "resend_ticket";
  if (asksForSpaceAccess(message) || (/\b(perdu|lost|renvoy)\b/.test(text) && /\b(lien|acces|espace|application|appli)\b/.test(text))) {
    return "resend_access";
  }
  if (asksShareAccess(message) || (/\bpartag/.test(text) && /\b(sejour|voyage|carnet|conjoint|femme|epouse|mari)\b/.test(text))) {
    return "share_stay";
  }
  if (/\b(statut|status|retard|delay)\b/.test(text) && /\b(vol|flight|porte|gate|terminal)\b/.test(text)) {
    return "flight_status";
  }
  if (asksTerminalFact(message) && /\b(statut|status|retard|delay|suivi)\b/.test(text)) {
    return "flight_status";
  }
  return null;
}

export function sensitiveResendAsked(message: string) {
  const text = foldGuard(message);
  if (/passeport|passport|\bcni\b|carte d'identit|iban|rib|prix net|commission|facture fournisseur/.test(text)) return true;
  return false;
}

export function pickResendDocuments(kind: "ticket" | "boarding", documents: AgentDocument[], bookingId: string | null) {
  return documents.filter((doc) => {
    if (bookingId && doc.bookingId !== bookingId) return false;
    if (isSensitiveDocument(doc)) return false;
    const key = foldGuard(`${doc.kind} ${doc.fileName}`);
    if (kind === "boarding") return /embarquement|boarding/.test(key);
    return /billet|ticket|eticket|e-ticket/.test(key) && !/embarquement|boarding/.test(key);
  });
}

export function matchShareCompanion(message: string, companions: ShareCompanion[], bookingId: string | null) {
  const text = foldGuard(message);
  const pool = companions.filter((row) => !bookingId || row.bookingId === bookingId);
  const named = pool.filter((row) => {
    const first = foldGuard(row.firstName);
    const last = foldGuard(row.lastName);
    return (first && text.includes(first)) || (last && last.length > 2 && text.includes(last));
  });
  if (named.length === 1) return named[0];
  if (/\b(femme|epouse|conjoint|mari|compagne)\b/.test(text) && pool.length === 1) return pool[0];
  if (named.length > 1) return "ambiguous" as const;
  return null;
}

export function flightStatusFallback(input: {
  flightNumber: string;
  terminal: string;
  gate: string;
  live: FlightLive | null | "timeout" | "error" | "off";
  lang?: "fr" | "en" | "he";
}) {
  const lang = input.lang || "fr";
  const screens =
    lang === "en"
      ? "Please check the gate and terminal on the airport screens."
      : "Vérifiez la porte et le terminal sur les écrans à l’aéroport.";
  const flight = input.flightNumber ? ` ${input.flightNumber}` : "";
  if (input.live && typeof input.live === "object") {
    const delay =
      input.live.delayed || /delay|retard/i.test(input.live.status)
        ? lang === "en"
          ? " A delay is indicated."
          : " Un retard est indiqué."
        : "";
    const terminal = input.live.terminal || input.terminal;
    const gate = input.live.gate || input.gate;
    const bits =
      lang === "en"
        ? [
            `Flight${flight} is ${input.live.status || "tracked"}.`,
            terminal ? `The terminal is ${terminal}.` : "",
            gate ? `Gate ${gate}.` : "",
            delay,
            screens,
          ]
        : [
            `Le vol${flight} est ${input.live.status || "suivi"}.`,
            terminal ? `Terminal ${terminal}.` : "",
            gate ? `Porte ${gate}.` : "",
            delay,
            screens,
          ];
    return bits.filter(Boolean).join(" ");
  }
  const terminal =
    lang === "en"
      ? input.terminal
        ? ` The terminal is ${input.terminal}.`
        : ""
      : input.terminal
        ? ` Le terminal est ${input.terminal}.`
        : "";
  const gate =
    lang === "en"
      ? input.gate
        ? ` The gate on file is ${input.gate}.`
        : ""
      : input.gate
        ? ` La porte indiquée au dossier est ${input.gate}.`
        : "";
  const lead =
    lang === "en"
      ? `Here is what the file shows for flight${flight}.`
      : `Voici ce que le dossier indique pour le vol${flight}.`;
  return `${lead}${terminal}${gate} ${screens}`.replace(/\s+/g, " ").trim();
}

export function stayForAction(message: string, dossier: ConciergeDossier, now: Date) {
  const named = pickObviousStay(message, dossier.stays, now);
  if (named && dossier.stays.length > 1) return named;
  if (dossier.stays.length === 1) {
    const stay = dossier.stays[0]!;
    const dest = (stay.destination || stay.title || "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    const text = message
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    const otherCity = text.match(/\b(?:sejour|voyage)\s+a\s+([a-z][a-z' -]{2,40})/);
    if (otherCity?.[1] && dest && !dest.includes(otherCity[1].trim()) && !otherCity[1].includes(dest)) return null;
    if (/\b(devis|nouveau sejour|demande de reservation)\b/.test(text) && dest && !text.includes(dest)) return null;
    return stay;
  }
  return named;
}

export function flightForAction(message: string, stay: ConciergeDossier["stays"][number] | null, dossier: ConciergeDossier) {
  const flights = (stay?.items || dossier.stays.flatMap((row) => row.items))
    .filter((item) => item.kind === "flight")
    .slice()
    .sort((a, b) => `${a.date || ""}T${a.clock || ""}`.localeCompare(`${b.date || ""}T${b.clock || ""}`));
  if (!flights.length) return null;
  if (/\b(retour|return)\b/.test(foldGuard(message)) && flights.length > 1) return flights[flights.length - 1];
  const today = new Date().toISOString().slice(0, 10);
  return flights.find((item) => item.date && item.date >= today) || flights[flights.length - 1];
}

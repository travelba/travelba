import type { ConciergeDossier } from "@/lib/crm/whatsapp-concierge";
import type { TripBrief } from "@/lib/crm/concierge-journey";
import { asksExistingFlightFact, asksNewTravelService, extractPlaces } from "@/lib/crm/concierge-travel-ask";

/** Un brief sans activité depuis deux jours ne reprend plus le fil. */
export const BRIEF_IDLE_MS = 48 * 60 * 60 * 1000;

export type BriefClock = TripBrief & { updatedAt?: string | null };

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

function briefIdle(brief: BriefClock, now: Date) {
  if (!brief.updatedAt) return false;
  const at = Date.parse(brief.updatedAt);
  if (!Number.isFinite(at)) return false;
  return now.getTime() - at > BRIEF_IDLE_MS;
}

function stayTokens(dossier: ConciergeDossier) {
  const tokens = new Set<string>();
  for (const stay of dossier.stays) {
    for (const raw of [stay.reference, stay.destination, stay.title]) {
      const text = fold(raw || "");
      if (text.length >= 3) tokens.add(text);
      for (const part of text.split(/[^a-z0-9]+/)) {
        if (part.length >= 4) tokens.add(part);
      }
    }
  }
  return tokens;
}

function mentionsCurrentStay(message: string, dossier: ConciergeDossier) {
  const text = fold(message);
  for (const token of stayTokens(dossier)) {
    if (text.includes(token)) return true;
  }
  return /\b(mon vol|prochain vol|mon hotel|mon hôtel|mon sejour|mon séjour|enregistrement|terminal|escale)\b/.test(text);
}

function continuesBrief(message: string, brief: TripBrief) {
  if (brief.flightPick && brief.flightPick.step !== "done") return true;
  if (brief.hotelBook?.awaitingPay || (brief.hotelPick && brief.hotelPick.length)) return true;
  if (asksNewTravelService(message)) return true;
  const dest = fold(brief.destination || "");
  if (dest && fold(message).includes(dest)) return true;
  const places = extractPlaces(message).map((place) => fold(place));
  if (dest && places.some((place) => dest.includes(place) || place.includes(dest))) return true;
  if (brief.stage !== "ready" && /^(oui|non|ok|d'accord|dac|2|3|4|la \d|option \d)\b/.test(fold(message).trim())) {
    return true;
  }
  if (brief.stage !== "ready" && fold(message).trim().split(/\s+/).length <= 4) return true;
  return false;
}

/**
 * Un brief abandonné, ou un brief dont le sujet n’est plus celui du message,
 * ne doit pas détourner une conversation sur un voyage déjà au dossier.
 */
export function activeConciergeBrief(input: {
  brief?: BriefClock | null;
  message: string;
  dossier: ConciergeDossier;
  now?: Date;
}): TripBrief | null {
  const brief = input.brief || null;
  if (!brief) return null;
  const now = input.now || new Date();
  if (briefIdle(brief, now)) return null;
  const aboutStay = asksExistingFlightFact(input.message) || mentionsCurrentStay(input.message, input.dossier);
  if (aboutStay && !continuesBrief(input.message, brief) && !asksNewTravelService(input.message)) {
    return null;
  }
  return brief;
}

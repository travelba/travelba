import { stayForAction } from "./concierge-act";
import { frenchLongDate } from "./concierge-when";
import type { ConciergeDossier, ConciergeStay } from "./whatsapp-concierge";

export type HotelSpecialKind =
  | "late_checkout"
  | "early_checkin"
  | "crib"
  | "upgrade"
  | "transfer"
  | "special";

function foldSpecial(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Demande spéciale auprès d’un hôtel déjà au dossier : late check-out, early check-in, lit bébé, etc. */
export function asksHotelSpecialRequest(message: string) {
  const text = foldSpecial(message.replace(/^note vocale\s*:\s*/i, ""));
  if (!text) return false;
  if (
    /\b(quelle heure|a quelle heure|horaire|quand)\b/.test(text) &&
    /\b(check[- ]?in|check[- ]?out)\b/.test(text) &&
    !/\b(late|early|tardif|anticipe|demand|ecri|contact)\b/.test(text)
  ) {
    return false;
  }
  if (
    /\b(late check[- ]?out|depart tardif|check[- ]?out tardif|partir plus tard|depart plus tard)\b/.test(text)
  ) {
    return true;
  }
  if (
    /\b(early check[- ]?in|arrivee anticipee|arrivee plus tot|check[- ]?in anticipe|arriver plus tot|chambre plus tot)\b/.test(
      text
    )
  ) {
    return true;
  }
  if (/\b(lit bebe|lit d'appoint|lit appoint|extra bed|baby cot|berceau)\b/.test(text)) return true;
  if (/\b(surclass(?:ement|er)?|upgrade)\b/.test(text)) return true;
  if (/\b(demande particuliere|demande speciale|special request)\b/.test(text)) return true;
  if (
    /\b(demand(?:er|e)|ecri(?:re|s)|contact(?:er|e)|prevenir)\b/.test(text) &&
    /\b(hotel|reception|hebergement)\b/.test(text)
  ) {
    return true;
  }
  if (
    /\b(transfert|chauffeur)\b/.test(text) &&
    /\b(hotel|reception)\b/.test(text) &&
    /\b(demand|organis|reserv|prevoir)\b/.test(text)
  ) {
    return true;
  }
  return false;
}

export function hotelSpecialKind(message: string): HotelSpecialKind {
  const text = foldSpecial(message.replace(/^note vocale\s*:\s*/i, ""));
  if (/\b(late check[- ]?out|depart tardif|check[- ]?out tardif|partir plus tard|depart plus tard)\b/.test(text)) {
    return "late_checkout";
  }
  if (
    /\b(early check[- ]?in|arrivee anticipee|arrivee plus tot|check[- ]?in anticipe|arriver plus tot|chambre plus tot)\b/.test(
      text
    )
  ) {
    return "early_checkin";
  }
  if (/\b(lit bebe|lit d'appoint|lit appoint|extra bed|baby cot|berceau)\b/.test(text)) return "crib";
  if (/\b(surclass(?:ement|er)?|upgrade)\b/.test(text)) return "upgrade";
  if (/\b(transfert|chauffeur)\b/.test(text)) return "transfer";
  return "special";
}

export function claimsHotelWasContacted(text: string) {
  const folded = foldSpecial(text);
  if (/\b(equipe|agence) travel ba\b/.test(folded) && /\btransmise?\b/.test(folded)) return false;
  return (
    /\b(demande|late check[- ]?out|depart tardif|early check[- ]?in).{0,80}\b(est|a ete) envoyee\b/.test(folded) ||
    /\b(j[' ]ai|nous avons) (ecrit|contacte|demande) (a |à )?(l[' ]hotel|la reception)\b/.test(folded) ||
    /\b(hotel|reception) (a ete|est) (contacte|prevenu|informe)\b/.test(folded)
  );
}

export function replyClaimsHotelSpecialTransmitted(text: string) {
  return /transmise? à l['’]équipe Travel BA|l['’]équipe (?:Travel BA )?(?:contactera|vous confirmera)|demande .{0,80} transmise/i.test(
    text
  );
}

function hotelNameOf(stay: ConciergeStay) {
  const hotel = stay.items.find((item) => item.kind === "hotel");
  const line = (hotel?.lines[0] || "").split(",")[0]?.trim() || "";
  return line || stay.destination || stay.title || "l’hôtel";
}

function spokenDay(iso: string | null | undefined) {
  if (!iso) return "";
  return frenchLongDate(iso.slice(0, 10));
}

export function hotelSpecialFacts(message: string, dossier: ConciergeDossier, now: Date) {
  const stay = stayForAction(message, dossier, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  if (!stay) return null;
  const hotel = stay.items.find((item) => item.kind === "hotel");
  if (!hotel && !stay.destination) return null;
  return {
    stay,
    hotel: hotelNameOf(stay),
    checkIn: hotel?.date || stay.startDate,
    checkOut: hotel?.endDate || stay.endDate,
  };
}

function requestLabel(kind: HotelSpecialKind) {
  if (kind === "late_checkout") return "départ tardif";
  if (kind === "early_checkin") return "arrivée anticipée";
  if (kind === "crib") return "lit bébé";
  if (kind === "upgrade") return "surclassement";
  if (kind === "transfer") return "transfert";
  return "demande particulière";
}

function requestPhrase(kind: HotelSpecialKind) {
  const label = requestLabel(kind);
  return /^[aeiouâêîôûàéèëïü]/i.test(label) ? `d’${label}` : `de ${label}`;
}

function followUp(kind: HotelSpecialKind) {
  if (kind === "late_checkout") {
    return "L’équipe contactera l’hôtel et vous confirmera l’horaire accordé et les éventuels frais.";
  }
  if (kind === "early_checkin") {
    return "L’équipe contactera l’hôtel et vous confirmera l’horaire accordé et les éventuels frais.";
  }
  return "L’équipe contactera l’hôtel et vous confirmera ce qui pourra être accordé, ainsi que les éventuels frais.";
}

/** Copie client : transmise à l’agence, jamais un envoi déjà parti vers l’hôtel. */
export function hotelSpecialTransmittedReply(input: {
  message: string;
  dossier: ConciergeDossier;
  now: Date;
}) {
  const kind = hotelSpecialKind(input.message);
  const facts = hotelSpecialFacts(input.message, input.dossier, input.now);
  const day =
    kind === "late_checkout"
      ? spokenDay(facts?.checkOut)
      : kind === "early_checkin"
        ? spokenDay(facts?.checkIn)
        : spokenDay(facts?.checkIn) && spokenDay(facts?.checkOut)
          ? ""
          : spokenDay(facts?.checkOut || facts?.checkIn);
  const when = day ? ` le ${day}` : "";
  const where = facts?.hotel ? ` à ${facts.hotel}` : "";
  return `La demande ${requestPhrase(kind)}${when}${where} est transmise à l’équipe Travel BA. ${followUp(kind)}`;
}

export function hotelSpecialAskReply(input: { message: string; dossier: ConciergeDossier; now: Date }) {
  const kind = hotelSpecialKind(input.message);
  const facts = hotelSpecialFacts(input.message, input.dossier, input.now);
  const day =
    kind === "late_checkout" ? spokenDay(facts?.checkOut) : kind === "early_checkin" ? spokenDay(facts?.checkIn) : "";
  const when = day ? ` le ${day}` : "";
  const where = facts?.hotel ? ` à ${facts.hotel}` : "";
  return `Je peux transmettre la demande ${requestPhrase(kind)}${when}${where} à l’équipe Travel BA. Souhaitez-vous que je transmette cette demande à l’agence ?`;
}

export function hotelSpecialSummary(message: string, dossier: ConciergeDossier, now: Date) {
  const kind = hotelSpecialKind(message);
  const facts = hotelSpecialFacts(message, dossier, now);
  const day =
    kind === "late_checkout" ? spokenDay(facts?.checkOut) : kind === "early_checkin" ? spokenDay(facts?.checkIn) : "";
  return [`Demande ${requestPhrase(kind)}`, day, facts?.hotel].filter(Boolean).join(" · ").slice(0, 400);
}

import { asksCarRental, pickObviousStay } from "./concierge-autonomy";
import { foldGuard } from "./concierge-guard";
import type { ConciergeDossier } from "./whatsapp-concierge";

export type CommercialKind = "car" | "seat" | "paid_addon";

export type CommercialRequest = {
  kind: CommercialKind;
  bookingId: string | null;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  flightNumber: string;
  arrivalClock: string;
  passengers: number;
  children: number;
  gearbox: "automatique";
  desk: "terminal";
  notes: string;
};

export function commercialKind(message: string): CommercialKind | null {
  const text = foldGuard(message);
  if (asksCarRental(message) || /\b(reserver une voiture|louer une voiture|voiture a)\b/.test(text)) return "car";
  if (/\b(siege|sièges|seat).{0,40}\b(avant|devant|changer|passe[rz]?)\b/.test(text) || /\bplus a l['’]avant\b/.test(text)) {
    return "seat";
  }
  if (/\b(ajouter|upgrade|surclass).{0,30}\b(payant|option|bagage|repas|chambre)\b/.test(text)) return "paid_addon";
  return null;
}

export function commercialMayCharge() {
  return false;
}

export function commercialMayBookPaid() {
  return false;
}

function passengerCount(dossier: ConciergeDossier, bookingId: string | null) {
  const stay = dossier.stays.find((row) => row.id === bookingId) || dossier.stays[0];
  const names = new Set<string>();
  for (const item of stay?.items || []) {
    for (const line of item.lines) {
      if (line.trim()) names.add(line.trim());
    }
  }
  return Math.max(1, names.size || 1);
}

export function qualifyCommercial(message: string, dossier: ConciergeDossier, now: Date): CommercialRequest | null {
  const kind = commercialKind(message);
  if (!kind) return null;
  const stay = pickObviousStay(message, dossier.stays, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  const flight = stay?.items.find((item) => item.kind === "flight") || null;
  const text = foldGuard(message);
  const children = /\b(enfant|siege enfant|bebe|bébé)\b/.test(text) ? 1 : 0;
  return {
    kind,
    bookingId: stay?.id || null,
    destination: stay?.destination || stay?.title || "",
    startDate: stay?.startDate || flight?.date || null,
    endDate: stay?.endDate || null,
    flightNumber: flight?.flightNumber || "",
    arrivalClock: flight?.arrival || flight?.clock || "",
    passengers: passengerCount(dossier, stay?.id || null),
    children,
    gearbox: "automatique",
    desk: "terminal",
    notes: message.replace(/\s+/g, " ").trim().slice(0, 280),
  };
}

export function commercialClientReply(request: CommercialRequest) {
  if (request.kind === "car") {
    const bits = [
      request.destination ? `à ${request.destination}` : "",
      request.startDate && request.endDate ? `du ${request.startDate} au ${request.endDate}` : "",
      request.flightNumber ? `vol ${request.flightNumber}` : "",
      request.arrivalClock ? `arrivée ${request.arrivalClock}` : "",
      `${request.passengers} voyageur${request.passengers > 1 ? "s" : ""}`,
    ].filter(Boolean);
    return `Je prépare la location ${bits.join(", ")}. Loueur dans le terminal, boîte automatique par défaut. Aucun paiement n’est engagé : l’agence confirme le tarif avant toute réservation.`;
  }
  if (request.kind === "seat") {
    const flight = request.flightNumber ? ` du vol ${request.flightNumber}` : "";
    return `Je note la demande de sièges plus à l’avant${flight}. Aucune modification payante n’est faite sans l’accord de l’agence.`;
  }
  return "Je prépare cette demande. Aucun paiement ni aucune modification payante n’est engagé sans l’accord de l’agence.";
}

export function commercialDraftBody(request: CommercialRequest) {
  return [
    `Demande ${request.kind}`,
    request.destination,
    request.startDate && request.endDate ? `${request.startDate} → ${request.endDate}` : "",
    request.flightNumber ? `Vol ${request.flightNumber}` : "",
    request.arrivalClock ? `Arrivée ${request.arrivalClock}` : "",
    `${request.passengers} voyageur(s)`,
    request.children ? "Siège enfant demandé" : "",
    request.kind === "car" ? "Loueur terminal, boîte automatique" : "",
    "Aucun paiement. Cotation et engagement à l’agence.",
  ]
    .filter(Boolean)
    .join(" · ");
}

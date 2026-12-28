import { stayForAction } from "./concierge-act";
import { frenchLongDate } from "./concierge-when";
import { messageLanguage, type ConciergeDossier, type ConciergeItem, type ConciergeStay } from "./whatsapp-concierge";

export type AnnouncedCabin = "business" | "first" | "premium" | "economy";

function foldSelf(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** « buiz », « biz », « business », « classe affaires ». */
export function announcedCabin(message: string): AnnouncedCabin | null {
  const text = foldSelf(message);
  if (/\b(premiere|first class|first)\b/.test(text)) return "first";
  if (/\b(buiz|biz|bizz|business|affaires?)\b/.test(text)) return "business";
  if (/\b(premium)\b/.test(text)) return "premium";
  if (/\b(eco|economie|economy)\b/.test(text)) return "economy";
  return null;
}

function cabinSpoken(cabin: AnnouncedCabin | null, lang: "fr" | "en") {
  if (!cabin) return "";
  if (lang === "en") {
    if (cabin === "business") return "business class";
    if (cabin === "first") return "first class";
    if (cabin === "premium") return "premium economy";
    return "economy";
  }
  if (cabin === "business") return "classe Affaires";
  if (cabin === "first") return "Première";
  if (cabin === "premium") return "Premium";
  return "Économie";
}

function asksAgencyToChange(text: string) {
  return (
    /\b(pouvez[- ]vous|peux[- ]tu|pourriez[- ]vous|voudrais|souhaite|merci de|please|can you|could you)\b/.test(text) &&
    /\b(changer|changez|modifier|modifiez|annuler|annulez|decaler|reporter)\b/.test(text)
  );
}

function asksFlightShop(text: string) {
  return (
    /\b(besoin d'un vol|il me faut|propose[rz]?|repropose|autres vols|recherche)\b/.test(text) &&
    !/\b(j'ai|jai|on a|nous avons)\b/.test(text)
  );
}

function isQuestionOnly(text: string) {
  if (!/\?$/.test(text) && !/\b(quel|quelle|quels|quelles|what|which|when)\b/.test(text)) return false;
  return !/\b(j'ai|jai|on a|nous avons|i took|i booked|i changed|we took)\b/.test(text);
}

/**
 * Le client annonce avoir pris, réservé ou modifié un vol (ou le séjour) de son côté.
 * Une demande à l’agence (« pouvez-vous changer mon vol ») n’entre pas ici.
 */
export function asksSelfBookedFlight(message: string) {
  const text = foldSelf(message.replace(/^note vocale\s*:\s*/i, ""));
  if (!text) return false;
  if (asksAgencyToChange(text) || asksFlightShop(text) || isQuestionOnly(text)) return false;
  if (/\b(carte d'embarquement|boarding pass)\b/.test(text) && !/\b(autre vol|other flight)\b/.test(text)) {
    return false;
  }

  const self =
    /\b(j'ai|jai|j ai|on a|nous avons)\b/.test(text) ||
    /\b(i've|i have|i took|i booked|i changed|we've|we have|we took)\b/.test(text) ||
    /^(j'ai|jai|on a)\b/.test(text);
  const took = /\b(pris|prit|prends|prend|reserve|reservee|booked|took|taken)\b/.test(text);
  const changed = /\b(change|changee|modifie|modifiee|changed|modified)\b/.test(text);
  const other = /\b(autre|other|nouveau|nouvelle|another|different)\b/.test(text);
  const flight = /\b(vol|vols|flight|avion)\b/.test(text);
  const stay = /\b(sejour|voyage|stay|trip)\b/.test(text);
  const clock = /\b(\d{1,2}\s*h(?:\s*\d{2})?|\d{1,2}:\d{2})\b/.test(text);
  const cabin = Boolean(announcedCabin(message));
  const returning = /\b(je rentre|on rentre|finalement je|finalement on|i(?:'m| am) flying back)\b/.test(text);

  if (self && took && flight && (other || cabin || clock)) return true;
  if (self && changed && (flight || stay)) return true;
  if (returning && (flight || clock)) return true;
  if (/\b(i took|i booked|we took|i changed my flight|we changed)\b/.test(text) && (flight || other)) return true;
  return false;
}

export function spokenFlightNumber(raw: string) {
  const compact = raw.replace(/\s+/g, "").toUpperCase();
  const match = compact.match(/^([A-Z][A-Z0-9]?)(\d{1,4}[A-Z]?)$/);
  if (!match) return raw.trim();
  return `${match[1]} ${match[2]}`;
}

function flightDay(item: ConciergeItem) {
  return item.date || "";
}

function activeFlights(stay: ConciergeStay, now: Date) {
  const today = now.toISOString().slice(0, 10);
  const flights = stay.items.filter((item) => item.kind === "flight" || item.flightNumber);
  const upcoming = flights.filter((item) => !flightDay(item) || flightDay(item) >= today);
  return upcoming.length ? upcoming : flights;
}

export function stayHasActiveFlight(dossier: ConciergeDossier, now: Date, message = "") {
  const stay = stayForAction(message, dossier, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  if (stay) return activeFlights(stay, now).length > 0;
  return dossier.stays.some((row) => activeFlights(row, now).length > 0);
}

export function pickAnnouncedFlight(message: string, dossier: ConciergeDossier, now: Date) {
  const stay = stayForAction(message, dossier, now) || (dossier.stays.length === 1 ? dossier.stays[0] : null);
  const pool = stay
    ? activeFlights(stay, now)
    : dossier.stays.flatMap((row) => activeFlights(row, now));
  if (!pool.length) return null;
  const text = foldSelf(message);
  const sorted = [...pool].sort((a, b) => `${flightDay(a)}T${a.clock || ""}`.localeCompare(`${flightDay(b)}T${b.clock || ""}`));
  if (/\b(retour|rentre|return|back)\b/.test(text) && sorted.length > 1) return { stay, flight: sorted[sorted.length - 1]! };
  return { stay, flight: sorted[0]! };
}

function travelerCount(dossier: ConciergeDossier, stayId: string | null) {
  const rows = (dossier.travelers || []).filter((row) => !stayId || row.bookingId === stayId);
  return rows.length;
}

function flightRecall(flight: ConciergeItem, lang: "fr" | "en") {
  const number = flight.flightNumber ? spokenFlightNumber(flight.flightNumber) : "";
  const route = [flight.fromPlace, flight.toPlace].filter(Boolean).join(" → ");
  const day = flight.date ? frenchLongDate(flight.date) : "";
  const clock = flight.clock || "";
  if (lang === "en") {
    return [
      "The flight currently on file is",
      number,
      route,
      day ? `on ${day}` : "",
      clock ? `at ${clock}` : "",
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .concat(".");
  }
  return [
    "Le vol actuellement au dossier est",
    number,
    route ? `${route},` : "",
    day ? `le ${day}` : "",
    clock ? `à ${clock}` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+,/g, ",")
    .replace(/\s+/g, " ")
    .trim()
    .concat(".");
}

export function selfBookedFlightSummary(message: string, dossier: ConciergeDossier, now: Date) {
  const picked = pickAnnouncedFlight(message, dossier, now);
  const cabin = announcedCabin(message);
  const bits = [
    "Changement de vol annoncé par le client",
    picked?.flight.flightNumber ? spokenFlightNumber(picked.flight.flightNumber) : "",
    picked?.stay?.reference || "",
    cabin === "business" ? "classe Affaires" : cabinSpoken(cabin, "fr"),
    message.slice(0, 180),
  ].filter(Boolean);
  return bits.join(" · ").slice(0, 400);
}

/** Réponse sobre : rappeler le vol du dossier, demander le nouveau vol, prévenir l’équipe. */
export function selfBookedFlightReply(input: {
  message: string;
  dossier: ConciergeDossier;
  now: Date;
}) {
  const lang = messageLanguage(input.message) === "en" ? "en" : "fr";
  const picked = pickAnnouncedFlight(input.message, input.dossier, input.now);
  if (!picked) return "";
  const cabin = announcedCabin(input.message);
  const cabinBit = cabinSpoken(cabin, lang);
  const count = travelerCount(input.dossier, picked.stay?.id || null);
  const stayChange = /\b(sejour|voyage|stay|trip)\b/.test(foldSelf(input.message)) && !/\b(vol|flight)\b/.test(foldSelf(input.message));

  if (lang === "en") {
    const announced = stayChange
      ? "You mentioned a change made on your side."
      : cabinBit
        ? `You mentioned taking another flight, in ${cabinBit}.`
        : "You mentioned taking or changing a flight on your side.";
    const party = count > 1 ? ` Does this concern all ${count} travellers?` : "";
    return [
      flightRecall(picked.flight, lang),
      `${announced} To update the file and any transfers, please send the flight number and time, or confirm the new flight.${party}`,
      "Should Travel BA cancel or adjust the original flight? The team is informed.",
    ].join("\n\n");
  }

  const announced = stayChange
    ? "Vous indiquez une modification faite de votre côté."
    : cabinBit
      ? `Vous indiquez avoir pris un autre vol, en ${cabinBit}.`
      : "Vous indiquez avoir pris ou modifié un vol de votre côté.";
  const party = count > 1 ? ` Cela concerne-t-il les ${count} voyageurs ?` : "";
  return [
    flightRecall(picked.flight, lang),
    `${announced} Pour mettre à jour le dossier et les transferts, pouvez-vous m’indiquer le numéro de vol et l’horaire, ou confirmer le nouveau vol ?${party}`,
    "L’équipe Travel BA doit-elle annuler ou ajuster le vol initial ? Elle est prévenue.",
  ].join("\n\n");
}

export function shouldHandleSelfBookedFlight(message: string, dossier: ConciergeDossier, now: Date) {
  return asksSelfBookedFlight(message) && stayHasActiveFlight(dossier, now, message);
}

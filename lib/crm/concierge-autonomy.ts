import { addIsoDays } from "./dates";
import { airportSpokenName, parisMoment } from "./concierge-when";

export type AutonomyItem = {
  kind: string;
  label: string;
  lines: string[];
  date: string | null;
  endDate: string | null;
  clock: string;
  flightNumber: string;
  terminal: string;
  fromPlace: string;
  toPlace: string;
  fromCode: string;
  toCode: string;
  baggage: string;
  room: string;
  pnr: string;
  seats: string;
  gate: string;
  vendor: string;
  reference: string;
  included: string[];
};

export type AutonomyStay = {
  id: string;
  reference: string;
  title: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  items: AutonomyItem[];
};

export type AutonomyLang = "fr" | "en" | "he";

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

function hasWord(text: string, token: string) {
  if (token.length < 3) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(text);
}

function parisDay(now: Date) {
  return parisMoment(now).date;
}

export function stayIsCurrent(stay: AutonomyStay, now: Date) {
  const today = parisDay(now);
  const start = stay.startDate || "";
  const end = stay.endDate || stay.startDate || "";
  return Boolean(start && end && start <= today && today <= end);
}

export function stayStartsSoon(stay: AutonomyStay, now: Date) {
  const today = parisDay(now);
  const start = stay.startDate || "";
  if (!start) return false;
  return start >= today && start <= addIsoDays(today, 2);
}

export function stayHasFlightSoon(stay: AutonomyStay, now: Date) {
  const today = parisDay(now);
  const limit = addIsoDays(today, 1);
  return stay.items.some((item) => item.kind === "flight" && item.date && item.date >= today && item.date <= limit);
}

/** Jetons du séjour : ville, hôtel, activité, aéroport, numéro de vol. */
export function stayHintTokens(stay: AutonomyStay) {
  const found = new Set<string>();
  const add = (value: string) => {
    for (const word of fold(value).split(/[^a-z0-9]+/)) {
      if (word.length > 2) found.add(word);
    }
  };
  if (stay.destination) add(stay.destination);
  add(stay.title);
  add(stay.reference);
  for (const item of stay.items) {
    add(item.lines[0] || "");
    add(item.label);
    add(item.vendor);
    add(item.room);
    add(item.flightNumber);
    add(item.fromCode);
    add(item.toCode);
    add(airportSpokenName(item.fromCode));
    add(airportSpokenName(item.toCode));
    add(item.fromPlace);
    add(item.toPlace);
    if (item.kind === "activity" || item.kind === "car") add(item.lines.join(" "));
  }
  return [...found];
}

/**
 * Séjour évident : mot du message, puis séjour en cours, puis départ sous 48 h
 * ou vol du jour / du lendemain. Deux séjours également plausibles : aucun.
 */
export function pickObviousStay<T extends AutonomyStay>(message: string, stays: T[], now: Date): T | null {
  if (!stays.length) return null;
  if (stays.length === 1) return stays[0];
  const text = fold(message);
  const named = stays.filter((stay) => stayHintTokens(stay).some((token) => hasWord(text, token)));
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    const currentNamed = named.filter((stay) => stayIsCurrent(stay, now) || stayHasFlightSoon(stay, now));
    if (currentNamed.length === 1) return currentNamed[0];
    return null;
  }
  const current = stays.filter((stay) => stayIsCurrent(stay, now));
  if (current.length === 1) return current[0];
  const soon = stays.filter((stay) => stayStartsSoon(stay, now) || stayHasFlightSoon(stay, now));
  if (soon.length === 1) return soon[0];
  return null;
}

export function asksBaggage(message: string) {
  const text = fold(message);
  if (/\b(assistance|fast[\s-]?track|salon|lounge|accueil|siege|siège)\b/.test(text)) return false;
  return /\b(valises?|bagages?|baggage|luggage|soute|franchise|kg)\b/.test(text);
}

export function asksRoomCategory(message: string) {
  const text = fold(message);
  return /\b(categorie|category|type de chambre|chambre reserv|reserved room|room type)\b/.test(text) ||
    (/\bchambre/.test(text) && /\b(reserv|initial|quelle|quoi|what|which)\b/.test(text));
}

export function asksRentalEnd(message: string) {
  const text = fold(message);
  if (asksCarRental(message)) return false;
  return (
    /\b(ski|skis|location|loc)\b/.test(text) &&
    /\b(termine|terminer|fin|jusqu|aujourd|demain|today|tomorrow)\w*/.test(text)
  );
}

export function asksOnSiteIssue(message: string) {
  const text = fold(message);
  return /\b(plus petite|pas communic|non communic|deux etages|sur place|constate|propose deux|impossible)\b/.test(text);
}

export function asksBoarding(message: string) {
  const text = fold(message);
  return /\b(passerelle|escalier|embarqu|débarqu|debarqu|porte avant|porte arriere|avant et l.arriere|jet bridge|stairs)\b/.test(
    text
  );
}

export function asksShareAccess(message: string) {
  const text = fold(message);
  return (
    /\b(partag|ajout).{0,40}\b(femme|epouse|conjoint|mari|compagne)\b/.test(text) ||
    /\b(femme|epouse|conjoint).{0,40}\b(acces|application|compte|chat|whatsapp)\b/.test(text) ||
    /\b(telecharger|telecharge).{0,20}\b(application|appli|app)\b/.test(text)
  );
}

export function asksCarRental(message: string) {
  const text = fold(message);
  return /\b(location de voiture|louer une voiture|voiture de location|car rental|rent a car|loueur)\b/.test(text);
}

export function asksTerminalFact(message: string) {
  return /\b(terminal|gate|porte d'embarquement|porte d embarquement)\b/.test(fold(message));
}

export function isCourtesyThanks(message: string) {
  const text = fold(message)
    .replace(/[!?.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 80) return false;
  if (/\?/.test(message)) return false;
  if (/^[👍👌🙏❤️]+$/.test(message.trim())) return true;
  if (/\b(mais|cependant|pouvez|peux|quand|heure|vol|billet|hotel|reservation|annul|chang)\b/.test(text)) return false;
  return /^(?:(?:tres bien|parfait|super|ok|okay|top|bien recu)\s+)?(?:merci\w*(?:\s+(?:beaucoup|bien|infiniment|a vous|le concierge|concierge))?|thanks(?:\s+(?:a lot|so much))?|thank you(?:\s+(?:so much|very much))?)$/.test(
    text
  );
}

export function conciergeMaySpeakDuringReplyPause(message: string) {
  if (isCourtesyThanks(message)) return false;
  const text = fold(message).replace(/[?!.]+/g, "").trim();
  if (!text || text === "") return true;
  return true;
}

function pool<T extends AutonomyStay>(message: string, stays: T[], now: Date) {
  const stay = pickObviousStay(message, stays, now);
  return stay ? [stay] : stays;
}

function flightOf(stay: AutonomyStay, now: Date, message = "") {
  const today = parisDay(now);
  const upcoming = stay.items
    .filter((item) => item.kind === "flight" && item.date && item.date >= today)
    .sort((a, b) => `${a.date}${a.clock}`.localeCompare(`${b.date}${b.clock}`));
  const flights = upcoming.length ? upcoming : stay.items.filter((item) => item.kind === "flight");
  if (/\b(retour|return)\b/.test(fold(message)) && flights.length > 1) return flights[flights.length - 1];
  return flights[0] || null;
}

function hotelOf(stay: AutonomyStay) {
  return stay.items.find((item) => item.kind === "hotel") || null;
}

function rentalOf(stay: AutonomyStay) {
  return (
    stay.items.find((item) => item.kind === "activity" && /ski|location|loc/.test(fold(`${item.lines.join(" ")} ${item.label}`))) ||
    stay.items.find((item) => item.kind === "car") ||
    null
  );
}

function say(lang: AutonomyLang, text: Record<AutonomyLang, string>) {
  return text[lang];
}

export function baggageAnswer(message: string, stays: AutonomyStay[], lang: AutonomyLang, now: Date) {
  if (!asksBaggage(message)) return null;
  const rows = pool(message, stays, now);
  const flight = rows.map((stay) => flightOf(stay, now, message)).find((item) => item?.baggage);
  if (!flight?.baggage) {
    return {
      body: say(lang, {
        fr: "Je n’ai pas la franchise bagages dans votre dossier.",
        en: "I don’t have the baggage allowance in your file.",
        he: "אין לי את מכסת הכבודה בתיק.",
      }),
      handoff: null as "question" | null,
    };
  }
  const flightBit = flight.flightNumber ? ` ${flight.flightNumber}` : "";
  return {
    body: say(lang, {
      fr: `Pour votre vol${flightBit}, la franchise est : ${flight.baggage}.`,
      en: `For your flight${flightBit}, the allowance is: ${flight.baggage}.`,
      he: `עבור הטיסה${flightBit}: ${flight.baggage}.`,
    }),
    handoff: null as "question" | null,
  };
}

export function terminalAnswer(message: string, stays: AutonomyStay[], lang: AutonomyLang, now: Date) {
  if (asksCarRental(message)) return null;
  if (!asksTerminalFact(message) && !/\borly\b|\bcdg\b|\baeroport\b|\bairport\b/.test(fold(message))) return null;
  if (!asksTerminalFact(message) && !/\b(vais|dois|aller|terminal)\b/.test(fold(message))) return null;
  const rows = pool(message, stays, now);
  const flight = rows.map((stay) => flightOf(stay, now, message)).find(Boolean);
  if (!flight) return null;
  const airport = airportSpokenName(flight.fromCode) || flight.fromPlace || flight.fromCode;
  if (!flight.terminal && !airport) {
    return {
      body: say(lang, {
        fr: "Je n’ai pas le terminal dans votre dossier.",
        en: "I don’t have the terminal in your file.",
        he: "אין לי את הטרמינל בתיק.",
      }),
      handoff: null as "question" | null,
    };
  }
  const gate = flight.gate
    ? say(lang, {
        fr: ` La porte indiquée à ce stade est ${flight.gate}, à confirmer sur les écrans à l’aéroport.`,
        en: ` The gate currently shown is ${flight.gate}; please confirm it on the airport screens.`,
        he: ` השער כרגע ${flight.gate}, יש לאשר במסכים בשדה.`,
      })
    : say(lang, {
        fr: " Vérifiez la porte sur les écrans à l’aéroport.",
        en: " Please check the gate on the airport screens.",
        he: " בדקו את השער במסכים בשדה.",
      });
  const terminal = flight.terminal
    ? say(lang, {
        fr: `Oui, votre vol${flight.flightNumber ? ` ${flight.flightNumber}` : ""} part de ${airport || "l’aéroport"}. Le terminal est ${flight.terminal}.`.replace(
          "part de Orly",
          "part d’Orly"
        ),
        en: `Yes, your flight${flight.flightNumber ? ` ${flight.flightNumber}` : ""} leaves from ${airport || "the airport"}. The terminal is ${flight.terminal}.`,
        he: `כן, הטיסה יוצאת מ${airport || "שדה התעופה"}. הטרמינל ${flight.terminal}.`,
      })
    : say(lang, {
        fr: `Votre vol${flight.flightNumber ? ` ${flight.flightNumber}` : ""} part de ${airport || "l’aéroport"}. Je n’ai pas le terminal dans votre dossier.`,
        en: `Your flight${flight.flightNumber ? ` ${flight.flightNumber}` : ""} leaves from ${airport || "the airport"}. I don’t have the terminal in your file.`,
        he: `הטיסה יוצאת מ${airport || "שדה התעופה"}.`,
      });
  return { body: `${terminal}${gate}`.trim(), handoff: null as "question" | null };
}

export function roomAnswer(message: string, stays: AutonomyStay[], lang: AutonomyLang, now: Date) {
  if (!asksRoomCategory(message)) return null;
  const rows = pool(message, stays, now);
  const hotel = rows.map(hotelOf).find((item) => item?.room);
  if (!hotel?.room) {
    return {
      body: say(lang, {
        fr: "Je n’ai pas la catégorie de chambre dans votre dossier.",
        en: "I don’t have the room category in your file.",
        he: "אין לי את סוג החדר בתיק.",
      }),
      handoff: null as "question" | null,
    };
  }
  const board = hotel.included[0] ? ` ${hotel.included[0]}.` : "";
  return {
    body: say(lang, {
      fr: `Vous aviez réservé : ${hotel.room}.${board}`,
      en: `You had booked: ${hotel.room}.${board}`,
      he: `הוזמן: ${hotel.room}.`,
    }),
    handoff: null as "question" | null,
  };
}

export function rentalAnswer(message: string, stays: AutonomyStay[], lang: AutonomyLang, now: Date) {
  if (!asksRentalEnd(message)) return null;
  const rows = pool(message, stays, now);
  const rental = rows.map(rentalOf).find(Boolean);
  if (!rental?.endDate && !rental?.date) {
    return {
      body: say(lang, {
        fr: "Je n’ai pas la date de fin de cette location dans votre dossier.",
        en: "I don’t have the end date of this rental in your file.",
        he: "אין לי את תאריך הסיום בתיק.",
      }),
      handoff: null as "question" | null,
    };
  }
  const end = rental.endDate || rental.date || "";
  const today = parisDay(now);
  const tomorrow = addIsoDays(today, 1);
  const when =
    end === today
      ? say(lang, { fr: "aujourd’hui", en: "today", he: "היום" })
      : end === tomorrow
        ? say(lang, { fr: "demain", en: "tomorrow", he: "מחר" })
        : end;
  const vendor = rental.vendor ? ` (${rental.vendor})` : "";
  const ref = rental.reference ? `, référence ${rental.reference}` : "";
  return {
    body: say(lang, {
      fr: `Votre location${vendor} se termine ${when}${ref}.`,
      en: `Your rental${vendor} ends ${when}${ref}.`,
      he: `ההשכרה מסתיימת ${when}.`,
    }),
    handoff: null as "question" | null,
  };
}

export function boardingAnswer(message: string, lang: AutonomyLang) {
  if (!asksBoarding(message)) return null;
  return {
    body: say(lang, {
      fr: "On ne peut pas le garantir à l’avance : cela dépend du poste attribué le jour du vol. En passerelle, l’embarquement et le débarquement se font en général par l’avant. Les deux portes ne servent que si l’avion est au large, avec des escaliers.",
      en: "This cannot be guaranteed in advance: it depends on the stand assigned on the day. On a jet bridge, boarding and leaving are usually from the front. Both doors are used only when the aircraft is on a remote stand with stairs.",
      he: "אי אפשר להבטיח מראש: זה תלוי בעמדה ביום הטיסה.",
    }),
    handoff: null as "question" | null,
  };
}

export function shareAnswer(message: string, lang: AutonomyLang) {
  if (!asksShareAccess(message)) return null;
  return {
    body: say(lang, {
      fr: "Vous pouvez déjà partager le voyage depuis l’application, avec le bouton Partager. Si un accès dédié ou un compte jumeau doit être créé, je transmets ce point à l’équipe.",
      en: "You can already share the trip from the app, with the Share button. If a dedicated access or a twin account needs to be created, I will pass that point to the team.",
      he: "אפשר לשתף את הנסיעה מהיישומון, בכפתור שיתוף.",
    }),
    handoff: "question" as const,
  };
}

export function carRentalAnswer(message: string, stays: AutonomyStay[], lang: AutonomyLang, now: Date) {
  if (!asksCarRental(message)) return null;
  const stay = pickObviousStay(message, stays, now) || (stays.length === 1 ? stays[0] : null);
  const flight = stay ? flightOf(stay, now, message) : null;
  const known = [
    stay?.startDate && stay.endDate ? `séjour du ${stay.startDate} au ${stay.endDate}` : "",
    flight?.flightNumber ? `vol ${flight.flightNumber}` : "",
    flight?.clock ? `arrivée ${flight.clock}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return {
    body: say(lang, {
      fr: `Oui, nous pouvons nous en occuper${known ? ` (${known})` : ""}. Le loueur est dans le terminal, boîte automatique par défaut. Quelle catégorie ou quel modèle souhaitez-vous, et avez-vous besoin de sièges enfants ?`,
      en: `Yes, we can take care of this${known ? ` (${known})` : ""}. The rental desk is in the terminal, automatic gearbox by default. Which category or model would you like, and do you need child seats?`,
      he: "כן, נוכל לטפל בזה. איזו קטגוריה תרצו, והאם צריך כיסאות ילדים?",
    }),
    handoff: "question" as const,
  };
}

export type FactAnswer = { body: string; handoff: "question" | null };

/** Répond à tout ce qui est déjà dans le dossier. N’escalade que le point humain. */
export function dossierFactAnswer(
  message: string,
  stays: AutonomyStay[],
  lang: AutonomyLang,
  now: Date
): FactAnswer | null {
  const parts = [
    baggageAnswer(message, stays, lang, now),
    terminalAnswer(message, stays, lang, now),
    roomAnswer(message, stays, lang, now),
    rentalAnswer(message, stays, lang, now),
    boardingAnswer(message, lang),
    shareAnswer(message, lang),
    carRentalAnswer(message, stays, lang, now),
  ].filter((row): row is FactAnswer => Boolean(row));
  if (!parts.length) return null;
  const body = parts.map((row) => row.body).join("\n");
  const onSite = asksOnSiteIssue(message);
  const handoff = parts.some((row) => row.handoff === "question") || onSite ? ("question" as const) : null;
  const extra = onSite
    ? say(lang, {
        fr: "Pour l’écart constaté sur place, je transmets ce point à l’agence.",
        en: "For the difference noticed on site, I am passing that point to the agency.",
        he: "לגבי הפער במקום, אני מעביר את הנקודה לסוכנות.",
      })
    : "";
  return { body: extra ? `${body}\n${extra}` : body, handoff };
}

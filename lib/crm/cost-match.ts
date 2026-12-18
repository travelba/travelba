/**
 * Propositions de rattachement d’une sortie Pliant ou Revolut.
 * Rien n’est écrit : l’agence clique Rattacher.
 * Un indice faible (compagnie seule, marque d’hôtel seule, petit montant) ne propose rien.
 */

import { pliantAgencyCardLabel, scorePliantMatches, type PliantMatchCustomer } from "./pliant-match";
import { matchTokens, normalizeMatchText, tokensSpell } from "./revolut-match";

export type CostTargetItem = {
  id: string;
  kind: string | null;
  title: string | null;
  supplier?: string | null;
  amount: number | null;
  details?: Record<string, unknown> | null;
  lifecycle?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  confirmationRef?: string | null;
};

export type CostAmountHint = { value: number; currency: string };

export type CostPerson = { first?: string | null; last?: string | null };

export type CostTargetBooking = {
  id: string;
  reference: string;
  title: string | null;
  destination?: string | null;
  customerId?: string | null;
  /** Société facturée du séjour, quand elle est connue. */
  billingCompanyId?: string | null;
  clientName?: string | null;
  clientFirst?: string | null;
  clientLast?: string | null;
  clientUsage?: string | null;
  companyName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  /** Jour de création du dossier. */
  createdAt?: string | null;
  items: CostTargetItem[];
  travelers?: CostPerson[];
  /** Pièces et e-mails déjà rattachés au dossier. Textes courts, pas le corps entier. */
  hints?: {
    pnrs?: string[];
    amounts?: CostAmountHint[];
    texts?: string[];
  };
  /**
   * Débits déjà rattachés au dossier, ou encore en attente.
   * Une dépense Pliant « à valider » est lue sur la ligne, même sans cette liste.
   */
  paid?: CostPaid[];
};

/** Coût déjà posé ou en attente : il couvre une ligne, il n’est pas une nouvelle proposition. */
export type CostPaid = {
  itemId: string | null;
  amountEur: number;
  supplier?: string | null;
  /** Autorisation, ou dépense encore « à valider ». */
  pending?: boolean;
};

export type CostSignal =
  | "reference"
  | "card"
  | "client"
  | "pnr"
  | "itinerary"
  | "passengers"
  | "email"
  | "amount"
  | "fx"
  | "airline"
  | "hotel"
  | "place"
  | "date"
  | "duplicate"
  | "clientCard"
  | "sameCard"
  | "nearest"
  | "covered"
  | "otherStay"
  | "amountGap";

export type CostConfidence = "haute" | "moyenne" | "basse";

export type CostSuggestion = {
  bookingId: string;
  itemId: string | null;
  score: number;
  reason: "reference" | "card" | "client" | "supplier" | "amount" | "pnr" | "passengers" | "email" | "itinerary";
  reasons: CostSignal[];
  passengers: string[];
  confidence: CostConfidence;
  /** Phrases françaises ajoutées aux indices (coût déjà couvert, libellé, écart). */
  notes?: string[];
};

export type CostMatchInput = {
  text?: string | null;
  party?: string | null;
  /** Montant en euros, quand on le connaît. */
  amount: number;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  cardBookingIds?: string[];
  customerId?: string | null;
  /**
   * Libellé de la carte Pliant (nom gravé, une carte par client avant octobre 2026).
   * Le porteur technique (collaborateur agence) n’est pas ce nom.
   */
  cardName?: string | null;
  /** Jour d’autorisation Pliant, ou jour Revolut. */
  date?: string | null;
};

const SHOW_SCORE = 62;
const HAUTE_SCORE = 85;
const AMBIGUOUS_GAP = 15;
const CLIENT_WINDOW_DAYS = 10;
const CARD_BEFORE_CREATED_DAYS = 14;
const CARD_AFTER_END_DAYS = 7;
const DAY = 86_400_000;

const HARD = new Set<CostSignal>(["reference", "card", "pnr", "amount", "hotel", "email", "passengers"]);

const GENERIC = new Set([
  "hotel", "hotels", "hostel", "spa", "lodge", "lodges", "resort", "resorts", "inn", "suites", "suite",
  "villa", "villas", "palace", "riad", "club", "beach", "golf", "boutique", "collection", "group", "groupe",
  "the", "and", "les", "des", "del", "de", "la", "le", "el", "los", "las", "by", "air", "airline", "airlines",
  "airways", "travel", "trvl", "tours", "voyages", "voyage", "sarl", "sas", "ltd", "llc", "inc", "gmbh", "co",
  "international", "paris", "www", "com", "fr",
  "airport", "airports", "aeroport", "aeroports", "taxi", "taxis", "transfer", "transfers",
  "transfert", "transferts", "vip", "shuttle", "navette", "valley", "bay", "island", "islands",
]);

/** Marque seule : Edition, Six Senses, Marriott. Le lieu (Miami, Douro, Layan) reste distinctif. */
const HOTEL_BRANDS = new Set([
  "edition", "senses", "six", "marriott", "hilton", "hyatt", "sofitel", "fairmont", "ritz", "carlton",
  "seasons", "aman", "rosewood", "peninsula", "mandarin", "oriental", "intercontinental", "westin",
  "sheraton", "waldorf", "kempinski", "belmond", "andaz", "accor", "ihg", "wyndham", "radisson",
  "movenpick", "oberoi", "anantara", "banyan", "como", "bulgari", "armani", "fourseasons", "autograph",
  "curio", "tribute", "design", "luxury", "collection", "hotels", "slh",
]);

/**
 * Nom collé (« El Al », « ELAL » → elal) et code IATA. Le code ne compte que dans un n° de vol
 * (LY315) ou après le mot iata, pour ne pas prendre « la » ou « to ».
 */
const AIRLINES: { key: string; iata: string }[] = [
  { key: "airfrance", iata: "AF" },
  { key: "lufthansa", iata: "LH" },
  { key: "britishairways", iata: "BA" },
  { key: "emirates", iata: "EK" },
  { key: "qatarairways", iata: "QR" },
  { key: "easyjet", iata: "U2" },
  { key: "ryanair", iata: "FR" },
  { key: "vueling", iata: "VY" },
  { key: "transavia", iata: "TO" },
  { key: "iberia", iata: "IB" },
  { key: "singaporeair", iata: "SQ" },
  { key: "etihad", iata: "EY" },
  { key: "unitedairlines", iata: "UA" },
  { key: "americanairlines", iata: "AA" },
  { key: "austrian", iata: "OS" },
  { key: "brusselsairlines", iata: "SN" },
  { key: "corsair", iata: "SS" },
  { key: "frenchbee", iata: "BF" },
  { key: "itaairways", iata: "AZ" },
  { key: "elal", iata: "LY" },
  { key: "arkia", iata: "IZ" },
  { key: "aegean", iata: "A3" },
  { key: "turkishairlines", iata: "TK" },
  { key: "finnair", iata: "AY" },
  { key: "norwegian", iata: "DY" },
  { key: "wizzair", iata: "W6" },
  { key: "ethiopian", iata: "ET" },
  { key: "cathay", iata: "CX" },
  { key: "qantas", iata: "QF" },
  { key: "latam", iata: "LA" },
  { key: "aeromexico", iata: "AM" },
  { key: "aircanada", iata: "AC" },
  { key: "klm", iata: "KL" },
];

const SIGNAL_LABEL: Record<CostSignal, string> = {
  reference: "Le n° de dossier figure dans le libellé.",
  card: "Carte Pliant générée dans ce dossier.",
  client: "La carte est au nom du client, pendant son séjour.",
  pnr: "Même PNR qu’un billet du dossier.",
  itinerary: "Le n° de confirmation figure sur une prestation du dossier.",
  passengers: "Les noms des voyageurs figurent sur la sortie.",
  email: "Un e-mail du dossier nomme le voyageur et le fournisseur.",
  amount: "Même montant qu’un billet, un hôtel ou une pièce du dossier.",
  fx: "Montant proche, dans la marge de change.",
  airline: "La compagnie correspond à un vol du dossier.",
  hotel: "L’hôtel correspond à une étape du dossier.",
  place: "Le lieu correspond à la destination.",
  date: "La date d’autorisation est celle du vol ou du séjour.",
  duplicate: "Montant déjà proposé pour une autre sortie – doublon possible.",
  clientCard: "Carte au nom du client (ancien système, une carte par client).",
  sameCard: "Même client / même carte.",
  nearest: "Dossier le plus proche : la date est hors du séjour.",
  covered: "",
  otherStay: "",
  amountGap: "",
};

const REASON_LABEL: Record<CostSuggestion["reason"], string> = {
  reference: SIGNAL_LABEL.reference,
  card: SIGNAL_LABEL.card,
  client: SIGNAL_LABEL.client,
  supplier: "Le nom du fournisseur correspond à cette prestation.",
  amount: "Même montant qu’une prestation du dossier.",
  pnr: SIGNAL_LABEL.pnr,
  itinerary: SIGNAL_LABEL.itinerary,
  passengers: SIGNAL_LABEL.passengers,
  email: SIGNAL_LABEL.email,
};

export function costSuggestionReasonLabel(reason: CostSuggestion["reason"]) {
  return REASON_LABEL[reason] || REASON_LABEL.amount;
}

export function costConfidenceLabel(level: CostConfidence) {
  if (level === "haute") return "Haute";
  if (level === "basse") return "Faible";
  return "Moyenne";
}

/** Pourquoi la proposition, dans l’ordre des indices. */
export function costSuggestionSummary(hit: { reason: CostSuggestion["reason"]; reasons?: CostSignal[]; notes?: string[] }) {
  const reasons = hit.reasons?.length ? hit.reasons : [];
  const labels: string[] = [];
  for (const reason of reasons) {
    const label = SIGNAL_LABEL[reason];
    if (label && !labels.includes(label)) labels.push(label);
  }
  for (const note of hit.notes || []) {
    if (note && !labels.includes(note)) labels.push(note);
  }
  if (!labels.length) labels.push(costSuggestionReasonLabel(hit.reason));
  return labels.join(" ");
}

type Money = { value: number; currency: string; itemId: string | null };

type Scored = {
  booking: CostTargetBooking;
  score: number;
  signals: CostSignal[];
  itemId: string | null;
  passengers: string[];
  clientEligible: boolean;
};

function activeItems(booking: CostTargetBooking) {
  return booking.items.filter((item) => item.lifecycle !== "superseded" && item.lifecycle !== "cancelled");
}

type BookingFacts = {
  sig: string;
  items: CostTargetItem[];
  people: { first: string; last: string; label: string }[];
  moneys: Money[];
  pnrs: { pnr: string; itemId: string | null }[];
  blobs: Map<string, string>;
  place: string;
};

const bookingFacts = new WeakMap<CostTargetBooking, BookingFacts>();

function bookingFactsSig(booking: CostTargetBooking) {
  let cents = booking.items.length;
  for (const item of booking.items) cents += Math.round(Number(item.amount || 0) * 100);
  return `${cents}:${booking.travelers?.length || 0}:${booking.hints?.pnrs?.length || 0}:${booking.hints?.texts?.length || 0}:${booking.paid?.length || 0}`;
}

/**
 * Nom, montants, PNR et textes d’une carte, calculés une fois par dossier.
 * La file les relisait pour chaque sortie : des centaines de dossiers × des centaines de paiements.
 */
function factsOf(booking: CostTargetBooking): BookingFacts {
  const sig = bookingFactsSig(booking);
  const hit = bookingFacts.get(booking);
  if (hit && hit.sig === sig) return hit;
  const items = booking.items.filter((item) => item.lifecycle !== "superseded" && item.lifecycle !== "cancelled");
  const blobs = new Map(items.map((item) => [item.id, itemBlob(item)]));
  const facts: BookingFacts = {
    sig,
    items,
    people: peopleOf(booking),
    moneys: moneysOf(booking),
    pnrs: pnrsOf(booking),
    blobs,
    place: placeBlob(booking),
  };
  bookingFacts.set(booking, facts);
  return facts;
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function dayMs(value: string | null | undefined) {
  if (!value) return null;
  const parsed = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function tokensOf(value: string) {
  return matchTokens(value).filter((token) => token.length >= 3 && !GENERIC.has(token) && !/^\d+$/.test(token));
}

function distinctive(value: string) {
  return tokensOf(value).filter((token) => token.length >= 4 && !HOTEL_BRANDS.has(token));
}

function brands(value: string) {
  return tokensOf(value).filter((token) => HOTEL_BRANDS.has(token));
}

/** « El Al » et « ELAL » valent elal. « Hôtel Almenara » ne colle pas el+al au milieu d’un autre mot. */
function phraseIn(value: string, key: string) {
  return tokensSpell(matchTokens(value), key);
}

function hasIata(value: string, iata: string) {
  const upper = value.toUpperCase();
  if (new RegExp(`(?:^|[^A-Z0-9])${iata}\\s*\\d`).test(upper)) return true;
  return new RegExp(`(?:^|[^A-Z])IATA\\s+${iata}(?:[^A-Z]|$)`).test(upper);
}

function mentionsAirline(value: string) {
  for (const airline of AIRLINES) {
    if (phraseIn(value, airline.key) || hasIata(value, airline.iata)) return airline.key;
  }
  return null;
}

function cleanPnr(value: string) {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length < 5 || clean.length > 8) return "";
  // « FRANCE » ou « MIAMI » ne sont pas des PNR. Un numéro tout en chiffres (14028540) reste un PNR.
  if (/^[A-Z]+$/.test(clean)) return "";
  return clean;
}

function paymentHasPnr(text: string, pnr: string) {
  if (!pnr) return false;
  return new RegExp(`(?:^|[^A-Z0-9])${pnr}(?:[^A-Z0-9]|$)`).test(text.toUpperCase());
}

function personLabel(person: CostPerson) {
  return [textOf(person.first), textOf(person.last)].filter(Boolean).join(" ").trim();
}

function peopleOf(booking: CostTargetBooking) {
  const out: { first: string; last: string; label: string }[] = [];
  const seen = new Set<string>();
  const push = (person: CostPerson) => {
    const first = textOf(person.first);
    const last = textOf(person.last);
    const label = personLabel({ first, last });
    const key = normalizeMatchText(label);
    if (key.length < 4 || seen.has(key)) return;
    seen.add(key);
    out.push({ first, last, label });
  };
  for (const person of booking.travelers || []) push(person);
  for (const item of activeItems(booking)) {
    const passengers = item.details?.passengers;
    if (!Array.isArray(passengers)) continue;
    for (const row of passengers) {
      if (typeof row === "string") push({ last: row });
      else if (row && typeof row === "object") {
        const record = row as Record<string, unknown>;
        push({
          first: textOf(record.first_name) || textOf(record.first),
          last: textOf(record.last_name) || textOf(record.last) || textOf(record.name),
        });
      }
    }
  }
  return out;
}

function surnamesIn(people: { last: string }[], text: string) {
  const tokens = new Set(matchTokens(text));
  return people.filter((person) => {
    const last = normalizeMatchText(person.last);
    return last.length >= 4 && tokens.has(last);
  });
}

function withinTrip(date: string | null | undefined, booking: CostTargetBooking) {
  const at = dayMs(date);
  const start = dayMs(booking.startDate);
  if (at == null || start == null) return false;
  const end = dayMs(booking.endDate) ?? start;
  return at >= start - CLIENT_WINDOW_DAYS * DAY && at <= end + CLIENT_WINDOW_DAYS * DAY;
}

function itemBlob(item: CostTargetItem) {
  const details = item.details || {};
  const iata = textOf(details.airline_iata);
  return [
    item.title,
    item.supplier,
    item.confirmationRef,
    textOf(details.hotel_name),
    textOf(details.city),
    textOf(details.airline),
    textOf(details.pnr),
    textOf(details.flight_number),
    iata ? `iata ${iata}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function placeBlob(booking: CostTargetBooking) {
  return [booking.destination, booking.title, ...activeItems(booking).map(itemBlob)].filter(Boolean).join(" ");
}

function moneysOf(booking: CostTargetBooking): Money[] {
  const out: Money[] = [];
  const groups = new Map<string, { values: number[]; currency: string; itemId: string }>();
  for (const item of activeItems(booking)) {
    const details = item.details || {};
    const currency = (textOf(details.document_currency) || textOf(details.currency) || "EUR").toUpperCase();
    const sale = num(item.amount);
    if (sale != null && sale > 0) out.push({ value: round2(sale), currency: "EUR", itemId: item.id });
    const document = num(details.document_amount);
    if (document != null && document > 0) out.push({ value: round2(document), currency, itemId: item.id });
    const net = num(details.supplier_net);
    const netCurrency = (textOf(details.supplier_currency) || currency).toUpperCase();
    if (net != null && net > 0) out.push({ value: round2(net), currency: netCurrency, itemId: item.id });
    const netEur = num(details.supplier_net_eur);
    if (netEur != null && netEur > 0) out.push({ value: round2(netEur), currency: "EUR", itemId: item.id });
    for (const share of expediaShares(details, item.id)) out.push(share);
    const pnr = cleanPnr(textOf(item.confirmationRef) || textOf(details.pnr));
    const fare = document != null && document > 0 ? document : sale;
    if (pnr && fare != null && fare > 0 && (item.kind === "flight" || item.kind === "train")) {
      const group = groups.get(`${pnr}:${currency}`) || { values: [], currency, itemId: item.id };
      group.values.push(round2(fare));
      groups.set(`${pnr}:${currency}`, group);
    }
  }
  for (const group of groups.values()) {
    const same = new Set(group.values.map((value) => value.toFixed(2)));
    const total = group.values.length === 2 && same.size === 1 ? group.values[0] : round2(group.values.reduce((sum, value) => sum + value, 0));
    out.push({ value: total, currency: group.currency, itemId: group.itemId });
  }
  return out;
}

function moneyHits(input: CostMatchInput, moneys: Money[]) {
  const eur = Math.abs(Number(input.amount) || 0);
  const original = input.originalAmount != null ? Math.abs(Number(input.originalAmount)) : null;
  const currency = (input.originalCurrency || "EUR").toUpperCase();
  let exact: Money | null = null;
  let fx: Money | null = null;
  for (const money of moneys) {
    if (currency !== "EUR" && original != null && money.currency === currency && close(original, money.value, 0.02)) {
      exact = money;
      break;
    }
    if (eur > 0 && money.currency === "EUR" && close(eur, money.value, 0.02)) {
      exact = money;
      break;
    }
  }
  if (!exact && eur > 0 && currency !== "EUR") {
    for (const money of moneys) {
      if (money.currency !== "EUR" || money.value < 20 || eur < 20) continue;
      const gap = Math.abs(eur - money.value) / money.value;
      if (gap > 0.005 && gap <= 0.03) {
        fx = money;
        break;
      }
    }
  }
  return { exact, fx };
}

function close(left: number, right: number, abs: number) {
  return Math.abs(left - right) <= abs;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function pnrsOf(booking: CostTargetBooking) {
  const out: { pnr: string; itemId: string | null }[] = [];
  const seen = new Set<string>();
  const push = (value: string, itemId: string | null) => {
    const pnr = cleanPnr(value);
    if (!pnr || seen.has(pnr)) return;
    seen.add(pnr);
    out.push({ pnr, itemId });
  };
  for (const item of activeItems(booking)) {
    push(textOf(item.confirmationRef), item.id);
    push(textOf(item.details?.pnr), item.id);
  }
  for (const pnr of booking.hints?.pnrs || []) push(pnr, null);
  return out;
}

function add(signals: CostSignal[], signal: CostSignal) {
  if (!signals.includes(signal)) signals.push(signal);
}

function scoreOne(input: CostMatchInput, booking: CostTargetBooking, cards: Set<string>): Scored {
  const payment = `${input.party || ""} ${input.text || ""}`.trim();
  const facts = factsOf(booking);
  const items = facts.items;
  const people = facts.people;
  const signals: CostSignal[] = [];
  let score = 0;
  let itemId: string | null = null;
  const named = surnamesIn(people, payment);

  if (cards.has(booking.id)) {
    add(signals, "card");
    score += 92;
  }

  const pnr = facts.pnrs.find((row) => paymentHasPnr(payment, row.pnr));
  if (pnr) {
    add(signals, "pnr");
    score += 94;
    itemId = pnr.itemId;
  }

  const paid = moneyHits(input, facts.moneys);
  if (paid.exact) {
    add(signals, "amount");
    score += 46;
    itemId = itemId || paid.exact.itemId;
  } else if (paid.fx) {
    add(signals, "fx");
    score += 22;
    itemId = itemId || paid.fx.itemId;
  }

  if (named.length) {
    add(signals, "passengers");
    score += 24;
  }

  const airline = mentionsAirline(payment);
  const airlineItem = airline
    ? items.find((item) => (item.kind === "flight" || item.kind === "train") && mentionsAirline(facts.blobs.get(item.id) || "") === airline)
    : null;
  if (airline && airlineItem) {
    add(signals, "airline");
    score += 16;
    itemId = itemId || airlineItem.id;
    if (paid.exact) score = Math.max(score, 90);
    const delta = dayMs(airlineItem.startAt);
    const at = dayMs(input.date);
    if (delta != null && at != null) {
      const days = Math.round((delta - at) / DAY);
      if (days >= -2 && days <= 14) {
        add(signals, "date");
        score += 14;
      }
    }
  }

  const labelTokens = stayLabelTokens(input.text);
  if (!airline && labelTokens.length) {
    // Le libellé (« hotel solal ») désigne l’hôtel. Le nom du bénéficiaire ne le remplace pas.
    const namedStay = activeItems(booking).find((item) => isLodging(item) && lineMatchesStayLabel(item, labelTokens));
    if (namedStay) {
      add(signals, "hotel");
      score += 40;
      itemId = namedStay.id;
      if (paid.exact) score = Math.max(score, 90);
      const at = dayMs(input.date);
      const start = dayMs(namedStay.startAt);
      const end = dayMs(namedStay.endAt) ?? start;
      if (at != null && start != null && end != null && at >= start - 5 * DAY && at <= end + 2 * DAY) {
        add(signals, "date");
        score += 12;
      }
    }
  } else if (!airline) {
    const hotel = hotelMatch(payment, booking);
    if (hotel.item && hotel.overlap) {
      add(signals, "hotel");
      score += 40;
      itemId = itemId || hotel.item.id;
      if (paid.exact) score = Math.max(score, 90);
      const at = dayMs(input.date);
      const start = dayMs(hotel.item.startAt);
      const end = dayMs(hotel.item.endAt) ?? start;
      if (at != null && start != null && end != null && at >= start - 5 * DAY && at <= end + 2 * DAY) {
        add(signals, "date");
        score += 12;
      }
    } else if (hotel.place) {
      add(signals, "place");
      score += 14;
    }
  }

  const email = emailHit(booking, payment, people, labelTokens);
  if (email) {
    add(signals, "email");
    score += 36;
    if (signals.includes("hotel") || signals.includes("place") || signals.includes("amount")) score += 12;
  }

  return {
    booking,
    score,
    signals,
    itemId,
    passengers: people.slice(0, 6).map((person) => person.label),
    clientEligible: Boolean(input.customerId && booking.customerId === input.customerId && withinTrip(input.date, booking)),
  };
}

function hotelMatch(payment: string, booking: CostTargetBooking) {
  const facts = factsOf(booking);
  const wanted = distinctive(payment);
  const brand = brands(payment);
  let best: { item: CostTargetItem; overlap: number } | null = null;
  for (const item of facts.items) {
    if (item.kind === "flight" || item.kind === "train" || item.kind === "fee" || item.kind === "expense") continue;
    const have = new Set(distinctive(facts.blobs.get(item.id) || ""));
    const overlap = wanted.filter((token) => have.has(token)).length;
    if (!best || overlap > best.overlap) best = { item, overlap };
  }
  const places = new Set(distinctive(facts.place));
  const place = wanted.some((token) => places.has(token));
  const brandOk = brand.some((token) => brands(facts.place).includes(token));
  if (wanted.length && !place && !(best && best.overlap > 0)) return { item: null, overlap: 0, place: false };
  if (best && best.overlap > 0) return { item: best.item, overlap: best.overlap, place };
  if (brandOk && place) {
    const item = activeItems(booking).find((row) => row.kind === "hotel") || null;
    return { item, overlap: 0, place: true };
  }
  return { item: null, overlap: 0, place };
}

function emailHit(booking: CostTargetBooking, payment: string, people: { last: string }[], labelTokens: string[] = []) {
  const texts = (booking.hints?.texts || []).map((text) => text.trim()).filter(Boolean);
  if (!texts.length) return false;
  const blob = texts.join(" \n ");
  // « hotel solal » : l’e-mail doit nommer cet hôtel, pas seulement le prénom du bénéficiaire.
  if (labelTokens.length && !labelTokens.some((token) => normalizeMatchText(blob).includes(token))) return false;
  if (!surnamesIn(people, blob).length) return false;
  const airline = mentionsAirline(payment);
  if (airline && mentionsAirline(blob) === airline) return true;
  const brand = brands(payment);
  if (brand.length && brand.some((token) => brands(blob).includes(token) || normalizeMatchText(blob).includes(token))) return true;
  return distinctive(payment).some((token) => token.length >= 5 && normalizeMatchText(blob).includes(token));
}

function isHard(row: Scored) {
  return row.signals.some((signal) => HARD.has(signal));
}

function primaryReason(signals: CostSignal[]): CostSuggestion["reason"] {
  if (signals.includes("reference")) return "reference";
  if (signals.includes("card")) return "card";
  if (signals.includes("pnr") || signals.includes("itinerary")) return signals.includes("itinerary") ? "itinerary" : "pnr";
  if (signals.includes("passengers")) return "passengers";
  if (signals.includes("email")) return "email";
  if (signals.includes("amount") || signals.includes("fx")) return "amount";
  if (signals.includes("hotel") || signals.includes("airline")) return "supplier";
  if (signals.includes("client")) return "client";
  return "amount";
}

function confidenceOf(score: number): CostConfidence {
  return score >= HAUTE_SCORE ? "haute" : "moyenne";
}

const SIGNAL_ORDER: CostSignal[] = ["reference", "card", "pnr", "itinerary", "amount", "fx", "passengers", "email", "airline", "hotel", "place", "date", "client", "clientCard", "sameCard", "nearest", "duplicate", "covered", "otherStay", "amountGap"];

function toSuggestion(row: Scored, extra?: CostSignal[]): CostSuggestion {
  const signals = [...row.signals];
  for (const signal of extra || []) add(signals, signal);
  signals.sort((left, right) => SIGNAL_ORDER.indexOf(left) - SIGNAL_ORDER.indexOf(right));
  return {
    bookingId: row.booking.id,
    itemId: row.itemId,
    score: row.score,
    reason: primaryReason(signals),
    reasons: signals,
    passengers: row.passengers,
    confidence: confidenceOf(row.score),
    notes: [],
  };
}

function boostUnique(rows: Scored[], signal: CostSignal, floor: number) {
  const hits = rows.filter((row) => row.signals.includes(signal));
  if (hits.length !== 1) return;
  hits[0].score = Math.max(hits[0].score, floor);
}

/** Amadeus, Hôtel, TB-2026-0001, Club Med : pas un nom de client. */
function ignoredCardLabel(label: string) {
  const trimmed = label.trim();
  if (!trimmed || pliantAgencyCardLabel(trimmed)) return true;
  if (/\bTB-\d{4}-\d{4}\b/i.test(trimmed)) return true;
  const key = normalizeMatchText(trimmed);
  if (["hotel", "hotels", "clubmed", "hostel", "resort", "amadeus"].includes(key)) return true;
  const tokens = matchTokens(trimmed);
  if (tokens.includes("club") && tokens.includes("med")) return true;
  const name = tokens.filter((token) => token.length >= 3 && !GENERIC.has(token) && !HOTEL_BRANDS.has(token) && !/^\d+$/.test(token));
  return name.length === 0;
}

function splitDisplayName(value: string) {
  const bare = value.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const parts = bare.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] || "", last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

function cardCustomers(bookings: CostTargetBooking[]): PliantMatchCustomer[] {
  const byId = new Map<string, PliantMatchCustomer>();
  for (const booking of bookings) {
    if (!booking.customerId || byId.has(booking.customerId)) continue;
    const split = splitDisplayName(booking.clientName || "");
    byId.set(booking.customerId, {
      id: booking.customerId,
      first_name: booking.clientFirst || split.first || null,
      last_name: booking.clientLast || split.last || null,
      usage_name: booking.clientUsage || null,
      company_name: booking.companyName || null,
    });
  }
  return [...byId.values()];
}

/**
 * Fenêtre [création du dossier − 14 j, fin du séjour + 7 j].
 * Si le dossier a été saisi après le voyage, la fenêtre englobe aussi le séjour lui-même,
 * pour qu’un débit pendant une étape compte pour cette étape.
 */
function inClientCardWindow(date: string | null | undefined, booking: CostTargetBooking) {
  const at = dayMs(date);
  if (at == null) return false;
  const created = dayMs(booking.createdAt);
  const start = dayMs(booking.startDate);
  const end = dayMs(booking.endDate) ?? start;
  const bounds: number[] = [];
  if (created != null) bounds.push(created - CARD_BEFORE_CREATED_DAYS * DAY);
  if (end != null) bounds.push(end + CARD_AFTER_END_DAYS * DAY);
  if (start != null) bounds.push(start);
  if (bounds.length < 2) return false;
  return at >= Math.min(...bounds) && at <= Math.max(...bounds);
}

function tripDistance(date: string | null | undefined, booking: CostTargetBooking) {
  const at = dayMs(date);
  if (at == null) return Number.POSITIVE_INFINITY;
  const start = dayMs(booking.startDate);
  const end = dayMs(booking.endDate) ?? start;
  if (start == null || end == null) {
    const created = dayMs(booking.createdAt);
    return created == null ? Number.POSITIVE_INFINITY : Math.abs(at - created);
  }
  if (at >= start && at <= end) return 0;
  return at < start ? start - at : at - end;
}

function digitRuns(value: string) {
  return value.match(/\d{8,}/g) || [];
}

function frenchAmount(raw: string) {
  const parsed = Number(raw.replace(/[\s\u00a0]/g, "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? round2(parsed) : null;
}

/** Part payée à Expedia, quand elle est écrite à part du coût net (le reste se paie à l’hôtel). */
function expediaShares(details: Record<string, unknown>, itemId: string): Money[] {
  const out: Money[] = [];
  const currency = (textOf(details.expedia_currency) || textOf(details.supplier_currency) || "EUR").toUpperCase();
  for (const key of ["expedia_amount", "expedia_part", "part_expedia", "paid_to_expedia"]) {
    const value = num(details[key]);
    if (value != null && value > 0) out.push({ value: round2(value), currency, itemId });
  }
  const notes = textOf(details.notes);
  const pattern = /part\s+expedia[\s\S]{0,48}?(\d{1,3}(?:[ \u00a0]\d{3})*(?:[.,]\d{2})|\d+[.,]\d{2})/gi;
  for (const match of notes.matchAll(pattern)) {
    const value = frenchAmount(match[1] || "");
    if (value != null) out.push({ value, currency: "EUR", itemId });
  }
  return out;
}

function confirmationText(item: CostTargetItem) {
  const bits: string[] = [item.confirmationRef || "", item.title || "", item.supplier || ""];
  const walk = (value: unknown, depth: number) => {
    if (depth > 4 || value == null) return;
    if (typeof value === "string") {
      if (!/^https?:/i.test(value) && value.length <= 800) bits.push(value);
      return;
    }
    if (Array.isArray(value)) value.forEach((row) => walk(row, depth + 1));
    else if (typeof value === "object") Object.values(value as Record<string, unknown>).forEach((row) => walk(row, depth + 1));
  };
  walk(item.details, 0);
  return bits.join(" ");
}

/** N° Expedia du libellé (EG*TRVL…), entier ou seulement sa fin, déjà sur une prestation. */
function confirmationItem(payment: string, booking: CostTargetBooking) {
  const runs = new Set(digitRuns(payment));
  const tail = payment.match(/EG\*TRVL[^\d]*(\d{5,})/i);
  if (tail) runs.add(tail[1]);
  if (!runs.size) return null;
  for (const item of activeItems(booking)) {
    const stored = digitRuns(confirmationText(item));
    for (const run of runs) {
      const hit = stored.some((value) => value === run || (value.length >= 8 && run.length >= 5 && (value.endsWith(run) || run.endsWith(value))));
      if (hit) return item;
    }
  }
  return null;
}

function supplierItem(payment: string, booking: CostTargetBooking) {
  const wanted = distinctive(payment).filter((token) => token.length >= 5);
  if (!wanted.length) return null;
  let best: { item: CostTargetItem; overlap: number } | null = null;
  for (const item of activeItems(booking)) {
    const have = new Set(distinctive(itemBlob(item)));
    const overlap = wanted.filter((token) => have.has(token)).length;
    if (overlap > 0 && (!best || overlap > best.overlap)) best = { item, overlap };
  }
  return best?.item || null;
}

function paymentSide(payment: string) {
  const tokens = new Set(matchTokens(payment));
  const glued = normalizeMatchText(payment);
  if (tokens.has("avianca") || tokens.has("sjo") || glued.includes("costarica") || glued.includes("sanjose")) return "costa" as const;
  if (glued.includes("miami")) return "miami" as const;
  return null;
}

function dossierSide(booking: CostTargetBooking) {
  const text = normalizeMatchText(
    [
      booking.title,
      booking.destination,
      ...activeItems(booking).flatMap((item) => {
        const details = item.details || {};
        return [item.title, item.supplier, textOf(details.city), textOf(details.ville), textOf(details.country), textOf(details.pays), textOf(details.aeroport), textOf(details.hotel_name)];
      }),
    ]
      .filter(Boolean)
      .join(" ")
  );
  const costa = ["costarica", "sjo", "sanjose", "manuelantonio", "santateresa", "heredia", "bajos", "cabovelas"].some((token) => text.includes(token));
  const miami = text.includes("miami");
  if (costa && !miami) return "costa" as const;
  if (miami && !costa) return "miami" as const;
  return null;
}

type CardRank = { tier: number; distance: number; itemId: string | null; signal: CostSignal | null };

/**
 * Même client et même carte : confirmation, fournisseur, montant, lieu, puis la date.
 * Un dossier sans dates reste éligible dès qu’un indice fort le désigne.
 */
function rankClientCard(input: CostMatchInput, row: Scored): CardRank {
  const payment = `${input.party || ""} ${input.text || ""}`.trim();
  const confirmation = confirmationItem(payment, row.booking);
  const supplier = confirmation ? null : supplierItem(payment, row.booking);
  const paid = confirmation || supplier ? null : moneyHits(input, moneysOf(row.booking)).exact;
  const side = paymentSide(payment);
  const place = !confirmation && !supplier && !paid && side && dossierSide(row.booking) === side;
  const tier = confirmation ? 4 : supplier ? 3 : paid ? 2 : place ? 1 : 0;
  const signal: CostSignal | null = confirmation ? "itinerary" : supplier ? (supplier.kind === "flight" || supplier.kind === "train" ? "airline" : "hotel") : paid ? "amount" : place ? "place" : null;
  return {
    tier,
    distance: tripDistance(input.date, row.booking),
    itemId: confirmation?.id || supplier?.id || paid?.itemId || null,
    signal,
  };
}

/**
 * Carte au nom du client (avant octobre 2026, une carte par client).
 * Le dossier de CE client l’emporte sur l’hôtel ou le montant d’un autre client.
 */
function clientCardSuggestion(input: CostMatchInput, bookings: CostTargetBooking[], scored: Scored[]): CostSuggestion | null {
  const label = (input.cardName || "").trim();
  if (ignoredCardLabel(label)) return null;
  const matched = scorePliantMatches({ card_label: label }, cardCustomers(bookings));
  const customerId = matched.autoCustomerId;
  const strong = matched.candidates.find((row) => row.customer_id === customerId && row.score >= 90);
  if (!customerId || !strong) return null;
  const own = scored.filter((row) => row.booking.customerId === customerId);
  if (!own.length) return null;
  const linked = (input.cardBookingIds || []).filter((id) => own.some((row) => row.booking.id === id));
  if (linked.length === 1) {
    const row = own.find((item) => item.booking.id === linked[0]);
    if (row) return toSuggestion(row);
  }
  const ranked = own.map((row) => ({ row, rank: rankClientCard(input, row) }));
  ranked.sort((left, right) => right.rank.tier - left.rank.tier || left.rank.distance - right.rank.distance || left.row.booking.reference.localeCompare(right.row.booking.reference));
  const chosen = ranked[0];
  const inWindow = inClientCardWindow(input.date, chosen.row.booking);
  const reasons: CostSignal[] = ["clientCard"];
  if (chosen.rank.signal) reasons.push(chosen.rank.signal);
  if (own.length > 1) reasons.push("sameCard");
  if (chosen.rank.tier === 0 && inWindow) reasons.push("date");
  if (chosen.rank.tier === 0 && !inWindow) reasons.push("nearest");
  reasons.sort((left, right) => SIGNAL_ORDER.indexOf(left) - SIGNAL_ORDER.indexOf(right));
  const confidence: CostConfidence = chosen.rank.tier >= 2 ? "haute" : chosen.rank.tier === 1 || inWindow ? "moyenne" : "basse";
  return {
    bookingId: chosen.row.booking.id,
    itemId: chosen.rank.itemId || chosen.row.itemId,
    score: confidence === "haute" ? 92 : confidence === "moyenne" ? 74 : 58,
    reason: "client",
    reasons,
    passengers: chosen.row.passengers,
    confidence,
  };
}

function isLodging(item: CostTargetItem) {
  return item.kind !== "flight" && item.kind !== "train" && item.kind !== "fee" && item.kind !== "expense";
}

/**
 * Le libellé nomme un hôtel (« hotel solal », ou une marque comme Kempinski).
 * Le bénéficiaire (« David PITOUN ») n’entre pas dans ces mots.
 */
function stayLabelTokens(text: string | null | undefined) {
  const raw = text || "";
  if (!/\bh[oô]tels?\b/i.test(raw) && brands(raw).length === 0) return [];
  return [...new Set([...distinctive(raw), ...brands(raw)])].filter((token) => token.length >= 4);
}

function lineMatchesStayLabel(item: CostTargetItem, tokens: string[]) {
  const have = new Set([...distinctive(itemBlob(item)), ...brands(itemBlob(item))]);
  return tokens.some((token) => have.has(token));
}

function lodgingName(item: CostTargetItem) {
  return textOf(item.details?.hotel_name) || (item.title || "").trim() || "cette étape";
}

function clipLabel(text: string | null | undefined) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  return clean.length > 80 ? `${clean.slice(0, 77)}…` : clean;
}

function euros(value: number) {
  const [whole, cents] = Math.abs(value).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  return `${grouped},${cents} €`;
}

function isAwaitingPliantExpense(item: CostTargetItem) {
  if (item.kind !== "expense") return false;
  const details = item.details || {};
  if (details.awaiting_validation !== true && details.awaiting_validation !== "true") return false;
  return Boolean(textOf(details.pliant_merchant) || textOf(details.pliant_transaction_id) || num(details.pliant_amount) != null);
}

/** Prix de référence de la ligne : coût net en euros s’il est connu, sinon le prix vendu. */
function costBenchmark(item: CostTargetItem) {
  const details = item.details || {};
  const netEur = num(details.supplier_net_eur);
  if (netEur != null && netEur > 0) return round2(netEur);
  const currency = (textOf(details.supplier_currency) || textOf(details.currency) || "EUR").toUpperCase();
  const net = num(details.supplier_net);
  if (net != null && net > 0 && currency === "EUR") return round2(net);
  const sale = num(item.amount);
  if (sale != null && sale > 0) return round2(sale);
  return null;
}

/** Montants qui couvrent la ligne : le net en euros, et le prix vendu. */
function costTargets(item: CostTargetItem) {
  const details = item.details || {};
  const out: number[] = [];
  const netEur = num(details.supplier_net_eur);
  if (netEur != null && netEur > 0) out.push(round2(netEur));
  const currency = (textOf(details.supplier_currency) || "EUR").toUpperCase();
  const net = num(details.supplier_net);
  if (net != null && net > 0 && currency === "EUR") out.push(round2(net));
  const sale = num(item.amount);
  if (sale != null && sale > 0) out.push(round2(sale));
  return [...new Set(out.map((value) => value.toFixed(2)))].map(Number);
}

function coversOf(booking: CostTargetBooking): CostPaid[] {
  const rows: CostPaid[] = [];
  for (const item of activeItems(booking)) {
    if (!isAwaitingPliantExpense(item)) continue;
    const amount = num(item.details?.pliant_amount) ?? num(item.amount);
    if (amount == null || amount <= 0) continue;
    rows.push({
      itemId: item.id,
      amountEur: round2(amount),
      supplier: textOf(item.details?.pliant_merchant) || item.title,
      pending: true,
    });
  }
  for (const row of booking.paid || []) {
    const amount = round2(Math.abs(Number(row.amountEur) || 0));
    if (amount <= 0) continue;
    const supplier = (row.supplier || "").trim() || null;
    const same = rows.findIndex((existing) => existing.itemId === (row.itemId || null) && close(existing.amountEur, amount, 0.02) && (existing.supplier || "") === (supplier || ""));
    const next = { itemId: row.itemId || null, amountEur: amount, supplier, pending: row.pending === true };
    if (same >= 0) {
      if (rows[same].pending && !next.pending) rows[same] = next;
      continue;
    }
    rows.push(next);
  }
  return rows;
}

function coverFor(item: CostTargetItem, booking: CostTargetBooking): CostPaid | null {
  const targets = costTargets(item);
  const benchmark = costBenchmark(item);
  if (!targets.length || benchmark == null) return null;
  const rows = coversOf(booking);
  const onLine = rows.filter((row) => row.itemId === item.id);
  const sum = round2(onLine.reduce((total, row) => total + row.amountEur, 0));
  if (sum + 0.02 >= benchmark) {
    const named = [...onLine].sort((left, right) => right.amountEur - left.amountEur)[0];
    return { itemId: item.id, amountEur: sum, supplier: named?.supplier || "un débit déjà rattaché", pending: onLine.every((row) => row.pending) };
  }
  return (
    rows.find((row) => {
      if (row.itemId === item.id) return false;
      if (!targets.some((value) => close(row.amountEur, value, 0.02))) return false;
      if (!row.itemId) return true;
      const owner = activeItems(booking).find((line) => line.id === row.itemId);
      // Un coût déjà posé sur un autre hôtel ou un autre vol ne couvre pas cette ligne.
      return !owner || !isLodging(owner);
    }) || null
  );
}

function paymentEuros(input: CostMatchInput) {
  const currency = (input.originalCurrency || "EUR").toUpperCase();
  const original = input.originalAmount != null ? Math.abs(Number(input.originalAmount)) : null;
  if (currency === "EUR" && original != null && original > 0) return round2(original);
  return round2(Math.abs(Number(input.amount) || 0));
}

const IDENTIFIER: CostSignal[] = ["reference", "card", "pnr", "itinerary", "clientCard"];

function isIdentifier(signals: CostSignal[]) {
  return signals.some((signal) => IDENTIFIER.includes(signal));
}

function capConfidence(current: CostConfidence, ceiling: CostConfidence): CostConfidence {
  const rank: Record<CostConfidence, number> = { haute: 3, moyenne: 2, basse: 1 };
  return rank[current] <= rank[ceiling] ? current : ceiling;
}

function sortSignals(signals: CostSignal[]) {
  return [...signals].sort((left, right) => SIGNAL_ORDER.indexOf(left) - SIGNAL_ORDER.indexOf(right));
}

/**
 * Après le score : un hôtel déjà payé, un libellé qui nomme un autre hôtel,
 * ou un montant très éloigné du reste. Rien n’est écrit.
 */
function qualify(input: CostMatchInput, bookings: CostTargetBooking[], suggestion: CostSuggestion): CostSuggestion | null {
  const booking = bookings.find((row) => row.id === suggestion.bookingId);
  if (!booking) return suggestion;
  const labelTokens = stayLabelTokens(input.text);
  const item = suggestion.itemId ? activeItems(booking).find((row) => row.id === suggestion.itemId) || null : null;
  const notes = [...(suggestion.notes || [])];
  const reasons = [...suggestion.reasons];
  let confidence = suggestion.confidence;
  let itemId = suggestion.itemId;
  let score = suggestion.score;
  const identified = isIdentifier(reasons);
  const labelHit =
    labelTokens.length > 0 &&
    bookings.some((row) => activeItems(row).some((line) => isLodging(line) && lineMatchesStayLabel(line, labelTokens)));

  if (labelTokens.length && item && isLodging(item) && !lineMatchesStayLabel(item, labelTokens)) {
    notes.push(`Le libellé « ${clipLabel(input.text)} » nomme un autre hôtel que ${lodgingName(item)}.`);
    add(reasons, "otherStay");
    if (!identified) return null;
    itemId = null;
    confidence = capConfidence(confidence, "moyenne");
  } else if (labelTokens.length && !labelHit && !identified) {
    return null;
  }

  const priced = itemId ? activeItems(booking).find((row) => row.id === itemId) || null : null;
  if (priced) {
    const cover = coverFor(priced, booking);
    if (cover) {
      const pending = cover.pending ? ", en attente" : "";
      notes.push(`Coût déjà couvert par ${cover.supplier || "un débit déjà rattaché"} (${euros(cover.amountEur)}${pending}).`);
      add(reasons, "covered");
      confidence = "basse";
      const paidNow = paymentEuros(input);
      const benchmark = costBenchmark(priced);
      if (benchmark != null && paidNow >= 20 && Math.abs(paidNow - benchmark) / benchmark >= 0.25) {
        notes.push(`Le montant est éloigné du coût restant (${euros(paidNow)} pour un reste de ${euros(0)}).`);
        add(reasons, "amountGap");
      }
    }
    const paid = paymentEuros(input);
    const benchmark = costBenchmark(priced);
    const hits = moneyHits(input, moneysOf({ ...booking, items: [priced] }));
    if (!cover && benchmark != null && benchmark >= 20 && paid >= 20 && !hits.exact && !hits.fx && !identified && !reasons.includes("amount") && !reasons.includes("fx")) {
      const onLine = coversOf(booking).filter((row) => row.itemId === priced.id).reduce((total, row) => total + row.amountEur, 0);
      const remaining = round2(Math.max(0, benchmark - onLine));
      const basis = remaining > 0.5 ? remaining : benchmark;
      const gap = Math.abs(paid - basis) / basis;
      if (gap >= 0.25) {
        notes.push(`Le montant est éloigné du coût restant (${euros(paid)} pour un reste de ${euros(remaining)}).`);
        add(reasons, "amountGap");
        confidence = capConfidence(confidence, gap >= 0.5 ? "basse" : "moyenne");
      }
    }
  }

  if (confidence === "basse") score = Math.min(score, 70);
  else if (confidence === "moyenne") score = Math.min(score, 84);
  return { ...suggestion, itemId, score, reasons: sortSignals(reasons), notes, confidence };
}

function publish(input: CostMatchInput, bookings: CostTargetBooking[], suggestion: CostSuggestion | null) {
  if (!suggestion) return null;
  return qualify(input, bookings, suggestion);
}

/**
 * Classe les dossiers. Référence, carte, PNR, montant, hôtel distinct (pas la marque seule),
 * e-mail et noms. Deux pistes trop proches et peu sûres : aucune proposition.
 * Une carte au nom du client l’emporte sur l’hôtel d’un autre dossier.
 * Un libellé qui nomme un autre hôtel, ou une ligne déjà payée, ne donne pas une confiance haute.
 */
export function rankCostTargets(input: CostMatchInput, bookings: CostTargetBooking[]): CostSuggestion[] {
  const reference = (input.text || input.party || "").match(/\bTB-\d{4}-\d{4}\b/i)?.[0]?.toUpperCase() || null;
  const cards = new Set(input.cardBookingIds || []);
  if (reference) {
    const booking = bookings.find((row) => row.reference.toUpperCase() === reference);
    if (booking) {
      const scored = scoreOne(input, booking, cards);
      scored.score = 100;
      const hit = publish(input, bookings, toSuggestion(scored, ["reference"]));
      return hit ? [hit] : [];
    }
  }
  const scored = bookings.map((booking) => scoreOne(input, booking, cards));
  boostUnique(scored, "amount", 64);
  boostUnique(scored, "hotel", 70);
  const itinerary = publish(input, bookings, itinerarySuggestion(input, bookings));
  if (itinerary) return [itinerary];
  const namedCard = publish(input, bookings, clientCardSuggestion(input, bookings, scored));
  if (namedCard) return [namedCard];
  const passengerHits = scored.filter((row) => row.signals.includes("passengers") && (row.signals.includes("airline") || row.signals.includes("hotel") || row.signals.includes("amount") || row.signals.includes("email")));
  if (passengerHits.length === 1) passengerHits[0].score = Math.max(passengerHits[0].score, 66);

  const visible = scored.filter((row) => row.score >= SHOW_SCORE && isHard(row));
  if (!visible.length) {
    const clients = scored.filter((row) => row.clientEligible);
    if (clients.length === 1) {
      clients[0].score = Math.max(clients[0].score, 68);
      const hit = publish(input, bookings, toSuggestion(clients[0], ["client"]));
      return hit ? [hit] : [];
    }
    return [];
  }
  visible.sort((left, right) => right.score - left.score || left.booking.reference.localeCompare(right.booking.reference));
  if (visible.length > 1 && visible[0].score < HAUTE_SCORE && visible[0].score - visible[1].score < AMBIGUOUS_GAP) return [];
  return visible
    .slice(0, 3)
    .map((row) => publish(input, bookings, toSuggestion(row)))
    .filter((hit): hit is CostSuggestion => Boolean(hit));
}

type DuplicateLine = {
  id: string;
  party: string;
  amount: number;
  currency: string;
  suggestions: CostSuggestion[];
};

function asDuplicate(hit: CostSuggestion): CostSuggestion {
  const reasons: CostSignal[] = hit.reasons.includes("duplicate") ? [...hit.reasons] : [...hit.reasons, "duplicate"];
  return { ...hit, reasons, score: Math.min(hit.score, 70), confidence: "basse" };
}

/**
 * N° d’itinéraire Expedia (EG*TRVL) ou longue suite de chiffres déjà dans confirmationRef.
 * Vaut pour toute carte, y compris la carte agence. Le débit peut n’être que la part Expedia,
 * inférieure au coût net : le numéro suffit, en confiance haute.
 */
function itinerarySuggestion(input: CostMatchInput, bookings: CostTargetBooking[]): CostSuggestion | null {
  const payment = `${input.party || ""} ${input.text || ""}`.trim();
  const hits = bookings.flatMap((booking) => {
    const item = confirmationItem(payment, booking);
    return item ? [{ booking, item }] : [];
  });
  if (hits.length !== 1) return null;
  const { booking, item } = hits[0];
  return {
    bookingId: booking.id,
    itemId: item.id,
    score: 94,
    reason: "itinerary",
    reasons: ["itinerary"],
    passengers: peopleOf(booking).slice(0, 6).map((person) => person.label),
    confidence: "haute",
  };
}

/**
 * Deux sorties identiques (même commerçant, même montant, ou même n° d’itinéraire) : la première garde sa piste.
 * La suivante reprend le même dossier, en confiance faible, comme doublon possible.
 * Une sortie sans piste reprend aussi ce dossier.
 */
export function markDuplicateOutgoing<T extends DuplicateLine>(lines: T[]): T[] {
  const next = lines.map((line) => ({
    ...line,
    suggestions: line.suggestions.map((hit): CostSuggestion => ({ ...hit, reasons: [...hit.reasons], passengers: [...hit.passengers], notes: [...(hit.notes || [])] })),
  }));
  const groups = new Map<string, number[]>();
  next.forEach((line, index) => {
    const cents = Math.round(Math.abs(line.amount) * 100);
    if (!cents) return;
    const itinerary = (line.party.match(/EG\*TRVL[^\d]*(\d{8,})/i) || [])[1] || "";
    const key = `${itinerary || normalizeMatchText(line.party)}|${(line.currency || "EUR").toUpperCase()}|${cents}`;
    const list = groups.get(key) || [];
    list.push(index);
    groups.set(key, list);
  });
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const ranked = [...indexes].sort(
      (left, right) => (next[right].suggestions[0]?.score || 0) - (next[left].suggestions[0]?.score || 0) || left - right
    );
    const source = next[ranked[0]].suggestions[0];
    if (!source) continue;
    for (const index of ranked.slice(1)) {
      const copy = asDuplicate(source);
      const rest = next[index].suggestions.filter((hit) => hit.bookingId !== copy.bookingId);
      next[index] = { ...next[index], suggestions: [copy, ...rest] };
    }
  }
  return next;
}

/** PNR, montants et noms lus dans l’extrait d’un e-mail déjà rattaché. Pas de numéro de pièce. */
export function hintsFromExtract(extract: unknown): { pnrs: string[]; amounts: CostAmountHint[]; names: CostPerson[] } {
  const pnrs: string[] = [];
  const amounts: CostAmountHint[] = [];
  const names: CostPerson[] = [];
  const seenPnr = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (!value || depth > 6) return;
    if (Array.isArray(value)) {
      for (const row of value) walk(row, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    for (const key of ["pnr", "confirmation_ref", "confirmationRef", "record_locator"]) {
      const pnr = cleanPnr(textOf(row[key]));
      if (pnr && !seenPnr.has(pnr)) {
        seenPnr.add(pnr);
        pnrs.push(pnr);
      }
    }
    const document = num(row.document_amount);
    if (document != null && document > 0) {
      amounts.push({ value: round2(document), currency: (textOf(row.document_currency) || textOf(row.currency) || "EUR").toUpperCase() });
    }
    const first = textOf(row.first_name);
    const last = textOf(row.last_name);
    if (first || last) names.push({ first, last });
    for (const [key, child] of Object.entries(row)) {
      if (key === "passengers" || key === "travelers" || key === "items" || key === "rooms") walk(child, depth + 1);
    }
  };
  walk(extract, 0);
  return { pnrs, amounts, names };
}

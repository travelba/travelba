import { countryForIata } from "@/lib/crm/airports";
import { bookingTotalFromItems, itemSellingAmount } from "@/lib/crm/bookings";
import { readForfaitAmount, readStayPriceMode } from "@/lib/crm/card-price";
import { countryCodeForPlace } from "@/lib/crm/cover-catalog";
import { roundTripPairs, roundTripReturnIds } from "@/lib/crm/flight-roundtrip";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import {
  foldName,
  isPlaceholderTraveler,
  lastNamesMatch,
  nameTokens,
  namesReferToSamePerson,
  splitFamilyName,
  type PersonName,
} from "@/lib/crm/person-match";
import {
  countRealTickets,
  passengerIsFareMention,
  passengerIsInvented,
  collectTicketTokens,
} from "@/lib/crm/ticket-party";
import { dossierFace } from "@/lib/crm/dossier-status";
import {
  countsAsCarnetCard,
  isActiveItem,
  type CrmBookingTraveler,
  type CrmTravelDocument,
} from "@/lib/crm/types";
import { passportMatchesTraveler, travelersMissingPassport, type PassportCompanion } from "@/lib/crm/trip-documents";

/**
 * Contrôle de cohérence d’un dossier.
 * Pur : aucune lecture base. Le chargeur groupe les requêtes.
 * Un aller-retour au même PNR porte le prix sur l’aller : le retour à 0 n’est pas une anomalie.
 * Le nom de jeune fille et le nom d’épouse, ou un deuxième prénom en plus ou en moins, ne sont pas une anomalie.
 */

export type CoherenceSeverity = "critique" | "a_verifier";

export type CoherenceFinding = {
  code: string;
  severity: CoherenceSeverity;
  titre: string;
  detail: string;
  /** Marge, coût, encours : masqué sans le droit de voir les marges. */
  financier: boolean;
};

export type CoherenceItem = {
  id: string;
  kind: string | null;
  title: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | null;
  lifecycle?: string | null;
  price_mode?: string | null;
  details?: Record<string, unknown> | null;
};

export type CoherencePerson = PersonName & { id?: string; birth_date?: string | null };

export type CoherenceTraveler = CoherencePerson & {
  id: string;
  companion_id?: string | null;
  is_account_holder?: boolean | null;
};

export type CoherencePassport = {
  id: string;
  customer_id: string;
  companion_id?: string | null;
  traveler_id?: string | null;
  doc_type: string;
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
  expires_on?: string | null;
};

export type CoherenceCard = {
  id: string;
  booking_id: string;
  label: string;
  valid_to: string | null;
  status: string | null;
  last4?: string | null;
};

export type CoherenceCost = {
  id: string;
  booking_item_id: string | null;
  amount_eur: number;
};

export type CoherenceSnapshot = {
  booking: {
    id: string;
    reference: string;
    title: string;
    status?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    currency?: string | null;
    total_amount?: number | null;
    visible_to_client?: boolean | null;
    include_in_ledger?: boolean | null;
    client_settles_stay?: boolean | null;
    price_mode?: string | null;
    forfait_amount?: number | string | null;
    archived_at?: string | null;
    destination?: string | null;
  };
  items: CoherenceItem[];
  travelers: CoherenceTraveler[];
  holder?: CoherencePerson | null;
  companions?: CoherencePerson[];
  passports?: CoherencePassport[];
  cards?: CoherenceCard[];
  /** Carte citée par l’hôtel, enregistrée sur un autre dossier. */
  foreignCards?: { label: string; reference: string | null }[];
  costs?: CoherenceCost[];
  unmatchedSpends?: { label: string }[];
  /** Encours du client. Négatif = reste à payer. Null = pas lu, on ne signale rien. */
  customerBalance?: number | null;
  now?: Date;
};

export type CoherenceReport = {
  bookingId: string;
  reference: string;
  title: string;
  visible: boolean;
  startDate: string | null;
  endDate: string | null;
  sous48h: boolean;
  critique: number;
  aVerifier: number;
  findings: CoherenceFinding[];
};

const SCHENGEN = new Set([
  "AT", "BE", "BG", "HR", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IS", "IT",
  "LV", "LI", "LT", "LU", "MT", "NL", "NO", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "CH",
  "MC", "VA", "SM",
]);

/** Territoire français, y compris outre-mer : pas la règle des 6 mois. */
const FRENCH_TERRITORY = new Set(["FR", "GP", "MQ", "GF", "RE", "YT", "PM", "BL", "MF", "NC", "PF", "WF", "TF", "CP", "MC"]);

const CANCELLED_STATUS = /^(cancel+ed|annul[eé]e?|refunded|void)$/i;

export function parisToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addIsoDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function addMonths(iso: string, months: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), Math.min(day, last)));
  return date.toISOString().slice(0, 10);
}

function isoDay(value: string | null | undefined) {
  const raw = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

/** Midi à Paris, pour mesurer les 48 h sans dépendre de l’heure exacte du vol. */
function parisNoon(iso: string) {
  const guess = new Date(`${iso}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Paris",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(guess);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value || "0");
  const asUtc = Date.UTC(pick("year"), pick("month") - 1, pick("day"), pick("hour") % 24, pick("minute"), pick("second"));
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

export function hoursToDeparture(startDate: string | null | undefined, now = new Date()) {
  const day = isoDay(startDate);
  if (!day) return null;
  return (parisNoon(day).getTime() - now.getTime()) / 36e5;
}

/** Départ aujourd’hui (même si le midi est passé) ou dans les 48 h. */
export function departsWithin48h(startDate: string | null | undefined, now = new Date()) {
  const hours = hoursToDeparture(startDate, now);
  return hours != null && hours <= 48 && hours >= -18;
}

function detail(item: CoherenceItem, key: string) {
  const value = item.details?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function asName(person: { first_name?: string | null; last_name?: string | null; usage_name?: string | null }): PersonName {
  return {
    first_name: person.first_name ?? null,
    last_name: person.last_name ?? null,
    usage_name: person.usage_name ?? null,
  };
}

function personLabel(person: { first_name?: string | null; last_name?: string | null }) {
  return [person.first_name, person.last_name]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
}

function itemLabel(item: CoherenceItem) {
  const hotel = detail(item, "hotel_name");
  const from = detail(item, "city_from") || detail(item, "from");
  const to = detail(item, "city_to") || detail(item, "to");
  const route = from && to ? `${from} → ${to}` : "";
  return hotel || route || (item.title || "").trim() || "Prestation";
}

function editDistance(a: string, b: string) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > 2) return 3;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function givenTokenClose(a: string, b: string) {
  if (a === b) return true;
  const span = Math.max(a.length, b.length);
  if (span < 4) return false;
  const distance = editDistance(a, b);
  if (distance <= 1) return true;
  return span >= 7 && distance <= 2;
}

/** Prénoms concordants : un deuxième prénom en plus ou en moins, ou une graphie proche. */
function givenNamesClose(a: string | null | undefined, b: string | null | undefined) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (!left.length || !right.length) return false;
  return left.some((token) => right.some((other) => givenTokenClose(token, other)));
}

function familyTokens(person: PersonName) {
  const out: string[] = [];
  for (const value of [person.last_name, person.usage_name]) {
    for (const token of splitFamilyName(value)) {
      if (!out.includes(token)) out.push(token);
    }
  }
  return out;
}

/**
 * Le passeport concorde avec le voyageur.
 * Retrouver le prénom et le nom suffit, même avec d’autres prénoms ou une graphie proche.
 * Nom de jeune fille d’un côté et nom d’épouse de l’autre : concordant dès que le prénom l’est.
 */
export function passportNameAgrees(traveler: PersonName, paper: PersonName) {
  if (isPlaceholderTraveler(traveler.first_name, traveler.last_name)) return true;
  if (!nameTokens(paper.first_name).length && !foldName(paper.last_name)) return true;
  if (!nameTokens(traveler.first_name).length) return true;
  if (namesReferToSamePerson(traveler, paper)) return true;
  if (givenNamesClose(traveler.first_name, paper.first_name)) return true;
  const left = familyTokens(traveler);
  const right = familyTokens(paper);
  const family = left.some((token) => right.some((other) => token === other || lastNamesMatch(token, other)));
  return family && givenNamesClose(traveler.first_name, paper.first_name);
}

function finding(
  code: string,
  severity: CoherenceSeverity,
  titre: string,
  detailText: string,
  financier = false
): CoherenceFinding {
  return { code, severity, titre, detail: detailText, financier };
}

function referenceOf(item: CoherenceItem) {
  const direct = (item.confirmation_ref || "").trim();
  if (direct) return direct;
  for (const key of ["pnr", "confirmation", "confirmation_number", "hotel_confirmation", "le_reference", "supplier_confirmation"]) {
    if (detail(item, key)) return detail(item, key);
  }
  return "";
}

function printedNet(item: CoherenceItem, currency: string) {
  const details = item.details || {};
  const code = String(details.document_currency || details.currency || currency || "EUR")
    .trim()
    .toUpperCase();
  let amount = 0;
  for (const key of ["document_amount", "supplier_net", "net_amount"]) {
    const value = Number(details[key]);
    if (Number.isFinite(value) && value > 0) {
      amount = value;
      break;
    }
  }
  if (amount <= 0) return { known: false, eur: 0 };
  if (code && code !== (currency || "EUR").toUpperCase()) return { known: true, eur: 0 };
  return { known: true, eur: Math.round(amount * 100) / 100 };
}

function countryCode(value: string) {
  const raw = value.trim();
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  const code = countryCodeForPlace(foldName(raw));
  return code ? code.toUpperCase() : "";
}

function destinationOutsideSchengen(booking: CoherenceSnapshot["booking"], items: CoherenceItem[]) {
  const codes = new Set<string>();
  const push = (code: string) => {
    if (code) codes.add(code);
  };
  push(countryCode(booking.destination || ""));
  for (const item of items) {
    if (!isActiveItem(item)) continue;
    if (item.kind === "flight") {
      push(countryForIata(detail(item, "from")) || "");
      push(countryForIata(detail(item, "to")) || "");
    }
    if (item.kind === "hotel") push(countryCode(detail(item, "country") || detail(item, "country_code")));
  }
  const known = [...codes].filter((code) => /^[A-Z]{2}$/.test(code));
  const outside = known.some((code) => !SCHENGEN.has(code) && !FRENCH_TERRITORY.has(code));
  return { known: known.length > 0, outside };
}

function asTraveler(row: CoherenceTraveler, bookingId: string): CrmBookingTraveler {
  return {
    id: row.id,
    booking_id: bookingId,
    companion_id: row.companion_id || null,
    is_account_holder: Boolean(row.is_account_holder),
    first_name: row.first_name || null,
    last_name: row.last_name || null,
    usage_name: row.usage_name || null,
    birth_date: row.birth_date || null,
    created_at: "",
  };
}

function asPassport(row: CoherencePassport): CrmTravelDocument {
  return {
    id: row.id,
    customer_id: row.customer_id,
    companion_id: row.companion_id || null,
    booking_id: null,
    traveler_id: row.traveler_id || null,
    doc_type: "passport",
    number: null,
    issuing_country: null,
    issued_on: null,
    expires_on: row.expires_on || null,
    first_name: row.first_name || null,
    last_name: row.last_name || null,
    usage_name: row.usage_name || null,
    birth_date: row.birth_date || null,
    nationality: null,
    sex: null,
    place_of_birth: null,
    authority: null,
    personal_number: null,
    storage_path: null,
    file_name: null,
    mime_type: null,
    created_at: "",
    updated_at: "",
  };
}

function namedPassengers(items: CoherenceItem[]) {
  const blob = items
    .filter((item) => item.kind === "flight")
    .map((item) => `${item.confirmation_ref || ""} ${detail(item, "pnr")} ${detail(item, "flight_number")}`)
    .join("\n");
  const tokens = collectTicketTokens(blob);
  const seen = new Set<string>();
  const people: { first_name: string; last_name: string; ticket_number?: string }[] = [];
  for (const item of items) {
    if (item.kind !== "flight" || !isActiveItem(item)) continue;
    const rows = item.details?.passengers;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const person = row as { first_name?: string; last_name?: string; ticket_number?: string };
      if (passengerIsFareMention(person) || passengerIsInvented(person, tokens.locators, tokens.airlines)) continue;
      const first = (person.first_name || "").trim();
      const last = (person.last_name || "").trim();
      if (!first && !last) continue;
      const key = `${foldName(first)}|${foldName(last)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      people.push({ first_name: first, last_name: last, ticket_number: person.ticket_number });
    }
  }
  return people;
}

function costsByItem(costs: CoherenceCost[]) {
  const map = new Map<string, number>();
  let loose = 0;
  for (const cost of costs) {
    const amount = Number(cost.amount_eur);
    if (!Number.isFinite(amount) || amount === 0) continue;
    if (!cost.booking_item_id) {
      loose += amount;
      continue;
    }
    map.set(cost.booking_item_id, (map.get(cost.booking_item_id) || 0) + amount);
  }
  return { map, loose: Math.round(loose * 100) / 100 };
}

function sameCents(a: number, b: number) {
  return Math.round(a * 100) === Math.round(b * 100);
}

/** Retour d’un aller-retour : le prix utile est sur l’aller (0, vide, ou le même montant déjà compté). */
function returnCarriesNoOwnPrice(item: CoherenceItem, items: CoherenceItem[]) {
  if (!roundTripReturnIds(items).has(item.id)) return false;
  const pair = roundTripPairs(items).find((row) => row.inbound.id === item.id);
  if (!pair) return false;
  const inbound = itemSellingAmount(pair.inbound);
  if (inbound == null) return true;
  const outbound = itemSellingAmount(pair.outbound);
  return outbound != null && sameCents(outbound, inbound);
}

function push(findings: CoherenceFinding[], row: CoherenceFinding) {
  if (findings.some((item) => item.code === row.code && item.detail === row.detail)) return;
  findings.push(row);
}

export function auditBooking(snapshot: CoherenceSnapshot): CoherenceReport {
  const now = snapshot.now || new Date();
  const today = parisToday(now);
  const booking = snapshot.booking;
  const items = snapshot.items || [];
  const active = items.filter((item) => isActiveItem(item));
  const currency = (booking.currency || "EUR").toUpperCase();
  const visible = dossierFace(booking) === "visible";
  const cancelled = dossierFace(booking) === "annule";
  const start = isoDay(booking.start_date);
  const end = isoDay(booking.end_date) || start;
  const past = Boolean(end && end < today);
  const soon = departsWithin48h(start, now);
  const withinWeek = hoursToDeparture(start, now);
  const urgent = visible && withinWeek != null && withinWeek <= 24 * 7 && withinWeek >= -18;
  const findings: CoherenceFinding[] = [];
  const money = (amount: number) => formatMoney(amount, currency);

  if (!start && active.some((item) => isoDay(item.start_at))) {
    push(
      findings,
      finding("dates_dossier", "a_verifier", "Dates du dossier", "Le dossier n’a pas de dates, alors que des prestations en ont.")
    );
  }
  if (start && end) {
    for (const item of active) {
      const day = isoDay(item.start_at);
      if (day && (day < start || day > end)) {
        push(
          findings,
          finding(
            "dates_prestation",
            "a_verifier",
            "Dates des prestations",
            `${itemLabel(item)} commence le ${formatDateFr(day)}, hors de la période du dossier (${formatDateFr(start)} – ${formatDateFr(end)}).`
          )
        );
      }
      const checkout = item.kind === "hotel" ? isoDay(item.end_at) : "";
      if (checkout && checkout > end) {
        push(
          findings,
          finding(
            "dates_prestation",
            "a_verifier",
            "Dates des prestations",
            `${itemLabel(item)} se termine le ${formatDateFr(checkout)}, après la fin du dossier (${formatDateFr(end)}).`
          )
        );
      }
    }
  }

  if (cancelled && active.some((item) => countsAsCarnetCard(item.kind))) {
    push(
      findings,
      finding(
        "statut_annule",
        "a_verifier",
        "Statut du dossier",
        "Le dossier est annulé et des prestations sont encore actives."
      )
    );
  }
  if (visible && !active.some((item) => countsAsCarnetCard(item.kind))) {
    push(
      findings,
      finding("statut_vide", "a_verifier", "Statut du dossier", "Le séjour est Visible et ne contient aucune prestation.")
    );
  }
  for (const item of active) {
    const raw = detail(item, "status") || detail(item, "booking_status") || detail(item, "state");
    if (raw && CANCELLED_STATUS.test(raw)) {
      push(
        findings,
        finding(
          "statut_prestation",
          "a_verifier",
          "Statut d’une prestation",
          `${itemLabel(item)} est marquée annulée et reste active sur le dossier.`
        )
      );
    }
  }

  if (!past) {
    for (const item of active) {
      if (item.kind !== "flight" && item.kind !== "hotel") continue;
      const day = isoDay(item.start_at);
      if (day && day < today) continue;
      if (referenceOf(item)) continue;
      const serviceSoon = !day || departsWithin48h(day, now) || soon;
      push(
        findings,
        finding(
          "reference_manquante",
          visible && serviceSoon ? "critique" : "a_verifier",
          item.kind === "flight" ? "PNR manquant" : "Confirmation manquante",
          item.kind === "flight"
            ? `${itemLabel(item)} n’a pas de PNR.`
            : `${itemLabel(item)} n’a pas de confirmation.`
        )
      );
    }
  }

  const flightKeys = new Map<string, CoherenceItem>();
  for (const item of active) {
    if (item.kind !== "flight") continue;
    const number = foldName(detail(item, "flight_number")).replace(/ /g, "");
    const day = isoDay(item.start_at);
    const from = (detail(item, "from") || "").toUpperCase();
    const to = (detail(item, "to") || "").toUpperCase();
    if (!number || !day) continue;
    const key = `${number}|${day}|${from}|${to}`;
    const previous = flightKeys.get(key);
    if (previous) {
      push(
        findings,
        finding(
          "doublon_vol",
          "critique",
          "Vol en double",
          `${itemLabel(item)} est saisi deux fois le ${formatDateFr(day)}.`
        )
      );
    } else flightKeys.set(key, item);
  }
  const hotels = active.filter((item) => item.kind === "hotel");
  for (let i = 0; i < hotels.length; i++) {
    for (let j = i + 1; j < hotels.length; j++) {
      const left = hotels[i];
      const right = hotels[j];
      const leftName = foldName(detail(left, "hotel_name") || left.title);
      const rightName = foldName(detail(right, "hotel_name") || right.title);
      if (!leftName || leftName !== rightName) continue;
      const leftStart = isoDay(left.start_at);
      const rightStart = isoDay(right.start_at);
      if (!leftStart || leftStart !== rightStart) continue;
      push(
        findings,
        finding(
          "doublon_hotel",
          "a_verifier",
          "Hôtel en double",
          `${itemLabel(left)} apparaît deux fois aux mêmes dates. Deux chambres restent possibles.`
        )
      );
    }
  }

  const party = (snapshot.travelers || []).filter(
    (traveler) => !isPlaceholderTraveler(traveler.first_name, traveler.last_name)
  );
  const companions = snapshot.companions || [];
  const holder = snapshot.holder || null;
  for (const traveler of party) {
    const name = personLabel(traveler) || "Un voyageur";
    if (!traveler.is_account_holder && !traveler.companion_id) {
      push(
        findings,
        finding("voyageur_sans_fiche", "a_verifier", "Voyageur sans fiche", `${name} n’est rattaché ni au titulaire ni à un accompagnateur.`)
      );
    }
    const companion = traveler.companion_id ? companions.find((row) => row.id === traveler.companion_id) : null;
    const birth =
      isoDay(traveler.birth_date) ||
      isoDay(companion?.birth_date) ||
      (traveler.is_account_holder ? isoDay(holder?.birth_date) : "");
    if (!birth && !past) {
      push(
        findings,
        finding(
          "naissance_manquante",
          visible && soon ? "critique" : "a_verifier",
          "Date de naissance",
          `${name} n’a pas de date de naissance.`
        )
      );
    }
  }

  const passengers = namedPassengers(items);
  let compared = passengers.length;
  if (!compared) {
    for (const item of active) {
      if (item.kind !== "flight") continue;
      const tickets = countRealTickets([], item.details?.ticket_numbers);
      if (tickets) compared = Math.max(compared, tickets);
    }
  }
  if (compared > 0 && compared !== party.length) {
    push(
      findings,
      finding(
        "voyageurs_billets",
        visible && soon ? "critique" : "a_verifier",
        "Voyageurs et billets",
        `Le dossier a ${party.length} voyageur${party.length > 1 ? "s" : ""} et les billets en portent ${compared}.`
      )
    );
  }

  const passports = (snapshot.passports || []).filter((row) => row.doc_type === "passport");
  const docs = passports.map(asPassport);
  const travelerRows = party.map((row) => asTraveler(row, booking.id));
  const companionRows: PassportCompanion[] = companions.flatMap((row) => (row.id ? [{ ...row, id: row.id }] : []));
  if (!past && party.length) {
    const missing = travelersMissingPassport(travelerRows, docs, {
      holder,
      companions: companionRows,
      returnOn: end,
    });
    for (const traveler of missing) {
      const name = personLabel(traveler) || "Un voyageur";
      push(
        findings,
        finding(
          "passeport_manquant",
          urgent ? "critique" : "a_verifier",
          "Passeport manquant",
          `${name} n’a pas de passeport sur la fiche.`
        )
      );
    }
  }

  const outside = destinationOutsideSchengen(booking, items);
  const required = end && outside.outside ? addMonths(end, 6) : end;
  if (!past && end) {
    for (const traveler of party) {
      const row = asTraveler(traveler, booking.id);
      const matches = passports.filter((doc) => passportMatchesTraveler(asPassport(doc), row, holder, companionRows));
      const linked = passports.filter(
        (doc) => doc.traveler_id === traveler.id || (traveler.companion_id && doc.companion_id === traveler.companion_id)
      );
      const nameSources: PersonName[] = [traveler];
      if (traveler.companion_id) {
        const companion = companions.find((person) => person.id === traveler.companion_id);
        if (companion) nameSources.push(companion);
      }
      if (traveler.is_account_holder && holder) nameSources.push(holder);
      for (const passenger of passengers) {
        if (givenNamesClose(traveler.first_name, passenger.first_name)) nameSources.push(passenger);
      }
      if (linked.length && !linked.some((doc) => nameSources.some((source) => passportNameAgrees(source, asName(doc))))) {
        const paper = linked[0];
        push(
          findings,
          finding(
            "passeport_nom",
            "a_verifier",
            "Nom du passeport",
            `${personLabel(traveler) || "Un voyageur"} : le prénom du passeport (${personLabel(paper) || "illisible"}) ne correspond pas.`
          )
        );
      }
      const pool = matches.length ? matches : linked;
      if (!pool.length) continue;
      const dated = pool.map((doc) => isoDay(doc.expires_on)).filter(Boolean);
      if (!dated.length) {
        push(
          findings,
          finding(
            "passeport_validite",
            "a_verifier",
            "Validité du passeport",
            `${personLabel(traveler) || "Un voyageur"} : le passeport n’a pas de date d’expiration.`
          )
        );
        continue;
      }
      const best = dated.sort().at(-1) || "";
      if (best > required) continue;
      const rule = outside.outside ? `jusqu’au ${formatDateFr(required)} (retour + 6 mois, hors Schengen)` : `au-delà du retour (${formatDateFr(end)})`;
      push(
        findings,
        finding(
          "passeport_validite",
          urgent ? "critique" : "a_verifier",
          "Validité du passeport",
          `${personLabel(traveler) || "Un voyageur"} : le passeport expire le ${formatDateFr(best)}, il faut qu’il soit valable ${rule}.`
        )
      );
    }
    if (!outside.known && party.length && passports.length) {
      const short = passports.some((doc) => {
        const expires = isoDay(doc.expires_on);
        return Boolean(expires && expires <= addMonths(end, 6));
      });
      if (short) {
        push(
          findings,
          finding(
            "passeport_destination",
            "a_verifier",
            "Validité du passeport",
            "La destination n’est pas reconnue : la règle des 6 mois hors Schengen n’a pas été appliquée."
          )
        );
      }
    }
  }

  const todayCards = (snapshot.cards || []).filter((card) => card.status !== "terminated");
  for (const card of todayCards) {
    const until = isoDay(card.valid_to);
    if (!until || past) continue;
    const label = card.label.trim() || (card.last4 ? `carte ···· ${card.last4}` : "Carte");
    if (until < today) {
      push(
        findings,
        finding("carte_expiree", visible ? "critique" : "a_verifier", "Carte expirée", `${label} a expiré le ${formatDateFr(until)}.`)
      );
    } else if (end && until < end) {
      push(
        findings,
        finding(
          "carte_echeance",
          "a_verifier",
          "Carte trop courte",
          `${label} expire le ${formatDateFr(until)}, avant la fin du séjour.`
        )
      );
    }
  }
  for (const foreign of snapshot.foreignCards || []) {
    push(
      findings,
      finding(
        "carte_autre_dossier",
        "critique",
        "Carte sur un autre dossier",
        foreign.reference
          ? `${foreign.label} est enregistrée sur ${foreign.reference}.`
          : `${foreign.label} est enregistrée sur un autre dossier.`
      )
    );
  }

  const stayMode = readStayPriceMode(booking);
  const expected = bookingTotalFromItems(items, {
    stayMode,
    forfaitAmount: readForfaitAmount(booking),
  });
  const stored = Number(booking.total_amount);
  if (Number.isFinite(stored) && Math.abs(stored - expected) > 0.5) {
    push(
      findings,
      finding(
        "total_ecart",
        visible ? "critique" : "a_verifier",
        "Total du dossier",
        `Le total enregistré est ${money(stored)}, la somme des prestations est ${money(expected)}.`,
        true
      )
    );
  }

  if (stayMode !== "forfait") {
    const { map, loose } = costsByItem(snapshot.costs || []);
    const pricedReturn = new Set(active.filter((item) => returnCarriesNoOwnPrice(item, items)).map((item) => item.id));
    for (const item of active) {
      if (!countsAsCarnetCard(item.kind) || pricedReturn.has(item.id)) continue;
      let cost = map.get(item.id) || 0;
      const mate = roundTripPairs(items).find((pair) => pair.outbound.id === item.id);
      if (mate && pricedReturn.has(mate.inbound.id)) cost += map.get(mate.inbound.id) || 0;
      cost = Math.round(cost * 100) / 100;
      const printed = printedNet(item, currency);
      const compared = cost > 0 ? cost : printed.eur;
      const sale = itemSellingAmount(item);
      if ((sale == null || sale <= 0) && compared > 0) {
        push(
          findings,
          finding(
            "vente_nulle",
            "critique",
            "Vente à zéro",
            `${itemLabel(item)} est à 0 ${currency === "EUR" ? "€" : currency} avec un coût de ${money(compared)}.`,
            true
          )
        );
        continue;
      }
      if (sale != null && compared > 0 && sale + 0.01 < compared) {
        push(
          findings,
          finding(
            "marge_negative",
            "critique",
            "Marge négative",
            `${itemLabel(item)} est vendu ${money(sale)} pour un coût de ${money(compared)}.`,
            true
          )
        );
        continue;
      }
      if (sale != null && sale > 0 && cost <= 0 && !printed.known && loose <= 0 && (item.kind === "flight" || item.kind === "hotel")) {
        const day = isoDay(item.start_at);
        if (past || (day && day < today)) continue;
        push(
          findings,
          finding(
            "cout_manquant",
            "a_verifier",
            "Coût fournisseur manquant",
            `${itemLabel(item)} a un prix de vente et pas de coût fournisseur.`,
            true
          )
        );
      }
    }
    if (loose > 0) {
      push(
        findings,
        finding(
          "depense_non_rapprochee",
          "a_verifier",
          "Dépense non rapprochée",
          `Un coût de ${money(loose)} n’est rattaché à aucune prestation.`,
          true
        )
      );
    }
  }

  const spends = snapshot.unmatchedSpends || [];
  if (spends.length) {
    const names = spends
      .map((row) => row.label.trim())
      .filter(Boolean)
      .slice(0, 3);
    push(
      findings,
      finding(
        "depense_non_rapprochee",
        "a_verifier",
        "Dépense non rapprochée",
        names.length
          ? `${spends.length} dépense${spends.length > 1 ? "s" : ""} Pliant non rapprochée${spends.length > 1 ? "s" : ""} (${names.join(", ")}).`
          : `${spends.length} dépense${spends.length > 1 ? "s" : ""} Pliant non rapprochée${spends.length > 1 ? "s" : ""}.`,
        true
      )
    );
  }

  const balance = snapshot.customerBalance;
  if (
    visible &&
    !cancelled &&
    !booking.client_settles_stay &&
    booking.include_in_ledger !== false &&
    balance != null &&
    Number.isFinite(balance) &&
    balance < -0.5
  ) {
    push(
      findings,
      finding(
        "encours_client",
        soon ? "critique" : "a_verifier",
        "Encours du client",
        `Le compte du client est débiteur de ${money(Math.abs(balance))}. Les règlements se lisent au compte, pas sur ce seul dossier.`,
        true
      )
    );
  }

  const rank = { critique: 0, a_verifier: 1 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || a.titre.localeCompare(b.titre, "fr"));
  return {
    bookingId: booking.id,
    reference: booking.reference,
    title: booking.title,
    visible,
    startDate: start || null,
    endDate: end || null,
    sous48h: soon,
    critique: findings.filter((row) => row.severity === "critique").length,
    aVerifier: findings.filter((row) => row.severity === "a_verifier").length,
    findings,
  };
}

export function presentFindings(findings: CoherenceFinding[], montants: boolean) {
  return montants ? findings : findings.filter((row) => !row.financier);
}

export function recount(report: CoherenceReport, montants: boolean): CoherenceReport {
  const findings = presentFindings(report.findings, montants);
  return {
    ...report,
    findings,
    critique: findings.filter((row) => row.severity === "critique").length,
    aVerifier: findings.filter((row) => row.severity === "a_verifier").length,
  };
}

/** Visible et sous 48 h d’abord, puis les critiques, puis la date de départ. */
export function compareCoherenceReports(a: CoherenceReport, b: CoherenceReport) {
  const score = (report: CoherenceReport) => {
    if (report.visible && report.sous48h && report.critique > 0) return 0;
    if (report.visible && report.sous48h) return 1;
    if (report.visible && report.critique > 0) return 2;
    if (report.visible) return 3;
    if (report.critique > 0) return 4;
    return 5;
  };
  const delta = score(a) - score(b);
  if (delta) return delta;
  const left = a.startDate || "9999-99-99";
  const right = b.startDate || "9999-99-99";
  if (left !== right) return left < right ? -1 : 1;
  return a.reference.localeCompare(b.reference);
}

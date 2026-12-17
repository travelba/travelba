import { addIsoDays } from "./dates";
import { isCmiPaymentHost, isPaymentUrl, unwrapTrackingUrl } from "./payment-url";
import { findHotelSameStay, type MatchableItem } from "./item-match";
import { centsToAmount } from "./money";
import { stayDatesOpen } from "./stay-moment";
import { isActiveItem, type HotelArrivalChannel, type HotelArrivalStatus } from "./types";

export { addIsoDays };

/** Carte de check-in après le règlement, et carte Expedia. */
export const CHECKIN_CARD_CENTS = 50_000;
export const CHECKIN_CARD_CURRENCY = "EUR";
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

export const ARRIVAL_STATUS_LABELS: Record<HotelArrivalStatus, string> = {
  pending: "En attente",
  link_requested: "Lien demandé",
  link_received: "Lien reçu",
  paying: "Paiement en cours",
  paid: "Payé",
  vip_sent: "Mail VIP envoyé",
  blocked: "À traiter",
  closed: "Clôturé",
};

export const ARRIVAL_CHANNEL_LABELS: Record<HotelArrivalChannel, string> = {
  little_emperors: "Little Emperors",
  direct: "Direct",
  expedia: "Expedia",
};

const FRENCH_COUNTRIES = new Set([
  "fr",
  "france",
  "reunion",
  "guyane",
  "guyane francaise",
  "guadeloupe",
  "martinique",
  "mayotte",
  "saint-pierre-et-miquelon",
  "saint-barthelemy",
  "saint-martin",
  "polynesie francaise",
  "nouvelle-caledonie",
  "wallis-et-futuna",
]);

const COUNTRY_ISO: Record<string, string> = {
  fr: "FR",
  france: "FR",
  reunion: "RE",
  guyane: "GF",
  "guyane francaise": "GF",
  guadeloupe: "GP",
  martinique: "MQ",
  mayotte: "YT",
  "etats-unis": "US",
  "etats unis": "US",
  usa: "US",
  "united states": "US",
  "united states of america": "US",
  "royaume-uni": "GB",
  "royaume uni": "GB",
  uk: "GB",
  "united kingdom": "GB",
  angleterre: "GB",
  england: "GB",
  ecosse: "GB",
  scotland: "GB",
  italie: "IT",
  italy: "IT",
  espagne: "ES",
  spain: "ES",
  grece: "GR",
  greece: "GR",
  portugal: "PT",
  allemagne: "DE",
  germany: "DE",
  suisse: "CH",
  switzerland: "CH",
  belgique: "BE",
  belgium: "BE",
  "pays-bas": "NL",
  "pays bas": "NL",
  netherlands: "NL",
  autriche: "AT",
  austria: "AT",
  maroc: "MA",
  morocco: "MA",
  tunisie: "TN",
  tunisia: "TN",
  egypte: "EG",
  egypt: "EG",
  "emirats arabes unis": "AE",
  "united arab emirates": "AE",
  uae: "AE",
  dubai: "AE",
  qatar: "QA",
  "arabie saoudite": "SA",
  "saudi arabia": "SA",
  oman: "OM",
  jordanie: "JO",
  jordan: "JO",
  israel: "IL",
  thailande: "TH",
  thailand: "TH",
  japon: "JP",
  japan: "JP",
  maldives: "MV",
  singapour: "SG",
  singapore: "SG",
  indonesie: "ID",
  indonesia: "ID",
  bali: "ID",
  mexique: "MX",
  mexico: "MX",
  bresil: "BR",
  brazil: "BR",
  "afrique du sud": "ZA",
  "south africa": "ZA",
  turquie: "TR",
  turkey: "TR",
  turkiye: "TR",
  croatie: "HR",
  croatia: "HR",
  islande: "IS",
  iceland: "IS",
  norvege: "NO",
  norway: "NO",
  suede: "SE",
  sweden: "SE",
  danemark: "DK",
  denmark: "DK",
  irlande: "IE",
  ireland: "IE",
  canada: "CA",
  australie: "AU",
  australia: "AU",
  "nouvelle-zelande": "NZ",
  "new zealand": "NZ",
  chine: "CN",
  china: "CN",
  inde: "IN",
  india: "IN",
  vietnam: "VN",
  cambodge: "KH",
  cambodia: "KH",
  "sri lanka": "LK",
  seychelles: "SC",
  maurice: "MU",
  mauritius: "MU",
  monaco: "MC",
  luxembourg: "LU",
  malaisie: "MY",
  malaysia: "MY",
  philippines: "PH",
  "hong kong": "HK",
  "coree du sud": "KR",
  "south korea": "KR",
  fidji: "FJ",
  fiji: "FJ",
  "polynesie francaise": "PF",
  "nouvelle-caledonie": "NC",
};

export type ArrivalPlan =
  | { action: "wait" }
  | { action: "task"; note: string; reason: string }
  | { action: "request"; relance: boolean }
  | { action: "pay" }
  | { action: "close" };

export type ArrivalTick = {
  status: HotelArrivalStatus;
  channel: HotelArrivalChannel;
  parisToday: string;
  nowMs: number;
  checkIn: string;
  checkOut: string;
  holidays: string[];
  emails: string[];
  amountCents: number | null;
  passportCount: number;
  travelerCount: number;
  requestedAtMs: number | null;
  relanceCount: number;
  lastRelanceAtMs: number | null;
  paymentUrl: string | null;
  bookingStatus: string;
  /** Absent : le séjour est encore ouvert. Passé : le cron n’enchaîne plus. */
  bookingEndDate?: string | null;
  cardId: string | null;
  cardClosed: boolean;
  blockedReason: string | null;
  /** L’agence a mis la ligne en pause : ni lien, ni paiement. */
  paused?: boolean;
  /** Séjour réservé par le client dans l’application. */
  autonomous?: boolean;
  /** Interrupteur demande de lien. Éteint : le mail hôtel reste en pause. */
  autoPayRequest?: boolean;
  /** Demande immédiate : la fenêtre de deux jours ouvrés ne retient plus l’envoi. */
  forceRequest?: boolean;
};

export function parisIsoDate(now: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function isoDate(value: string | null | undefined) {
  return (value || "").match(/^(\d{4}-\d{2}-\d{2})/)?.[1] || "";
}

function weekday(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isBusinessDay(iso: string, holidays: ReadonlySet<string>) {
  const day = weekday(iso);
  if (day === 0 || day === 6) return false;
  return !holidays.has(iso);
}

/** Le jour ouvré qui tombe `count` jours ouvrés avant le check-in. */
export function businessDaysBefore(checkIn: string, count: number, holidays: ReadonlySet<string>) {
  let cursor = addIsoDays(checkIn, -1);
  let left = count;
  for (let guard = 0; left > 0 && guard < 400; guard += 1) {
    if (isBusinessDay(cursor, holidays)) left -= 1;
    if (left === 0) return cursor;
    cursor = addIsoDays(cursor, -1);
  }
  return cursor;
}

export function nextBusinessDay(iso: string, holidays: ReadonlySet<string>) {
  let cursor = addIsoDays(iso, 1);
  for (let guard = 0; guard < 40 && !isBusinessDay(cursor, holidays); guard += 1) {
    cursor = addIsoDays(cursor, 1);
  }
  return cursor;
}

export function cardCloseDate(checkOut: string) {
  return addIsoDays(checkOut, 3);
}

/** Même fenêtre qu’une carte de dossier sans date de fin. */
export const HOTEL_CARD_OPEN_DAYS = 90;

/** Pliant n’accepte que l’euro. Marge de change au-dessus du cours. */
export const PLIANT_FX_BUFFER = 1.05;

export const PAST_STAY_LOG = "séjour passé";

export const PLIANT_STOP_PREFIX = "Pliant refus : ";

export type HotelCardWindow =
  | { ok: false; reason: typeof PAST_STAY_LOG }
  | { ok: true; validFrom: string; validTo: string };

/**
 * Aujourd’hui jusqu’à trois jours après le départ.
 * Un départ déjà passé n’ouvre pas de carte.
 * Sans départ, la fin n’est pas l’arrivée : au moins aujourd’hui plus la fenêtre.
 * Pliant exige validFrom strictement avant validTo.
 */
export function hotelCardWindow(today: string, departure: string | null | undefined): HotelCardWindow {
  const from = isoDate(today) || today;
  const end = isoDate(departure);
  if (end && from && end < from) return { ok: false, reason: PAST_STAY_LOG };
  const close = end ? cardCloseDate(end) : addIsoDays(from, HOTEL_CARD_OPEN_DAYS);
  const validTo = close > from ? close : addIsoDays(from, HOTEL_CARD_OPEN_DAYS);
  return { ok: true, validFrom: from, validTo };
}

/** Plafond en centimes d’euro. Hors euro : cours (unités pour 1 €), 5 %, centime supérieur. */
export function pliantEurLimitCents(foreignCents: number, currency: string, unitsPerEur: number | null | undefined) {
  if (!(foreignCents > 0) || !Number.isFinite(foreignCents)) return null;
  const code = (currency || "EUR").trim().toUpperCase();
  if (code === "EUR") return Math.ceil(foreignCents);
  if (unitsPerEur == null || !(unitsPerEur > 0) || !Number.isFinite(unitsPerEur)) return null;
  return Math.ceil((foreignCents * PLIANT_FX_BUFFER) / unitsPerEur);
}

export function hotelCardOriginNote(cents: number, currency: string) {
  const code = (currency || "").trim().toUpperCase();
  if (!code || code === "EUR") return "";
  return `Origine ${formatArrivalAmount(cents, code)}`;
}

export function pliantStopNote(message: string, cents: number, currency: string) {
  const safe = message.replace(/\s+/g, " ").trim().slice(0, 120);
  const code = (currency || "EUR").trim().toUpperCase();
  return `${PLIANT_STOP_PREFIX}${safe} · ${Math.round(cents)} ${code}`;
}

export function pliantStopCovers(note: string | null | undefined, cents: number, currency: string) {
  if (!note?.startsWith(PLIANT_STOP_PREFIX)) return false;
  const code = (currency || "EUR").trim().toUpperCase();
  return note.endsWith(` · ${Math.round(cents)} ${code}`);
}

/** Un refus de contenu (devise, dates, 400) ne changera pas au prochain cron. */
export function pliantRefusalIsFinal(message: string) {
  const text = message.toLowerCase();
  if (/n'accepte que l'euro|fin de validité|cours indisponible/.test(text)) return true;
  if (/pliant a refusé la carte\s*:/.test(text)) return true;
  const status = Number(text.match(/pliant a refusé la carte\s*\((\d+)\)/)?.[1]);
  if (status === 400 || status === 404 || status === 409 || status === 422) return true;
  if (/organisation configurée est introuvable|porteur configuré est introuvable|configuration de carte est introuvable/.test(text)) {
    return true;
  }
  return false;
}

export function hotelCardNeedsAlert(row: {
  task_open?: boolean | null;
  blocked_reason?: string | null;
  task_note?: string | null;
}) {
  return row.task_open === true && row.blocked_reason === "pliant" && (row.task_note || "").startsWith(PLIANT_STOP_PREFIX);
}

export function foldCountry(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function countryIso(country: string) {
  const folded = foldCountry(country);
  if (!folded) return null;
  if (/^[a-z]{2}$/.test(folded)) return folded.toUpperCase();
  return COUNTRY_ISO[folded] || null;
}

export function hotelLanguage(country: string): "fr" | "en" {
  const folded = foldCountry(country);
  if (FRENCH_COUNTRIES.has(folded)) return "fr";
  const iso = countryIso(country);
  if (iso === "FR" || iso === "RE" || iso === "GP" || iso === "MQ" || iso === "GF" || iso === "YT" || iso === "PF" || iso === "NC") {
    return "fr";
  }
  return "en";
}

export function nagerHolidayUrl(year: number, iso: string) {
  return `https://date.nager.at/api/v3/PublicHolidays/${year}/${iso}`;
}

export function holidayDatesFromNager(json: unknown) {
  if (!Array.isArray(json)) return [];
  const dates: string[] = [];
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const date = (row as { date?: unknown }).date;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) dates.push(date);
  }
  return dates;
}

export function hotelChannel(input: {
  sourceFamily?: string | null;
  supplier?: string | null;
  leHotelId?: number | null;
}): HotelArrivalChannel {
  const family = (input.sourceFamily || "").toLowerCase();
  const supplier = (input.supplier || "").toLowerCase();
  if (family.includes("expedia") || supplier.includes("expedia") || /\btaap\b/.test(supplier)) return "expedia";
  if (family.includes("little") || input.leHotelId) return "little_emperors";
  return "direct";
}

export function parseMoneyToCents(value: string | number | null | undefined) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value * 100);
  }
  if (!value) return null;
  let normal = value.replace(/\s/g, "").replace(/[^\d,.-]/g, "");
  if (!normal) return null;
  const lastComma = normal.lastIndexOf(",");
  const lastDot = normal.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    normal = lastComma > lastDot ? normal.replace(/\./g, "").replace(",", ".") : normal.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const frac = normal.slice(lastComma + 1);
    normal = frac.length > 0 && frac.length <= 2 ? normal.replace(",", ".") : normal.replace(/,/g, "");
  }
  const amount = Number(normal);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100);
}

export function parseEurosToCents(value: string) {
  return parseMoneyToCents(value);
}

/** « 2400,00 EUR » : code ISO, sans séparateur de milliers — lisible par un hôtel étranger. */
export function formatArrivalAmount(cents: number, currency: string) {
  const major = centsToAmount(cents).toFixed(2).replace(".", ",");
  return `${major} ${currency || "EUR"}`;
}

export function leStayAmount(
  item: { checkIn: string; hotelName: string; confirmationRef?: string | null },
  rows: {
    checkIn: string | null;
    hotelName: string | null;
    total: string | null;
    currency: string | null;
    confirmation?: string | null;
  }[]
) {
  const usable = rows
    .map((row) => {
      const cents = parseMoneyToCents(row.total);
      if (cents == null) return null;
      return {
        cents,
        currency: (row.currency || "EUR").toUpperCase(),
        checkIn: isoDate(row.checkIn),
        name: foldCountry(row.hotelName || ""),
        confirmation: row.confirmation || "",
      };
    })
    .filter((row): row is { cents: number; currency: string; checkIn: string; name: string; confirmation: string } => Boolean(row));
  if (!usable.length) return null;
  const ref = (item.confirmationRef || "").trim();
  if (ref) {
    const hits = usable.filter((row) => sharesConfirmation(ref, row.confirmation));
    if (hits.length === 1) return { cents: hits[0].cents, currency: hits[0].currency };
    if (hits.length > 1 && hits.every((row) => row.cents === hits[0].cents && row.currency === hits[0].currency)) {
      return { cents: hits[0].cents, currency: hits[0].currency };
    }
  }
  if (usable.length === 1 && !ref) return { cents: usable[0].cents, currency: usable[0].currency };
  const hotel = foldCountry(item.hotelName);
  const matched = usable.filter(
    (row) => (item.checkIn && row.checkIn === item.checkIn) || (hotel && row.name === hotel)
  );
  if (matched.length === 1) return { cents: matched[0].cents, currency: matched[0].currency };
  return null;
}

function sharesConfirmation(needle: string, hay: string | null | undefined) {
  const want = new Set(referenceTokens(needle).map((token) => token.toUpperCase()));
  if (!want.size) return false;
  return referenceTokens(hay || "").some((token) => want.has(token.toUpperCase()));
}

/**
 * Montant imprimé de la confirmation, jamais le prix de vente.
 * Little Emperors, puis le montant du document, puis le net déjà saisi.
 */
export function printedStayAmount(input: {
  le: { cents: number; currency: string } | null;
  document: { cents: number | null; currency: string | null };
  netCents: number | null;
  currency: string | null;
}): { cents: number; currency: string } | null {
  if (input.le && input.le.cents > 0) return { cents: input.le.cents, currency: input.le.currency || "EUR" };
  if (input.document.cents != null && input.document.cents > 0) {
    return { cents: input.document.cents, currency: input.document.currency || input.currency || "EUR" };
  }
  if (input.netCents != null && input.netCents > 0) {
    return { cents: input.netCents, currency: input.currency || "EUR" };
  }
  return null;
}

export function quotedAmount(input: {
  channel: HotelArrivalChannel;
  leCents: number | null;
  leCurrency: string | null;
  netCents: number | null;
  bookingCurrency: string | null;
}) {
  if (input.channel === "expedia") return { cents: CHECKIN_CARD_CENTS, currency: CHECKIN_CARD_CURRENCY };
  if (input.channel === "little_emperors") {
    return { cents: input.leCents, currency: input.leCurrency || input.bookingCurrency || "EUR" };
  }
  return { cents: input.netCents, currency: input.bookingCurrency || "EUR" };
}

/** Marge au-dessus du prix connu de l'hôtel. Le plafond carte n'invente pas ce prix. */
export const STAY_MARGIN = 1.3;

export type StayProvision = {
  baseCents: number;
  marginCents: number;
  ceilingCents: number;
  currency: string;
};

export function majorToCents(amount: number | null | undefined) {
  return parseMoneyToCents(amount);
}

/** Entier signé Postgres. Au-delà, l’écriture de la ligne d’arrivée est refusée. */
export const INT4_MAX = 2_147_483_647;

export function fitsInt4(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= INT4_MAX;
}

const ARRIVAL_CENT_KEYS = ["net_cents", "amount_cents", "card_limit_cents"] as const;

/** Retire un montant qui ne tient pas dans integer. Le reste du suivi part quand même. */
export function omitOverflowingArrivalCents<T extends Record<string, unknown>>(patch: T): T {
  const next = { ...patch };
  for (const key of ARRIVAL_CENT_KEYS) {
    if (key in next && !fitsInt4(next[key]) && next[key] != null) delete next[key];
  }
  return next;
}

export function provisionCeilingCents(baseCents: number) {
  if (!(baseCents > 0) || !Number.isFinite(baseCents)) return null;
  return Math.ceil((baseCents * 13) / 10);
}

function moneyCurrency(value: string | null | undefined, fallback = "EUR") {
  const code = (value || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) return code;
  const safe = (fallback || "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(safe) ? safe : "EUR";
}

export function documentMoney(details: Record<string, unknown> | null | undefined) {
  const raw = details?.document_amount;
  const cents =
    typeof raw === "number" || typeof raw === "string" ? parseMoneyToCents(raw) : null;
  const currencyRaw = details?.document_currency;
  const currency = typeof currencyRaw === "string" ? moneyCurrency(currencyRaw, "") : "";
  return { cents, currency: currency || null };
}

export function itemStayChannel(item: {
  supplier?: string | null;
  details?: Record<string, unknown> | null;
}): HotelArrivalChannel {
  const details = item.details || {};
  const explicit = details.arrival_channel;
  if (explicit === "direct" || explicit === "little_emperors" || explicit === "expedia") return explicit;
  const family = typeof details.source_family === "string" ? details.source_family : "";
  let leHotelId: number | null = null;
  for (const key of ["le_hotel_id", "little_emperors_hotel_id", "hotel_id"]) {
    const value = details[key];
    if (typeof value === "number" && Number.isInteger(value) && value > 0) leHotelId = value;
    else if (typeof value === "string" && /^\d+$/.test(value)) leHotelId = Number(value);
    if (leHotelId) break;
  }
  return hotelChannel({ sourceFamily: family, supplier: item.supplier, leHotelId });
}

/** Prix connu, dans cet ordre : Little Emperors, montant du document, prix de la carte, net déjà saisi. */
export function stayProvision(input: {
  channel: HotelArrivalChannel;
  itemCents: number | null;
  documentCents: number | null;
  documentCurrency: string | null;
  leCents: number | null;
  leCurrency: string | null;
  netCents: number | null;
  savedBaseCents: number | null;
  bookingCurrency: string | null;
}): StayProvision | null {
  const bookingCurrency = moneyCurrency(input.bookingCurrency);
  let base: { cents: number; currency: string } | null = null;
  if (input.channel === "little_emperors" && input.leCents != null && input.leCents > 0) {
    base = { cents: input.leCents, currency: moneyCurrency(input.leCurrency, bookingCurrency) };
  }
  if (!base && input.documentCents != null && input.documentCents > 0) {
    base = { cents: input.documentCents, currency: moneyCurrency(input.documentCurrency, bookingCurrency) };
  }
  if (!base && input.itemCents != null && input.itemCents > 0) {
    base = { cents: input.itemCents, currency: bookingCurrency };
  }
  if (!base && input.netCents != null && input.netCents > 0) {
    base = { cents: input.netCents, currency: bookingCurrency };
  }
  if (!base && input.savedBaseCents != null && input.savedBaseCents > 0) {
    base = { cents: input.savedBaseCents, currency: bookingCurrency };
  }
  if (!base) return null;
  const ceilingCents = provisionCeilingCents(base.cents);
  if (ceilingCents == null) return null;
  return {
    baseCents: base.cents,
    marginCents: ceilingCents - base.cents,
    ceilingCents,
    currency: base.currency,
  };
}

/** Paiement automatique : le plafond est le montant du séjour, en euros seulement. */
export function exactStayCeiling(provision: StayProvision): StayProvision {
  if (provision.currency !== "EUR") return provision;
  return { ...provision, ceilingCents: provision.baseCents, marginCents: 0 };
}

/**
 * Séjour autonome : l’euro déjà stocké (séjour direct, sinon prix de la carte).
 * Le montant API en devise locale n’est pas la base de la carte.
 */
export function autonomousEurBase(input: {
  cardCents: number | null;
  bookingCurrency: string | null;
  directCents: number | null;
  directCurrency?: string | null;
}): number | null {
  const directCode = (input.directCurrency || "").trim().toUpperCase();
  if (input.directCents != null && input.directCents > 0 && (directCode === "EUR" || directCode === "")) {
    return Math.round(input.directCents);
  }
  const booking = (input.bookingCurrency || "EUR").trim().toUpperCase();
  if (input.cardCents != null && input.cardCents > 0 && booking === "EUR") return Math.round(input.cardCents);
  return null;
}

/** Carte en euros, au montant exact, sans la marge de 30 %. */
export function exactEurStayProvision(eurCents: number): StayProvision {
  const cents = Math.round(eurCents);
  return { baseCents: cents, marginCents: 0, ceilingCents: cents, currency: "EUR" };
}

/** Unités de devise locale pour 1 euro, d’après le montant Little Emperors et l’euro stocké. */
export function leReservationUnitsPerEur(localCents: number, eurCents: number): number | null {
  if (!(localCents > 0) || !(eurCents > 0) || !Number.isFinite(localCents) || !Number.isFinite(eurCents)) return null;
  const rate = localCents / eurCents;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Écart accepté entre le lien converti et le séjour en euros. */
export const CHARGE_FX_TOLERANCE = 0.03;

export function convertedChargeCents(pageCents: number, unitsPerEur: number): number | null {
  if (!(pageCents > 0) || !(unitsPerEur > 0) || !Number.isFinite(pageCents) || !Number.isFinite(unitsPerEur)) return null;
  return Math.round(pageCents / unitsPerEur);
}

export function shownStayProvision(
  item: { amount: number | null; supplier?: string | null; details?: Record<string, unknown> | null },
  arrival: {
    channel?: HotelArrivalChannel;
    amount_cents: number | null;
    net_cents: number | null;
    currency?: string | null;
  } | null,
  bookingCurrency: string | null
) {
  const channel = arrival?.channel || itemStayChannel(item);
  const document = documentMoney(item.details);
  const fromItem = stayProvision({
    channel,
    itemCents: majorToCents(item.amount),
    documentCents: document.cents,
    documentCurrency: document.currency,
    leCents: null,
    leCurrency: null,
    netCents: arrival?.net_cents ?? null,
    savedBaseCents: null,
    bookingCurrency,
  });
  if (channel === "little_emperors" && arrival?.amount_cents != null && arrival.amount_cents > 0) {
    return stayProvision({
      channel,
      itemCents: null,
      documentCents: null,
      documentCurrency: null,
      leCents: arrival.amount_cents,
      leCurrency: arrival.currency || bookingCurrency,
      netCents: null,
      savedBaseCents: null,
      bookingCurrency,
    });
  }
  return fromItem;
}

const SECRET_KEY = /pan|cvc|cvv|cryptogramme|card_number/i;

export function arrivalRowHasNoCardSecrets(row: Record<string, unknown>) {
  return !Object.keys(row).some((key) => SECRET_KEY.test(key));
}

export function cardLast4(pan: string) {
  const digits = pan.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "";
}

/** Début masqué. Seuls les 4 derniers chiffres restent lisibles. */
export function maskedCardNumber(last4: string | null | undefined) {
  const tail = (last4 || "").replace(/\D/g, "").slice(-4);
  return `•••• •••• •••• ${tail.length === 4 ? tail : "••••"}`;
}

export function groupedPan(pan: string) {
  return pan.replace(/\D/g, "").replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export type StayCardFace = {
  itemId: string;
  hotel: string;
  holder: string;
  last4: string | null;
  closed: boolean;
};

/** Le client ouvre sa carte depuis son séjour. L’agence garde le code. */
export function stayRevealNeedsAgencyCode(audience: "staff" | "client") {
  return audience === "staff";
}

export function stayCardFace(input: StayCardFace): StayCardFace {
  return {
    itemId: input.itemId,
    hotel: input.hotel,
    holder: input.holder,
    last4: input.last4 && /^\d{4}$/.test(input.last4) ? input.last4 : null,
    closed: input.closed,
  };
}

/** Une seule carte pour le voyage. Le nom d’hôtel reste s’il n’y en a qu’un. */
export function tripStayCard(faces: StayCardFace[]): StayCardFace | null {
  const usable = faces.filter((face) => face.itemId);
  if (!usable.length) return null;
  const open = usable.filter((face) => !face.closed);
  const chosen = open[0] || usable[0];
  const names = [...new Set(usable.map((face) => face.hotel.trim()).filter(Boolean))];
  return stayCardFace({
    ...chosen,
    hotel: names.length === 1 ? names[0] : "",
  });
}

export function cardSecretsFromPayload(json: unknown) {
  if (!json || typeof json !== "object") return null;
  const row = json as Record<string, unknown>;
  const pan = digits(row.pan);
  const cvc = digits(row.cvv ?? row.cvc);
  const month = Number(row.expiryMonth);
  const year = Number(row.expiryYear);
  if (pan.length < 12 || cvc.length < 3 || !(month >= 1 && month <= 12) || !(year >= 2000)) return null;
  return { pan, expiry: `${String(month).padStart(2, "0")}/${String(year).slice(-2)}`, cvc };
}

function digits(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).replace(/\D/g, "") : "";
}

export function emailAddress(value: string) {
  const wrapped = value.match(/<([^>]+)>/);
  return (wrapped?.[1] || value).trim().toLowerCase();
}

const SKIP_URL =
  /little-?emperors|expedia|travelba|facebook\.com|instagram\.com|mailto:|unsubscribe|\.(png|jpe?g|gif|webp|svg|css|js)(\?|$)/i;

export function paymentUrlFromText(text: string) {
  const found = text.match(/https:\/\/[^\s<>"')\]]+/gi) || [];
  const clean = found
    .map((url) => url.replace(/[.,;]+$/, ""))
    .filter((url) => url.length < 2000 && !SKIP_URL.test(url));
  const opened = clean.map((url) => unwrapTrackingUrl(url));
  const cmi = opened.find((url) => isCmiPaymentHost(url));
  return cmi || opened.find((url) => isPaymentUrl(url)) || clean.find((url) => isPaymentUrl(url)) || clean[0] || null;
}

export function replyPaymentUrl(input: {
  from: string;
  receivedAtMs: number;
  requestedAtMs: number;
  hotelEmails: string[];
  body: string;
  subject: string;
}) {
  if (!(input.receivedAtMs >= input.requestedAtMs)) return null;
  const from = emailAddress(input.from);
  const known = new Set(input.hotelEmails.map(emailAddress).filter(Boolean));
  if (!from || !known.has(from)) return null;
  return paymentUrlFromText(`${input.subject}\n${input.body}`);
}

/** Nom imprimé sur la chambre, sinon le voyageur du dossier. */
export function roomGuestName(input: {
  guests?: string | null;
  travelers: { first_name: string | null; last_name: string | null; is_account_holder: boolean }[];
  holder?: { first_name: string; last_name: string } | null;
}) {
  const printed = String(input.guests || "")
    .split(/[,;/]/)
    .map((part) => part.trim())
    .find(Boolean);
  if (printed) return printed;
  const guest = principalGuest(input);
  return [guest.firstName, guest.lastName].filter(Boolean).join(" ");
}

/** Reçu d’hôtel dans un mail (pièce à déposer, masquée). */
export function isHotelReceiptMail(subject: string, body: string) {
  return /\b(reçu|recu|receipt|invoice|facture)\b/i.test(`${subject}\n${body}`);
}

export function principalGuest(input: {
  travelers: { first_name: string | null; last_name: string | null; is_account_holder: boolean }[];
  holder?: { first_name: string; last_name: string } | null;
}) {
  const named = input.travelers.filter((row) => (row.first_name || "").trim() || (row.last_name || "").trim());
  const lead = named.find((row) => row.is_account_holder) || named[0];
  const firstName = (lead?.first_name || input.holder?.first_name || "").trim();
  const lastName = (lead?.last_name || input.holder?.last_name || "").trim();
  return { firstName, lastName };
}

export function formatStayDate(iso: string, lang: "fr" | "en") {
  if (!iso) return "";
  const [year, month, day] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export type ArrivalMail = {
  subject: string;
  text: string;
};

/** Une personne quand on la connaît. Sinon l'équipe. Jamais de civilité devinée. */
export function hotelSalutation(lang: "fr" | "en", name?: string) {
  const who = (name || "").trim();
  if (who) return lang === "fr" ? `Bonjour ${who},` : `Dear ${who},`;
  return lang === "fr" ? "Chère équipe," : "Dear team,";
}

/** Entrée et sortie : l'invité d'abord, une relance en une phrase, le prénom de l'agent. */
export function hotelMailFrame(lang: "fr" | "en", relance?: boolean, addressee?: string, signatory?: string) {
  const hello = hotelSalutation(lang, addressee);
  const name = (signatory || "").trim();
  const close = [
    lang === "fr" ? "Avec nos remerciements," : "With our thanks,",
    "",
    ...(name ? [name] : []),
    "Travel Business Agency",
  ];
  if (lang === "fr") {
    return {
      open: relance ? [hello, "", "Nous nous permettons de revenir vers vous, n'ayant pas encore eu le plaisir de votre retour."] : [hello],
      close,
    };
  }
  return {
    open: relance ? [hello, "", "We are writing again, as we have not yet had the pleasure of your reply."] : [hello],
    close,
  };
}

/** Objet : le voyageur, la demande, la maison, la date, la confirmation. */
export function hotelLetterSubject(input: {
  lang: "fr" | "en";
  label: string;
  guest?: string;
  hotel: string;
  when?: string;
  ref?: string;
  relance?: boolean;
}) {
  const guest = showGuestName(input.guest);
  const ref = (input.ref || "").trim();
  const token = !ref || ref === "—" ? "" : ref;
  const core = [guest, input.label, input.hotel, (input.when || "").trim(), token].filter(Boolean).join(" — ");
  if (!input.relance) return core;
  return `${input.lang === "fr" ? "Relance" : "Follow-up"} — ${core}`;
}

export function welcomeRequest(lang: "fr" | "en") {
  return lang === "fr"
    ? "Si la maison pouvait préparer la chambre, avec un mot de bienvenue, ce serait une attention dont nous vous serions très reconnaissants. Un surclassement, si cela vous était possible à l'arrivée, toucherait beaucoup notre client."
    : "If the house could have the room prepared, with a welcome note, we would be most grateful for the attention. An upgrade, should it be possible on arrival, would mean a great deal to our client.";
}

export const GROSS_PAYMENT_LINK_PS =
  "PS: We are a myLER, the booking was made through Little Emperors platform (in copy), please send us the gross payment link for this booking";

const LE_ROOM_REFERENCE = /^\d{4,}SH\d+$/i;

function referenceTokens(value: string) {
  return value.split(/[;,\s/|]+/).map((token) => token.trim()).filter(Boolean);
}

/** Numéro de chambre Little Emperors (`64570SH046795`), pas l’identifiant catalogue de l’hôtel. */
export function littleEmperorsReferencePresent(item: {
  confirmation_ref?: string | null;
  details?: Record<string, unknown> | null;
}) {
  const details = item.details || {};
  const chunks: string[] = [item.confirmation_ref || ""];
  for (const key of ["le_reference", "little_emperors_ref", "le_confirmation"]) {
    const value = details[key];
    if (typeof value === "string") chunks.push(value);
  }
  if (Array.isArray(details.confirmations)) {
    for (const value of details.confirmations) if (typeof value === "string") chunks.push(value);
  }
  if (Array.isArray(details.rooms)) {
    for (const room of details.rooms) {
      if (!room || typeof room !== "object") continue;
      const ref = (room as { confirmation_ref?: unknown }).confirmation_ref;
      if (typeof ref === "string") chunks.push(ref);
    }
  }
  return chunks.some((value) => referenceTokens(value).some((token) => LE_ROOM_REFERENCE.test(token)));
}

/**
 * Réservation passée par Little Emperors.
 * L’identifiant catalogue (`le_hotel_id`) ne suffit pas : un séjour SynXis du même hôtel reste direct.
 */
export function bookedViaLittleEmperors(
  item: {
    supplier?: string | null;
    confirmation_ref?: string | null;
    details?: Record<string, unknown> | null;
  },
  leConfirmations?: readonly (string | null | undefined)[]
) {
  if (littleEmperorsReferencePresent(item)) return true;
  if (linkedLittleEmperorsConfirmation(item, leConfirmations)) return true;
  const explicit = item.details?.arrival_channel;
  if (explicit === "direct" || explicit === "expedia") return false;
  const family = String(item.details?.source_family || "").toLowerCase();
  if (family.includes("little")) return true;
  return String(item.supplier || "").toLowerCase().includes("little emperor");
}

function linkedLittleEmperorsConfirmation(
  item: { confirmation_ref?: string | null; details?: Record<string, unknown> | null },
  leConfirmations?: readonly (string | null | undefined)[]
) {
  const list = (leConfirmations || []).filter((value): value is string => Boolean(value && value.trim()));
  if (!list.length) return false;
  const needles = [item.confirmation_ref || ""];
  const rooms = item.details?.rooms;
  if (Array.isArray(rooms)) {
    for (const room of rooms) {
      if (!room || typeof room !== "object") continue;
      const ref = (room as { confirmation_ref?: unknown }).confirmation_ref;
      if (typeof ref === "string") needles.push(ref);
    }
  }
  return needles.some((needle) => list.some((confirmation) => sharesConfirmation(needle, confirmation)));
}

/** Le PS exact, une seule fois, en dernière ligne. */
export function withGrossPaymentLinkPs(text: string) {
  if (text.includes(GROSS_PAYMENT_LINK_PS)) return text.trim();
  return `${text.replace(/\s+$/, "")}\n\n${GROSS_PAYMENT_LINK_PS}`;
}

/** Retire le PS myLER. La demande de lien brut reste. */
export function stripGrossPaymentLinkPs(text: string) {
  if (!text.includes(GROSS_PAYMENT_LINK_PS)) return text.trim();
  return text.replaceAll(GROSS_PAYMENT_LINK_PS, "").replace(/\n{3,}/g, "\n\n").trim();
}

export function paymentLinkAsk(lang: "fr" | "en", amount?: string | null) {
  const shown = (amount || "").trim();
  if (lang === "fr") {
    return shown
      ? `Pourriez-vous nous adresser le lien de paiement brut pour ce montant brut de ${shown} ? Nous vous en serions très reconnaissants.`
      : "Si vous pouviez nous adresser le lien de paiement brut de cette réservation, nous vous en serions très reconnaissants.";
  }
  return shown
    ? `Could you please send us the gross payment link for this gross amount of ${shown}? We would be most grateful.`
    : "If you could send us the gross payment link for this reservation, we would be most grateful.";
}

export function paymentLinkCharge(lang: "fr" | "en", amount?: string | null) {
  const shown = (amount || "").trim();
  if (lang === "fr") {
    return shown
      ? `Lorsque cela vous conviendra, vous pourrez prélever ce montant brut de ${shown} sur la carte ouverte par le lien sécurisé ci-dessous.`
      : "Lorsque cela vous conviendra, vous pourrez prélever le montant de cette réservation sur la carte ouverte par le lien sécurisé ci-dessous.";
  }
  return shown
    ? `Whenever it suits the house, this gross amount of ${shown} may be charged to the card opened from the secure link below.`
    : "Whenever it suits the house, this reservation may be charged to the card opened from the secure link below.";
}

export function grossAmountLine(lang: "fr" | "en", amount: string) {
  return lang === "fr"
    ? `Le montant brut de la réservation, tel qu'indiqué sur la confirmation, est de ${amount}.`
    : `The gross amount of the reservation, as shown on the confirmation, is ${amount}.`;
}

function isPaymentAsk(line: string) {
  const value = line.trim();
  return (
    value.startsWith("Si vous pouviez nous adresser le lien de paiement") ||
    value.startsWith("Pourriez-vous nous adresser le lien de paiement") ||
    value.startsWith("If you could send us the payment link") ||
    value.startsWith("If you could send us the gross payment link") ||
    value.startsWith("Could you please send us the payment link") ||
    value.startsWith("Could you please send us the gross payment link")
  );
}

function isPaymentCharge(line: string) {
  const value = line.trim();
  return (
    value.startsWith("Lorsque cela vous conviendra, vous pourrez prélever") ||
    value.startsWith("Whenever it suits the house")
  );
}

function isAmountLine(line: string) {
  const value = line.trim();
  return (
    value.startsWith("Le montant du séjour est de ") ||
    value.startsWith("Le montant brut de la réservation") ||
    value.startsWith("The stay amounts to ") ||
    value.startsWith("The gross amount of the reservation")
  );
}

const PRINTED_AMOUNT = /\d[\d\s.]*,\d{2}\s+[A-Z]{3}/;

function amountInLetter(text: string) {
  const lines = text.split("\n").filter((line) => isPaymentAsk(line) || isPaymentCharge(line) || isAmountLine(line));
  for (const line of lines) {
    const match = line.match(PRINTED_AMOUNT);
    if (match) return match[0].replace(/\s+/g, " ").trim();
  }
  return null;
}

/**
 * Remplace la phrase du lien, ancienne ou nouvelle, sans en ajouter une seconde.
 * Le montant déjà écrit dans le brouillon est conservé si on n’en passe pas un autre.
 */
export function applyPaymentLinkChoice(text: string, charge: boolean, lang: "fr" | "en", amount?: string | null) {
  const known = (amount || "").trim() || amountInLetter(text);
  const next = charge ? paymentLinkCharge(lang, known) : paymentLinkAsk(lang, known);
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let replaced = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || "";
    if (isPaymentAsk(line) || isPaymentCharge(line)) {
      lines[index] = next;
      replaced = true;
      continue;
    }
    if (known && isAmountLine(line)) lines[index] = grossAmountLine(lang, known);
  }
  const body = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  if (replaced || body.includes(next)) return body;
  return `${next}\n\n${body}`;
}

/** Pose le montant de cette chambre sur la demande, et la ligne de confirmation si elle manque. */
export function ensureCardPaymentAmount(text: string, lang: "fr" | "en", amount: string) {
  const shown = amount.trim();
  if (!shown) return text;
  const charge = text.split("\n").some((line) => isPaymentCharge(line));
  const next = applyPaymentLinkChoice(text, charge, lang, shown);
  if (next.split("\n").some((line) => isAmountLine(line))) return next;
  const lines = next.split("\n");
  const at = lines.findIndex((line) => isPaymentAsk(line) || isPaymentCharge(line));
  const amountLine = grossAmountLine(lang, shown);
  if (at >= 0) lines.splice(at, 0, amountLine, "");
  else lines.push("", amountLine);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Montant brut de la chambre : la réservation Little Emperors de cette confirmation, puis le document, puis le prix de la carte. */
export function paymentGrossForCard(input: {
  checkIn: string;
  hotelName: string;
  confirmationRef?: string | null;
  amount?: number | string | null;
  details?: Record<string, unknown> | null;
  le: { checkIn: string | null; hotelName: string | null; total: string | null; currency: string | null; confirmation?: string | null }[];
  netCents?: number | null;
  currency?: string | null;
}) {
  const printed = printedStayAmount({
    le: leStayAmount(
      { checkIn: input.checkIn, hotelName: input.hotelName, confirmationRef: input.confirmationRef },
      input.le
    ),
    document: documentMoney(input.details),
    netCents: input.netCents ?? null,
    currency: input.currency ?? null,
  });
  if (printed) return printed;
  const card = parseMoneyToCents(input.amount ?? null);
  if (card == null) return null;
  return { cents: card, currency: moneyCurrency(input.currency) };
}

/** Demande de lien : montant de la chambre, et PS myLER seulement si la réservation est Little Emperors. */
export function finishPaymentLinkLetter(input: {
  body: string;
  lang: "fr" | "en";
  amount?: string | null;
  littleEmperors: boolean;
}) {
  const withAmount = input.amount?.trim() ? ensureCardPaymentAmount(input.body, input.lang, input.amount) : input.body;
  return input.littleEmperors ? withGrossPaymentLinkPs(withAmount) : stripGrossPaymentLinkPs(withAmount);
}

export function linkRequestMail(input: {
  lang: "fr" | "en";
  hotel: string;
  reference: string;
  checkIn: string;
  checkOut: string;
  amount: string | null;
  guest?: string;
  relance?: boolean;
  charge?: boolean;
  addressee?: string;
  signatory?: string;
  /** Vrai seulement si la réservation est passée par Little Emperors. */
  littleEmperors?: boolean;
}): ArrivalMail {
  const from = formatStayDate(input.checkIn, input.lang);
  const to = formatStayDate(input.checkOut, input.lang);
  const ref = input.reference || "—";
  const guest = showGuestName(input.guest);
  const frame = hotelMailFrame(input.lang, input.relance, input.addressee, input.signatory);
  const request = input.charge ? paymentLinkCharge(input.lang, input.amount) : paymentLinkAsk(input.lang, input.amount);
  const label = input.lang === "fr" ? "Lien de paiement" : "Payment link";
  const subject = hotelLetterSubject({
    lang: input.lang,
    label,
    guest,
    hotel: input.hotel,
    when: from,
    ref,
    relance: input.relance,
  });
  const who =
    input.lang === "fr"
      ? guest
        ? `${guest}, qui compte parmi nos clients VIP,`
        : "Notre invité, qui compte parmi nos clients VIP,"
      : guest
        ? `${guest}, one of our VIP clients,`
        : "Our guest, one of our VIP clients,";
  const stay =
    input.lang === "fr"
      ? `${who} séjournera à ${input.hotel}, du ${from} au ${to} (confirmation ${ref}).`
      : `${who} will be staying at ${input.hotel}, from ${from} to ${to} (confirmation ${ref}).`;
  const lines = [...frame.open, "", stay];
  if (input.amount) lines.push(grossAmountLine(input.lang, input.amount));
  lines.push("", request, "", ...frame.close);
  const body = lines.join("\n");
  return { subject, text: input.littleEmperors ? withGrossPaymentLinkPs(body) : body };
}

function showGuestName(guest: string | null | undefined) {
  const value = (guest || "").trim();
  if (!value || /^(notre client|our guest)$/i.test(value)) return "";
  return value;
}

export function vipMail(input: {
  lang: "fr" | "en";
  hotel: string;
  reference: string;
  checkIn: string;
  checkOut: string;
  card: { holder: string; pan: string; expiry: string; cvc: string } | null;
}): ArrivalMail {
  const stay = `${formatStayDate(input.checkIn, input.lang)} – ${formatStayDate(input.checkOut, input.lang)}`;
  const ref = input.reference || "—";
  const frame = hotelMailFrame(input.lang);
  if (input.lang === "fr") {
    const card = input.card
      ? [
          "",
          "Carte pour l'enregistrement :",
          `Titulaire : ${input.card.holder}`,
          `Numéro : ${input.card.pan}`,
          `Expiration : ${input.card.expiry}`,
          `Cryptogramme : ${input.card.cvc}`,
        ]
      : [];
    return {
      subject: hotelLetterSubject({ lang: "fr", label: "Accueil", hotel: input.hotel, when: formatStayDate(input.checkIn, "fr"), ref }),
      text: [
        ...frame.open,
        "",
        `Nous avons le plaisir de vous confier l'un de nos clients VIP, pour son arrivée à ${input.hotel}, du ${stay} (confirmation ${ref}).`,
        "",
        welcomeRequest("fr"),
        "",
        "Vous trouverez les documents d'identité en pièce jointe, afin que la chambre puisse être prête dès l'arrivée.",
        ...card,
        "",
        ...frame.close,
      ].join("\n"),
    };
  }
  const card = input.card
    ? [
        "",
        "Card for check-in:",
        `Cardholder: ${input.card.holder}`,
        `Number: ${input.card.pan}`,
        `Expiry: ${input.card.expiry}`,
        `Security code: ${input.card.cvc}`,
      ]
    : [];
  return {
    subject: hotelLetterSubject({ lang: "en", label: "Arrival", hotel: input.hotel, when: formatStayDate(input.checkIn, "en"), ref }),
    text: [
      ...frame.open,
      "",
      `We have the pleasure of entrusting you with one of our VIP clients, arriving at ${input.hotel}, ${stay} (confirmation ${ref}).`,
      "",
      welcomeRequest("en"),
      "",
      "You will find the identity documents attached, so the room may be ready upon arrival.",
      ...card,
      "",
      ...frame.close,
    ].join("\n"),
  };
}

export function classifyPaymentPage(input: { ok: boolean; url: string; body: string }) {
  if (!input.url.startsWith("https://") || !input.ok) return "failed" as const;
  const hay = `${input.url}\n${input.body.slice(0, 8000)}`;
  if (/3d\s*secure|three-d|acs\.|creq|pareq|verified by visa|securecode|authentication required|challenge/i.test(hay)) {
    return "needs_agent" as const;
  }
  if (/payment\s+(successful|received|confirmed)|paiement\s+(reçu|confirme|confirmé)|thank you for your payment/i.test(hay)) {
    return "paid" as const;
  }
  return "needs_agent" as const;
}

function gapNote(tick: ArrivalTick) {
  const parts: string[] = [];
  if (tick.channel !== "expedia" && tick.amountCents == null) parts.push("Montant manquant.");
  if (tick.travelerCount > 0 && tick.passportCount < tick.travelerCount) {
    parts.push("Passeport manquant pour au moins un voyageur.");
  }
  return parts.join(" ") || null;
}

/** Le cron ne contacte plus l’hôtel, sauf une réservation autonome dont l’interrupteur est ouvert. */
function pausedHotelMail(purpose: string, extra: string | null = null): ArrivalPlan {
  const note = ["Le mail automatique vers l’hôtel est en pause.", purpose, extra].filter(Boolean).join(" ");
  return { action: "task", note, reason: "manual" };
}

function autonomousLink(tick: ArrivalTick) {
  return tick.autonomous === true && tick.autoPayRequest === true && tick.channel !== "expedia";
}

function paymentAsk(tick: ArrivalTick, purpose: string, extra: string | null, relance: boolean): ArrivalPlan {
  if (autonomousLink(tick) && tick.emails.length > 0 && tick.amountCents != null) return { action: "request", relance };
  return pausedHotelMail(purpose, extra);
}

function holidaySet(tick: ArrivalTick) {
  return new Set(tick.holidays);
}

/** Pose ou retire la pause sans perdre le lien déjà demandé. */
export function pauseArrivalPatch(
  paused: boolean,
  row: { status: string; requested_at?: string | null; blocked_reason?: string | null }
) {
  if (paused) {
    return {
      chain_paused: true,
      status: "blocked",
      blocked_reason: "pause",
      task_open: true,
      task_note: "Chaîne en pause.",
    };
  }
  const status = row.requested_at ? "link_requested" : "pending";
  return {
    chain_paused: false,
    status: row.blocked_reason === "pause" || row.status === "blocked" ? status : row.status,
    blocked_reason: row.blocked_reason === "pause" ? null : row.blocked_reason ?? null,
    task_open: false,
    task_note: null,
  };
}

/** Dégeler la même carte, ou la remplacer par une carte neuve au montant exact. */
export function stayCardResumePlan(input: { cardId: string | null; nouvelleCarte: boolean; locked: boolean }) {
  if (input.nouvelleCarte && input.cardId) return { action: "replace" as const, cardId: input.cardId };
  if (input.nouvelleCarte) return { action: "issue" as const, cardId: null };
  if (input.locked && input.cardId) return { action: "thaw" as const, cardId: input.cardId };
  return { action: "keep" as const, cardId: input.cardId };
}

const FROZEN_CARD = new Set(["locked", "frozen", "blocked", "suspended"]);

/** Gel réel : Pliant dit LOCKED, la base dit locked. ACTIVE n’est pas un gel. */
export function cardIsFrozen(status: string | null | undefined) {
  return FROZEN_CARD.has((status || "").trim().toLowerCase());
}

/** L’état relu chez Pliant prime. Une lecture vide garde la base. */
export function resolvedCardStatus(local: string | null | undefined, live: string | null | undefined) {
  if (live == null || !String(live).trim()) return local ?? null;
  if (cardIsFrozen(live)) return "locked";
  if (String(live).trim().toLowerCase() === "active") return "active";
  return local ?? String(live).trim().toLowerCase();
}

/** Une carte gelée, sur le dossier ou le registre, le reste. La relecture Pliant tranche. */
export function mergeCardStatuses(
  booking: { pliant_card_id?: string | null; status?: string | null }[],
  registry: { pliant_card_id?: string | null; status?: string | null }[],
  live: { id: string; status: string | null }[] = []
) {
  const cardStatus = new Map<string, string>();
  const remember = (id: string | null | undefined, status: string | null | undefined) => {
    if (!id || !status) return;
    const frozen = cardIsFrozen(status);
    if (frozen || !cardStatus.has(id)) cardStatus.set(id, frozen ? "locked" : status);
  };
  for (const row of booking) remember(row.pliant_card_id, row.status);
  for (const row of registry) remember(row.pliant_card_id, row.status);
  for (const row of live) {
    const next = resolvedCardStatus(cardStatus.get(row.id), row.status);
    if (next) cardStatus.set(row.id, cardIsFrozen(next) ? "locked" : next);
  }
  return cardStatus;
}

export function chainLineHold(input: { chainPaused?: boolean | null; blockedReason?: string | null; cardStatus?: string | null }) {
  return {
    pause: input.chainPaused === true || input.blockedReason === "pause",
    carte_gelee: cardIsFrozen(input.cardStatus),
  };
}

/** Les lignes sans demande partent avant le reste : un passage long ne les oublie pas. */
export function arrivalWorkRank(row: {
  status: string;
  requested_at?: string | null;
  chain_paused?: boolean | null;
  blocked_reason?: string | null;
}) {
  if (row.chain_paused || row.blocked_reason === "pause") return 3;
  if (!row.requested_at && (row.status === "pending" || row.status === "blocked")) return 0;
  if (row.status === "link_received" || row.status === "paying") return 1;
  return 2;
}

/** Pourquoi le cron n’envoie pas encore. La date cite le jour d’ouverture. */
export function arrivalWaitMotif(tick: ArrivalTick) {
  if (tick.paused || tick.blockedReason === "pause") return "La chaîne est en pause. Aucun lien n’est demandé.";
  if (tick.status === "closed") return "La ligne est clôturée.";
  if (tick.bookingStatus !== "confirmed") return "Le dossier n’est pas confirmé.";
  if (tick.bookingEndDate && !stayDatesOpen(tick.bookingEndDate, tick.parisToday)) return "Le séjour est terminé.";
  if (tick.status === "vip_sent") return "Le mail VIP est déjà parti.";
  if (tick.status === "link_requested") return "La demande est déjà partie. La relance attend son délai.";
  if (!tick.checkIn) return "Date d’arrivée manquante.";
  const due = businessDaysBefore(tick.checkIn, 2, new Set(tick.holidays));
  if (!tick.forceRequest && tick.parisToday < due) {
    return `La fenêtre s’ouvre le ${due}. La demande part deux jours ouvrés avant l’arrivée.`;
  }
  if (tick.status === "blocked" && tick.blockedReason && tick.blockedReason !== "pliant") return "La ligne est bloquée.";
  return "Rien à envoyer pour l’instant.";
}

/**
 * envoi n’est vrai que si un courrier est parti.
 * envoi_programme est l’aperçu. demande_envoyee est l’état de la ligne.
 */
export function chainActionReport(input: {
  confirmer: boolean;
  sent: boolean;
  programmed: boolean;
  demandeEnvoyee: boolean;
  motif: string | null;
}) {
  const sent = input.confirmer && input.sent === true;
  return {
    apercu: !input.confirmer,
    envoi: sent,
    envoi_programme: input.confirmer ? false : input.programmed === true,
    demande_envoyee: input.demandeEnvoyee === true,
    motif: sent ? null : input.motif,
  };
}

/** Aperçu de maintenant : mêmes gardes d’envoi que le cron, sans la fenêtre de date. */
export function previewLinkDispatch(input: {
  maintenant: boolean;
  pause: boolean;
  deja: boolean;
  live: boolean;
  testInbox: boolean;
}) {
  if (input.pause) {
    return { envoi_programme: false, motif: "La ligne passe en pause. Aucun lien n’est demandé." };
  }
  if (!input.maintenant) {
    return {
      envoi_programme: false,
      motif: "La reprise suit la fenêtre du cron : deux jours ouvrés avant l’arrivée. Rien ne part dans cet appel.",
    };
  }
  if (input.deja) return { envoi_programme: false, motif: "La demande est déjà partie." };
  if (!input.live && !input.testInbox) {
    return { envoi_programme: false, motif: "HOTEL_DIRECT_TEST_TO manque : rien n’est envoyé à l’hôtel." };
  }
  return {
    envoi_programme: true,
    motif: input.live
      ? "La confirmation envoie la demande à l’hôtel tout de suite, même si la fenêtre de deux jours ouvrés n’est pas ouverte."
      : "La confirmation envoie la demande vers la boîte d’essai tout de suite, même si la fenêtre de deux jours ouvrés n’est pas ouverte.",
  };
}

export function chargeJobPaused(arrivalId: string | null | undefined, pausedIds: ReadonlySet<string>) {
  return Boolean(arrivalId && pausedIds.has(arrivalId));
}

export function planHotelArrival(tick: ArrivalTick): ArrivalPlan {
  if (tick.paused || tick.blockedReason === "pause") return { action: "wait" };
  const holidays = holidaySet(tick);
  const closeOn = tick.checkOut ? cardCloseDate(tick.checkOut) : "";
  const stayOver = Boolean(closeOn && tick.parisToday >= closeOn);
  if (tick.cardId && !tick.cardClosed && (stayOver || tick.bookingStatus === "cancelled")) return { action: "close" };
  if (tick.status === "closed") return { action: "wait" };
  if (tick.bookingStatus !== "confirmed") return { action: "wait" };
  if (tick.bookingEndDate && !stayDatesOpen(tick.bookingEndDate, tick.parisToday)) return { action: "wait" };
  if (tick.status === "vip_sent") return { action: "wait" };
  if (tick.status === "blocked" && tick.blockedReason === "no_email" && tick.emails.length > 0) {
    return planHotelArrival({ ...tick, status: "pending", blockedReason: null });
  }
  if (tick.status === "blocked" && tick.blockedReason === "amount" && tick.amountCents != null && tick.paymentUrl) {
    return { action: "pay" };
  }
  if (tick.status === "blocked" && tick.blockedReason === "limit" && tick.cardId) {
    return pausedHotelMail("Transmettre le traitement VIP autrement.", gapNote(tick));
  }
  // Un refus Pliant n’empêche pas la demande de lien. La carte se réémet avant le paiement.
  if (tick.status === "blocked" && tick.blockedReason !== "pliant") return { action: "wait" };
  if (tick.status === "paid") return pausedHotelMail("Transmettre le traitement VIP autrement.", gapNote(tick));
  if (tick.paymentUrl && (tick.status === "link_requested" || tick.status === "link_received" || tick.status === "paying")) {
    return { action: "pay" };
  }
  if (tick.status === "link_requested") return relancePlan(tick, holidays);
  if (!tick.checkIn) return { action: "task", note: "Date de check-in manquante.", reason: "dates" };
  if (!tick.forceRequest) {
    const due = businessDaysBefore(tick.checkIn, 2, holidays);
    if (tick.parisToday < due) return { action: "wait" };
  }
  if (tick.checkOut && tick.parisToday > tick.checkOut) {
    return { action: "task", note: "Le check-out est passé, l'envoi n'a pas eu lieu.", reason: "late" };
  }
  if (!tick.emails.length) {
    return { action: "task", note: "Aucun e-mail d'hôtel.", reason: "no_email" };
  }
  const note = gapNote(tick);
  if (tick.channel === "expedia") return pausedHotelMail("Transmettre le traitement VIP autrement.", note);
  return paymentAsk(tick, "Demander le lien de paiement autrement.", note, false);
}

function relancePlan(tick: ArrivalTick, holidays: ReadonlySet<string>): ArrivalPlan {
  const note = gapNote(tick);
  if (tick.relanceCount <= 0) {
    if (tick.requestedAtMs != null && tick.nowMs >= tick.requestedAtMs + FOUR_HOURS_MS) {
      return paymentAsk(tick, "Relancer l’hôtel autrement.", note, true);
    }
    return { action: "wait" };
  }
  if (tick.relanceCount >= 2 && !autonomousLink(tick)) {
    return { action: "task", note: "L'hôtel n'a pas renvoyé de lien de paiement.", reason: "no_reply" };
  }
  const fromMs = tick.lastRelanceAtMs ?? tick.requestedAtMs ?? tick.nowMs;
  const from = parisIsoDate(new Date(fromMs));
  if (tick.parisToday >= nextBusinessDay(from, holidays)) return paymentAsk(tick, "Relancer l’hôtel autrement.", note, true);
  return { action: "wait" };
}

export type StayCardSlot = {
  id: string;
  booking_item_id: string;
  pliant_card_id?: string | null;
  card_last4?: string | null;
  card_closed_at?: string | null;
  status?: string | null;
};

type StayCardItem = {
  id: string;
  kind?: string | null;
  title?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

function toMatchable(item: StayCardItem): MatchableItem {
  return { ...item, kind: item.kind || "" };
}

/** Même hôtel, nuits qui se croisent : la carte déjà ouverte suffit. Pas une seconde CB. */
export function stayCardDonor(item: StayCardItem, items: StayCardItem[], arrivals: StayCardSlot[]) {
  if ((item.kind || "") !== "hotel" || !isActiveItem(item)) return null;
  const open = arrivals.filter(
    (row) =>
      row.booking_item_id !== item.id &&
      row.pliant_card_id &&
      !row.card_closed_at &&
      row.status !== "closed"
  );
  const donors = items.filter((other) => open.some((row) => row.booking_item_id === other.id));
  const hits = donors.filter((other) =>
    findHotelSameStay([toMatchable(other)], toMatchable(item))
  );
  const chosen = hits.find((other) => !isActiveItem(other)) || hits[0];
  if (!chosen) return null;
  const row = open.find((entry) => entry.booking_item_id === chosen.id);
  if (!row?.pliant_card_id) return null;
  return { arrivalId: row.id, cardId: row.pliant_card_id, last4: row.card_last4 || null };
}

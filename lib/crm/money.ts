import { coerceAgencyFeeRate, DEFAULT_AGENCY_FEE_RATE } from "./agency-fee-rate";
import { formatDateFr } from "./dates";

export { formatDateFr, formatDateTimeFr } from "./dates";

export type MoneyLang = "fr" | "en";

const MONEY_LOCALES: Record<MoneyLang, string> = { fr: "fr-FR", en: "en-GB" };

/** « 1 234,50 € » en français, « €1,234.50 » en anglais. */
export function formatMoney(amount: number, currency = "EUR", opts?: { lang?: MoneyLang }) {
  const lang = opts?.lang || "fr";
  return amount.toLocaleString(MONEY_LOCALES[lang], {
    style: "currency",
    currency: currency || "EUR",
    currencyDisplay: lang === "fr" ? "narrowSymbol" : "symbol",
  });
}

const REMAINING_DUE_ORDER = ["EUR", "USD", "GBP", "CHF"];

/** Reste à encaisser par devise. Un avoir (solde positif) ne réduit pas une autre devise. */
export function remainingDueByCurrency(
  rows: { balance: number | string | null; currency?: string | null }[]
): { currency: string; amount: number }[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const due = Math.max(0, -Number(row.balance) || 0);
    if (due <= 0) continue;
    const currency = (row.currency || "EUR").trim().toUpperCase() || "EUR";
    totals.set(currency, (totals.get(currency) || 0) + due);
  }
  return [...totals.entries()]
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => {
      const left = REMAINING_DUE_ORDER.indexOf(a[0]);
      const right = REMAINING_DUE_ORDER.indexOf(b[0]);
      if (left === -1 && right === -1) return a[0].localeCompare(b[0]);
      if (left === -1) return 1;
      if (right === -1) return -1;
      return left - right;
    })
    .map(([currency, amount]) => ({ currency, amount }));
}

/** « 12 450 € » ou « 12 450 € · 3 200 $ ». Jamais la somme de devises différentes. */
export function formatRemainingDue(rows: { balance: number | string | null; currency?: string | null }[]) {
  const parts = remainingDueByCurrency(rows);
  if (!parts.length) return formatMoney(0);
  return parts.map((part) => formatMoney(part.amount, part.currency)).join(" · ");
}

/** Montant décimal → centimes entiers (Stripe, Pliant). */
export function amountToCents(amount: number) {
  return Math.round(amount * 100);
}

/** Centimes entiers → montant décimal. */
export function centsToAmount(cents: number) {
  return cents / 100;
}

/** Devises sans décimale (ISO 4217). Le dong est déjà l’unité, pas un centime. */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);

/** Devises à trois décimales. */
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/** Diviseur de l’unité mineure : 1 pour le dong, 100 pour l’euro, 1000 pour le dinar. */
export function currencyMinorFactor(currency: string | null | undefined) {
  const code = (currency || "EUR").trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 1;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 1000;
  return 100;
}

/** Unité mineure Pliant → montant. 346 595 800 VND reste 346 595 800, pas 3 465 958. */
export function amountFromMinor(minor: number, currency: string | null | undefined) {
  const factor = currencyMinorFactor(currency);
  return Math.round(Math.abs(minor)) / factor;
}

/** Commission d’agence par défaut : 10 % du total vendu, si le voyage l’active. */
export const AGENCY_FEE_RATE = DEFAULT_AGENCY_FEE_RATE;

export function agencyFeeFromGross(gross: number, rate: number = AGENCY_FEE_RATE) {
  const n = Number(gross);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * coerceAgencyFeeRate(rate) * 100) / 100;
}

function addPositiveAmounts(sum: number, rows: { amount: number | null }[] | undefined) {
  for (const row of rows || []) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    sum += amount;
  }
  return sum;
}

/**
 * Assiette de la commission : total vendu.
 * Séjour, extras, et chaque dépense passée (billeterie, saisie, raccourci, Pliant validé, type à venir).
 * Le montant est celui de la ligne, pas le prix unitaire. La ligne de commission n’est pas dans `expenses`.
 * `ticketingFee` est la billeterie qui n’est pas encore une ligne de dépense (0 sinon, pour ne pas la compter deux fois).
 */
export function agencyFeeBaseAmount(input: {
  stayTotal: number;
  expenses?: { amount: number | null }[];
  extras?: { amount: number | null }[];
  ticketingFee?: number | null;
}) {
  const stay = Number(input.stayTotal);
  let sum = Number.isFinite(stay) && stay > 0 ? stay : 0;
  sum = addPositiveAmounts(sum, input.extras);
  sum = addPositiveAmounts(sum, input.expenses);
  const ticketing = Number(input.ticketingFee);
  if (Number.isFinite(ticketing) && ticketing > 0) sum += ticketing;
  return Math.round(sum * 100) / 100;
}

export function netAfterAgencyFee(gross: number) {
  const n = Number(gross);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round((n - agencyFeeFromGross(n)) * 100) / 100;
}

/** Crédit disponible = avoir positif du grand livre. */
export function creditDisponible(balance: number) {
  const n = Number(balance);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100;
}

export function formatEncours(amount: number, currency = "EUR") {
  return `Encours ${formatMoney(amount, currency)}`;
}

export function encoursCaption(amount: number) {
  if (!Number.isFinite(amount) || amount === 0) return "Compte à jour";
  if (amount < 0) return "Reste à régler";
  return "Avoir";
}

export function formatCreditDisponible(balance: number, currency = "EUR") {
  return formatMoney(creditDisponible(balance), currency);
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function isoDateInDays(days: number) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export function isUpcomingBooking(endDate: string | null) {
  if (!endDate) return true;
  return endDate >= todayIsoDate();
}

export function daysUntil(date: string | null | undefined) {
  if (!date) return null;
  const d = parseFrDate(date);
  if (!d) return null;
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86400000);
}

export function jMinusLabel(date: string | null | undefined) {
  const n = daysUntil(date);
  if (n == null || n < 0) return null;
  if (n === 0) return "Aujourd’hui";
  return `J - ${n}`;
}

export function postedLedgerTotals(
  rows: { direction: "debit" | "credit"; amount: number | string }[]
) {
  let credits = 0;
  let debits = 0;
  for (const row of rows) {
    const n = Number(row.amount);
    if (!Number.isFinite(n)) continue;
    if (row.direction === "credit") credits += n;
    else debits += n;
  }
  const settledPct = debits > 0 ? Math.min(100, Math.round((credits / debits) * 100)) : null;
  return { credits, debits, settledPct };
}

function parseFrDate(value: string) {
  const d = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function tripDurationDays(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  const a = parseFrDate(start);
  const b = parseFrDate(end);
  if (!a || !b) return null;
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}

export function formatDateRangeShort(start?: string | null, end?: string | null) {
  if (!start && !end) return "Dates à confirmer";
  const a = start ? parseFrDate(start) : null;
  const b = end ? parseFrDate(end) : null;
  if (!a && !b) return "Dates à confirmer";
  if (a && b) {
    const sameDay =
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
    if (sameDay) return formatDateFr(start || end);
    const sameMonth =
      a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
    const month = b.toLocaleDateString("fr-FR", { month: "long" });
    const year = b.getFullYear();
    if (sameMonth) {
      return `${a.getDate()} — ${b.getDate()} ${capitalize(month)} ${year}`;
    }
    const monthA = a.toLocaleDateString("fr-FR", { month: "long" });
    return `${a.getDate()} ${capitalize(monthA)} — ${b.getDate()} ${capitalize(month)} ${year}`;
  }
  return formatDateFr(start || end);
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Garde chiffres, espaces, un seul séparateur décimal (virgule) et les points de milliers. */
export function maskMoneyTyping(raw: string) {
  const s = raw.replace(/[^\d,.\s\u00a0\u202f]/g, "");
  const comma = s.indexOf(",");
  if (comma === -1) return s;
  const head = s.slice(0, comma + 1);
  const tail = s.slice(comma + 1).replace(/[^\d]/g, "").slice(0, 2);
  return head + tail;
}

/** Accepte 1234,50 · 1234.50 · 1 234,50 · 1.234,56. Vide → null. */
export function parseMoney(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100) / 100;
  }
  if (raw == null) return null;
  let s = String(raw).trim().replace(/[\s\u00a0\u202f]/g, "");
  if (!s) return null;
  s = s.replace(/[^\d,.]/g, "");
  if (!s || s === "," || s === ".") return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    s = s.replace(",", ".");
  } else if (lastDot >= 0) {
    const groups = s.split(".");
    const last = groups[groups.length - 1] ?? "";
    if (groups.length > 2 || last.length === 3) s = groups.join("");
  }
  if (s.startsWith(".")) s = `0${s}`;
  if (s.endsWith(".")) s = s.slice(0, -1);
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

export function moneyToInput(value: number | string | null | undefined) {
  const n = parseMoney(value);
  if (n == null) return "";
  return n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

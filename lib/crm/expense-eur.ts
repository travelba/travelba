/**
 * Une dépense hors euros n’entre jamais au grand livre au chiffre d’origine.
 * Le montant Pliant facturé en euros passe d’abord ; sinon le cours BCE.
 * La devise et le montant d’origine restent dans les détails.
 * Le libellé n’est pas une devise : un montant déjà en euros n’est pas reconverti.
 */

import { quoteFromBoard, roundMoney, type FxBoard, type LeFxQuote } from "./eur-fx";
import { amountFromMinor } from "./money";
import { isActiveItem, isLedgerExpenseKind } from "./types";

export const EXPENSE_CURRENCY_KEY = "devise";
export const EXPENSE_FOREIGN_AMOUNT_KEY = "montant_origine";
export const EXPENSE_EUR_SOURCE_KEY = "montant_eur_source";
export const EXPENSE_EUR_MANUAL_KEY = "montant_eur_manuel";
export const EXPENSE_FX_RATE_KEY = "taux_eur";
export const EXPENSE_FX_DATE_KEY = "taux_eur_date";
export const EXPENSE_PLIANT_TX_KEY = "pliant_transaction_id";

const ISO_CURRENCY = /^[A-Z]{3}$/;
const LAST4 = /(?:••|\*\*|····)\s*(\d{4})\b|(?:visa|carte|cb)\s*[•*·.\s]*(\d{4})\b/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const MATCH_WINDOW_DAYS = 10;
const AMOUNT_TOLERANCE = 0.03;

type Details = Record<string, unknown>;

export type ExpenseEurSource = "eur" | "pliant" | "fx" | "manual";

export type ExpenseLike = {
  id?: string;
  kind?: string | null;
  title?: string | null;
  amount?: number | string | null;
  start_at?: string | null;
  lifecycle?: string | null;
  include_in_ledger?: boolean | null;
  visible_to_client?: boolean | null;
  details?: unknown;
  confirmation_ref?: string | null;
  supplier?: string | null;
};

export type PliantExpenseCandidate = {
  id: string;
  bookingId?: string | null;
  merchant?: string | null;
  billingCents?: number | null;
  billingCurrency?: string | null;
  transactionCents?: number | null;
  transactionCurrency?: string | null;
  amountCents?: number | null;
  currency?: string | null;
  bookedAt?: string | null;
  createdAt?: string | null;
  cardLast4?: string | null;
  status?: string | null;
  type?: string | null;
};

export type ExpenseEurPlan = {
  amount: number;
  currency: string;
  foreignAmount: number | null;
  source: ExpenseEurSource;
  pliantTransactionId: string | null;
  quote: LeFxQuote | null;
  details: Details;
  converted: boolean;
};

function asDetails(value: unknown): Details {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Details) } : {};
}

function money(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? roundMoney(value) : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(parsed) ? roundMoney(parsed) : null;
  }
  return null;
}

function isoCurrency(value: unknown): string | null {
  const code = String(value || "")
    .trim()
    .toUpperCase();
  return ISO_CURRENCY.test(code) ? code : null;
}

function centsEqual(left: number, right: number) {
  return Math.round(left * 100) === Math.round(right * 100);
}

function amountsClose(left: number, right: number) {
  if (centsEqual(left, right)) return true;
  const scale = Math.max(Math.abs(left), Math.abs(right), 0.01);
  return Math.abs(left - right) / scale <= AMOUNT_TOLERANCE;
}

function dayOf(value: string | null | undefined) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || null;
}

function daysApart(left: string | null, right: string | null) {
  if (!left || !right) return null;
  const a = Date.parse(`${left}T00:00:00Z`);
  const b = Date.parse(`${right}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.abs(a - b) / DAY_MS;
}

/**
 * Devise de la dépense : uniquement les détails (`devise`, `currency`,
 * `document_currency`, `supplier_currency`, `montant_mxn`).
 * Une mention dans le libellé, par exemple « (39 863,32 MXN) », reste informative :
 * le montant saisi est déjà en euros. Euro par défaut.
 */
export function expenseCurrency(item: Pick<ExpenseLike, "details">): string {
  const details = asDetails(item.details);
  const fromDetails =
    isoCurrency(details[EXPENSE_CURRENCY_KEY]) ||
    isoCurrency(details.currency) ||
    isoCurrency(details.document_currency) ||
    isoCurrency(details.supplier_currency);
  if (fromDetails) return fromDetails;
  if (money(details.montant_mxn) != null) return "MXN";
  return "EUR";
}

/** Montant d’origine dans la devise de la dépense, s’il est encore lisible. */
export function expenseForeignAmount(item: Pick<ExpenseLike, "amount" | "details">): number | null {
  const details = asDetails(item.details);
  const currency = expenseCurrency(item);
  const keyed = money(details[`montant_${currency.toLowerCase()}`]);
  if (keyed != null && keyed > 0) return keyed;
  const stored = money(details[EXPENSE_FOREIGN_AMOUNT_KEY]);
  if (stored != null && stored > 0) return stored;
  const documentAmount = money(details.document_amount);
  const documentCurrency = isoCurrency(details.document_currency);
  if (documentAmount != null && documentAmount > 0 && documentCurrency === currency) return documentAmount;
  const unit = money(details.unit_price);
  const amount = money(item.amount);
  if (currency !== "EUR" && amount != null && amount > 0 && (unit == null || centsEqual(unit, amount))) return amount;
  return amount != null && amount > 0 ? amount : null;
}

export function expenseEurLocked(item: Pick<ExpenseLike, "amount" | "details">) {
  const details = asDetails(item.details);
  if (details[EXPENSE_EUR_MANUAL_KEY] === true) return true;
  const source = details[EXPENSE_EUR_SOURCE_KEY];
  return source === "manual";
}

/** Vrai quand le montant stocké est encore le chiffre hors euros, pas l’équivalent. */
export function expenseLooksUnconverted(item: Pick<ExpenseLike, "amount" | "details">) {
  const currency = expenseCurrency(item);
  if (currency === "EUR") return false;
  if (expenseEurLocked(item)) return false;
  const amount = money(item.amount);
  const foreign = expenseForeignAmount(item);
  if (amount == null || foreign == null) return false;
  const details = asDetails(item.details);
  const storedEur = money(details.montant_eur);
  if (storedEur != null && centsEqual(amount, storedEur) && !centsEqual(amount, foreign)) return false;
  return centsEqual(amount, foreign);
}

export function pliantBillingEur(row: PliantExpenseCandidate): number | null {
  const billingCurrency = isoCurrency(row.billingCurrency) || isoCurrency(row.currency) || "EUR";
  const cents = row.billingCents ?? (billingCurrency === "EUR" ? row.amountCents : null);
  if (billingCurrency !== "EUR" || cents == null || !Number.isFinite(Number(cents))) return null;
  const eur = roundMoney(Math.abs(Number(cents)) / 100);
  return eur > 0 ? eur : null;
}

export function pliantForeignSpend(row: PliantExpenseCandidate): { amount: number; currency: string } | null {
  const currency = isoCurrency(row.transactionCurrency) || isoCurrency(row.currency);
  if (!currency || row.transactionCents == null || !Number.isFinite(Number(row.transactionCents))) return null;
  const amount = roundMoney(Math.abs(amountFromMinor(Number(row.transactionCents), currency)));
  return amount > 0 ? { amount, currency } : null;
}

function last4Of(item: ExpenseLike) {
  const details = asDetails(item.details);
  const fromDetails = String(details.card_last4 || details.last4 || "").replace(/\D/g, "");
  if (/^\d{4}$/.test(fromDetails)) return fromDetails;
  const hay = `${item.title || ""} ${typeof details.notes === "string" ? details.notes : ""}`;
  const match = hay.match(LAST4);
  return match?.[1] || match?.[2] || null;
}

function merchantNeedles(item: ExpenseLike) {
  const details = asDetails(item.details);
  return [item.title, item.supplier, details.reference_hotel, item.confirmation_ref]
    .map((value) => String(value || "").toLowerCase())
    .filter((value) => value.length >= 4);
}

function merchantHits(needles: string[], merchant: string | null | undefined) {
  const hay = String(merchant || "").toLowerCase();
  if (!hay) return false;
  return needles.some((needle) => needle.includes(hay) || hay.split(/\s+/).some((token) => token.length >= 5 && needle.includes(token)));
}

function pliantDay(row: PliantExpenseCandidate) {
  return dayOf(row.bookedAt) || dayOf(row.createdAt);
}

function usablePliant(row: PliantExpenseCandidate) {
  const status = String(row.status || "").toUpperCase();
  if (status === "DECLINED" || status === "REVERSED") return false;
  const type = String(row.type || "PURCHASE").toUpperCase();
  return type === "PURCHASE" || type === "CASH_WITHDRAWAL" || type === "";
}

/**
 * Transaction Pliant qui correspond à la dépense : devise et montant d’origine,
 * fenêtre de dates, puis carte, commerçant ou dossier. Un seul gagnant, sinon rien.
 */
export function matchPliantExpense(
  item: ExpenseLike,
  rows: readonly PliantExpenseCandidate[],
  bookingId?: string | null
): PliantExpenseCandidate | null {
  const currency = expenseCurrency(item);
  const foreign = expenseForeignAmount(item);
  if (!foreign || foreign <= 0) return null;
  const last4 = last4Of(item);
  const needles = merchantNeedles(item);
  const expenseDay = dayOf(item.start_at) || dayOf(asDetails(item.details).pliant_date as string | undefined);
  const scored: { row: PliantExpenseCandidate; score: number }[] = [];

  for (const row of rows) {
    if (!usablePliant(row)) continue;
    if (bookingId && row.bookingId && row.bookingId !== bookingId) continue;
    const eur = pliantBillingEur(row);
    if (eur == null) continue;
    const spend = pliantForeignSpend(row);
    const sameForeign =
      currency !== "EUR" && spend && spend.currency === currency && amountsClose(spend.amount, foreign);
    const sameEur = currency === "EUR" && amountsClose(eur, foreign);
    if (!sameForeign && !sameEur) continue;
    if (last4 && row.cardLast4 && row.cardLast4 !== last4) continue;
    const gap = daysApart(expenseDay, pliantDay(row));
    if (gap != null && gap > MATCH_WINDOW_DAYS) continue;

    let score = 50;
    if (spend && centsEqual(spend.amount, foreign)) score += 20;
    if (bookingId && row.bookingId && row.bookingId === bookingId) score += 15;
    if (last4 && row.cardLast4 === last4) score += 15;
    if (merchantHits(needles, row.merchant)) score += 10;
    if (gap != null && gap <= 2) score += 8;
    else if (gap != null && gap <= MATCH_WINDOW_DAYS) score += 3;
    scored.push({ row, score });
  }

  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored.length > 1 && scored[0].score === scored[1].score) return null;
  if (scored.length === 1) return scored[0].row;
  if (scored[0].score < 70) return null;
  return scored[0].row;
}

function withForeignMemory(details: Details, currency: string, foreign: number | null) {
  const next = { ...details };
  if (currency !== "EUR") next[EXPENSE_CURRENCY_KEY] = currency;
  if (foreign != null && foreign > 0) {
    next[EXPENSE_FOREIGN_AMOUNT_KEY] = foreign;
    next[`montant_${currency.toLowerCase()}`] = foreign;
  }
  return next;
}

function pricedDetails(details: Details, amount: number) {
  return { ...details, quantity: details.quantity ?? 1, unit_price: amount, montant_eur: amount };
}

/**
 * Plan de conversion. `pliant` gagne sur le cours. Un montant déjà en euros
 * et déjà distinct du chiffre d’origine n’est pas recalculé, sauf si Pliant arrive.
 */
export function planExpenseEur(input: {
  item: ExpenseLike;
  pliant?: PliantExpenseCandidate | null;
  board?: FxBoard | null;
  day?: string | null;
  forcePliant?: boolean;
}): ExpenseEurPlan | { error: string } {
  const item = input.item;
  const details = asDetails(item.details);
  const currency = expenseCurrency(item);
  const foreign = expenseForeignAmount(item);
  const current = money(item.amount);
  const locked = expenseEurLocked(item);

  if (locked && current != null && current > 0) {
    return {
      amount: current,
      currency,
      foreignAmount: foreign,
      source: "manual",
      pliantTransactionId: typeof details[EXPENSE_PLIANT_TX_KEY] === "string" ? details[EXPENSE_PLIANT_TX_KEY] : null,
      quote: null,
      details,
      converted: false,
    };
  }

  if (currency === "EUR") {
    const amount = current != null && current > 0 ? current : foreign;
    if (amount == null || amount <= 0) return { error: "Montant requis." };
    return {
      amount,
      currency: "EUR",
      foreignAmount: amount,
      source: "eur",
      pliantTransactionId: typeof details[EXPENSE_PLIANT_TX_KEY] === "string" ? details[EXPENSE_PLIANT_TX_KEY] : null,
      quote: null,
      details,
      converted: false,
    };
  }

  const pliantEur = input.pliant ? pliantBillingEur(input.pliant) : null;
  if (pliantEur != null && input.pliant) {
    const next = pricedDetails(
      {
        ...withForeignMemory(details, currency, foreign),
        [EXPENSE_EUR_SOURCE_KEY]: "pliant",
        [EXPENSE_PLIANT_TX_KEY]: input.pliant.id,
      },
      pliantEur
    );
    return {
      amount: pliantEur,
      currency,
      foreignAmount: foreign,
      source: "pliant",
      pliantTransactionId: input.pliant.id,
      quote: null,
      details: next,
      converted: current == null || !centsEqual(current, pliantEur),
    };
  }

  if (!expenseLooksUnconverted(item) && current != null && current > 0 && !input.forcePliant) {
    return {
      amount: current,
      currency,
      foreignAmount: foreign,
      source: (details[EXPENSE_EUR_SOURCE_KEY] as ExpenseEurSource) || "fx",
      pliantTransactionId: typeof details[EXPENSE_PLIANT_TX_KEY] === "string" ? details[EXPENSE_PLIANT_TX_KEY] : null,
      quote: null,
      details,
      converted: false,
    };
  }

  if (foreign == null || foreign <= 0) return { error: "Montant requis." };
  const day = input.day || dayOf(item.start_at) || new Date().toISOString().slice(0, 10);
  const quote = quoteFromBoard(foreign, currency, day, input.board || null);
  if (quote.eur == null || !(quote.eur > 0)) {
    return { error: quote.warning || `Le montant en ${currency} n’a pas pu être converti en euros.` };
  }
  const next = pricedDetails(
    {
      ...withForeignMemory(details, currency, foreign),
      [EXPENSE_EUR_SOURCE_KEY]: "fx",
      [EXPENSE_FX_RATE_KEY]: quote.rate,
      [EXPENSE_FX_DATE_KEY]: quote.rateDate,
    },
    quote.eur
  );
  return {
    amount: quote.eur,
    currency,
    foreignAmount: foreign,
    source: "fx",
    pliantTransactionId: null,
    quote,
    details: next,
    converted: current == null || !centsEqual(current, quote.eur),
  };
}

/** Carte du séjour (hôtel, vol, transfert…) déjà là pour cette dépense. */
export function expenseHasTripCard(
  expense: ExpenseLike,
  items: readonly ExpenseLike[],
  costs: readonly { source?: string | null; sourceId?: string | null; bookingItemId?: string | null }[] = []
) {
  const details = asDetails(expense.details);
  const linked = typeof details.trip_item_id === "string" ? details.trip_item_id : null;
  const cards = items.filter(
    (item) => isActiveItem(item) && !isLedgerExpenseKind(item.kind) && item.kind && item.kind !== "fee"
  );
  if (linked && cards.some((card) => card.id === linked)) return true;
  const txId = typeof details[EXPENSE_PLIANT_TX_KEY] === "string" ? details[EXPENSE_PLIANT_TX_KEY] : null;
  if (txId) {
    const cardIds = new Set(cards.map((card) => card.id).filter(Boolean));
    if (costs.some((cost) => cost.source === "pliant" && cost.sourceId === txId && cost.bookingItemId && cardIds.has(cost.bookingItemId))) {
      return true;
    }
  }
  return false;
}

/**
 * Dépense sans carte de séjour : elle entre dans Transactions.
 * Une dépense déjà liée à une carte du voyage reste une ligne de coût, pas une vente automatique.
 */
export function expensePostsWithoutTripCard(
  expense: ExpenseLike,
  items: readonly ExpenseLike[],
  costs: readonly { source?: string | null; sourceId?: string | null; bookingItemId?: string | null }[] = []
) {
  if (!isLedgerExpenseKind(expense.kind) || !isActiveItem(expense)) return false;
  return !expenseHasTripCard(expense, items, costs);
}

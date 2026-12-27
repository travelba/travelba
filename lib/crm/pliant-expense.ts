import { pliantExpenseTitle, pliantExpenseTransactionId } from "./pliant-booking";
import { EXPENSE_QUANTITY_KEY, EXPENSE_UNIT_PRICE_KEY } from "./expense-pricing";
import { EXPENSE_AWAITING_KEY, expenseAwaitsValidation, expenseCountsForClient } from "./expense-validation";
import type { TripCostDraft } from "./trip-costs";
import { isActiveItem, isLedgerExpenseKind } from "./types";

/**
 * Une dépense Pliant rattachée à un dossier devient, par défaut, une ligne Dépense du dossier :
 * libellé = commerçant, montant = montant Pliant en euros, date = jour de la dépense.
 * La ligne porte l’identifiant de la transaction Pliant (une seule ligne par transaction) et le montant
 * tel que Pliant l’a donné (`pliant_amount`) : tant que l’agence n’a pas touché au montant, le règlement
 * Pliant peut le corriger ; une fois modifié, la ligne suit l’agence et la transaction Pliant ne bouge pas.
 */

export const PLIANT_EXPENSE_ID_KEY = "pliant_transaction_id";
export const PLIANT_EXPENSE_AMOUNT_KEY = "pliant_amount";
export const PLIANT_EXPENSE_MERCHANT_KEY = "pliant_merchant";
export const PLIANT_EXPENSE_DATE_KEY = "pliant_date";

type Details = Record<string, unknown>;

function cents(value: number) {
  return Math.round(value * 100) / 100;
}

function asDetails(value: unknown): Details {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Details) : {};
}

function merchantName(value: string | null | undefined) {
  return (value || "").replace(/\s+/g, " ").trim() || null;
}

function money(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? cents(value) : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? cents(parsed) : null;
  }
  return null;
}

export type PliantExpenseDraft = {
  title: string;
  amount: number;
  start_at: string | null;
  details: Details;
};

/**
 * Ligne Dépense à créer pour un coût Pliant. Un remboursement ou une rétrofacturation (coût négatif)
 * n’est pas une dépense à refacturer : rien n’est proposé.
 */
export function pliantExpenseDraft(draft: Pick<TripCostDraft, "sourceId" | "amountEur" | "supplier" | "occurredOn">): PliantExpenseDraft | null {
  const amount = cents(Number(draft.amountEur));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const merchant = merchantName(draft.supplier);
  const date = draft.occurredOn ? String(draft.occurredOn).slice(0, 10) : null;
  return {
    title: pliantExpenseTitle(merchant),
    amount,
    start_at: date,
    details: {
      [PLIANT_EXPENSE_ID_KEY]: draft.sourceId,
      [PLIANT_EXPENSE_AMOUNT_KEY]: amount,
      [PLIANT_EXPENSE_MERCHANT_KEY]: merchant,
      [PLIANT_EXPENSE_DATE_KEY]: date,
      [EXPENSE_QUANTITY_KEY]: 1,
      [EXPENSE_UNIT_PRICE_KEY]: amount,
      // Créée sans l’agence : cachée au client (livre, prix, facture, règlement) jusqu’à Valider.
      [EXPENSE_AWAITING_KEY]: true,
    },
  };
}

export type PliantExpenseOrigin = {
  transactionId: string;
  merchant: string | null;
  date: string | null;
  /** Montant donné par Pliant, en euros ; null pour une ligne créée avant cette mémoire. */
  amount: number | null;
  /** Vrai quand l’agence a changé le montant : la ligne ne suit plus Pliant. */
  edited: boolean;
};

/** Origine Pliant d’une dépense, pour l’écran et la synchronisation. */
export function pliantExpenseOrigin(details: unknown, amount: number | null | undefined): PliantExpenseOrigin | null {
  const transactionId = pliantExpenseTransactionId(details);
  if (!transactionId) return null;
  const row = asDetails(details);
  const synced = money(row[PLIANT_EXPENSE_AMOUNT_KEY]);
  const current = money(amount);
  const merchant = typeof row[PLIANT_EXPENSE_MERCHANT_KEY] === "string" ? (row[PLIANT_EXPENSE_MERCHANT_KEY] as string).trim() || null : null;
  const date = typeof row[PLIANT_EXPENSE_DATE_KEY] === "string" ? (row[PLIANT_EXPENSE_DATE_KEY] as string).slice(0, 10) || null : null;
  return {
    transactionId,
    merchant,
    date,
    amount: synced,
    edited: synced != null && current != null && synced !== current,
  };
}

/**
 * Au règlement Pliant, le montant en euros peut bouger (autorisation → écriture).
 * Une ligne que l’agence n’a pas touchée suit ; une ligne modifiée garde son montant.
 * Renvoie le correctif à écrire, ou null s’il n’y a rien à changer.
 */
export function pliantExpenseSyncPatch(
  item: { amount: number | null | undefined; details: unknown },
  draft: Pick<TripCostDraft, "amountEur" | "supplier" | "occurredOn">
): { amount: number; details: Details } | null {
  const origin = pliantExpenseOrigin(item.details, item.amount);
  if (!origin || origin.edited) return null;
  const next = cents(Number(draft.amountEur));
  if (!Number.isFinite(next) || next <= 0) return null;
  const details = asDetails(item.details);
  const date = draft.occurredOn ? String(draft.occurredOn).slice(0, 10) : origin.date;
  const merchant = merchantName(draft.supplier) || origin.merchant;
  if (origin.amount === next && origin.date === date && origin.merchant === merchant) return null;
  return {
    amount: next,
    details: {
      ...details,
      [PLIANT_EXPENSE_AMOUNT_KEY]: next,
      [PLIANT_EXPENSE_MERCHANT_KEY]: merchant,
      [PLIANT_EXPENSE_DATE_KEY]: date,
      [EXPENSE_QUANTITY_KEY]: 1,
      [EXPENSE_UNIT_PRICE_KEY]: next,
    },
  };
}

/** Une autorisation refusée retire la ligne seulement si l’agence ne l’a pas modifiée. */
export function pliantExpenseRemovable(item: { amount: number | null | undefined; details: unknown }) {
  const origin = pliantExpenseOrigin(item.details, item.amount);
  return Boolean(origin && !origin.edited);
}

export type PliantCostLink = {
  source: string;
  sourceId: string;
  bookingItemId: string | null;
};

export type PliantCardRef = {
  id?: string;
  kind?: string | null;
  lifecycle?: string | null;
};

/**
 * Vrai quand ce débit Pliant est déjà le coût d’une carte du voyage (hôtel, vol, transfert…).
 * Une dépense, y compris la ligne « à valider » née du débit, n’est pas une carte.
 */
export function pliantDebitCoversTripCard(
  transactionId: string,
  costs: readonly PliantCostLink[],
  items: readonly PliantCardRef[]
) {
  const cards = new Set(
    items.filter((item) => isActiveItem(item) && !isLedgerExpenseKind(item.kind)).map((item) => item.id)
  );
  if (!cards.size) return false;
  return costs.some(
    (cost) =>
      cost.source === "pliant" &&
      cost.sourceId === transactionId &&
      cost.bookingItemId != null &&
      cards.has(cost.bookingItemId)
  );
}

/**
 * Dépense « à valider » à ne plus afficher : son débit est déjà le coût d’une carte.
 * La ligne reste en base. Un débit posé seulement sur cette dépense, ou sur aucune carte, reste listé.
 */
export function pliantExpenseCoveredByTripCard(
  item: { kind?: string | null; lifecycle?: string | null; details?: unknown },
  costs: readonly PliantCostLink[],
  items: readonly PliantCardRef[]
) {
  if (!isActiveItem(item) || !expenseAwaitsValidation(item)) return false;
  const transactionId = pliantExpenseTransactionId(item.details);
  if (!transactionId) return false;
  return pliantDebitCoversTripCard(transactionId, costs, items);
}

const SALE_AMOUNT_TOLERANCE = 0.1;

export type PliantSaleCard = PliantCardRef & {
  title?: string | null;
  supplier?: string | null;
  amount?: number | string | null;
  include_in_ledger?: boolean | null;
  details?: unknown;
};

function fold(value: string | null | undefined) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function moneyAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
  }
  return null;
}

function amountsNear(left: number, right: number) {
  const scale = Math.max(Math.abs(left), Math.abs(right), 0.01);
  return Math.abs(left - right) / scale <= SALE_AMOUNT_TOLERANCE;
}

function cardHaystack(card: PliantSaleCard) {
  const details = card.details && typeof card.details === "object" && !Array.isArray(card.details) ? (card.details as Record<string, unknown>) : {};
  const hotel = typeof details.hotel_name === "string" ? details.hotel_name : "";
  return fold(`${card.title || ""} ${card.supplier || ""} ${hotel}`);
}

function merchantHitsCard(merchant: string | null | undefined, card: PliantSaleCard) {
  const hay = cardHaystack(card);
  const needle = fold(merchant);
  if (!hay || !needle) return false;
  if (hay.includes(needle) || needle.includes(hay)) return true;
  const tokens = needle.split(" ").filter((token) => token.length >= 4);
  return tokens.some((token) => hay.includes(token));
}

function kindGuess(merchant: string | null | undefined) {
  const text = fold(merchant);
  if (!text) return null;
  if (/\b(sncf|tgv|lyria|ouigo|trainline|eurostar)\b/.test(text)) return "rail";
  if (/\b(air|airline|airlines|vueling|transavia|easyjet|ryanair|emirates)\b/.test(text) || /france$/.test(text)) return "flight";
  return null;
}

/**
 * Cartes prestation déjà vendues dont le montant est proche (±10 %)
 * ou dont le fournisseur / le type correspond au commerçant Pliant.
 */
export function matchingTripCardsForPliantSpend(
  spend: { amount?: number | null; supplier?: string | null },
  items: readonly PliantSaleCard[]
) {
  const amount = moneyAmount(spend.amount);
  const merchant = spend.supplier || null;
  const guess = kindGuess(merchant);
  return items.filter((card) => {
    if (!isActiveItem(card) || isLedgerExpenseKind(card.kind) || !card.kind || card.kind === "fee") return false;
    const cardAmount = moneyAmount(card.amount);
    const near = amount != null && cardAmount != null && cardAmount > 0 && amountsNear(amount, cardAmount);
    const named = merchantHitsCard(merchant, card) || (guess != null && card.kind === guess);
    return near || named;
  });
}

/** Cartes dont le montant vendu est proche du débit : assez pour soupçonner un doublon de vente. */
export function tripCardsNearPliantAmount(
  spend: { amount?: number | null; supplier?: string | null },
  items: readonly PliantSaleCard[]
) {
  const amount = moneyAmount(spend.amount);
  if (amount == null || amount <= 0) return [];
  return matchingTripCardsForPliantSpend(spend, items).filter((card) => {
    const cardAmount = moneyAmount(card.amount);
    return cardAmount != null && cardAmount > 0 && amountsNear(amount, cardAmount);
  });
}

/**
 * Dépense Pliant qui doublerait une vente déjà là :
 * le coût pointe une autre carte prestation, ou la ligne automatique non retouchée
 * reprend le montant d’une carte déjà vendue.
 */
export function pliantExpenseDuplicatesSale(
  item: {
    id?: string;
    kind?: string | null;
    lifecycle?: string | null;
    details?: unknown;
    amount?: number | string | null;
    title?: string | null;
  },
  items: readonly PliantSaleCard[],
  costs: readonly PliantCostLink[] = []
) {
  if (!isActiveItem(item) || !isLedgerExpenseKind(item.kind)) return false;
  const transactionId = pliantExpenseTransactionId(item.details);
  if (!transactionId) return false;
  if (pliantDebitCoversTripCard(transactionId, costs, items)) return true;
  const origin = pliantExpenseOrigin(item.details, moneyAmount(item.amount));
  if (origin?.edited) return false;
  const merchant =
    origin?.merchant ||
    (typeof item.title === "string" ? item.title : null);
  return tripCardsNearPliantAmount({ amount: moneyAmount(item.amount), supplier: merchant }, items).length > 0;
}

/** Unique carte vendue à rattacher pour réparer un doublon. Plusieurs cartes : on ne choisit pas. */
export function uniqueSoldTripCardForPliantExpense(
  item: {
    amount?: number | string | null;
    title?: string | null;
    details?: unknown;
  },
  items: readonly PliantSaleCard[]
) {
  const origin = pliantExpenseOrigin(item.details, moneyAmount(item.amount));
  const matches = tripCardsNearPliantAmount(
    { amount: moneyAmount(item.amount), supplier: origin?.merchant || item.title || null },
    items
  );
  const sold = matches.filter((card) => card.include_in_ledger !== false && (moneyAmount(card.amount) || 0) > 0);
  const pool = sold.length ? sold : matches;
  return pool.length === 1 ? pool[0] : null;
}

/** Dépense vendue au client : validée, et pas un doublon d’une carte prestation déjà là. */
export function expenseSoldToClient(
  item: {
    id?: string;
    kind?: string | null;
    lifecycle?: string | null;
    details?: unknown;
    amount?: number | string | null;
    title?: string | null;
  },
  items: readonly PliantSaleCard[] = [],
  costs: readonly PliantCostLink[] = []
) {
  if (!expenseCountsForClient(item)) return false;
  if (items.length && pliantExpenseDuplicatesSale(item, items, costs)) return false;
  return true;
}

/** La ligne Dépense déjà créée pour cette transaction, parmi les lignes actives du dossier. */
export function findPliantExpenseItem<T extends { id: string; kind: string | null; lifecycle?: string | null; details: unknown }>(
  items: T[],
  transactionId: string
): T | null {
  for (const item of items) {
    if (!isLedgerExpenseKind(item.kind) || !isActiveItem(item)) continue;
    if (pliantExpenseTransactionId(item.details) === transactionId) return item;
  }
  return null;
}

/**
 * Comptabilité du voyage.
 * Un coût = une sortie Pliant ou Revolut rattachée à une ligne vendue du dossier.
 * Une vente = un débit posté du grand livre (carte, dépense, frais, ou le montant global du séjour).
 * Marge = vente − somme des coûts. Le client ne voit que la vente.
 */

import {
  rankCostTargets,
  type CostMatchInput,
  type CostSuggestion,
  type CostTargetBooking,
  type CostTargetItem,
} from "./cost-match";
import { COMMERCIAL_DISCOUNT_LABEL, COMMERCIAL_DISCOUNT_LINE_ID, type DiscountCut } from "./commercial-discount";
import { flightsInStayTotal, itemSellingAmount } from "./bookings";
import { isStayRollupDebit } from "./ledger-display";
import { amountFromMinor, currencyMinorFactor } from "./money";
import { matchTokens, normalizeMatchText } from "./revolut-match";

export {
  costConfidenceLabel,
  costSuggestionReasonLabel,
  costSuggestionSummary,
  hintsFromExtract,
  type CostAmountHint,
  type CostConfidence,
  type CostMatchInput,
  type CostPerson,
  type CostSignal,
  type CostSuggestion,
  type CostTargetBooking,
  type CostTargetItem,
} from "./cost-match";

export type TripCostSource = "pliant" | "revolut";

/**
 * Banques lues par la file À pointer.
 * Stripe encaisse les clients : il n’a pas de sortie à rattacher.
 * Une source inconnue ne retombe pas sur « toutes ».
 */
export function outgoingQueueBanks(source: string | null | undefined): TripCostSource[] {
  const value = (source || "").trim().toLowerCase();
  if (value === "pliant" || value === "revolut") return [value];
  if (!value) return ["pliant", "revolut"];
  return [];
}

/** Comment l’agence a réglé le fournisseur : déduit de la source au rattachement. */
export type TripCostInstrument = "pliant_card" | "revolut_transfer" | "revolut_card" | "revolut_other";

export type TripCost = {
  id: string;
  bookingId: string;
  bookingItemId: string | null;
  source: TripCostSource;
  sourceId: string;
  amountEur: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  supplier: string | null;
  occurredOn: string | null;
  instrument: TripCostInstrument | null;
  /** Carte Pliant : 4 derniers chiffres. */
  instrumentDetail: string | null;
  /** Autorisation pas encore réglée. Absent = confirmé, pour les coûts déjà en base. */
  state?: "pending" | "posted";
};

export type TripCostDraft = Omit<TripCost, "id" | "bookingId" | "bookingItemId">;

export type TripCostRow = {
  id: string;
  booking_id: string;
  booking_item_id: string | null;
  source: string;
  source_id: string;
  amount_eur: number | string;
  original_amount: number | string | null;
  original_currency: string | null;
  supplier: string | null;
  occurred_on: string | null;
  instrument?: string | null;
  instrument_detail?: string | null;
  state?: string | null;
};

const INSTRUMENTS = new Set<TripCostInstrument>(["pliant_card", "revolut_transfer", "revolut_card", "revolut_other"]);

export function mapTripCost(row: TripCostRow): TripCost {
  const source: TripCostSource = row.source === "revolut" ? "revolut" : "pliant";
  const stored = row.instrument as TripCostInstrument | null | undefined;
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    bookingItemId: row.booking_item_id ? String(row.booking_item_id) : null,
    source,
    sourceId: String(row.source_id),
    amountEur: round(Number(row.amount_eur)),
    originalAmount: row.original_amount == null ? null : round(Number(row.original_amount)),
    originalCurrency: row.original_currency ? String(row.original_currency).toUpperCase() : null,
    supplier: row.supplier || null,
    occurredOn: row.occurred_on ? String(row.occurred_on).slice(0, 10) : null,
    instrument: stored && INSTRUMENTS.has(stored) ? stored : source === "pliant" ? "pliant_card" : null,
    instrumentDetail: (row.instrument_detail || "").trim() || null,
    state: row.state === "pending" ? "pending" : "posted",
  };
}

/** Instrument d’une sortie Revolut d’après le type Revolut (`transfer`, `card_payment`…). */
export function revolutInstrument(type: string | null | undefined): TripCostInstrument {
  switch ((type || "").toLowerCase()) {
    case "transfer":
      return "revolut_transfer";
    case "card_payment":
    case "card_refund":
      return "revolut_card";
    default:
      return "revolut_other";
  }
}

/** « Carte Pliant ···· 5454 », « Virement Revolut », « Carte bancaire Revolut ». Même libellé que les modes MB3M. */
export function settlementLabel(cost: Pick<TripCost, "source" | "instrument" | "instrumentDetail">) {
  switch (cost.instrument) {
    case "pliant_card":
      return cost.instrumentDetail ? `Carte Pliant ···· ${cost.instrumentDetail}` : "Carte Pliant";
    case "revolut_transfer":
      return "Virement Revolut";
    case "revolut_card":
      return "Carte bancaire Revolut";
    case "revolut_other":
      return "Revolut";
    default:
      return cost.source === "pliant" ? "Carte Pliant" : "Revolut";
  }
}

const PLIANT_POSTABLE = new Set(["BOOKED", "CONFIRMED"]);
const PLIANT_PENDING = "PENDING";
const PLIANT_OUT = new Set(["PURCHASE", "CASH_WITHDRAWAL"]);
const PLIANT_IN = new Set(["REFUND", "CHARGEBACK"]);

/** Une dépense Pliant comptabilisée devient un coût ; un remboursement, un coût négatif. */
export function tripCostFromPliant(row: {
  id: string;
  status: string | null;
  type: string | null;
  merchant: string | null;
  billing_cents: number | null;
  billing_currency: string | null;
  transaction_cents: number | null;
  transaction_currency: string | null;
  booked_at: string | null;
  card_last4?: string | null;
}): TripCostDraft | null {
  const status = (row.status || "").toUpperCase();
  const type = (row.type || "").toUpperCase();
  if (!PLIANT_POSTABLE.has(status)) return null;
  const sign = PLIANT_OUT.has(type) ? 1 : PLIANT_IN.has(type) ? -1 : 0;
  if (!sign) return null;
  const cents = Number(row.billing_cents);
  if (!Number.isFinite(cents) || Math.round(Math.abs(cents)) === 0) return null;
  const currency = (row.billing_currency || "EUR").toUpperCase();
  if (currency !== "EUR") return null;
  const originalCurrency = (row.transaction_currency || currency).toUpperCase();
  return {
    source: "pliant",
    sourceId: row.id,
    amountEur: round((sign * Math.abs(Math.round(cents))) / currencyMinorFactor(currency)),
    originalAmount:
      row.transaction_cents == null || !Number.isFinite(Number(row.transaction_cents))
        ? null
        : round(amountFromMinor(Number(row.transaction_cents), originalCurrency)),
    originalCurrency,
    supplier: (row.merchant || "").trim() || null,
    occurredOn: row.booked_at ? String(row.booked_at).slice(0, 10) : null,
    instrument: "pliant_card",
    instrumentDetail: (row.card_last4 || "").trim() || null,
  };
}

/**
 * Même coût qu’une dépense comptabilisée, dès l’autorisation.
 * `pending` tant que Pliant n’a pas réglé : le montant en euros peut encore bouger.
 */
export function pliantSpendSettlement(row: Parameters<typeof tripCostFromPliant>[0]): {
  draft: TripCostDraft;
  state: "pending" | "posted";
} | null {
  const status = (row.status || "").toUpperCase();
  if (status === PLIANT_PENDING) {
    const draft = tripCostFromPliant({ ...row, status: "BOOKED" });
    return draft ? { draft, state: "pending" } : null;
  }
  const draft = tripCostFromPliant(row);
  return draft ? { draft, state: "posted" } : null;
}

export function tripCostIsPending(cost: Pick<TripCost, "state">) {
  return cost.state === "pending";
}

/**
 * Une sortie Revolut devient un coût. Hors euros, l’agent donne le coût en euros.
 * Un crédit (remboursement d’un fournisseur) devient un coût négatif.
 */
export function tripCostFromRevolut(
  row: {
    id: string;
    direction: string;
    amount: number | string;
    currency: string;
    counterparty_name: string | null;
    booked_at: string | null;
    raw?: unknown;
  },
  eurAmount?: number | null
): TripCostDraft | null {
  const amount = Math.abs(Number(row.amount));
  if (!Number.isFinite(amount) || amount === 0) return null;
  const currency = (row.currency || "EUR").toUpperCase();
  const sign = row.direction === "credit" ? -1 : 1;
  let eur: number | null = null;
  if (currency === "EUR") eur = amount;
  else if (eurAmount != null && Number.isFinite(Number(eurAmount)) && Number(eurAmount) > 0) eur = Number(eurAmount);
  if (eur == null) return null;
  return {
    source: "revolut",
    sourceId: row.id,
    amountEur: round(sign * eur),
    originalAmount: round(amount),
    originalCurrency: currency,
    supplier: (row.counterparty_name || "").trim() || null,
    occurredOn: row.booked_at ? String(row.booked_at).slice(0, 10) : null,
    instrument: revolutInstrument(revolutRawType(row.raw)),
    instrumentDetail: null,
  };
}

function revolutRawType(raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const type = (raw as Record<string, unknown>).type;
  return typeof type === "string" ? type : null;
}

export type SaleLedgerRow = {
  id: string;
  booking_id?: string | null;
  direction: string;
  kind?: string | null;
  status?: string | null;
  currency?: string | null;
  amount: number | string;
  label?: string | null;
  external_id?: string | null;
};

export type SaleLine = {
  transactionId: string;
  /** Carte ou dépense. Nul pour le montant global du séjour, les frais et la remise. */
  itemId: string | null;
  /** `item` carte ou dépense, `stay` montant du séjour, `fee` frais, `discount` remise sans coût. */
  nature: "item" | "stay" | "fee" | "discount";
  label: string;
  sale: number;
};

export function isCommercialDiscountSale(line: Pick<SaleLine, "nature" | "transactionId">) {
  return line.nature === "discount" || line.transactionId === COMMERCIAL_DISCOUNT_LINE_ID;
}

function discountSaleId(id: string) {
  return id === COMMERCIAL_DISCOUNT_LINE_ID ? id : `discount:${id}`;
}

/**
 * Une ligne de vente négative par remise, sans coût, plafonnée à la vente.
 * Ce n’est pas une écriture du grand livre : le crédit y est déjà.
 * La pro forma MB3M, le relevé et le carnet gardent leur ligne, on n’en ajoute pas une seconde.
 * Les lignes de tête gardent leur montant ; les suivantes rétrécissent si la somme dépasse la vente.
 */
export function withCommercialDiscountSales(lines: SaleLine[], cuts: DiscountCut[]): SaleLine[] {
  const rest = lines.filter((line) => !isCommercialDiscountSale(line));
  let room = Math.max(0, round(rest.reduce((sum, line) => sum + line.sale, 0)));
  const added: SaleLine[] = [];
  for (const cut of cuts) {
    const take = Math.min(Math.max(0, round(cut.euros)), room);
    room = round(room - take);
    if (!(take > 0)) continue;
    added.push({
      transactionId: discountSaleId(cut.id),
      itemId: null,
      nature: "discount",
      label: (cut.label || "").trim() || COMMERCIAL_DISCOUNT_LABEL,
      sale: round(-take),
    });
  }
  return [...rest, ...added];
}

/** Une seule remise, le libellé historique. Les tests et l’ancienne colonne passent par ici. */
export function withCommercialDiscountSale(lines: SaleLine[], euros: number): SaleLine[] {
  if (!(Number(euros) > 0)) return lines.filter((line) => !isCommercialDiscountSale(line));
  return withCommercialDiscountSales(lines, [
    { id: COMMERCIAL_DISCOUNT_LINE_ID, label: COMMERCIAL_DISCOUNT_LABEL, euros },
  ]);
}

const ITEM_ID = /:(?:item|expense):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function saleItemId(externalId: string | null | undefined) {
  return externalId?.match(ITEM_ID)?.[1] || null;
}

/** Les ventes d’un dossier : ses débits postés en euros. */
export function saleLines(rows: SaleLedgerRow[], bookingId: string): SaleLine[] {
  return rows
    .filter(
      (row) =>
        row.booking_id === bookingId &&
        row.direction === "debit" &&
        (!row.status || row.status === "posted") &&
        (!row.currency || row.currency.toUpperCase() === "EUR")
    )
    .map((row) => {
      const itemId = saleItemId(row.external_id);
      const rollup =
        row.kind == null
          ? !row.external_id
          : isStayRollupDebit({ direction: row.direction, kind: row.kind, external_id: row.external_id || null });
      const nature: SaleLine["nature"] = itemId ? "item" : rollup ? "stay" : "fee";
      return {
        transactionId: row.id,
        itemId,
        nature,
        label: (row.label || "").trim() || (nature === "stay" ? "Séjour" : "Dépense"),
        sale: round(Number(row.amount)),
      };
    })
    .filter((line) => line.sale > 0);
}

/**
 * Vente lue sur les cartes quand le séjour est encore masqué : rien n’est au grand livre,
 * le tableau ne doit pas rester à 0 €.
 */
export function previewSaleLinesFromItems(
  items: {
    id?: string | null;
    kind?: string | null;
    title?: string | null;
    amount?: number | null;
    lifecycle?: string | null;
    start_at?: string | null;
    details?: Record<string, unknown> | null;
  }[]
): SaleLine[] {
  const active = items.filter((item) => item.id && item.lifecycle !== "cancelled" && item.lifecycle !== "superseded");
  const countedFlights = new Set(
    flightsInStayTotal(active)
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id))
  );
  const lines: SaleLine[] = [];
  for (const item of active) {
    if (item.kind === "flight" && !countedFlights.has(item.id as string)) continue;
    const sale = itemSellingAmount(item);
    if (sale == null || sale <= 0) continue;
    lines.push({
      transactionId: `apercu:${item.id}`,
      itemId: item.id as string,
      nature: "item",
      label: (item.title || "").trim() || "Étape",
      sale,
    });
  }
  return lines;
}

export type AccountedLine = SaleLine & {
  cost: number;
  margin: number;
  costs: TripCost[];
  /**
   * Coût net de la carte, en euros, pour le tableau de rentabilité.
   * Le net MB3M est calculé à part : le plus élevé entre les débits pointés et ce prix d’achat.
   */
  cardCost?: number | null;
};

/**
 * Chaque coût rejoint sa ligne : la carte ou la dépense, sinon le montant global du séjour.
 * Un coût dont la ligne n’est pas au grand livre reste « hors vente ».
 */
export function accountLines(lines: SaleLine[], costs: TripCost[]) {
  const byItem = new Map<string, TripCost[]>();
  const loose: TripCost[] = [];
  for (const cost of costs) {
    if (cost.bookingItemId) {
      const list = byItem.get(cost.bookingItemId) || [];
      list.push(cost);
      byItem.set(cost.bookingItemId, list);
    } else loose.push(cost);
  }
  const stay = lines.find((line) => line.nature === "stay" && !isCommercialDiscountSale(line)) || null;
  const accounted: AccountedLine[] = lines.map((line) => {
    // La remise ne reçoit aucun coût : sa marge est le montant négatif, sans division.
    if (isCommercialDiscountSale(line)) {
      return { ...line, itemId: null, nature: "discount", costs: [], cost: 0, margin: round(line.sale) };
    }
    const own = line.itemId ? byItem.get(line.itemId) || [] : [];
    const attached = line === stay ? [...own, ...loose] : own;
    const cost = round(attached.filter((item) => !tripCostIsPending(item)).reduce((sum, item) => sum + item.amountEur, 0));
    return { ...line, costs: attached, cost, margin: round(line.sale - cost) };
  });
  const unsold: TripCost[] = [];
  for (const [itemId, list] of byItem) {
    if (!lines.some((line) => line.itemId === itemId && !isCommercialDiscountSale(line))) unsold.push(...list);
  }
  if (!stay) unsold.push(...loose);
  return { lines: accounted, unsold };
}

export type TripAccountingTotals = {
  sale: number;
  cost: number;
  margin: number;
  unsoldCost: number;
  /** Euros de remise déjà inclus dans la vente et la marge, via la ligne négative. */
  remise?: number;
};

export function tripTotals(lines: AccountedLine[], unsold: TripCost[]): TripAccountingTotals {
  const sale = round(lines.reduce((sum, line) => sum + line.sale, 0));
  const unsoldCost = round(unsold.filter((cost) => !tripCostIsPending(cost)).reduce((sum, cost) => sum + cost.amountEur, 0));
  const cost = round(lines.reduce((sum, line) => sum + line.cost, 0) + unsoldCost);
  const remise = round(
    lines.filter(isCommercialDiscountSale).reduce((sum, line) => sum + Math.abs(line.sale), 0)
  );
  return {
    sale,
    cost,
    margin: round(sale - cost),
    unsoldCost,
    ...(remise > 0 ? { remise } : {}),
  };
}

/** Chiffres d’une ligne à l’écran. La remise n’a pas de coût : on n’affiche pas 0 €. */
export function saleLineFigures(line: Pick<AccountedLine, "nature" | "sale" | "cost" | "margin">) {
  const discount = line.nature === "discount";
  return {
    sale: line.sale,
    cost: discount ? null : line.cost,
    margin: line.margin,
  };
}

export type TripAccountingState = "a_pointer" | "pointe" | "comptabilise";

/**
 * À pointer : une sortie proposée attend, ou un coût n’a pas de vente.
 * Pointé : tout rattaché, facture préparée.
 * Facturé : facture imprimée, marge à jour. (« Comptabilisé » ne désigne que la ligne du grand livre.)
 */
export function tripAccountingState(input: {
  proposedCount: number;
  unsoldCount: number;
  invoiceNumber: string | null;
  invoicePrinted: boolean;
  marginStale: boolean;
}): TripAccountingState {
  if (input.proposedCount > 0 || input.unsoldCount > 0) return "a_pointer";
  if (input.invoiceNumber && input.invoicePrinted && !input.marginStale) return "comptabilise";
  return "pointe";
}

export const TRIP_ACCOUNTING_LABELS: Record<TripAccountingState, string> = {
  a_pointer: "À pointer",
  pointe: "Pointé",
  comptabilise: "Facturé",
};

/** La recherche des sorties à rattacher. Au-delà, l’écran propose de réessayer. */
export const TRIP_PROPOSAL_WAIT_MS = 20_000;

export function tripProposalStatusCopy(status: "loading" | "error") {
  if (status === "loading") return "Recherche des paiements à rattacher…";
  return "La recherche des paiements à rattacher n’a pas abouti.";
}

/**
 * Tant que les propositions ne sont pas lues, on n’annonce pas « Pointé » ni « Facturé » :
 * une sortie peut encore attendre. Un coût sans vente, lui, est déjà connu.
 */
export function visibleTripState(
  view: { state: TripAccountingState; unsold: readonly unknown[] } | null | undefined,
  proposals: { known: boolean; count: number }
): TripAccountingState | null {
  if (!view) return null;
  if (!proposals.known) return view.unsold.length > 0 ? "a_pointer" : null;
  if (proposals.count > 0 || view.unsold.length > 0) return "a_pointer";
  return view.state;
}

/**
 * Marge par transaction du grand livre, pour la ligne MB3M. Seules les lignes pointées (au moins un coût) y figurent.
 * Le mode de règlement (`settlementLabel`) n’y est pas : il reste dans le CRM, le client lit la facture MB3M.
 */
export function marginByTransaction(lines: AccountedLine[]) {
  const map = new Map<string, { margin: number; suppliers: string[] }>();
  for (const line of lines) {
    // La remise n’entre pas dans la marge MB3M : la pro forma a déjà sa ligne négative.
    if (isCommercialDiscountSale(line) || !line.costs.length) continue;
    const suppliers = [...new Set(line.costs.map((cost) => (cost.supplier || "").trim()).filter(Boolean))];
    map.set(line.transactionId, { margin: line.margin, suppliers });
  }
  return map;
}

const REFERENCE = /\bTB-\d{4}-\d{4}\b/i;

export function referenceInText(text: string | null | undefined) {
  return text?.match(REFERENCE)?.[0]?.toUpperCase() || null;
}

function itemFields(item: CostTargetItem) {
  const details = item.details || {};
  return [item.title, item.supplier, details.hotel_name, details.airline, details.operator].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0
  );
}

/** Mots du libellé, et chaque champ collé (« Air France » → airfrance) pour un commerçant sans espace. */
function itemNames(item: CostTargetItem) {
  const words = new Set<string>();
  const glued: string[] = [];
  for (const field of itemFields(item)) {
    const compact = normalizeMatchText(field);
    if (compact.length >= 3) glued.push(compact);
    for (const token of matchTokens(field)) {
      if (token.length >= 3) words.add(token);
    }
  }
  return { words: [...words], glued };
}

/**
 * Le mot du commerçant est celui du fournisseur, ou l’un commence l’autre (au moins 5 lettres).
 * Pas de sous-chaîne au milieu : « treso » n’est pas dans « Phuket Resort ».
 */
function namesTouch(token: string, name: string) {
  if (token === name) return true;
  const shorter = token.length <= name.length ? token : name;
  const longer = token.length <= name.length ? name : token;
  return shorter.length >= 5 && longer.startsWith(shorter);
}

/** Mots trop courants pour désigner un fournisseur : « spa » ne rapproche pas El Silencio de l’Hivernage. */
const GENERIC_SUPPLIER_WORDS = new Set([
  "hotel", "hotels", "hostel", "spa", "lodge", "lodges", "resort", "resorts", "inn", "suites", "suite",
  "villa", "villas", "palace", "riad", "club", "beach", "golf", "boutique", "collection", "group", "groupe",
  "the", "and", "les", "des", "del", "de", "la", "le", "el", "los", "las", "by", "air", "airline", "airlines",
  "airways", "travel", "trvl", "tours", "voyages", "voyage", "sarl", "sas", "ltd", "llc", "inc", "gmbh", "co",
  "international", "paris", "www", "com", "fr",
  "airport", "airports", "aeroport", "aeroports", "taxi", "taxis", "transfer", "transfers",
  "transfert", "transferts", "vip", "shuttle", "navette",
]);

function supplierTokens(value: string | null | undefined) {
  return matchTokens(value).filter((token) => token.length >= 3 && !GENERIC_SUPPLIER_WORDS.has(token) && !/^\d+$/.test(token));
}

function nameHit(party: string | null | undefined, item: CostTargetItem) {
  const tokens = supplierTokens(party);
  if (!tokens.length) return false;
  const names = itemNames(item);
  if (tokens.some((token) => names.words.some((word) => namesTouch(token, word)))) return true;
  if (tokens.some((token) => names.glued.some((name) => namesTouch(token, name)))) return true;
  const joined = tokens.join("");
  return joined.length >= 5 && names.glued.some((name) => namesTouch(joined, name));
}

function amountHit(amount: number, item: CostTargetItem) {
  const price = Number(item.amount);
  return Number.isFinite(price) && price > 0 && Math.abs(price - Math.abs(amount)) < 0.005;
}

/** La ligne d’un dossier qui ressemble le plus à la sortie : nom du fournisseur, puis montant. */
export function suggestItem(
  booking: CostTargetBooking,
  input: { party: string | null | undefined; amount: number }
): { itemId: string | null; reason: "supplier" | "amount" | null } {
  const active = booking.items.filter((item) => item.lifecycle !== "superseded" && item.lifecycle !== "cancelled");
  const byName = active.find((item) => nameHit(input.party, item));
  if (byName) return { itemId: byName.id, reason: "supplier" };
  const byAmount = active.find((item) => amountHit(input.amount, item));
  if (byAmount) return { itemId: byAmount.id, reason: "amount" };
  return { itemId: null, reason: null };
}

/**
 * Mouvements qui ne se rattachent à aucun voyage : le prélèvement IATA (BSP) regroupe tous les
 * billets d’une période ; le virement de trésorerie vers Pliant (bénéficiaire l’agence elle-même,
 * désignation « treso Rev - pliant ») alimente les cartes. Aucune proposition, rien dans les dossiers.
 */
const SETTLEMENT_PARTY = /\bIATA\b|\bBSP\b|\bPLIANT\b|TRAVEL\s+BUSINESS\s+AGENCY|\bTR[ÉE]SO(?:RERIE)?\b/i;

export function isSettlementParty(text: string | null | undefined) {
  return SETTLEMENT_PARTY.test(text || "");
}

/**
 * Libellé d’un mouvement entre comptes de l’agence, Revolut ou Qonto :
 * trésorerie, poche « EUR Main », virement interne. « To Europe » ne compte pas.
 */
const OWN_ACCOUNT_LABEL =
  /\bEUR\s+MAIN\b|^(?:FROM|TO)\s+EUR\b|\bVIREMENT\s+INTERNE\b|\bENTRE\s+COMPTES\b|\bOWN\s+ACCOUNT\b/i;

/**
 * Virement entre les comptes de l’agence : trésorerie (« treso », « From treso », « To treso »)
 * ou mouvement Revolut à deux jambes sans contrepartie externe (« To EUR Main », Qonto interne).
 * Jamais un règlement fournisseur.
 */
export function isOwnAccountTransfer(input: {
  party?: string | null;
  text?: string | null;
  raw?: unknown;
}) {
  if (isSettlementParty(input.party) || isSettlementParty(input.text)) return true;
  if (OWN_ACCOUNT_LABEL.test(input.party || "") || OWN_ACCOUNT_LABEL.test(input.text || "")) return true;
  const raw = input.raw && typeof input.raw === "object" ? (input.raw as Record<string, unknown>) : null;
  if (!raw) return false;
  const type = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
  if (type !== "transfer") return false;
  const legs = Array.isArray(raw.legs) ? raw.legs : [];
  if (legs.length < 2) return false;
  return legs.every((leg) => {
    if (!leg || typeof leg !== "object") return false;
    const row = leg as Record<string, unknown>;
    if (typeof row.account_id !== "string" || !row.account_id) return false;
    const counterparty = row.counterparty;
    if (!counterparty || typeof counterparty !== "object") return true;
    const accountType = String((counterparty as { account_type?: unknown }).account_type || "").toLowerCase();
    return accountType !== "external";
  });
}

/**
 * Coûts fixes de l’agence : logiciels, IA, hébergement, téléphonie, eSIM. Jamais un coût de
 * voyage : ces sorties ne sont ni proposées ni montrées dans la file. « Free » seul en tête du
 * libellé, pour ne pas prendre un « Duty Free ».
 */
const FIXED_COST_PARTY =
  /\bOPEN ?AI\b|\bCHATGPT\b|\bCURSOR\b|\bVERCEL\b|\bGOOGLE\b|\bANTHROPIC\b|\bCLAUDE\.AI\b|\bPERPLEXITY\b|\bE ?SIMO\b|^\s*FREE\b|\bFREE\s+(?:MOBILE|TELECOM|PRO)\b/i;

export function isFixedCostParty(text: string | null | undefined) {
  return FIXED_COST_PARTY.test(text || "");
}

/** Sortie qui ne concerne aucun voyage : règlement global ou coût fixe. */
export function isNonTripParty(text: string | null | undefined) {
  return isSettlementParty(text) || isFixedCostParty(text);
}

/**
 * Propositions pour une sortie. Montant, date d’autorisation, vol ou hôtel, PNR, e-mail.
 * Un indice faible ne propose rien. Jamais d’écriture : l’agence clique.
 */
export function suggestCostTargets(input: CostMatchInput & { raw?: unknown }, bookings: CostTargetBooking[]): CostSuggestion[] {
  if (isNonTripParty(input.party) || isSettlementParty(input.text) || isOwnAccountTransfer(input)) return [];
  return rankCostTargets(input, bookings);
}

/** Ce que l’agence sait d’une carte Pliant générée depuis un dossier. */
export type OutgoingCardInfo = {
  label: string | null;
  holder: string | null;
  limit: number | null;
  currency: string;
  validFrom: string | null;
  validTo: string | null;
  countries: string[];
  status: string | null;
  bookingReference?: string | null;
  bookingTitle?: string | null;
};

/** Référence, titre du dossier, client titulaire et société. Le numéro seul ne suffit pas. */
export function dossierMatchLabel(face: {
  reference?: string | null;
  title?: string | null;
  clientName?: string | null;
  companyName?: string | null;
}) {
  const client = (face.clientName || "").trim();
  const company = (face.companyName || "").trim();
  const same = client && company && client.localeCompare(company, "fr", { sensitivity: "accent" }) === 0;
  return [(face.reference || "").trim(), (face.title || "").trim(), client, same ? "" : company].filter(Boolean).join(" · ");
}

/** Nom du titulaire, et la société s’il y en a une. */
export function dossierClientLabel(face: { clientName?: string | null; companyName?: string | null }) {
  const client = (face.clientName || "").trim();
  const company = (face.companyName || "").trim();
  if (client && company && client.localeCompare(company, "fr", { sensitivity: "accent" }) !== 0) return `${client} · ${company}`;
  return client || company || null;
}

/** Un rattachement quasi certain : la référence du dossier, ou la carte générée depuis le dossier. */
export const SURE_SUGGESTION_SCORE = 90;

export function isSureSuggestion(hit: { score: number } | null | undefined) {
  return !!hit && hit.score >= SURE_SUGGESTION_SCORE;
}

/** Sortie à rattacher, telle que l’écran la reçoit. */
export type OutgoingLine = {
  source: TripCostSource;
  id: string;
  party: string;
  /** Montant et devise d’origine. */
  amount: number;
  currency: string;
  /** Coût en euros connu (Pliant, ou Revolut en euros). Nul : l’agent le saisit. */
  eurAmount: number | null;
  /** Négatif : remboursement reçu. */
  refund: boolean;
  occurredOn: string | null;
  /** Jour de débit Pliant, s’il diffère de l’autorisation. */
  bookedOn?: string | null;
  /** Quatre derniers chiffres de la carte. */
  last4?: string | null;
  card: string | null;
  text: string;
  kind: string;
  agencyCard: boolean;
  /** Carte Pliant générée depuis un dossier : porteur, plafond, validité, dossier d’origine. */
  cardInfo: OutgoingCardInfo | null;
  /**
   * Autorisation déjà réglée par un débit. La file générale la montre avec cette mention.
   * La liste du dossier ne la reçoit pas. Rien n’est rattaché.
   */
  coveredNote?: string | null;
  suggestions: (CostSuggestion & {
    reference: string;
    title: string;
    itemLabel: string | null;
    clientName: string | null;
    companyName: string | null;
  })[];
};

export function round(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/** Le bloc « Coûts du voyage » de l’onglet Argent, et la lecture MCP. */
export type TripAccountingView = {
  lines: AccountedLine[];
  unsold: TripCost[];
  totals: TripAccountingTotals;
  proposed: OutgoingLine[];
  state: TripAccountingState;
  invoice: {
    number: string | null;
    printed: boolean;
    marginStale: boolean;
    /** Lignes couvertes par une facture imprimée (id de transaction → n°). */
    byTransaction: Record<string, { number: string; printed: boolean }>;
    /** Somme des factures imprimées non annulées par un avoir. */
    printedTotal: number | null;
    /** Chaque pièce numérotée du séjour, imprimée ou pro forma encore ouverte. */
    pieces: { number: string; amount: number; printed: boolean }[];
  };
  anomalies: string[];
};

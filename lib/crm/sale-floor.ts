import { flightAmountIsGroupTotal } from "@/lib/crm/carnet";
import { readStayPriceMode, type StayPriceMode } from "@/lib/crm/card-price";
import { EXPENSE_QUANTITY_KEY, EXPENSE_UNIT_PRICE_KEY, parseExpenseQuantity } from "@/lib/crm/expense-pricing";
import { expenseAwaitsValidation } from "@/lib/crm/expense-validation";
import { flightsInStayTotal, itemSellingAmount } from "@/lib/crm/bookings";
import { roundTripPairs } from "@/lib/crm/flight-roundtrip";
import { statedTicketCount } from "@/lib/crm/item-match";
import { formatMoney } from "@/lib/crm/money";
import { cardTheoreticalCostEur, lineProfitability } from "@/lib/crm/theoretical-cost";
import { isActiveItem, isExtraItemKind, isLedgerExpenseKind } from "@/lib/crm/types";

/**
 * Prix de vente au moins égal au coût.
 * Le coût est celui de la marge : débits rattachés s’il y en a, sinon le coût de la carte en euros.
 * Une vente déjà plus haute ne baisse pas.
 * Vols : un PNR se lit ensemble. Le segment à 0 € (souvent le retour) n’est pas relevé
 * tant que la vente du PNR couvre le coût du PNR. Le complément va sur le segment qui porte déjà le prix,
 * ou sur l’aller s’il n’y en a pas.
 */

export type SaleFloorItem = {
  id: string;
  kind?: string | null;
  title?: string | null;
  amount?: number | string | null;
  details?: Record<string, unknown> | null;
  lifecycle?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  supplier?: string | null;
  /** Débits déjà rattachés à la carte, en euros. */
  debits?: number[];
};

export type SaleFloorRaise = {
  id: string;
  title: string;
  kind: string;
  avant: number | null;
  apres: number;
  cout: number;
  /** Montant à écrire sur la carte (unitaire si le vol n’est pas un total de groupe). */
  amount: number;
  details: Record<string, unknown>;
  includeInLedger: boolean;
  /** Vrai quand d’autres segments du même PNR restent à 0 €. */
  pnrLaisse: boolean;
};

export type SaleFloorPlan = {
  cards: SaleFloorRaise[];
  forfait: { avant: number | null; apres: number } | null;
};

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function cents(value: number) {
  return Math.round(value * 100);
}

function numeric(value: number | string | null | undefined) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function textDetail(details: Record<string, unknown> | null | undefined, key: string) {
  const value = details?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function pnrTokens(row: SaleFloorItem) {
  const raw = `${row.confirmation_ref || ""} ${textDetail(row.details, "pnr")}`;
  return raw
    .split(/[^A-Za-z0-9]+/)
    .map(fold)
    .filter((token) => token.length >= 5);
}

function saleOf(item: SaleFloorItem) {
  const amount = numeric(item.amount);
  return itemSellingAmount({
    kind: item.kind,
    amount,
    details: item.details,
  });
}

/** Coût de la marge, en euros. 0 : rien à couvrir. */
export function cardFloorCostEur(item: Pick<SaleFloorItem, "details" | "debits">) {
  const theoretical = cardTheoreticalCostEur(item.details);
  const debits = (item.debits || []).filter((value) => Number.isFinite(value));
  const line = lineProfitability({
    sale: 0,
    debits,
    cardCost: theoretical,
  });
  return line.cost != null && line.cost > 0 ? round(line.cost) : 0;
}

function covers(sale: number | null, cost: number) {
  return sale != null && cents(sale) >= cents(cost);
}

function byStart(a: SaleFloorItem, b: SaleFloorItem) {
  const order = String(a.start_at || "").localeCompare(String(b.start_at || ""));
  if (order !== 0) return order;
  return a.id.localeCompare(b.id);
}

function flightGroups(flights: SaleFloorItem[]) {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const current = parent.get(id) || id;
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  };
  const union = (left: string, right: string) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent.set(a, b);
  };
  for (const flight of flights) parent.set(flight.id, flight.id);
  const seen = new Map<string, string>();
  for (const flight of flights) {
    for (const token of pnrTokens(flight)) {
      const previous = seen.get(token);
      if (previous) union(previous, flight.id);
      else seen.set(token, flight.id);
    }
  }
  const groups = new Map<string, SaleFloorItem[]>();
  for (const flight of flights) {
    const root = find(flight.id);
    const list = groups.get(root) || [];
    list.push(flight);
    groups.set(root, list);
  }
  return [...groups.values()];
}

function encodeAmount(item: SaleFloorItem, target: number) {
  const extra: Record<string, unknown> = {};
  if (isLedgerExpenseKind(item.kind)) {
    const qty = parseExpenseQuantity(item.details?.[EXPENSE_QUANTITY_KEY]) ?? 1;
    let unit = round(target / qty);
    let stored = round(qty * unit);
    if (cents(stored) < cents(target)) {
      unit = round(unit + 0.01);
      stored = round(qty * unit);
    }
    extra[EXPENSE_UNIT_PRICE_KEY] = unit;
    return { amount: stored, extra };
  }
  if (item.kind !== "flight") return { amount: round(target), extra };
  const count = statedTicketCount(item);
  if (flightAmountIsGroupTotal(item.details) || count == null || count <= 1) {
    return { amount: round(target), extra };
  }
  const targetCents = cents(target);
  const unitCents = Math.round(targetCents / count);
  if (unitCents * count === targetCents) return { amount: unitCents / 100, extra };
  extra.amount_is_total = true;
  return { amount: round(target), extra };
}

function buildRaise(item: SaleFloorItem, target: number, poolCost: number, pnrLaisse: boolean): SaleFloorRaise {
  const avant = saleOf(item);
  const encoded = encodeAmount(item, target);
  const details: Record<string, unknown> = { ...(item.details || {}), ...encoded.extra };
  const expense = isLedgerExpenseKind(item.kind);
  if (!expense) details.price_mode = "avec";
  const apres = itemSellingAmount({ kind: item.kind, amount: encoded.amount, details }) ?? round(target);
  details.prix_releve = {
    avant,
    apres,
    cout: poolCost,
  };
  const awaiting = expenseAwaitsValidation({ kind: item.kind, details });
  return {
    id: item.id,
    title: (item.title || "").trim() || "Prestation",
    kind: item.kind || "other",
    avant,
    apres,
    cout: poolCost,
    amount: encoded.amount,
    details,
    includeInLedger: !awaiting,
    pnrLaisse,
  };
}

function poolSale(flights: SaleFloorItem[]) {
  const legs = flights.map((flight) => ({
    ...flight,
    amount: numeric(flight.amount),
  }));
  const counted = new Set(flightsInStayTotal(legs));
  let sum = 0;
  for (const flight of legs) {
    if (!counted.has(flight)) continue;
    const sale = itemSellingAmount(flight);
    if (sale != null) sum += sale;
  }
  return round(sum);
}

function raiseGroup(flights: SaleFloorItem[], raises: SaleFloorRaise[]) {
  const poolCost = round(flights.reduce((sum, flight) => sum + cardFloorCostEur(flight), 0));
  if (poolCost <= 0) return;
  const current = poolSale(flights);
  if (cents(current) >= cents(poolCost)) return;
  const shortfall = round(poolCost - current);
  const pairs = roundTripPairs(
    flights.map((flight) => ({
      ...flight,
      amount: numeric(flight.amount),
    }))
  );
  const priced = flights.filter((flight) => (saleOf(flight) || 0) > 0).sort(byStart);
  const carrier = priced[0] || [...flights].sort(byStart)[0];
  if (!carrier) return;
  const pair = pairs.find((row) => row.outbound.id === carrier.id || row.inbound.id === carrier.id);
  const outbound = pair ? flights.find((flight) => flight.id === pair.outbound.id) : null;
  const inbound = pair ? flights.find((flight) => flight.id === pair.inbound.id) : null;
  const outSale = outbound ? saleOf(outbound) : null;
  const inSale = inbound ? saleOf(inbound) : null;
  const equal =
    outbound &&
    inbound &&
    outSale != null &&
    inSale != null &&
    cents(outSale) === cents(inSale) &&
    outSale > 0;
  const leavesZero = flights.some((flight) => flight.id !== carrier.id && (saleOf(flight) || 0) <= 0);
  if (equal && outbound && inbound) {
    const next = round((outSale || 0) + shortfall);
    raises.push(buildRaise(outbound, next, poolCost, false));
    raises.push(buildRaise(inbound, next, poolCost, false));
    return;
  }
  raises.push(buildRaise(carrier, round((saleOf(carrier) || 0) + shortfall), poolCost, flights.length > 1 && leavesZero));
}

function raiseOne(item: SaleFloorItem, raises: SaleFloorRaise[]) {
  const cost = cardFloorCostEur(item);
  if (cost <= 0) return;
  const sale = saleOf(item);
  if (covers(sale, cost)) return;
  raises.push(buildRaise(item, cost, cost, false));
}

export function planSaleFloor(
  items: SaleFloorItem[],
  options?: { stayMode?: StayPriceMode; forfaitAmount?: number | null }
): SaleFloorPlan {
  const active = items.filter((item) => isActiveItem(item) && item.kind !== "fee");
  const flights = active.filter((item) => item.kind === "flight");
  const others = active.filter((item) => item.kind !== "flight");
  const cards: SaleFloorRaise[] = [];
  for (const group of flightGroups(flights)) {
    if (group.length > 1 && group.some((flight) => pnrTokens(flight).length > 0)) raiseGroup(group, cards);
    else for (const flight of group) raiseOne(flight, cards);
  }
  for (const item of others) raiseOne(item, cards);
  const stayMode = options?.stayMode || "cartes";
  let forfait: SaleFloorPlan["forfait"] = null;
  if (stayMode === "forfait") {
    const cost = round(
      active
        .filter((item) => !isLedgerExpenseKind(item.kind) && !isExtraItemKind(item.kind))
        .reduce((sum, item) => sum + cardFloorCostEur(item), 0)
    );
    const current = numeric(options?.forfaitAmount);
    if (cost > 0 && !covers(current, cost)) {
      forfait = { avant: current != null && current > 0 ? round(current) : null, apres: cost };
    }
  }
  return { cards, forfait };
}

export function saleFloorMessage(raise: Pick<SaleFloorRaise, "title" | "avant" | "apres" | "pnrLaisse">) {
  const title = raise.title.trim() || "Prestation";
  const created = raise.avant == null || raise.avant <= 0;
  const line = created
    ? `${title} : prix de vente créé à ${formatMoney(raise.apres)}, au niveau du coût.`
    : `${title} : prix de vente relevé de ${formatMoney(raise.avant || 0)} à ${formatMoney(raise.apres)} (coût fournisseur).`;
  if (!raise.pnrLaisse) return line;
  return `${line} Le segment à 0 € du même PNR n’est pas relevé : la vente du PNR couvre le coût.`;
}

export function forfaitFloorMessage(forfait: { avant: number | null; apres: number }) {
  if (forfait.avant == null) return `Prix forfait créé à ${formatMoney(forfait.apres)}, au niveau des coûts.`;
  return `Prix forfait relevé de ${formatMoney(forfait.avant)} à ${formatMoney(forfait.apres)} (somme des coûts).`;
}

export function saleFloorMessages(plan: SaleFloorPlan) {
  const lines = plan.cards.map(saleFloorMessage);
  if (plan.forfait) lines.push(forfaitFloorMessage(plan.forfait));
  return lines;
}

/** Phrase déjà écrite sur la carte, pour l’agent. */
export function saleFloorCardNote(details: Record<string, unknown> | null | undefined) {
  const note = details?.prix_releve;
  if (!note || typeof note !== "object" || Array.isArray(note)) return null;
  const row = note as { avant?: unknown; apres?: unknown };
  const apres = numeric(typeof row.apres === "number" || typeof row.apres === "string" ? row.apres : null);
  if (apres == null || apres <= 0) return null;
  const avant = numeric(typeof row.avant === "number" || typeof row.avant === "string" ? row.avant : null);
  if (avant == null || avant <= 0) return `Prix de vente créé à ${formatMoney(apres)}, au niveau du coût.`;
  return `Prix de vente relevé de ${formatMoney(avant)} à ${formatMoney(apres)}.`;
}

/**
 * Formulaire d’une carte qui n’est pas un vol.
 * Le vol se décide à l’enregistrement, au niveau du PNR.
 */
export function applyFormSaleFloor<T extends { kind?: string | null; amount?: number | null; details?: Record<string, unknown> | null }>(
  item: T,
  amount: number | null,
  details: Record<string, unknown>
): T {
  const cost = cardTheoreticalCostEur(details);
  const next = formSaleFloor({ kind: item.kind, sale: amount, cost });
  if (!next) {
    const cleaned = { ...details };
    if (item.kind !== "flight" && amount != null && cost != null && cents(amount) >= cents(cost)) delete cleaned.prix_releve;
    return { ...item, amount, details: cleaned };
  }
  return {
    ...item,
    amount: next.sale,
    details: {
      ...details,
      price_mode: "avec",
      prix_releve: { avant: amount != null && amount > 0 ? amount : null, apres: next.sale },
    },
  };
}

export function flightFloorHint(kind: string | null | undefined, sale: number | null, details: Record<string, unknown> | null | undefined) {
  if (kind !== "flight") return null;
  const cost = cardTheoreticalCostEur(details);
  if (cost == null || cost <= 0 || covers(sale, cost)) return null;
  return "Vol : le plancher se calcule sur le PNR à l’enregistrement. Un retour à 0 € reste à 0 € si la vente du PNR couvre son coût.";
}

export function formSaleFloor(input: { kind?: string | null; sale: number | null; cost: number | null }) {
  if (input.kind === "flight") return null;
  if (input.cost == null || input.cost <= 0) return null;
  if (covers(input.sale, input.cost)) return null;
  const sale = round(input.cost);
  const message =
    input.sale == null || input.sale <= 0
      ? `Prix de vente relevé à ${formatMoney(sale)} (coût d’achat).`
      : `Prix de vente relevé de ${formatMoney(input.sale)} à ${formatMoney(sale)} (coût d’achat).`;
  return { sale, message };
}

export function readStayFloorMode(booking: { price_mode?: string | null; forfait_amount?: number | string | null } | null) {
  return {
    stayMode: readStayPriceMode(booking),
    forfaitAmount: numeric(booking?.forfait_amount),
  };
}

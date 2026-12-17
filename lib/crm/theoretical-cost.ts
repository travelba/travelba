import { quoteFromBoard, type FxBoard } from "./eur-fx";
import { parseMoney } from "./money";

/**
 * Coût et marge affichés dans le tableau de rentabilité.
 * Le débit réel rattaché remplace le coût de la carte.
 * Sans débit, le coût net saisi sur la carte sert.
 * Ni l’un ni l’autre : coût 0. Une remise n’a pas de coût.
 * Rien n’est écrit. Le net de la pro forma MB3M est décidé à part (le plus élevé des deux).
 */

export type ProfitabilitySource = "real" | "theoretical" | "none";

export type LineProfitability = {
  sale: number;
  /** null : remise, la colonne coût reste vide. */
  cost: number | null;
  margin: number;
  source: ProfitabilitySource;
  /** Coût de la carte à rappeler quand un débit réel d’un autre montant est posé. */
  theoreticalNote: number | null;
};

function round(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function positiveMoney(value: unknown) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const amount = parseMoney(value);
  if (amount == null || amount <= 0) return null;
  return amount;
}

function currencyOf(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "EUR";
  return value.trim().toUpperCase();
}

/**
 * Coût net de la carte, en euros.
 * `supplier_net_eur` d’abord (équivalent déjà saisi, quelle que soit la devise d’origine).
 * Puis `prix_achat_sncf`, en euros.
 * Puis `supplier_net` ou `document_amount` : en euros tels quels, sinon convertis avec le tableau BCE fourni.
 * Sans tableau, une devise étrangère ne devient pas un coût : aucun taux n’est inventé.
 * Un aller-retour SNCF additionne les trajets du même PNR ou du même billet (`railGroupPurchaseEur`).
 * Un débit Pliant déjà pointé reste prioritaire : ce n’est pas cette fonction qui le rattache.
 */
export function cardTheoreticalCostEur(details: Record<string, unknown> | null | undefined, board?: FxBoard | null) {
  if (!details) return null;
  const netEur = positiveMoney(details.supplier_net_eur);
  if (netEur != null) return netEur;
  const sncf = positiveMoney(details.prix_achat_sncf);
  if (sncf != null) return sncf;
  const net = converted(positiveMoney(details.supplier_net), currencyOf(details.supplier_currency), board);
  if (net != null) return net;
  return converted(positiveMoney(details.document_amount), currencyOf(details.document_currency), board);
}

export type PurchaseCard = {
  id?: string | null;
  kind?: string | null;
  confirmation_ref?: string | null;
  details?: Record<string, unknown> | null;
};

function isRailPurchase(card: PurchaseCard) {
  const kind = (card.kind || "").trim().toLowerCase();
  if (kind === "rail" || kind === "train") return true;
  return positiveMoney(card.details?.prix_achat_sncf) != null;
}

function pnrsOf(card: PurchaseCard) {
  const details = card.details || {};
  const raw = [card.confirmation_ref, details.pnr, details.record_locator];
  return new Set(
    raw.flatMap((value) =>
      String(value || "")
        .toUpperCase()
        .split(/[;,/\s]+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 5)
    )
  );
}

function ticketsOf(card: PurchaseCard) {
  const details = card.details || {};
  const raw = details.ticket_numbers ?? details.tickets ?? details.ticket_number ?? details.e_ticket;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return new Set(
    list
      .map((value) => String(value).replace(/\D/g, ""))
      .filter((digits) => digits.length >= 10)
      .map((digits) => digits.slice(-10))
  );
}

/** Même PNR ou même billet, entre deux cartes train. */
export function sharesRailTrip(left: PurchaseCard, right: PurchaseCard) {
  if (!isRailPurchase(left) || !isRailPurchase(right)) return false;
  const leftPnrs = pnrsOf(left);
  for (const pnr of pnrsOf(right)) if (leftPnrs.has(pnr)) return true;
  const leftTickets = ticketsOf(left);
  for (const ticket of ticketsOf(right)) if (leftTickets.has(ticket)) return true;
  return false;
}

/**
 * Coût de la carte, plus les autres trajets du même PNR ou du même billet
 * qui n’ont pas leur propre débit. Chaque carte compte une fois.
 */
export function railGroupPurchaseEur(
  card: PurchaseCard,
  cards: PurchaseCard[],
  billedIds: ReadonlySet<string>,
  board?: FxBoard | null
) {
  const own = cardTheoreticalCostEur(card.details, board);
  if (!isRailPurchase(card)) return own;
  const selfId = (card.id || "").trim();
  const seen = new Set<string>();
  let sum = 0;
  let any = false;
  const members = cards.some((member) => member === card || ((member.id || "").trim() && (member.id || "").trim() === selfId))
    ? cards
    : [card, ...cards];
  members.forEach((member, index) => {
    const id = (member.id || "").trim();
    const key = id || `#${index}`;
    if (seen.has(key)) return;
    const same = member === card || (id && id === selfId);
    if (!same && !sharesRailTrip(card, member)) return;
    if (id && id !== selfId && billedIds.has(id)) return;
    seen.add(key);
    const cost = cardTheoreticalCostEur(member.details, board);
    if (cost == null) return;
    sum = Math.round((sum + cost) * 100) / 100;
    any = true;
  });
  return any ? sum : own;
}

function converted(amount: number | null, currency: string, board?: FxBoard | null) {
  if (amount == null) return null;
  if (currency === "EUR") return amount;
  if (!board) return null;
  return quoteFromBoard(amount, currency, board.date, board).eur;
}

export function lineProfitability(input: {
  sale: number;
  nature?: "item" | "stay" | "fee" | "discount";
  /** Montants des débits réels déjà comptés. Une autorisation en attente n’y entre pas. */
  debits: number[];
  /** Coût net de la carte, en euros. null = non saisi. */
  cardCost: number | null;
}): LineProfitability {
  const sale = round(input.sale);
  if (input.nature === "discount") {
    return { sale, cost: null, margin: sale, source: "none", theoreticalNote: null };
  }
  const debits = input.debits.filter((value) => Number.isFinite(value)).map(round);
  const card = input.cardCost != null && Number.isFinite(input.cardCost) && input.cardCost > 0 ? round(input.cardCost) : null;
  if (debits.length > 0) {
    const cost = round(debits.reduce((sum, value) => sum + value, 0));
    return {
      sale,
      cost,
      margin: round(sale - cost),
      source: "real",
      theoreticalNote: card != null && card !== cost ? card : null,
    };
  }
  if (card != null) {
    return { sale, cost: card, margin: round(sale - card), source: "theoretical", theoreticalNote: null };
  }
  return { sale, cost: 0, margin: sale, source: "none", theoreticalNote: null };
}

/** Somme des coûts effectifs : débit réel s’il y en a un, sinon le coût de la carte. */
export function profitabilityTotals(lines: Pick<LineProfitability, "sale" | "cost" | "source">[]) {
  const sale = round(lines.reduce((sum, line) => sum + line.sale, 0));
  const cost = round(lines.reduce((sum, line) => sum + (line.cost ?? 0), 0));
  const theoreticalCost = round(
    lines.filter((line) => line.source === "theoretical").reduce((sum, line) => sum + (line.cost ?? 0), 0)
  );
  return { sale, cost, margin: round(sale - cost), theoreticalCost };
}

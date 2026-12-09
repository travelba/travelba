import { COMMERCIAL_DISCOUNT_LABEL, COMMERCIAL_DISCOUNT_LINE_ID, type DiscountCut } from "@/lib/crm/commercial-discount";
import { MB3M_ACTIVITY, mb3mChooseActivity, type Mb3mFeeCode } from "@/lib/crm/mb3m-conform";
import { mb3mActivityId, mb3mConfigured, mb3mRealm } from "@/lib/crm/mb3m";
import type { FxBoard } from "@/lib/crm/eur-fx";
import { railGroupPurchaseEur, type PurchaseCard } from "@/lib/crm/theoretical-cost";
import { isAutoTicketingExpense } from "@/lib/crm/ticketing-fee";

/** Facture MB3M ouverte par compte. Le grand livre reste la source des montants. */

export type Mb3mAccountCompany = {
  id: string;
  funding?: string | null;
};

export type Mb3mLedgerRow = {
  id: string;
  direction: "credit" | "debit" | string;
  status?: string | null;
  currency?: string | null;
  amount: number | string;
  label?: string | null;
  billing_company_id?: string | null;
  occurred_on?: string | null;
  external_id?: string | null;
  booking_id?: string | null;
  /** Nature déjà résolue (carte, frais, séjour). */
  chargeKind?: string | null;
};

export type Mb3mAccountLine = {
  transactionId: string;
  label: string;
  amount: number;
  activityId: number | null;
  /**
   * Marge : vente − net. Le net est le plus élevé entre les coûts pointés et le prix d’achat saisi.
   * Sans les deux, la vente entière : l’envoi pose alors le plancher 0,01. Nulle sur un frais d’agence.
   */
  margin?: number | null;
  /** Fournisseurs des coûts, pour la note de la ligne. */
  note?: string | null;
  itemId?: string | null;
  chargeKind?: string | null;
  providerId?: string | null;
  providerName?: string | null;
  refPiece?: string | null;
  /** Billets à 10 chiffres, une ligne SOAP par passager quand la billetterie part. */
  ticketRefs?: string[];
  refCommand?: string | null;
  fareScope?: "france" | "international" | null;
  /** 401 billetterie, 12 hôtel, 13 tourisme, 4 remise. */
  customCode?: Mb3mFeeCode | null;
  agencyProvider?: boolean;
  /** Ancien drapeau : un vol retenu. La billetterie fermée part maintenant en activité 22. */
  held?: boolean;
  supplierReason?: string | null;
  /** Fournisseur absent du catalogue MB3M : la ligne n’est pas bloquée, la page avertit. */
  supplierWarning?: string | null;
  /** Montant global du séjour : hors pièce dès qu’une prestation est détaillée. */
  rollup?: boolean;
  /** Ni débit pointé, ni prix d’achat. L’envoi est refusé. Les frais d’agence ne le portent pas. */
  purchaseMissing?: boolean;
};

/**
 * Marge et fournisseurs par transaction, calculés par la comptabilité du voyage.
 * Le mode de règlement des coûts (carte Pliant, virement Revolut) reste dans le CRM : tout texte
 * envoyé à MB3M (Note de ligne, RefPiece, Notes de pièce) s’imprime sur la facture du client.
 */
export type Mb3mMarginMap = Map<string, { margin: number; suppliers: string[] }>;

export function mb3mLineNote(suppliers: string[]) {
  const names = [...new Set(suppliers.map((name) => name.trim()).filter(Boolean))];
  return names.length ? `Fournisseur : ${names.join(", ")}` : null;
}

/**
 * Activités du fichier agence (12/11/2026).
 * 2 aérien (Amadeus), 1001 achat direct, 27 low cost, 5 train, 7 hôtel, 22 terrestre.
 * Les frais d’agence ne sont pas une activité : ligne Custom. Les frais généraux (14) ne partent jamais.
 * Il n’y a pas d’activité « Prestation complémentaire » ni « Interface GDS ».
 */

export const MB3M_ACTIVITY_TICKETING = MB3M_ACTIVITY.air;
export const MB3M_ACTIVITY_DIRECT = MB3M_ACTIVITY.directTicket;
export const MB3M_ACTIVITY_RAIL = MB3M_ACTIVITY.rail;
export const MB3M_ACTIVITY_LOW_COST = MB3M_ACTIVITY.lowCost;
export const MB3M_ACTIVITY_STANDARD = MB3M_ACTIVITY.land;
export const MB3M_ACTIVITY_PACKAGE = MB3M_ACTIVITY.tourOperator;

export function mb3mAgencyActivityId(kind: string | null | undefined) {
  if (!kind || kind === "package" || kind === "stay") return MB3M_ACTIVITY_PACKAGE;
  return mb3mChooseActivity({ kind });
}

/** La base de test envoie toujours son activité unique. La production suit le fichier agence. */
export function mb3mLineActivityId(kind: string | null | undefined) {
  if (mb3mRealm() === "production") return mb3mAgencyActivityId(kind);
  return mb3mActivityId();
}

/** Ancienne ligne unique du bouton. La facture de dossier envoie une activité par dépense. */
export function mb3mDossierActivityId() {
  if (mb3mRealm() === "production") return MB3M_ACTIVITY_PACKAGE;
  return mb3mActivityId();
}

const ITEM_ID = /:(?:item|expense):([^:\s]+)$/i;

export function withChargeKinds(
  rows: Mb3mLedgerRow[],
  items: { id?: string | null; kind?: string | null; details?: Record<string, unknown> | null }[]
) {
  const byId = new Map(items.flatMap((item) => (item.id ? [[item.id, item] as const] : [])));
  return rows.map((row) => {
    const item = byId.get(row.external_id?.match(ITEM_ID)?.[1] || "");
    return {
      ...row,
      chargeKind:
        row.chargeKind ||
        mb3mChargeKind({
          external_id: row.external_id,
          booking_id: row.booking_id,
          itemKind: item?.kind,
          ticketing: item ? isAutoTicketingExpense(item) : false,
        }),
    };
  });
}

function discountAccountId(id: string) {
  return id === COMMERCIAL_DISCOUNT_LINE_ID ? id : `discount:${id}`;
}

const LEDGER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identifiants de lignes du grand livre. `discount:…` et `remise-commerciale` n’y entrent pas : la colonne est un tableau d’uuid. */
export function mb3mPieceTransactionIds(ids: string[]) {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!LEDGER_UUID.test(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept;
}

function isDiscountAccountLine(line: Mb3mAccountLine) {
  return line.transactionId === COMMERCIAL_DISCOUNT_LINE_ID || line.transactionId.startsWith("discount:");
}

export function mb3mUnbilledLines(
  lines: Mb3mAccountLine[],
  piece: { transactionIds: string[]; lines: { type?: string | null; netPriceTotal?: number | null }[] }
) {
  const covered = new Set(mb3mPieceTransactionIds(piece.transactionIds));
  const discountNets = new Set(
    piece.lines
      .filter((line) => line.type === "Custom" && typeof line.netPriceTotal === "number" && line.netPriceTotal < 0)
      .map((line) => line.netPriceTotal)
  );
  return lines.filter((line) => {
    if (covered.has(line.transactionId)) return false;
    if (isDiscountAccountLine(line) && discountNets.has(line.amount)) return false;
    return true;
  });
}

/** Ligne Custom code 4, montant négatif. Les actions SOAP restent celles déjà autorisées. */
export function commercialDiscountAccountLine(euros: number, label = COMMERCIAL_DISCOUNT_LABEL, id = COMMERCIAL_DISCOUNT_LINE_ID): Mb3mAccountLine {
  return {
    transactionId: discountAccountId(id),
    label: label.trim() || COMMERCIAL_DISCOUNT_LABEL,
    amount: -Math.round(Math.abs(euros) * 100) / 100,
    activityId: null,
    margin: null,
    customCode: "4",
    agencyProvider: true,
    chargeKind: "fee",
    held: false,
    rollup: false,
    supplierReason: null,
  };
}

/** Une ligne négative par remise, sans faire passer le total sous zéro. */
export function withCommercialDiscountLines(lines: Mb3mAccountLine[], cuts: DiscountCut[]) {
  const rest = lines.filter((line) => !isDiscountAccountLine(line));
  let room =
    Math.round(
      rest.filter((line) => !line.held && !line.rollup && line.amount > 0).reduce((sum, line) => sum + line.amount, 0) * 100
    ) / 100;
  const added: Mb3mAccountLine[] = [];
  for (const cut of cuts) {
    const take = Math.min(Math.max(0, Number(cut.euros) || 0), room);
    const euros = Math.round(take * 100) / 100;
    room = Math.round((room - euros) * 100) / 100;
    if (!(euros > 0)) continue;
    added.push(commercialDiscountAccountLine(euros, cut.label, cut.id));
  }
  return [...rest, ...added];
}

/** Ajoute la remise unique sans faire passer le total des lignes sous zéro. */
export function withCommercialDiscountLine(lines: Mb3mAccountLine[], euros: number) {
  if (!(Number(euros) > 0)) return lines.filter((line) => !isDiscountAccountLine(line));
  return withCommercialDiscountLines(lines, [
    { id: COMMERCIAL_DISCOUNT_LINE_ID, label: COMMERCIAL_DISCOUNT_LABEL, euros },
  ]);
}

/** Dépenses postées du dossier, avec l’activité de chaque ligne. Le net provisoire vient du prix d’achat saisi. */
export function mb3mDossierLines(
  rows: Mb3mLedgerRow[],
  items: PurchaseItem[],
  margins?: Mb3mMarginMap | null,
  board?: FxBoard | null
) {
  return mb3mAccountLines(withChargeKinds(rows, items), null, false, mb3mMarginsWithPurchase(rows, items, margins, board));
}

export function mb3mChargeKind(row: {
  external_id?: string | null;
  booking_id?: string | null;
  itemKind?: string | null;
  ticketing?: boolean;
}) {
  const external = row.external_id || "";
  if (external.endsWith(":agency-commission") || external.endsWith(":ticketing-fee") || row.ticketing) return "fee";
  if (row.itemKind) return row.itemKind;
  if (row.booking_id) return "package";
  return "fee";
}

export type Mb3mAccountBucket = {
  companyId: string | null;
};

const OPEN_NONE = "00000000-0000-0000-0000-000000000000";

/** Vide : personne. Cette liste est le client pilote. */
export function mb3mAccountSyncAllowed(customerId: string) {
  if (!mb3mConfigured()) return false;
  if (mb3mRealm() !== "production" && !mb3mActivityId()) return false;
  const allow = (process.env.MB3M_SYNC_CUSTOMER_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return allow.includes(customerId);
}

export function mb3mAccountsSplit(companies: Mb3mAccountCompany[]) {
  const kinds = new Set(companies.map((company) => company.funding).filter((kind) => kind === "advance" || kind === "pro"));
  return kinds.has("advance") && kinds.has("pro");
}

export function mb3mOpenAccountKey(customerId: string, companyId: string | null) {
  return `${customerId}:${companyId || OPEN_NONE}`;
}

function euros(row: Mb3mLedgerRow) {
  const currency = (row.currency || "EUR").trim().toUpperCase();
  return !currency || currency === "EUR";
}

function posted(row: Mb3mLedgerRow) {
  return !row.status || row.status === "posted";
}

function cents(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * Net fournisseur d’une prestation, en euros.
 * Les deux existent : le plus élevé. Un seul : celui-là. Aucun : null, et l’envoi est refusé.
 * `pointedEur` null = aucun débit pointé. Zéro est un coût pointé.
 */
export function mb3mPrestationNet(pointedEur: number | null, purchaseEur: number | null) {
  const pointed = pointedEur != null && Number.isFinite(pointedEur) ? cents(pointedEur) : null;
  const purchase = purchaseEur != null && Number.isFinite(purchaseEur) && purchaseEur > 0 ? cents(purchaseEur) : null;
  if (pointed != null && purchase != null) return cents(Math.max(pointed, purchase));
  if (pointed != null) return pointed;
  return purchase;
}

type PurchaseItem = PurchaseCard;

/**
 * Complète la marge des coûts pointés avec le prix d’achat saisi sur la carte.
 * Un débit pointé plus bas que ce prix ne le remplace pas. Les frais d’agence ne sont pas touchés.
 * La carte des marges d’entrée n’est pas modifiée.
 */
export function mb3mMarginsWithPurchase(
  rows: Mb3mLedgerRow[],
  items: PurchaseItem[],
  margins?: Mb3mMarginMap | null,
  board?: FxBoard | null
): Mb3mMarginMap | null {
  const byId = new Map(items.flatMap((item) => (item.id ? [[item.id, item] as const] : [])));
  const billedIds = new Set<string>();
  for (const row of rows) {
    if (!posted(row) || !euros(row) || row.direction !== "debit") continue;
    const itemId = row.external_id?.match(ITEM_ID)?.[1];
    if (itemId) billedIds.add(itemId);
  }
  const next = new Map(margins ?? []);
  let touched = false;
  for (const row of rows) {
    if (!posted(row) || !euros(row) || row.direction !== "debit") continue;
    const itemId = row.external_id?.match(ITEM_ID)?.[1];
    const item = itemId ? byId.get(itemId) : undefined;
    if (!item) continue;
    if (
      mb3mChargeKind({
        external_id: row.external_id,
        booking_id: row.booking_id,
        itemKind: item.kind,
        ticketing: isAutoTicketingExpense(item),
      }) === "fee"
    ) {
      continue;
    }
    const purchase = railGroupPurchaseEur(item, items, billedIds, board);
    const hit = next.get(row.id);
    if (!hit && purchase == null) continue;
    const amount = cents(Number(row.amount));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const pointed = hit ? cents(amount - hit.margin) : null;
    const net = mb3mPrestationNet(pointed, purchase);
    if (net == null) continue;
    const margin = cents(amount - net);
    if (hit && hit.margin === margin) continue;
    next.set(row.id, { margin, suppliers: hit?.suppliers ?? [] });
    touched = true;
  }
  return touched ? next : (margins ?? null);
}

export function rowInMb3mAccount(row: Mb3mLedgerRow, companyId: string | null, split: boolean) {
  if (!split) return true;
  return (row.billing_company_id || null) === companyId;
}

export function mb3mAccountBuckets(companies: Mb3mAccountCompany[], rows: Mb3mLedgerRow[]): Mb3mAccountBucket[] {
  if (!mb3mAccountsSplit(companies)) return [{ companyId: null }];
  const ids = new Set<string | null>();
  for (const row of rows) {
    if (!posted(row) || !euros(row)) continue;
    ids.add(row.billing_company_id || null);
  }
  if (!ids.size) return [];
  return [...ids].map((companyId) => ({ companyId }));
}

/** Toutes les dépenses en euros déjà postées, y compris les plus anciennes. */
export function mb3mAccountLines(
  rows: Mb3mLedgerRow[],
  companyId: string | null,
  split: boolean,
  margins?: Mb3mMarginMap | null
): Mb3mAccountLine[] {
  return rows
    .filter((row) => posted(row) && euros(row) && row.direction === "debit" && rowInMb3mAccount(row, companyId, split))
    .map((row) => {
      const hit = margins?.get(row.id);
      const amount = Math.round(Number(row.amount) * 100) / 100;
      const chargeKind = row.chargeKind ?? mb3mChargeKind(row);
      return {
        transactionId: row.id,
        label: (row.label || "").trim().slice(0, 120) || "Dépense",
        amount,
        activityId: mb3mLineActivityId(chargeKind),
        itemId: row.external_id?.match(ITEM_ID)?.[1] || null,
        chargeKind,
        // Marge déjà décidée : coûts pointés, ou prix d’achat s’il est plus élevé.
        // Sans les deux, la ligne n’a pas de net : l’envoi est refusé, pas ramené à un centime.
        margin: hit ? Math.round(hit.margin * 100) / 100 : null,
        purchaseMissing: !hit && chargeKind !== "fee",
        note: hit ? mb3mLineNote(hit.suppliers) : null,
      };
    })
    .filter((line) => line.transactionId && line.amount > 0)
    .sort((left, right) => left.transactionId.localeCompare(right.transactionId));
}

export function mb3mAccountBalance(rows: Mb3mLedgerRow[], companyId: string | null, split: boolean) {
  return rows.reduce((sum, row) => {
    if (!posted(row) || !euros(row) || !rowInMb3mAccount(row, companyId, split)) return sum;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) return sum;
    return sum + (row.direction === "credit" ? amount : -amount);
  }, 0);
}

/** La marge entre dans la signature : un débit pointé qui dépasse le prix d’achat provisoire remplace une pro forma non imprimée. */
/**
 * Signature des lignes telles qu’elles partent vers MB3M. Avec une marge, le net envoyé
 * (vente − marge) en fait partie : une pièce ouverte émise sous l’ancien découpage est remplacée.
 */
export function mb3mLineSignature(lines: Mb3mAccountLine[]) {
  return lines
    .map((line) => {
      const base = `${line.transactionId}:${line.amount.toFixed(2)}:${line.label}:${line.activityId ?? ""}`;
      if (line.margin == null) return base;
      const net = Math.round((line.amount - line.margin) * 100) / 100;
      return `${base}:n${net.toFixed(2)}:m${line.margin.toFixed(2)}`;
    })
    .join("|");
}

/** Une pièce imprimée dont les lignes (marge comprise) ne correspondent plus : « Marge à corriger ». */
export function mb3mPieceStale(piece: { transactionIds: string[]; signature: string | null }, lines: Mb3mAccountLine[]) {
  if (!piece.signature || !piece.transactionIds.length) return false;
  const held = new Set(lines.filter((line) => line.held).map((line) => line.transactionId));
  if (piece.transactionIds.some((id) => held.has(id))) return false;
  const ids = new Set(piece.transactionIds);
  const current = lines.filter((line) => ids.has(line.transactionId));
  if (current.length !== piece.transactionIds.length) return false;
  // Les signatures du 15/10/2026 portaient le règlement derrière « :§ » ; il ne compte plus.
  return mb3mLineSignature(current) !== piece.signature.replace(/:§[^|]*/g, "");
}

/** Tant que la facture n’est pas émise, un écart de lignes la remplace. Une liste vide l’annule. */
export function mb3mInvoiceAction(current: Mb3mAccountLine[] | null, next: Mb3mAccountLine[]) {
  if (!current) return next.length ? ("create" as const) : ("keep" as const);
  if (!next.length) return "clear" as const;
  if (mb3mLineSignature(current) === mb3mLineSignature(next)) return "keep" as const;
  return "replace" as const;
}

export function mb3mFactureMention(number: string, issued: boolean) {
  const piece = number.trim();
  if (issued) return { text: `Facture MB3M n° ${piece}`, openPdf: true };
  return { text: `Comptabilisé dans MB3M · Facture n° ${piece}`, openPdf: false };
}

/**
 * Lien sous une ligne du grand livre. Une facture Amadeus n’apparaît que si elle est émise,
 * avec le PDF. Une pro forma CRM reste visible pour l’agence.
 */
export function mb3mLedgerMention(input: {
  kind: string | null;
  number: string;
  printed: boolean;
  preview: boolean;
  href: string | null;
  bookingId: string | null;
}): { text: string; href: string | null } | null {
  const number = input.number.trim();
  if (!number) return null;
  const gds = input.kind === "gds";
  if (gds && !input.printed) return null;
  if (!input.printed && !input.preview) return null;
  if (input.printed) {
    return { text: gds ? `Facture n° ${number}` : mb3mFactureMention(number, true).text, href: input.href };
  }
  return { text: `Facture pro forma n° ${number}`, href: input.bookingId ? mb3mProformaHref(input.bookingId) : null };
}

export function mb3mFactureHref(path: string, number: string) {
  const name = encodeURIComponent(`Facture MB3M n° ${number.trim()}.pdf`);
  return `/api/files?path=${encodeURIComponent(path)}&inline=1&name=${name}`;
}

export function mb3mProformaHref(bookingId: string) {
  return `/api/admin/bookings/${bookingId}/mb3m`;
}

export function mb3mStaySpan(rows: Mb3mLedgerRow[], companyId: string | null, split: boolean) {
  const days = rows
    .filter((row) => posted(row) && row.direction === "debit" && rowInMb3mAccount(row, companyId, split))
    .map((row) => (row.occurred_on || "").slice(0, 10))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort();
  const today = new Date().toISOString().slice(0, 10);
  const start = days[0] || today;
  const end = days.at(-1) || start;
  return { start, end: end < start ? start : end };
}

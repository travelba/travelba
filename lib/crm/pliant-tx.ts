const SECRET_KEYS = new Set(["pan", "cvv", "cvc", "cardnumber", "pin"]);

export type PliantTransactionRow = {
  pliant_transaction_id: string;
  card_id: string | null;
  status: string | null;
  type: string | null;
  merchant: string | null;
  billing_cents: number | null;
  billing_currency: string | null;
  transaction_cents: number | null;
  transaction_currency: string | null;
  booked_at: string | null;
  card_label: string | null;
  card_last4: string | null;
  holder_name: string | null;
  category: string | null;
  comment: string | null;
  raw: Record<string, unknown>;
};

export type PliantStayRef = {
  cardId: string;
  bookingId: string;
  reference: string | null;
  title?: string | null;
  client?: string | null;
  company?: string | null;
  last4: string | null;
};

export type PliantDossierFace = {
  reference: string | null;
  title: string | null;
  client: string | null;
  company: string | null;
};

/** Dossier et client d’abord, le porteur Pliant (membre de l’agence) en dernier. */
export function pliantExpenseCaption(input: {
  holderName?: string | null;
  type?: string | null;
  category?: string | null;
  comment?: string | null;
  dossier?: PliantDossierFace | null;
}) {
  const stay = [input.dossier?.reference, input.dossier?.title]
    .map((value) => (value || "").trim())
    .filter(Boolean)
    .join(" · ");
  const client = (input.dossier?.client || "").trim();
  const company = (input.dossier?.company || "").trim();
  const same = client && company && client.localeCompare(company, "fr", { sensitivity: "accent" }) === 0;
  const who = [client, same ? "" : company].filter(Boolean).join(" · ");
  const detailBits = [pliantTypeLabel(input.type || null), pliantCategoryLabel(input.category || null), (input.comment || "").trim()].filter(
    (value): value is string => Boolean(value)
  );
  const holder = (input.holderName || "").trim();
  if (!stay && !who) {
    return { stay: "", who: "", detail: [holder, ...detailBits].filter(Boolean).join(" · ") };
  }
  return { stay, who, detail: [...detailBits, holder].filter(Boolean).join(" · ") };
}

export type PliantDossierLink = { cardId: string; bookingId: string; last4?: string | null };
export type PliantDossierBooking = {
  id: string;
  reference: string | null;
  title: string | null;
  destination: string | null;
  customerId: string | null;
  companyId: string | null;
};
export type PliantDossierPerson = { id: string; name: string; companyName: string | null };
export type PliantDossierCompany = { id: string; name: string | null };

/** Une carte, un dossier : la première source gagne (carte du dossier, puis registre, puis hôtel). */
export function pliantDossierLabels(input: {
  links: PliantDossierLink[];
  bookings: PliantDossierBooking[];
  people: PliantDossierPerson[];
  companies: PliantDossierCompany[];
}): PliantStayRef[] {
  const bookings = new Map(input.bookings.map((row) => [row.id, row]));
  const people = new Map(input.people.map((row) => [row.id, row]));
  const companies = new Map(input.companies.map((row) => [row.id, (row.name || "").trim()]));
  const byCard = new Map<string, PliantStayRef>();
  for (const link of input.links) {
    if (!link.cardId || !link.bookingId) continue;
    const booking = bookings.get(link.bookingId);
    if (!booking) continue;
    const person = booking.customerId ? people.get(booking.customerId) : undefined;
    const billed = booking.companyId ? companies.get(booking.companyId) || "" : "";
    const company = billed || (person?.companyName || "").trim();
    const client = (person?.name || "").trim();
    const next: PliantStayRef = {
      cardId: link.cardId,
      bookingId: booking.id,
      reference: (booking.reference || "").trim() || null,
      title: (booking.title || booking.destination || "").trim() || null,
      client: client || null,
      company: company && client.localeCompare(company, "fr", { sensitivity: "accent" }) !== 0 ? company : company && !client ? company : null,
      last4: link.last4 && /^\d{4}$/.test(link.last4) ? link.last4 : null,
    };
    const prev = byCard.get(link.cardId);
    if (!prev) {
      byCard.set(link.cardId, next);
      continue;
    }
    if (prev.bookingId !== next.bookingId) continue;
    if (!prev.last4 && next.last4) prev.last4 = next.last4;
  }
  return [...byCard.values()];
}

const INBOUND = new Set(["REFUND", "CHARGEBACK", "RECHARGE"]);

export const PLIANT_TYPE_LABELS: Record<string, string> = {
  PURCHASE: "Achat",
  CASH_WITHDRAWAL: "Retrait",
  REFUND: "Remboursement",
  CHARGEBACK: "Contestation",
  RECHARGE: "Recharge",
  STATUS_INQUIRY: "Vérification",
};

export const PLIANT_STATUS_LABELS: Record<string, string> = {
  PENDING: "En attente",
  CONFIRMED: "Confirmée",
  DECLINED: "Refusée",
  REVERSED: "Annulée",
  BOOKED: "Débitée",
};

export const PLIANT_CATEGORY_LABELS: Record<string, string> = {
  ADVERTISING_AND_MARKETING: "Publicité",
  COMPUTING_AND_SOFTWARE: "Logiciels",
  EDUCATION_AND_TRAINING: "Formation",
  ELECTRONICS_AND_IT_EQUIPMENT: "Équipement",
  ENTERTAINMENT_AND_WELLNESS: "Loisirs",
  FOOD_AND_DRINKS: "Restaurants",
  GIFTS_AND_VOUCHERS: "Cadeaux",
  MATERIALS_AND_PACKAGING: "Fournitures",
  OFFICE_SUPPLIES_AND_EQUIPMENT: "Bureau",
  SERVICES: "Services",
  TRAVEL_AND_ACCOMMODATION: "Voyage et hébergement",
  HEALTHCARE: "Santé",
  OTHER: "Autre",
};

export function pliantTypeLabel(type: string | null) {
  if (!type) return "Mouvement";
  return PLIANT_TYPE_LABELS[type] || type;
}

export function pliantStatusLabel(status: string | null) {
  if (!status) return "Inconnu";
  return PLIANT_STATUS_LABELS[status] || status;
}

/** Motifs Pliant (`declineReason.type`) en français. Un code inconnu reste « Paiement refusé ». */
export const PLIANT_DECLINE_LABELS: Record<string, string> = {
  CARD_ACCEPTANCE_NOT_ALLOWED: "Mode d’acceptation refusé",
  CARD_CONTROLS_DATETIME_LOCKED: "Carte fermée à cette date ou cette heure",
  CREDIT_ORG_LIMIT_EXCEEDED: "Plafond du compte dépassé",
  DECLINE_REASON_NOT_DETECTED: "Motif non précisé",
  DISALLOWED_MCC: "Catégorie de commerçant refusée",
  DO_NOT_HONOUR: "Paiement refusé par le réseau",
  EXCEED_ATM_AMOUNT_VELOCITY_LIMIT: "Plafond de retrait dépassé",
  EXCEED_AMOUNT_VELOCITY_LIMIT: "Plafond de montant dépassé",
  EXCEED_FREQUENCY_VELOCITY_LIMIT: "Trop de paiements",
  EXPIRED_CARD: "Carte expirée",
  INCORRECT_CVV2: "Cryptogramme incorrect",
  INCORRECT_EXPIRY_DATE: "Date d’expiration incorrecte",
  INCORRECT_PIN: "Code incorrect",
  INSUFFICIENT_FUNDS: "Plafond ou solde insuffisant",
  INSUFFICIENT_FUNDS_GPS: "Plafond ou solde insuffisant",
  INVALID_AMOUNT: "Montant refusé",
  INVALID_CARD_NUMBER: "Numéro de carte refusé",
  ISSUER_INOPERATIVE: "Émetteur indisponible",
  LOCKED_CARD: "Carte bloquée",
  LOST_CARD: "Carte déclarée perdue",
  MONTHLY_CARD_LIMIT_EXCEEDED: "Plafond mensuel dépassé",
  PENDING_CARD: "Carte pas encore active",
  PIN_TRIES_EXCEEDED: "Trop de codes incorrects",
  PIN_VALIDATION_FAILURE: "Code refusé",
  POSTAL_CODE_NOT_ALLOWED: "Code postal refusé",
  PREFUND_ORG_LIMIT_EXCEEDED: "Plafond du compte dépassé",
  SCA_REQUIRED_PHYSICAL: "Authentification 3DS exigée",
  SCA_REQUIRED_PHYSICAL_OFFLINE: "Authentification 3DS exigée",
  SCA_REQUIRED_PHYSICAL_ONLINE: "Authentification 3DS exigée",
  SCA_REQUIRED_VIRTUAL: "Authentification 3DS exigée : le commerçant ne l’a pas lancée",
  SINGLE_USE_CARD: "Carte déjà utilisée",
  STOLEN_CARD: "Carte déclarée volée",
  TERMINATED_CARD: "Carte supprimée",
  TRANSACTION_LIMIT_EXCEEDED: "Montant au-dessus du plafond",
  TRANSACTION_TYPE_NOT_ALLOWED: "Type de paiement refusé",
  TRANSACTION_CATEGORY_NOT_ALLOWED: "Catégorie refusée",
  TRANSACTION_MERCH_STRING_NOT_ALLOWED: "Commerçant refusé",
  TRANSACTION_MERCHIDDE42_NOT_ALLOWED: "Commerçant refusé",
  TRANSACTION_MCC_NOT_ALLOWED: "Catégorie de commerçant refusée",
};

function declineText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** `raw.declineReason.type`, ou un équivalent déjà stocké. */
export function pliantDeclineCode(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const nodes = [row.declineReason, row.decline_reason, row.rejectionReason, row.statusReason];
  for (const node of nodes) {
    if (typeof node === "string" && node.trim()) return node.trim().toUpperCase();
    if (node && typeof node === "object" && !Array.isArray(node)) {
      const type = declineText((node as Record<string, unknown>).type) || declineText((node as Record<string, unknown>).code);
      if (type) return type.toUpperCase();
    }
  }
  const flat = declineText(row.declineReasonType) || declineText(row.decline_reason_type);
  return flat ? flat.toUpperCase() : null;
}

export function pliantDeclineMotif(raw: unknown) {
  const code = pliantDeclineCode(raw);
  if (!code) return null;
  return PLIANT_DECLINE_LABELS[code] || "Paiement refusé";
}

/** Ligne admin : « Refusé : motif ». Null si le paiement n’est pas un refus. */
export function pliantRefusalLabel(status: string | null, raw: unknown) {
  if ((status || "").toUpperCase() !== "DECLINED") return null;
  return `Refusé : ${pliantDeclineMotif(raw) || "Motif non précisé"}`;
}

/** État MCP. Un refus n’est jamais proposé au rattachement. */
export function pliantDebitState(status: string | null, matchStatus: string | null) {
  if ((status || "").toUpperCase() === "DECLINED") {
    return { etat: "refusé" as const, proposable: false };
  }
  const etat = matchStatus === "matched" ? "rattachée" : matchStatus === "ignored" ? "hors voyage" : "à pointer";
  return { etat, proposable: etat === "à pointer" };
}

export function pliantCategoryLabel(category: string | null) {
  if (!category) return null;
  return PLIANT_CATEGORY_LABELS[category] || category;
}

/** Libellé saisi sur la carte, et la carte elle-même (4 derniers chiffres). */
export function pliantCardDisplay(label: string | null, last4: string | null) {
  const name = label?.trim() || "";
  return {
    label: name || "Sans libellé",
    number: last4 ? `•••• ${last4}` : "Carte inconnue",
  };
}

export function pliantStatusTone(status: string | null): "sky" | "green" | "amber" | "red" | "navy" | "gold" {
  if (status === "DECLINED") return "red";
  if (status === "PENDING") return "amber";
  if (status === "REVERSED") return "gold";
  if (status === "CONFIRMED" || status === "BOOKED") return "green";
  return "navy";
}

/** Centimes signés : un achat sort, un remboursement rentre. */
export function pliantSignedCents(type: string | null, cents: number | null) {
  if (cents == null || !Number.isFinite(cents)) return null;
  const abs = Math.abs(Math.round(cents));
  if (abs === 0) return 0;
  return type && INBOUND.has(type) ? abs : -abs;
}

export function pliantStayForCard(cardId: string | null, stays: PliantStayRef[]) {
  if (!cardId) return null;
  return stays.find((row) => row.cardId === cardId) || null;
}

export function pliantSyncSummary(fetched: number, autoMatched = 0) {
  const lus = fetched > 1 ? `${fetched} mouvements lus` : `${fetched} mouvement lu`;
  const base = `Synchronisation terminée : ${lus}.`;
  if (!autoMatched) return base;
  const rapproches = autoMatched > 1 ? `${autoMatched} dépenses rapprochées` : "1 dépense rapprochée";
  return `${base} ${rapproches}.`;
}

/**
 * Date d’autorisation de la carte. Pliant `createdAt` précède souvent le débit (`confirmedAt`,
 * stocké dans `booked_at`).
 */
export function pliantAuthorizationAt(raw: unknown, bookedAt?: string | null) {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const created = typeof row.createdAt === "string" ? row.createdAt : typeof row.created_at === "string" ? row.created_at : "";
  const authorized = typeof row.authorizedAt === "string" ? row.authorizedAt : typeof row.authorized_at === "string" ? row.authorized_at : "";
  const pick = created || authorized || bookedAt || "";
  return pick ? pick.slice(0, 10) : null;
}

export function mapPliantTransaction(payload: unknown): PliantTransactionRow | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as Record<string, unknown>;
  const id = text(row.transactionId) || text(row.id);
  if (!id) return null;
  const billing = money(row.billingAmount);
  const transaction = money(row.transactionAmount);
  return {
    pliant_transaction_id: id,
    card_id: text(row.cardId),
    status: text(row.status),
    type: text(row.type),
    merchant: merchantName(row),
    billing_cents: billing.cents,
    billing_currency: billing.currency,
    transaction_cents: transaction.cents,
    transaction_currency: transaction.currency,
    booked_at: text(row.confirmedAt) || text(row.authorizedAt) || text(row.createdAt),
    card_label: clip(text(row.cardLabel), 80),
    card_last4: fourDigits(row.cardLast4),
    holder_name: clip(text(row.holderName), 120),
    category: text(row.category),
    comment: clip(text(row.comment), 200),
    raw: scrubPliantPayload(row),
  };
}

/** Ajoute le libellé de carte et le porteur, sans copier le numéro complet. */
export function annotatePliantPayload(payload: unknown, card: unknown, holder: unknown) {
  if (!payload || typeof payload !== "object") return payload;
  const row = { ...(payload as Record<string, unknown>) };
  const face = pliantCardFace(card);
  if (face.label) row.cardLabel = face.label;
  if (face.last4) row.cardLast4 = face.last4;
  const holderName = pliantHolderName(holder);
  if (holderName) row.holderName = holderName;
  return row;
}

export type PliantMoney = { value: number; currency: string };

export type PliantCardLimits = {
  limitCents: number | null;
  transactionLimitCents: number | null;
  currency: string | null;
  transactionCurrency: string | null;
  maxTransactionCount: number | null;
};

export const PLIANT_LIMIT_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL", "TOTAL"] as const;
export type PliantLimitFrequency = (typeof PLIANT_LIMIT_FREQUENCIES)[number];

export type PliantCardLive = {
  pliant_card_id: string | null;
  libelle: string | null;
  fin: string | null;
  titulaire: string | null;
  statut: string | null;
  cardholder_id: string | null;
  plafond_centimes: number | null;
  plafond_euros: number | null;
  montant_transaction_centimes: number | null;
  montant_transaction_euros: number | null;
  consomme_centimes: number | null;
  consomme_euros: number | null;
  disponible_centimes: number | null;
  disponible_euros: number | null;
  devise: string | null;
  periode: PliantLimitFrequency | null;
  periode_fin: string | null;
  renouvellement: string | null;
  max_transactions: number | null;
};

const FREQUENCY_SET = new Set<string>(PLIANT_LIMIT_FREQUENCIES);

export function pliantLimitFrequency(value: unknown): PliantLimitFrequency | null {
  if (typeof value !== "string") return null;
  const frequency = value.trim().toUpperCase();
  return FREQUENCY_SET.has(frequency) ? (frequency as PliantLimitFrequency) : null;
}

function eurosFromCents(cents: number | null) {
  if (cents == null || !Number.isFinite(cents)) return null;
  return cents / 100;
}

function isoDay(value: unknown) {
  const raw = text(value);
  return raw ? raw.slice(0, 40) : null;
}

/**
 * Corps de `PUT /cards/limits/{cardId}`.
 * Le plafond et le montant d’un achat partent ensemble.
 * Sans fréquence, le corps garde `TOTAL` : c’est le plafond des cartes de dossier.
 * Une carte générale passe la fréquence déjà lue (`MONTHLY`, etc.).
 * Le nombre de transactions n’est envoyé que s’il est déjà connu : l’omettre lève le plafond de nombre.
 * Aucun contrôle supplémentaire (commerçant, catégorie, lieu). `additionalLimits` n’est pas envoyé.
 */
export function pliantLimitUpdateBody(input: {
  limit: PliantMoney;
  transactionLimit?: PliantMoney;
  count: number | null;
  frequency?: PliantLimitFrequency | null;
}) {
  const perTransaction = input.transactionLimit || input.limit;
  const body: Record<string, unknown> = {
    limit: { value: input.limit.value, currency: input.limit.currency },
    transactionLimit: { value: perTransaction.value, currency: perTransaction.currency },
    limitRenewFrequency: input.frequency || "TOTAL",
  };
  if (typeof input.count === "number" && Number.isInteger(input.count) && input.count >= 1) {
    body.maxTransactionCount = input.count;
  }
  return body;
}

/** Carte Pliant sans PAN, sans expiration, sans CVV. */
export function pliantCardLive(card: unknown, holderName?: string | null): PliantCardLive {
  const row = limitRecord(card);
  const face = pliantCardFace(row);
  const limits = pliantCardLimits(row);
  const spent = moneyLimit(row?.spendingBalance);
  const spentCents = spent.cents == null ? null : Math.abs(spent.cents);
  const available = moneyLimit(row?.availableBalance);
  const currency = limits.currency || spent.currency || available.currency || limits.transactionCurrency;
  const holder =
    clip(holderName || null, 120) ||
    clip([text(row?.customFirstName), text(row?.customLastName)].filter(Boolean).join(" ") || null, 120);
  return {
    pliant_card_id: face.id,
    libelle: face.label,
    fin: face.last4,
    titulaire: holder,
    statut: pliantCardStatusValue(row),
    cardholder_id: text(row?.cardholderId),
    plafond_centimes: limits.limitCents,
    plafond_euros: eurosFromCents(limits.limitCents),
    montant_transaction_centimes: limits.transactionLimitCents,
    montant_transaction_euros: eurosFromCents(limits.transactionLimitCents),
    consomme_centimes: spentCents,
    consomme_euros: eurosFromCents(spentCents),
    disponible_centimes: available.cents,
    disponible_euros: eurosFromCents(available.cents),
    devise: currency,
    periode: pliantLimitFrequency(row?.limitRenewFrequency),
    periode_fin: isoDay(row?.limitPeriodEnd),
    renouvellement: isoDay(row?.limitRenewDate),
    max_transactions: limits.maxTransactionCount,
  };
}

/** Montant par achat d’une carte générale : on ne l’aligne que s’il suivait déjà le plafond. */
export function pliantGeneralTransactionLimit(currentLimit: number | null, currentTransaction: number | null, nextLimit: number) {
  if (currentTransaction == null || currentTransaction === currentLimit) return nextLimit;
  if (currentTransaction > nextLimit) return nextLimit;
  return currentTransaction;
}

export function pliantGeneralLimitsApplied(
  card: unknown,
  expected: { limit: PliantMoney; transactionLimit: PliantMoney; frequency: PliantLimitFrequency }
):
  | { ok: true }
  | {
      ok: false;
      limitCents: number | null;
      transactionLimitCents: number | null;
      frequency: PliantLimitFrequency | null;
    } {
  const read = pliantCardLive(card);
  const amounts = pliantLimitsApplied(card, expected);
  if (amounts.ok && read.periode === expected.frequency) return { ok: true };
  return {
    ok: false,
    limitCents: read.plafond_centimes,
    transactionLimitCents: read.montant_transaction_centimes,
    frequency: read.periode,
  };
}

export function pliantGeneralLimitMismatchMessage(read: {
  limitCents: number | null;
  transactionLimitCents: number | null;
  frequency: PliantLimitFrequency | null;
}) {
  const period = read.frequency || "illisible";
  return `${pliantLimitMismatchMessage(read)} Période relue : ${period}.`;
}

function limitRecord(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const row = payload as Record<string, unknown>;
  const data = row.data;
  if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  return row;
}

function minorUnits(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const amount = Number(value);
    if (Number.isFinite(amount)) return Math.round(amount);
  }
  return null;
}

function moneyLimit(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { cents: null as number | null, currency: null as string | null };
  }
  const row = value as Record<string, unknown>;
  const currency = typeof row.currency === "string" && row.currency.trim() ? row.currency.trim().toUpperCase() : null;
  return { cents: minorUnits(row.value), currency };
}

/** Plafond, montant par transaction et nombre, lus sur une carte Pliant. */
export function pliantCardLimits(card: unknown): PliantCardLimits {
  const row = limitRecord(card);
  const limit = moneyLimit(row?.limit);
  const transaction = moneyLimit(row?.transactionLimit);
  const count = minorUnits(row?.maxTransactionCount);
  return {
    limitCents: limit.cents,
    transactionLimitCents: transaction.cents,
    currency: limit.currency,
    transactionCurrency: transaction.currency,
    maxTransactionCount: count != null && count >= 1 ? count : null,
  };
}

function sameMoney(cents: number | null, currency: string | null, expected: PliantMoney) {
  return cents === expected.value && currency === expected.currency.trim().toUpperCase();
}

/** Vrai seulement si les deux montants relus sont ceux qui viennent d’être demandés. */
export function pliantLimitsApplied(
  card: unknown,
  expected: { limit: PliantMoney; transactionLimit: PliantMoney }
): { ok: true } | { ok: false; limitCents: number | null; transactionLimitCents: number | null } {
  const read = pliantCardLimits(card);
  if (sameMoney(read.limitCents, read.currency, expected.limit) && sameMoney(read.transactionLimitCents, read.transactionCurrency, expected.transactionLimit)) {
    return { ok: true };
  }
  return { ok: false, limitCents: read.limitCents, transactionLimitCents: read.transactionLimitCents };
}

function eurosLabel(cents: number | null) {
  if (cents == null || !Number.isFinite(cents)) return "illisible";
  const abs = Math.abs(Math.round(cents));
  const major = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const minor = String(abs % 100).padStart(2, "0");
  return `${cents < 0 ? "-" : ""}${major},${minor} €`;
}

/** Vrai tant que la relecture n’est pas le plafond demandé. Une seconde lecture rattrape la propagation. */
export function pliantLimitShouldReread(applied: { ok: boolean }) {
  return !applied.ok;
}

/** La relecture ne correspond pas au plafond demandé. */
export function pliantLimitMismatchMessage(read: { limitCents: number | null; transactionLimitCents: number | null }) {
  return `Pliant n’a pas appliqué le nouveau plafond. Plafond relu : ${eurosLabel(read.limitCents)}. Montant par transaction relu : ${eurosLabel(read.transactionLimitCents)}.`;
}

/** Statut Pliant (ACTIVE, LOCKED), jamais le numéro. */
export function pliantCardStatusValue(card: unknown) {
  if (!card || typeof card !== "object") return null;
  const row = card as Record<string, unknown>;
  const status = row.status ?? row.cardStatus;
  if (typeof status !== "string") return null;
  const value = status.trim();
  return value ? value.slice(0, 40) : null;
}

export function pliantCardFace(card: unknown) {
  if (!card || typeof card !== "object") return { id: null as string | null, label: null as string | null, last4: null as string | null };
  const row = card as Record<string, unknown>;
  return {
    id: text(row.cardId) || text(row.id),
    label: clip(text(row.label) || text(row.purpose) || text(row.cardDesignLogoName), 80),
    last4: fourDigits(row.refNum) || fourDigits(row.last4),
  };
}

export function pliantHolderName(holder: unknown) {
  if (!holder || typeof holder !== "object") return null;
  const row = holder as Record<string, unknown>;
  const first = text(row.firstName) || text(row.firstname);
  const last = text(row.lastName) || text(row.lastname);
  const joined = [first, last].filter(Boolean).join(" ");
  return clip(joined || text(row.name), 120);
}

export function pliantHolderId(holder: unknown) {
  if (!holder || typeof holder !== "object") return null;
  const row = holder as Record<string, unknown>;
  return text(row.cardholderId) || text(row.id);
}

export function scrubPliantPayload(value: unknown): Record<string, unknown> {
  const clean = scrub(value);
  return clean && typeof clean === "object" && !Array.isArray(clean) ? (clean as Record<string, unknown>) : {};
}

export function pliantTransactionPage(payload: unknown, limit = 100) {
  if (!payload || typeof payload !== "object") return { rows: [] as unknown[], done: true };
  const body = payload as { data?: unknown; hasNextPage?: boolean };
  const rows = Array.isArray(body.data) ? body.data : [];
  if (body.hasNextPage === false || rows.length === 0) return { rows, done: true };
  if (body.hasNextPage === true) return { rows, done: false };
  return { rows, done: rows.length < limit };
}

function merchantName(row: Record<string, unknown>) {
  const data = row.merchantData;
  if (data && typeof data === "object") {
    const merchant = data as Record<string, unknown>;
    const name = text(merchant.displayName) || text(merchant.name) || text(merchant.cleanName);
    if (name) return name.slice(0, 200);
  }
  const raw = row.merchantRawData;
  if (raw && typeof raw === "object") {
    const merchant = raw as Record<string, unknown>;
    const name =
      text(merchant.descriptionConfirmation) ||
      text(merchant.descriptionAuthorization) ||
      text(merchant.merchantLegalName) ||
      text(merchant.merchantNameOther);
    if (name) return name.slice(0, 200);
  }
  const legacy = text(row.merchantName);
  return legacy ? legacy.slice(0, 200) : null;
}

/** Solde du compte : `availableLimit` de l’organisation, en centimes. Pas le reste d’une carte. */
export function pliantAvailableLimit(payload: unknown): { cents: number; currency: string } | null {
  const row = recordOf(payload);
  if (!row) return null;
  return moneyPair(row.availableLimit) || moneyPair(row.balance);
}

function recordOf(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const data = (payload as { data?: unknown }).data;
  if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  return payload as Record<string, unknown>;
}

function moneyPair(value: unknown): { cents: number; currency: string } | null {
  const parsed = money(value);
  if (parsed.cents == null) return null;
  return { cents: parsed.cents, currency: (parsed.currency || "EUR").toUpperCase().slice(0, 3) || "EUR" };
}

function money(value: unknown) {
  if (!value || typeof value !== "object") return { cents: null as number | null, currency: null as string | null };
  const row = value as Record<string, unknown>;
  const amount = typeof row.value === "number" ? row.value : Number(row.value);
  const currency = text(row.currency);
  if (!Number.isFinite(amount)) return { cents: null, currency };
  return { cents: Math.round(amount), currency };
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function clip(value: string | null, max: number) {
  return value ? value.slice(0, max) : null;
}

function fourDigits(value: unknown) {
  const raw = text(value);
  return raw && /^\d{4}$/.test(raw) ? raw : null;
}

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.has(key.toLowerCase())) continue;
    out[key] = scrub(child);
  }
  return out;
}

const PLIANT_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Chemin Pliant journalisable : identifiants remplacés, requête conservée. */
export function maskPliantPath(path: string) {
  const [pathname, query = ""] = path.split("?");
  const maskedPath = pathname
    .replace(PLIANT_UUID, ":id")
    .replace(/\/(cardholders|cards|organizations|transactions|card-details)\/[^/]+/gi, "/$1/:id");
  const maskedQuery = query
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq < 0) return part;
      const key = part.slice(0, eq);
      if (/id$/i.test(key) || key === "organizationId" || key === "cardholderId" || key === "cardId") return `${key}=:id`;
      return part;
    })
    .join("&");
  return maskedQuery ? `${maskedPath}?${maskedQuery}` : maskedPath;
}

/** Corps d’erreur Pliant, sans PAN ni cryptogramme, coupé pour le journal. */
export function scrubPliantLog(text: string, max = 300) {
  const flat = text.replace(/\s+/g, " ").trim();
  const scrubbed = flat
    .replace(/"(pan|cvv|cvc|csc|cardNumber|card_number|securityCode)"\s*:\s*"[^"]*"/gi, (_match, key: string) => `"${key}":"••••"`)
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, "••••")
    .replace(/\b(cvc|cvv|csc|pan)\s*[:=]?\s*\d{3,4}\b/gi, "$1 •••");
  return scrubbed.length <= max ? scrubbed : scrubbed.slice(0, max);
}

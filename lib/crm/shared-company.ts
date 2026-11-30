import { ibanError, ibanLast4, normalizeIban } from "@/lib/crm/billing";
import { scrubPaymentText } from "@/lib/crm/client-pay";

/**
 * Compte société partagé : un RIB et un mandat pour toutes les dépenses
 * société de tous les membres. Le particulier ne passe jamais par ce RIB.
 * L’IBAN complet ne sort pas d’ici : quatre caractères au plus.
 */

export const SHARED_ROLES = ["admin_payeur", "co_admin", "membre"] as const;
export type SharedRole = (typeof SHARED_ROLES)[number];

export const MANDATE_STATUSES = ["active", "revoked", "failed"] as const;
export type MandateStatus = (typeof MANDATE_STATUSES)[number];

export const RIB_TO_RENEW = "RIB à renouveler";
export const TEAM_RIB_NOTE = "utilisé pour toute l’équipe";

export const JOHN_DALIA_SIRET = "53049523300021";
export const JOHN_DALIA_BILLING_PREFIXES = ["a56b13c7", "ae1b0c08"] as const;
export const JOHN_DALIA_JONATHAN = "661586c3";
export const JOHN_DALIA_BENJAMIN = "bdcec465";
export const JOHN_DALIA_IBAN_LAST4 = "0707";
export const JOHN_DALIA_BEN_BOOKINGS = ["0143", "0144", "0145", "0151"] as const;
export const JOHN_DALIA_JONATHAN_BOOKINGS = ["0146", "0272"] as const;
export const REPRISE_WRITE_REFUSED =
  "Écriture refusée : le SIRET est obligatoire. Seul 53049523300021 (JOHN DALIA) peut être écrit. Les autres lignes restent a_valider.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SharedMember = {
  customerId: string;
  companyId: string;
  role: SharedRole;
  name?: string | null;
  joinedAt?: string | null;
  leftAt?: string | null;
  spendingCap?: number | null;
};

export type SharedLine = {
  customerId: string;
  bookingId?: string | null;
  companyId?: string | null;
  direction: "credit" | "debit";
  amount: number | string;
  status?: string | null;
  currency?: string | null;
  payerKind?: string | null;
  billingCompanyId?: string | null;
  /** Découpe explicite d’un dossier mixte. */
  share?: "company" | "personal" | null;
};

export type SharedPayMethod = "sepa_debit" | "card" | "apple_pay" | "revolut";

export function roundCompanyMoney(amount: number) {
  return Math.round(amount * 100) / 100;
}

export function normalizeSiretKey(value: string | null | undefined) {
  const digits = String(value || "").replace(/\s+/g, "");
  return digits || null;
}

export function parseSharedRole(value: unknown): SharedRole | null {
  const role = String(value || "").trim();
  if (role === "admin_payeur" || role === "co_admin" || role === "membre") return role;
  return null;
}

export function sharedRoleLabel(role: SharedRole | null | undefined) {
  switch (role) {
    case "admin_payeur":
      return "Admin payeur";
    case "co_admin":
      return "Co-admin";
    case "membre":
      return "Membre";
    default:
      return "Aucun rôle";
  }
}

export function canManageSharedCompany(role: SharedRole | null | undefined) {
  return role === "admin_payeur" || role === "co_admin";
}

export function mandateLabel(status: MandateStatus | null | undefined) {
  if (status === "active") return "Mandat actif";
  if (status === "revoked") return RIB_TO_RENEW;
  if (status === "failed") return "Mandat échoué";
  return "Aucun mandat";
}

/** Quatre derniers caractères. Jamais le numéro complet, même si la saisie est invalide. */
export function maskIban(value: unknown) {
  const valid = ibanLast4(value);
  if (valid) return valid;
  const compact = String(value || "").replace(/\s+/g, "").toUpperCase();
  if (compact.length < 4) return null;
  const tail = compact.slice(-4);
  return /^[A-Z0-9]{4}$/.test(tail) ? tail : null;
}

export function scrubIbanText(value: string) {
  return scrubPaymentText(value);
}

export function activeMembership(member: Pick<SharedMember, "leftAt"> | null | undefined, at = Date.now()) {
  if (!member) return false;
  if (!member.leftAt) return true;
  const left = Date.parse(member.leftAt);
  return Number.isFinite(left) && left > at;
}

export function membershipsOf(customerId: string, members: SharedMember[], at = Date.now()) {
  return members.filter((member) => member.customerId === customerId && activeMembership(member, at));
}

/**
 * Homonyme : seul l’identifiant de fiche rattache.
 * Un nom, même unique, ne choisit personne.
 */
export function resolveMemberById(members: SharedMember[], customerId: string | null | undefined) {
  const id = (customerId || "").trim();
  if (!UUID.test(id)) return null;
  return members.find((member) => member.customerId === id) || null;
}

export function lineShare(line: SharedLine): "company" | "personal" | "open" {
  if (line.share === "company" || line.share === "personal") return line.share;
  const marked = line.payerKind === "company" || line.payerKind === "personal" ? line.payerKind : null;
  if (line.direction === "credit" && !marked && !line.billingCompanyId && !line.bookingId && !line.companyId) {
    return "open";
  }
  if (marked === "personal") return "personal";
  if (marked === "company" || line.billingCompanyId || line.companyId) return "company";
  if (line.direction === "debit") return "personal";
  return "open";
}

function postedAmount(line: SharedLine, currency: string) {
  if (line.status && line.status !== "posted") return null;
  if (line.currency && line.currency.toUpperCase() !== currency.toUpperCase()) return null;
  const amount = Number(line.amount);
  return Number.isFinite(amount) ? amount : null;
}

export type MemberExpense = {
  customerId: string;
  name: string;
  role: SharedRole | null;
  left: boolean;
  expenses: number;
};

export type CompanyStatement = {
  companyId: string;
  currency: string;
  companyDebit: number;
  companyCredit: number;
  freeCredit: number;
  /** Montant du prélèvement : dépenses société − crédits société − crédit libre. */
  amount: number;
  personalExcluded: number;
  byMember: MemberExpense[];
};

/**
 * Solde à prélever = lignes en part société de tous les membres, crédit libre déduit.
 * Un dossier particulier, même d’un membre, n’entre pas.
 */
export function sharedCompanyStatement(input: {
  companyId: string;
  members: SharedMember[];
  lines: SharedLine[];
  currency?: string;
}): CompanyStatement {
  const currency = (input.currency || "EUR").toUpperCase();
  const known = new Map(input.members.map((member) => [member.customerId, member]));
  let companyDebit = 0;
  let companyCredit = 0;
  let freeCredit = 0;
  let personalExcluded = 0;
  const spent = new Map<string, number>();

  for (const line of input.lines) {
    const amount = postedAmount(line, currency);
    if (amount == null) continue;
    const share = lineShare(line);
    const tagged = !line.companyId || line.companyId === input.companyId;
    if (!tagged) continue;
    const member = known.get(line.customerId);
    const inCompany = Boolean(member) || line.companyId === input.companyId;
    if (share === "personal") {
      if (inCompany) personalExcluded = roundCompanyMoney(personalExcluded + (line.direction === "debit" ? amount : 0));
      continue;
    }
    if (share === "open") {
      if (line.direction === "credit" && inCompany) freeCredit = roundCompanyMoney(freeCredit + amount);
      continue;
    }
    if (!inCompany) continue;
    if (line.direction === "debit") {
      companyDebit = roundCompanyMoney(companyDebit + amount);
      spent.set(line.customerId, roundCompanyMoney((spent.get(line.customerId) || 0) + amount));
    } else {
      companyCredit = roundCompanyMoney(companyCredit + amount);
    }
  }

  const net = roundCompanyMoney(Math.max(0, companyDebit - companyCredit - freeCredit));
  const byMember: MemberExpense[] = [];
  const seen = new Set<string>();
  for (const member of input.members) {
    if (seen.has(member.customerId)) continue;
    seen.add(member.customerId);
    byMember.push({
      customerId: member.customerId,
      name: (member.name || "").trim() || "Membre",
      role: member.role,
      left: !activeMembership(member),
      expenses: spent.get(member.customerId) || 0,
    });
  }
  for (const [customerId, expenses] of spent) {
    if (seen.has(customerId)) continue;
    byMember.push({ customerId, name: "Membre", role: null, left: false, expenses });
  }
  return {
    companyId: input.companyId,
    currency,
    companyDebit,
    companyCredit,
    freeCredit,
    amount: net,
    personalExcluded,
    byMember,
  };
}

export type CollectionDecision =
  | { ok: true; amount: number; relance: false; mention: string }
  | { ok: false; status: number; error: string; relance: false };

/**
 * Un seul prélèvement pour la société, quel que soit l’admin.
 * Un membre reçoit 403. Un mandat révoqué ne se relance pas.
 * La part déjà engagée ferme le prélèvement, la carte et le virement. Le surplus reste payable.
 */
export function decideSharedCollection(input: {
  role: SharedRole | null;
  method: SharedPayMethod;
  legalName: string;
  statement: Pick<CompanyStatement, "amount">;
  mandate: MandateStatus | null;
  hold: boolean;
  /** Euros déjà engagés (tranches en attente ou à la banque). Absent : `hold` bloque tout le montant. */
  engaged?: number;
  ibanReady: boolean;
}): CollectionDecision {
  const mention = `Encours société ${(input.legalName || "Société").trim()}`;
  const engaged =
    input.engaged == null ? (input.hold ? input.statement.amount : 0) : roundCompanyMoney(Math.max(0, input.engaged));
  const remainder = roundCompanyMoney(Math.max(0, input.statement.amount - engaged));
  if (!canManageSharedCompany(input.role)) {
    return {
      ok: false,
      status: 403,
      relance: false,
      error: "Le prélèvement se lance depuis un admin ou un co-admin de la société.",
    };
  }
  if (remainder < 0.5 && (input.hold || engaged >= 0.5)) {
    return {
      ok: false,
      status: 409,
      relance: false,
      error:
        "Un prélèvement est déjà en cours pour cette société. La carte et le virement sont fermés pour la part déjà engagée, jusqu’à la réponse de la banque.",
    };
  }
  if (input.method === "sepa_debit" && (input.mandate === "revoked" || input.mandate === "failed")) {
    return {
      ok: false,
      status: 409,
      relance: false,
      error: `Le mandat n’est plus actif. La société est en ${RIB_TO_RENEW}. Enregistrez un nouveau RIB. Aucune relance automatique.`,
    };
  }
  if (input.method === "sepa_debit" && !input.ibanReady) {
    return {
      ok: false,
      status: 400,
      relance: false,
      error:
        "Le prélèvement n’a pas démarré : l’IBAN de la société n’est pas enregistré. Un admin ou un co-admin l’ajoute dans Facturation.",
    };
  }
  if (remainder < 0.5) {
    return { ok: false, status: 400, relance: false, error: "Il n’y a pas de montant à régler." };
  }
  return { ok: true, amount: remainder, relance: false, mention };
}

export function planIbanChange(input: { role: SharedRole | null; iban: unknown; legalName: string }) {
  if (!canManageSharedCompany(input.role)) {
    return {
      ok: false as const,
      status: 403,
      error: "Seul un admin ou un co-admin modifie le RIB de la société.",
    };
  }
  const iban = normalizeIban(input.iban);
  const err = iban ? ibanError(iban) : "Indiquez l’IBAN français de la société.";
  if (!iban || err) return { ok: false as const, status: 400, error: err || "IBAN invalide." };
  const last4 = maskIban(iban);
  if (!last4) return { ok: false as const, status: 400, error: "IBAN invalide." };
  const name = (input.legalName || "Société").trim();
  return {
    ok: true as const,
    iban,
    last4,
    journal: scrubIbanText(`RIB société ${name} modifié · compte ····${last4}. ${TEAM_RIB_NOTE}.`),
  };
}

/**
 * Dossier nouveau.
 * Parti : particulier par défaut. Les dossiers déjà à la société ne sont pas repris ici.
 * Un dossier explicitement particulier reste à la personne, même si elle est membre.
 */
export function payerForNewStay(input: {
  explicit: "company" | "personal" | null;
  suggested: "company" | "personal";
  membership: "active" | "departed" | "none";
  companyId: string | null;
}) {
  if (input.explicit === "personal" || (input.membership === "departed" && input.explicit !== "company")) {
    return { payerKind: "personal" as const, companyId: null };
  }
  const payerKind = input.explicit === "company" ? "company" : input.suggested;
  if (payerKind === "personal") return { payerKind: "personal" as const, companyId: null };
  if (input.membership === "active" && input.companyId) {
    return { payerKind: "company" as const, companyId: input.companyId };
  }
  return { payerKind: "company" as const, companyId: null };
}

export type BillingSource = {
  id: string;
  customerId: string;
  legalName: string | null;
  siret: string | null;
  vat?: string | null;
};

export type RepriseCustomer = { id: string; iban?: string | null };
export type RepriseBooking = {
  id: string;
  reference: string;
  customerId: string;
  payerKind?: string | null;
  companyId?: string | null;
};

export type RepriseLedgerLine = {
  id: string;
  bookingId: string;
  payerKind?: string | null;
  companyId?: string | null;
};

export type RepriseSharedCompany = {
  id: string;
  legalName: string;
  siret: string;
  ibanLast4: string | null;
};

export type RepriseMemberRow = {
  companyId: string;
  customerId: string;
  role: SharedRole;
  leftAt?: string | null;
};

export type RepriseBillingLink = {
  id: string;
  sharedCompanyId: string | null;
};

export type RepriseWorld = {
  companies: BillingSource[];
  customers: RepriseCustomer[];
  bookings: RepriseBooking[];
  transactions: RepriseLedgerLine[];
  sharedCompanies: RepriseSharedCompany[];
  members: RepriseMemberRow[];
  billingLinks: RepriseBillingLink[];
};

export type RepriseGroup = {
  siret: string | null;
  legalName: string | null;
  billingIds: string[];
  customerIds: string[];
  status: "a_valider" | "pret" | "sans_siret";
  note: string;
  ibanLast4: string | null;
  bookingReferences: string[];
  mergesCustomers: false;
};

function idByPrefix(ids: string[], prefix: string) {
  const hits = ids.filter((id) => id.toLowerCase().startsWith(prefix.toLowerCase()));
  return hits.length === 1 ? hits[0] : null;
}

function referenceTail(reference: string) {
  const match = reference.trim().match(/(\d{4})$/);
  return match ? match[1] : "";
}

function uniqueBookings(bookings: RepriseBooking[], customerId: string | null, tails: readonly string[]) {
  if (!customerId) return { references: [] as string[], ambiguous: tails.slice() };
  const references: string[] = [];
  const ambiguous: string[] = [];
  for (const tail of tails) {
    const hits = bookings.filter(
      (booking) => booking.customerId === customerId && referenceTail(booking.reference) === tail && booking.payerKind !== "personal"
    );
    if (hits.length === 1) references.push(hits[0].reference);
    else ambiguous.push(tail);
  }
  return { references, ambiguous };
}

/**
 * Regroupe les sociétés de facturation par SIRET.
 * Ne fusionne aucune fiche. JOHN DALIA est le seul rattachement déjà décidé.
 * L’IBAN complet n’entre pas dans le plan.
 */
export function planSharedCompanyReprise(input: {
  companies: BillingSource[];
  customers?: RepriseCustomer[];
  bookings?: RepriseBooking[];
}): { groups: RepriseGroup[]; johnDalia: RepriseGroup | null } {
  const customers = input.customers || [];
  const bookings = input.bookings || [];
  const buckets = new Map<string, BillingSource[]>();
  const groups: RepriseGroup[] = [];
  for (const company of input.companies) {
    const siret = normalizeSiretKey(company.siret);
    if (!siret) {
      groups.push({
        siret: null,
        legalName: company.legalName,
        billingIds: [company.id],
        customerIds: [company.customerId],
        status: "sans_siret",
        note: "Pas de SIRET : non regroupé. Aucune fiche fusionnée.",
        ibanLast4: null,
        bookingReferences: [],
        mergesCustomers: false,
      });
      continue;
    }
    const list = buckets.get(siret) || [];
    list.push(company);
    buckets.set(siret, list);
  }

  let johnDalia: RepriseGroup | null = null;
  for (const [siret, rows] of buckets) {
    const customerIds = [...new Set(rows.map((row) => row.customerId))];
    const billingIds = rows.map((row) => row.id);
    const legalName = rows.map((row) => (row.legalName || "").trim()).find(Boolean) || null;
    if (siret === JOHN_DALIA_SIRET) {
      const billA = idByPrefix(billingIds, JOHN_DALIA_BILLING_PREFIXES[0]);
      const billB = idByPrefix(billingIds, JOHN_DALIA_BILLING_PREFIXES[1]);
      const jonathan = idByPrefix(customers.map((row) => row.id), JOHN_DALIA_JONATHAN);
      const benjamin = idByPrefix(customers.map((row) => row.id), JOHN_DALIA_BENJAMIN);
      const jonathanRow = jonathan ? customers.find((row) => row.id === jonathan) : null;
      const last4 = maskIban(jonathanRow?.iban);
      const ibanOk = last4 === JOHN_DALIA_IBAN_LAST4;
      const benBooks = uniqueBookings(bookings, benjamin, JOHN_DALIA_BEN_BOOKINGS);
      const jonBooks = uniqueBookings(bookings, jonathan, JOHN_DALIA_JONATHAN_BOOKINGS);
      const ready = Boolean(billA && billB && jonathan && benjamin && ibanOk);
      const notes = [
        "JOHN DALIA : une société, deux fiches en co-admin. Aucune fiche fusionnée.",
        ibanOk ? `IBAN copié depuis la fiche, compte ····${JOHN_DALIA_IBAN_LAST4}.` : "IBAN non copié : les quatre derniers caractères ne sont pas 0707.",
        !jonathan || !benjamin ? "Fiche Jonathan ou Benjamin introuvable de façon unique : rattachement non fait." : "",
        !billA || !billB ? "Lignes de facturation a56b13c7 ou ae1b0c08 introuvables de façon unique." : "",
        benBooks.ambiguous.length || jonBooks.ambiguous.length
          ? `Dossiers ambigus, non rattachés : ${[...benBooks.ambiguous, ...jonBooks.ambiguous].join(", ")}.`
          : "",
      ].filter(Boolean);
      johnDalia = {
        siret,
        legalName: legalName || "JOHN DALIA",
        billingIds: [billA, billB].filter((id): id is string => Boolean(id)),
        customerIds: [jonathan, benjamin].filter((id): id is string => Boolean(id)),
        status: ready ? "pret" : "a_valider",
        note: notes.join(" "),
        ibanLast4: ibanOk ? JOHN_DALIA_IBAN_LAST4 : null,
        bookingReferences: [...benBooks.references, ...jonBooks.references],
        mergesCustomers: false,
      };
      continue;
    }
    groups.push({
      siret,
      legalName,
      billingIds,
      customerIds,
      status: "a_valider",
      note: "Regroupement par SIRET, à valider. Aucune fiche fusionnée. Les membres ne sont pas rattachés tout seuls.",
      ibanLast4: null,
      bookingReferences: [],
      mergesCustomers: false,
    });
  }
  return { groups, johnDalia };
}

function repriseSiretArgument(value: string | null | undefined) {
  const key = normalizeSiretKey(value);
  return key && /^[0-9]{14}$/.test(key) ? key : null;
}

function withoutIbans(world: RepriseWorld): RepriseWorld {
  return { ...world, customers: world.customers.map((customer) => ({ id: customer.id })) };
}

function repriseWorld(input: Partial<RepriseWorld> & { companies?: BillingSource[] }): RepriseWorld {
  const companies = input.companies || [];
  const given = new Map((input.billingLinks || []).map((link) => [link.id, link.sharedCompanyId]));
  return {
    companies,
    customers: input.customers || [],
    bookings: input.bookings || [],
    transactions: input.transactions || [],
    sharedCompanies: input.sharedCompanies || [],
    members: input.members || [],
    billingLinks: companies.map((company) => ({
      id: company.id,
      sharedCompanyId: given.get(company.id) ?? null,
    })),
  };
}

export type RepriseApplyResult = {
  mode: "apercu" | "refuse" | "applique" | "a_valider";
  wrote: boolean;
  note: string;
  siret: string | null;
  mergesCustomers: false;
  createdCompanySirets: string[];
  billingIdsWritten: string[];
  memberCustomerIds: string[];
  bookingReferences: string[];
  transactionIds: string[];
  ibanLast4: string | null;
  groups: RepriseGroup[];
  johnDalia: RepriseGroup | null;
  world: RepriseWorld;
};

/**
 * Écriture de la reprise. Seul le SIRET JOHN DALIA est accepté.
 * false liste tous les SIRET et ne modifie rien. true sans ce SIRET refuse.
 * L’IBAN complet n’entre pas dans le résultat : quatre caractères au plus.
 */
export function applySharedCompanyReprise(input: {
  apply: boolean;
  siret?: string | null;
} & Partial<RepriseWorld>): RepriseApplyResult {
  const before = repriseWorld(input);
  const plan = planSharedCompanyReprise(before);
  const asked = repriseSiretArgument(input.siret);
  const untouched = (): RepriseApplyResult => ({
    mode: "apercu",
    wrote: false,
    note: "",
    siret: asked,
    mergesCustomers: false,
    createdCompanySirets: [],
    billingIdsWritten: [],
    memberCustomerIds: [],
    bookingReferences: [],
    transactionIds: [],
    ibanLast4: null,
    groups: plan.groups,
    johnDalia: plan.johnDalia,
    world: withoutIbans(before),
  });

  if (!input.apply) {
    const preview = untouched();
    preview.note = "Aperçu : aucune écriture.";
    preview.ibanLast4 = plan.johnDalia?.ibanLast4 ?? null;
    return preview;
  }

  if (asked !== JOHN_DALIA_SIRET) {
    const refused = untouched();
    refused.mode = "refuse";
    refused.note = REPRISE_WRITE_REFUSED;
    refused.groups = [];
    refused.johnDalia = null;
    refused.ibanLast4 = null;
    return refused;
  }

  const john = plan.johnDalia;
  if (!john || john.status !== "pret") {
    const waiting = untouched();
    waiting.mode = "a_valider";
    waiting.siret = JOHN_DALIA_SIRET;
    waiting.note = john?.note || "Rattachement incomplet : à valider avant d’appliquer.";
    waiting.groups = [];
    waiting.ibanLast4 = john?.ibanLast4 ?? null;
    return waiting;
  }

  const world = structuredClone(before);
  const existing = world.sharedCompanies.find((company) => company.siret === JOHN_DALIA_SIRET);
  const companyId = existing?.id || `crm-company-${JOHN_DALIA_SIRET}`;
  if (!existing) {
    world.sharedCompanies.push({
      id: companyId,
      legalName: "JOHN DALIA",
      siret: JOHN_DALIA_SIRET,
      ibanLast4: null,
    });
  }
  const stored = world.sharedCompanies.find((company) => company.id === companyId);
  if (stored && john.ibanLast4 === JOHN_DALIA_IBAN_LAST4 && (stored.ibanLast4 == null || stored.ibanLast4 === JOHN_DALIA_IBAN_LAST4)) {
    stored.ibanLast4 = JOHN_DALIA_IBAN_LAST4;
  }

  const memberCustomerIds: string[] = [];
  for (const customerId of john.customerIds) {
    const active = world.members.some((member) => member.companyId === companyId && member.customerId === customerId && !member.leftAt);
    if (!active) {
      world.members.push({ companyId, customerId, role: "co_admin" });
      memberCustomerIds.push(customerId);
    }
  }

  const billingIds = new Set(john.billingIds);
  const billingIdsWritten: string[] = [];
  for (const link of world.billingLinks) {
    if (!billingIds.has(link.id)) continue;
    if (link.sharedCompanyId && link.sharedCompanyId !== companyId) continue;
    if (link.sharedCompanyId !== companyId) {
      link.sharedCompanyId = companyId;
      billingIdsWritten.push(link.id);
    }
  }

  const allowedCustomers = new Set(john.customerIds);
  const allowedRefs = new Set(john.bookingReferences);
  const bookingReferences: string[] = [];
  for (const booking of world.bookings) {
    if (!allowedRefs.has(booking.reference) || !allowedCustomers.has(booking.customerId)) continue;
    if (booking.payerKind === "personal") continue;
    if (booking.companyId && booking.companyId !== companyId) continue;
    const payerKind = booking.payerKind == null ? "company" : booking.payerKind;
    const changed = booking.companyId !== companyId || payerKind !== booking.payerKind;
    booking.companyId = companyId;
    booking.payerKind = payerKind;
    if (changed) bookingReferences.push(booking.reference);
  }

  const companyBookingIds = new Set(world.bookings.filter((booking) => booking.companyId === companyId).map((booking) => booking.id));
  const transactionIds: string[] = [];
  for (const line of world.transactions) {
    if (!companyBookingIds.has(line.bookingId)) continue;
    if (line.payerKind === "personal") continue;
    if (line.companyId && line.companyId !== companyId) continue;
    if (line.companyId !== companyId) {
      line.companyId = companyId;
      transactionIds.push(line.id);
    }
  }

  const createdCompanySirets = existing ? [] : [JOHN_DALIA_SIRET];
  const ibanChanged = (existing?.ibanLast4 ?? null) !== (stored?.ibanLast4 ?? null);
  const wrote =
    createdCompanySirets.length + billingIdsWritten.length + memberCustomerIds.length + bookingReferences.length + transactionIds.length > 0 ||
    ibanChanged;
  return {
    mode: "applique",
    wrote,
    note: john.note,
    siret: JOHN_DALIA_SIRET,
    mergesCustomers: false,
    createdCompanySirets,
    billingIdsWritten,
    memberCustomerIds,
    bookingReferences,
    transactionIds,
    ibanLast4: stored?.ibanLast4 === JOHN_DALIA_IBAN_LAST4 ? JOHN_DALIA_IBAN_LAST4 : null,
    groups: [],
    johnDalia: john,
    world: withoutIbans(world),
  };
}

export type SharedCompanyPublic = {
  id: string;
  legalName: string;
  siret: string | null;
  role: SharedRole | null;
  ibanLast4: string | null;
  mandate: MandateStatus | null;
  mandateLabel: string;
  canManage: boolean;
  teamNote: typeof TEAM_RIB_NOTE;
  members?: MemberExpense[];
  encours?: number;
  currency?: string;
};

export function publicSharedCompany(input: {
  id: string;
  legalName: string;
  siret?: string | null;
  role?: SharedRole | null;
  iban?: unknown;
  mandate?: MandateStatus | null;
  members?: MemberExpense[];
  encours?: number;
  currency?: string;
}): SharedCompanyPublic {
  return {
    id: input.id,
    legalName: (input.legalName || "Société").trim() || "Société",
    siret: input.siret || null,
    role: input.role || null,
    ibanLast4: maskIban(input.iban),
    mandate: input.mandate || null,
    mandateLabel: mandateLabel(input.mandate),
    canManage: canManageSharedCompany(input.role),
    teamNote: TEAM_RIB_NOTE,
    members: input.members,
    encours: input.encours,
    currency: input.currency,
  };
}

/** Filet : un objet renvoyé ne contient pas un IBAN complet. */
export function assertNoFullIban(value: unknown, samples: string[]) {
  const json = JSON.stringify(value);
  return samples.every((sample) => {
    const compact = normalizeIban(sample);
    if (!compact || compact.length < 8) return true;
    return !json.includes(compact) && !json.includes(sample);
  });
}

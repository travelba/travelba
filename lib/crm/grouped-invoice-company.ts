import { displayCountry } from "@/lib/crm/countries";
import { formatDateFr } from "@/lib/crm/money";
import { roundMoney } from "@/lib/crm/invoice-document";
import { sepaTrancheExternalId } from "@/lib/crm/sepa-tranches";
import {
  sharedPayerId,
  usedWalletPayments,
  type GroupedWalletCredit,
  type SharedPayerScope,
} from "@/lib/crm/grouped-invoice";

/**
 * Facture groupée d’une société partagée.
 * Le payeur est `crm_companies`, pas la fiche de l’admin qui ouvre l’écran.
 * L’échéancier SEPA est dans `crm_sepa_schedules` / `crm_sepa_tranches`
 * (une ligne de grand livre par tranche, `external_id` = `sepa-tranche:{id}`).
 * On déduit le montant du plan : encaissé, en cours et à venir.
 */

export type SharedCompanyProfile = {
  id: string;
  legalName: string;
  addressLine?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  email?: string | null;
  siret?: string | null;
  vatNumber?: string | null;
};

export type SharedCompanyMember = {
  customerId: string;
  companyId: string;
  role: string;
  active: boolean;
  name: string;
};

export type SharedBillingLink = {
  id: string;
  customerId: string;
  sharedCompanyId: string | null;
  email?: string | null;
  /** Création de la fiche, pour un repli d’e-mail stable. */
  createdAt?: string | null;
  addressLine?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
};

export type SharedDeskBooking = {
  id: string;
  reference: string;
  title: string;
  dates: string;
  customerId: string | null;
  billingCustomerId: string | null;
  payerKind: string | null;
  billingCompanyId: string | null;
  companyId: string | null;
  amount: number;
  commission?: boolean;
  currency?: string | null;
  status?: string | null;
  archived?: boolean;
  travelers: string[];
};

export type GroupedSepaTranche = {
  id?: string | null;
  position: number;
  count: number;
  amount: number;
  status: string;
  plannedOn: string;
  transactionId?: string | null;
};

export type GroupedSepaSchedule = {
  id: string;
  customerId: string;
  companyId?: string | null;
  payerKind?: string | null;
  status: string;
  tranches: GroupedSepaTranche[];
};

/** Ligne `crm_sepa_schedules`, telle que la base la renvoie. */
export type SepaScheduleRow = {
  id: string;
  customer_id: string;
  company_id?: string | null;
  payer_kind?: string | null;
  status: string;
};

/** Ligne `crm_sepa_tranches`. `transaction_id` relie la tranche au crédit du grand livre. */
export type SepaTrancheRow = {
  id: string;
  schedule_id: string;
  position: number;
  total_count: number;
  amount: number | string;
  planned_on: string;
  status: string;
  transaction_id?: string | null;
};

export function groupedSepaSchedulesFromRows(schedules: SepaScheduleRow[], tranches: SepaTrancheRow[]): GroupedSepaSchedule[] {
  const bySchedule = new Map<string, GroupedSepaSchedule["tranches"]>();
  for (const row of tranches) {
    const list = bySchedule.get(row.schedule_id) || [];
    list.push({
      id: row.id,
      position: row.position,
      count: row.total_count,
      amount: Number(row.amount) || 0,
      status: row.status,
      plannedOn: row.planned_on,
      transactionId: (row.transaction_id || "").trim() || null,
    });
    bySchedule.set(row.schedule_id, list);
  }
  return schedules.map((row) => ({
    id: row.id,
    customerId: row.customer_id,
    companyId: row.company_id || null,
    payerKind: row.payer_kind || null,
    status: row.status,
    tranches: bySchedule.get(row.id) || [],
  }));
}

const PLAN_STATUSES = new Set(["encaissee", "en_cours", "attente"]);

const STATUS_LABEL: Record<string, string> = {
  encaissee: "Encaissée",
  en_cours: "En cours",
  attente: "À venir",
  echouee: "Échouée",
  annulee: "Annulée",
};

export function sepaTrancheStatusLabel(status: string) {
  return STATUS_LABEL[status] || status;
}

export function sharedCompanyAdmins(members: SharedCompanyMember[], companyId: string, openedCustomerId: string) {
  return members.some(
    (member) =>
      member.companyId === companyId &&
      member.customerId === openedCustomerId &&
      member.active &&
      (member.role === "admin_payeur" || member.role === "co_admin")
  );
}

/** Fiche qui porte la facture société : l’admin payeur, sinon un co-admin, sinon un membre encore là. */
export function companyInvoiceOwner(members: SharedCompanyMember[], companyId: string) {
  const active = members.filter((member) => member.companyId === companyId && member.active);
  return (
    active.find((member) => member.role === "admin_payeur")?.customerId ||
    active.find((member) => member.role === "co_admin")?.customerId ||
    active[0]?.customerId ||
    null
  );
}

/**
 * Adresse de facturation : `crm_companies` d’abord.
 * Si la ligne, la ville ou le code postal manquent, la fiche société liée la plus ancienne.
 * La raison sociale reste celle de `crm_companies`.
 */
export function sharedCompanyBillingFallback(
  company: SharedCompanyProfile,
  links: {
    sharedCompanyId: string | null;
    createdAt?: string | null;
    id: string;
    addressLine?: string | null;
    postalCode?: string | null;
    city?: string | null;
    country?: string | null;
  }[]
): SharedCompanyProfile {
  const complete =
    (company.addressLine || "").trim() && (company.city || "").trim() && (company.postalCode || "").trim();
  if (complete) return company;
  const linked = links
    .filter((link) => link.sharedCompanyId === company.id)
    .slice()
    .sort((left, right) => (left.createdAt || "").localeCompare(right.createdAt || "") || left.id.localeCompare(right.id));
  const source = linked.find(
    (link) => (link.addressLine || "").trim() && (link.city || "").trim()
  );
  if (!source) return company;
  return {
    ...company,
    addressLine: (company.addressLine || "").trim() || source.addressLine,
    postalCode: (company.postalCode || "").trim() || source.postalCode,
    city: (company.city || "").trim() || source.city,
    country: (company.country || "").trim() || source.country,
  };
}

export function sharedPayerScope(
  companyId: string,
  members: SharedCompanyMember[],
  links: SharedBillingLink[]
): SharedPayerScope {
  const activeMemberIds = new Set(
    members.filter((member) => member.companyId === companyId && member.active).map((member) => member.customerId)
  );
  const billingToShared = new Map<string, string>();
  for (const link of links) {
    if (link.sharedCompanyId === companyId) billingToShared.set(link.id, companyId);
  }
  return { companyId, activeMemberIds, billingToShared };
}

export function sharedCompanyBillTo(company: SharedCompanyProfile) {
  const place = [company.postalCode, company.city]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
  const lines = [
    (company.legalName || "").trim(),
    (company.addressLine || "").trim(),
    place,
    displayCountry(company.country),
    (company.email || "").trim(),
    (company.siret || "").trim() ? `SIRET ${(company.siret || "").trim()}` : "",
    (company.vatNumber || "").trim() ? `TVA ${(company.vatNumber || "").trim()}` : "",
  ].filter(Boolean);
  return { label: (company.legalName || "").trim() || "Société", lines };
}

/**
 * E-mail du payeur société. D’abord `crm_companies.email`.
 * Sinon la fiche liée la plus ancienne, la même quel que soit l’admin qui ouvre.
 */
export function sharedCompanyEmail(links: SharedBillingLink[], companyId: string, companyEmail?: string | null) {
  const direct = (companyEmail || "").trim();
  if (direct) return direct;
  const linked = links
    .filter((link) => link.sharedCompanyId === companyId && (link.email || "").trim())
    .slice()
    .sort((left, right) => (left.createdAt || "").localeCompare(right.createdAt || "") || left.id.localeCompare(right.id));
  return linked[0]?.email?.trim() || null;
}

export function scheduleForSharedCompany(
  schedule: GroupedSepaSchedule,
  companyId: string,
  memberIds: ReadonlySet<string>
) {
  if (schedule.status !== "active" && schedule.status !== "done") return false;
  if ((schedule.payerKind || "company") !== "company") return false;
  if (schedule.companyId && schedule.companyId !== companyId) return false;
  if (schedule.companyId === companyId) return true;
  return memberIds.has(schedule.customerId);
}

export function sepaTrancheLabel(tranche: GroupedSepaTranche) {
  const when = tranche.plannedOn ? formatDateFr(tranche.plannedOn) : "";
  const head = `Tranche ${tranche.position}/${tranche.count} · ${sepaTrancheStatusLabel(tranche.status)}`;
  return when && when !== "—" ? `${head} · ${when}` : head;
}

export function sepaPlanDeduction(
  schedules: GroupedSepaSchedule[],
  companyId: string,
  memberIds: ReadonlySet<string>
) {
  const lines: { label: string; amount: number; status: string; date: string; position: number }[] = [];
  const externalIds = new Set<string>();
  const transactionIds = new Set<string>();
  for (const schedule of schedules) {
    if (!scheduleForSharedCompany(schedule, companyId, memberIds)) continue;
    for (const tranche of schedule.tranches) {
      if (tranche.id) externalIds.add(sepaTrancheExternalId(tranche.id));
      if (tranche.transactionId) transactionIds.add(tranche.transactionId);
      if (!PLAN_STATUSES.has(tranche.status)) continue;
      const amount = roundMoney(Number(tranche.amount) || 0);
      if (amount <= 0) continue;
      lines.push({
        label: sepaTrancheLabel(tranche),
        amount,
        status: tranche.status,
        date: tranche.plannedOn,
        position: tranche.position,
      });
    }
  }
  lines.sort((left, right) => left.date.localeCompare(right.date) || left.position - right.position);
  return {
    total: roundMoney(lines.reduce((sum, line) => sum + line.amount, 0)),
    lines,
    externalIds,
    transactionIds,
  };
}

type WalletRow = GroupedWalletCredit & {
  id?: string | null;
  customer_id?: string | null;
  company_id?: string | null;
  external_id?: string | null;
  payer_kind?: string | null;
};

/** Crédits sans dossier : la société, ou une fiche membre, hors tranches déjà dans le plan. */
export function sharedWalletCredits(rows: WalletRow[], input: {
  companyId: string;
  memberIds: ReadonlySet<string>;
  billingToShared: ReadonlyMap<string, string>;
  externalIds: ReadonlySet<string>;
  transactionIds: ReadonlySet<string>;
}) {
  return rows.filter((row) => {
    if (row.booking_id) return false;
    if (row.id && input.transactionIds.has(row.id)) return false;
    if (row.external_id && input.externalIds.has(row.external_id)) return false;
    if (row.company_id === input.companyId) return true;
    if (!row.customer_id || !input.memberIds.has(row.customer_id)) return false;
    const linked = row.billing_company_id ? input.billingToShared.get(row.billing_company_id) : undefined;
    if (linked && linked !== input.companyId) return false;
    if (row.company_id && row.company_id !== input.companyId) return false;
    if (row.payer_kind && row.payer_kind !== "company") return false;
    return true;
  });
}

export function sharedInvoiceDeposits(input: {
  companyId: string;
  memberIds: ReadonlySet<string>;
  billingToShared: ReadonlyMap<string, string>;
  schedules: GroupedSepaSchedule[];
  wallet: WalletRow[];
}) {
  const plan = sepaPlanDeduction(input.schedules, input.companyId, input.memberIds);
  const wallet = sharedWalletCredits(input.wallet, {
    companyId: input.companyId,
    memberIds: input.memberIds,
    billingToShared: input.billingToShared,
    externalIds: plan.externalIds,
    transactionIds: plan.transactionIds,
  });
  return {
    deduction: plan.total,
    schedulePayments: plan.lines.map((line) => ({ label: line.label, amount: line.amount })),
    tranches: plan.lines,
    wallet,
    externalIds: plan.externalIds,
    transactionIds: plan.transactionIds,
  };
}

export type SharedDeskDossier = {
  id: string;
  reference: string;
  title: string;
  dates: string;
  amount: number;
  commission: boolean;
  compte: string;
  voyageurs: string[];
  dejaFacture: boolean;
  facture: string | null;
  pieceMb3m: string | null;
};

export function sharedCompanyDesk(input: {
  openedCustomerId: string;
  company: SharedCompanyProfile;
  members: SharedCompanyMember[];
  links: SharedBillingLink[];
  bookings: SharedDeskBooking[];
  schedules: GroupedSepaSchedule[];
  wallet: WalletRow[];
  grouped?: { bookingId: string; number: string; removed?: boolean; pieceNumber?: string | null }[];
  pieces?: { bookingId: string; pieceNumber: string }[];
  bookingCredits?: { bookingId: string; amount: number }[];
  /** Page société : l’agence ouvre le compte, sans passer par une fiche admin. */
  staffCompany?: boolean;
  /** Montant déjà posté seulement. Sans ligne, le dossier n’entre pas dans le reste. */
  postedOnly?: boolean;
}) {
  if (!input.staffCompany && !sharedCompanyAdmins(input.members, input.company.id, input.openedCustomerId)) return null;
  const scope = sharedPayerScope(input.company.id, input.members, input.links);
  const memberIds = scope.activeMemberIds || new Set<string>();
  const names = new Map(
    input.members.filter((member) => member.companyId === input.company.id).map((member) => [member.customerId, member.name])
  );
  const activeInvoice = new Map<string, { number: string; piece: string | null }>();
  for (const row of input.grouped || []) {
    if (row.removed) continue;
    if (!activeInvoice.has(row.bookingId)) {
      activeInvoice.set(row.bookingId, { number: row.number, piece: row.pieceNumber || null });
    }
  }
  const pieces = new Map((input.pieces || []).map((row) => [row.bookingId, row.pieceNumber]));
  const dossiers: SharedDeskDossier[] = input.bookings
    .filter((booking) => {
      if (booking.archived || booking.status === "cancelled") return false;
      if (input.postedOnly && roundMoney(Number(booking.amount) || 0) <= 0) return false;
      if (booking.companyId === input.company.id && booking.payerKind !== "personal") return true;
      return (
        sharedPayerId(
          {
            company_id: booking.companyId,
            billing_company_id: booking.billingCompanyId,
            payer_kind: booking.payerKind,
            customer_id: booking.customerId,
            billing_customer_id: booking.billingCustomerId,
          },
          scope
        ) === input.company.id
      );
    })
    .sort((left, right) => left.reference.localeCompare(right.reference))
    .map((booking) => {
      const invoice = activeInvoice.get(booking.id);
      const piece = invoice?.piece || pieces.get(booking.id) || null;
      const owner = booking.customerId ? names.get(booking.customerId) || "" : "";
      return {
        id: booking.id,
        reference: booking.reference,
        title: booking.title,
        dates: booking.dates,
        amount: roundMoney(Number(booking.amount) || 0),
        commission: booking.commission === true,
        compte: owner,
        voyageurs: booking.travelers.filter(Boolean),
        dejaFacture: Boolean(invoice || piece),
        facture: invoice?.number || null,
        pieceMb3m: piece,
      };
    });
  const total = roundMoney(dossiers.reduce((sum, row) => sum + row.amount, 0));
  const deposits = sharedInvoiceDeposits({
    companyId: input.company.id,
    memberIds,
    billingToShared: scope.billingToShared || new Map(),
    schedules: input.schedules,
    wallet: input.wallet,
  });
  const dossierIds = new Set(dossiers.map((row) => row.id));
  const bookingPaid = roundMoney(
    (input.bookingCredits || [])
      .filter((row) => dossierIds.has(row.bookingId))
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  );
  const walletPaid = roundMoney(
    usedWalletPayments({
      total,
      alreadyPaid: roundMoney(deposits.deduction + bookingPaid),
      credits: deposits.wallet,
    }).reduce((sum, row) => sum + row.amount, 0)
  );
  const paid = roundMoney(deposits.deduction + bookingPaid + walletPaid);
  const raw = roundMoney(total - paid);
  const profile = sharedCompanyBillingFallback(input.company, input.links);
  const bill = sharedCompanyBillTo({
    ...profile,
    email: sharedCompanyEmail(input.links, input.company.id, input.company.email),
  });
  return {
    scope,
    label: bill.label,
    billTo: bill.lines,
    dossiers,
    total,
    deduction: paid,
    reste: raw > 0 ? raw : 0,
    surplus: raw < 0 ? roundMoney(-raw) : 0,
    tranches: deposits.tranches,
    schedulePayments: deposits.schedulePayments,
    wallet: deposits.wallet,
    encours: raw > 0 ? raw : 0,
  };
}

/** Bureau Facture société : tous les dossiers `company_id`, tous les crédits société, une fois. */
export function companyInvoiceDesk(
  input: Omit<Parameters<typeof sharedCompanyDesk>[0], "openedCustomerId" | "staffCompany" | "postedOnly">
) {
  const owner = companyInvoiceOwner(input.members, input.company.id) || "";
  return sharedCompanyDesk({
    ...input,
    openedCustomerId: owner,
    staffCompany: true,
    postedOnly: true,
  });
}

import { postedLedgerTotals } from "@/lib/crm/money";
import {
  canManageSharedCompany,
  roundCompanyMoney,
  sharedCompanyStatement,
  type CompanyStatement,
  type SharedLine,
  type SharedMember,
  type SharedRole,
} from "@/lib/crm/shared-company";
import type { LedgerMovementRow } from "@/lib/crm/ledger-movement";
import type { ClientLedgerView } from "@/lib/crm/client-ledger";

export type SharedLedgerBooking = {
  id: string;
  payer_kind?: string | null;
  company_id?: string | null;
};

export type SharedLedgerTx = {
  id: string;
  customer_id: string;
  booking_id?: string | null;
  company_id?: string | null;
  payer_kind?: string | null;
  billing_company_id?: string | null;
  direction: "debit" | "credit";
  amount: number | string;
  status?: string | null;
  currency?: string | null;
};

export type SharedLedgerWallet = {
  currency: string;
  balanceValue: number;
  debits: number;
  credits: number;
  remaining: number;
  remainingPct: number | null;
  creditCount: number;
  postedBalance?: number;
  held?: number;
};

export type SharedLedgerSection = {
  heading: string;
  wallet: SharedLedgerWallet;
  movements: LedgerMovementRow[];
  credits: number;
};

export type SharedLedgerSplit = {
  companyId: string;
  legalName: string;
  role: SharedRole;
  statement: CompanyStatement;
  company: SharedLedgerSection;
  personal: SharedLedgerSection;
};

/** Admin payeur ou co-admin : le relevé porte l’encours société. Un membre ou un conjoint, non. */
export function seesSharedCompanyEncours(role: SharedRole | null | undefined) {
  return canManageSharedCompany(role);
}

export function bookingCompanyId(
  row: Pick<SharedLedgerTx, "booking_id" | "company_id" | "payer_kind">,
  bookings: Map<string, SharedLedgerBooking>
) {
  if (row.company_id) return row.company_id;
  if (row.payer_kind === "personal") return null;
  const booking = row.booking_id ? bookings.get(row.booking_id) : undefined;
  if (!booking || booking.payer_kind === "personal") return null;
  return booking.company_id || null;
}

/** Ligne société : part société, ou dossier société. Le particulier reste à la personne. */
export function isSharedCompanyEntry(
  row: Pick<SharedLedgerTx, "booking_id" | "company_id" | "payer_kind">,
  companyId: string,
  bookings: Map<string, SharedLedgerBooking>
) {
  if (row.payer_kind === "personal") return false;
  const attached = bookingCompanyId(row, bookings);
  if (attached) return attached === companyId;
  if (row.company_id) return row.company_id === companyId;
  return row.payer_kind === "company";
}

export function isPersonalEntry(
  row: Pick<SharedLedgerTx, "customer_id" | "booking_id" | "company_id" | "payer_kind">,
  viewerId: string,
  companyId: string,
  bookings: Map<string, SharedLedgerBooking>
) {
  if (row.customer_id !== viewerId) return false;
  if (row.payer_kind === "personal") return true;
  return !isSharedCompanyEntry(row, companyId, bookings);
}

export function toSharedLine(
  row: SharedLedgerTx,
  companyId: string,
  bookings: Map<string, SharedLedgerBooking>
): SharedLine {
  const attached = bookingCompanyId(row, bookings);
  return {
    customerId: row.customer_id,
    bookingId: row.booking_id || null,
    companyId: attached || row.company_id || (row.payer_kind === "company" ? companyId : null),
    direction: row.direction,
    amount: row.amount,
    status: row.status,
    currency: row.currency,
    payerKind: row.payer_kind,
    billingCompanyId: row.billing_company_id,
  };
}

export function companySignedBalance(statement: Pick<CompanyStatement, "companyCredit" | "companyDebit" | "freeCredit">) {
  return roundCompanyMoney(statement.companyCredit + statement.freeCredit - statement.companyDebit);
}

export function companyCollectedCredits(statement: Pick<CompanyStatement, "companyCredit" | "freeCredit">) {
  return roundCompanyMoney(statement.companyCredit + statement.freeCredit);
}

export function walletFromTotals(currency: string, credits: number, debits: number, creditCount: number): SharedLedgerWallet {
  const balance = roundCompanyMoney(credits - debits);
  const remaining = Math.max(0, roundCompanyMoney(-balance));
  const settledPct = debits > 0 ? Math.min(100, Math.round((credits / debits) * 100)) : null;
  return {
    currency,
    balanceValue: balance,
    debits: roundCompanyMoney(debits),
    credits: roundCompanyMoney(credits),
    remaining,
    remainingPct: settledPct == null ? null : Math.max(0, 100 - settledPct),
    creditCount,
    postedBalance: balance,
  };
}

export function creditsOfMovements(movements: LedgerMovementRow[]) {
  return postedLedgerTotals(
    movements
      .filter((row) => row.badge !== "En cours" && row.badge !== "Refusé")
      .map((row) => ({
        direction: row.credit ? ("credit" as const) : ("debit" as const),
        amount: Math.abs(Number(row.amountValue) || 0),
      }))
  );
}

/**
 * Relevé d’un admin payeur ou d’un co-admin :
 * une section société (tous les membres, chaque règlement une fois),
 * puis la section particulier de cette fiche.
 */
export function mergeSharedCompanyLedger(input: {
  companyId: string;
  legalName: string;
  role: SharedRole;
  members: SharedMember[];
  lines: SharedLedgerTx[];
  bookings: SharedLedgerBooking[];
  companyView: ClientLedgerView;
  personalView: ClientLedgerView;
}): ClientLedgerView {
  const bookings = new Map(input.bookings.map((booking) => [booking.id, booking]));
  const sharedLines = input.lines
    .filter((row) => isSharedCompanyEntry(row, input.companyId, bookings))
    .map((row) => toSharedLine(row, input.companyId, bookings));
  const statement = sharedCompanyStatement({
    companyId: input.companyId,
    members: input.members,
    lines: sharedLines,
  });
  const credits = companyCollectedCredits(statement);
  const signed = companySignedBalance(statement);
  const companyWallet = walletFromTotals(
    statement.currency,
    credits,
    statement.companyDebit,
    input.companyView.movements.filter((row) => row.credit).length
  );
  companyWallet.balanceValue = signed;
  companyWallet.postedBalance = signed;
  companyWallet.remaining = Math.max(0, roundCompanyMoney(-signed));
  const personalTotals = creditsOfMovements(input.personalView.movements);
  const personalWallet = walletFromTotals(
    input.personalView.currency || "EUR",
    personalTotals.credits,
    personalTotals.debits,
    input.personalView.movements.filter((row) => row.credit).length
  );
  const companyName = (input.legalName || "Société").trim() || "Société";
  const shared: SharedLedgerSplit = {
    companyId: input.companyId,
    legalName: companyName,
    role: input.role,
    statement,
    company: {
      heading: `Société ${companyName}`,
      wallet: companyWallet,
      movements: input.companyView.movements,
      credits,
    },
    personal: {
      heading: "Particulier",
      wallet: personalWallet,
      movements: input.personalView.movements,
      credits: personalTotals.credits,
    },
  };
  return {
    ...input.companyView,
    member: false,
    currency: companyWallet.currency,
    balanceValue: signed,
    debits: statement.companyDebit,
    remaining: companyWallet.remaining,
    remainingPct: companyWallet.remainingPct,
    creditCount: companyWallet.creditCount,
    wallets: [companyWallet],
    owed: {
      pooled: false,
      total: roundCompanyMoney(companyWallet.remaining + personalWallet.remaining),
      company: companyWallet.remaining,
      personal: personalWallet.remaining,
    },
    movements: [...input.companyView.movements, ...input.personalView.movements],
    statementBookings: [
      ...(input.companyView.statementBookings || []),
      ...(input.personalView.statementBookings || []).filter(
        (booking) => !(input.companyView.statementBookings || []).some((row) => row.id === booking.id)
      ),
    ],
    shared,
  };
}

export function splitViewerRows<T extends SharedLedgerTx>(input: {
  viewerId: string;
  companyId: string;
  rows: T[];
  bookings: SharedLedgerBooking[];
}) {
  const bookings = new Map(input.bookings.map((booking) => [booking.id, booking]));
  const companyRows = input.rows.filter((row) => isSharedCompanyEntry(row, input.companyId, bookings));
  const personalRows = input.rows.filter((row) => isPersonalEntry(row, input.viewerId, input.companyId, bookings));
  return { companyRows, personalRows };
}

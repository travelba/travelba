import type { SupabaseClient } from "@supabase/supabase-js";
import { bookingIdsWhereClientTravels, filterClientLedgerRows, isCompanyMember } from "@/lib/crm/company-role";
import { alignPersonalBalance, isSharedCompanyCredit } from "@/lib/crm/shared-company-credit";
import {
  mergeSharedCompanyLedger,
  seesSharedCompanyEncours,
  splitViewerRows,
  type SharedLedgerSplit,
} from "@/lib/crm/shared-company-ledger";
import {
  activeMembership,
  parseSharedRole,
  type SharedMember,
  type SharedRole,
} from "@/lib/crm/shared-company";
import { isSpouseAdmin } from "@/lib/crm/spouse-admin";
import { clientTwinIds } from "@/lib/crm/company-peers";
import { companyWalletSubject } from "@/lib/crm/spouse-admin";
import {
  ledgerMovementTitle,
  ledgerPlace,
  ledgerSubjectTitle,
  ledgerWhenWhere,
  visibleLedgerRows,
  withoutOffAgencyStay,
} from "@/lib/crm/ledger-display";
import type { LedgerMovementRow } from "@/lib/crm/ledger-movement";
import {
  formatDateFr,
  formatDateRangeShort,
  formatMoney,
  postedLedgerTotals,
} from "@/lib/crm/money";
import { transactionCompanyLabel } from "@/lib/crm/billing-companies";
import { loadDisplayedStayAmounts } from "@/lib/crm/displayed-stay";
import {
  hasSpendingAllowance,
  shapeSpendingDesk,
  type SpendingAccountInput,
  type SpendingDesk,
} from "@/lib/crm/spending-desk";
import { createServiceClient } from "@/lib/supabase/admin";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { mb3mPieceLinksFor } from "@/lib/crm/mb3m-invoice";
import { isReleasableCredit } from "@/lib/crm/releasable-credit";
import {
  movementTravelerNames,
  type LedgerPartyCard,
  type LedgerPartyTraveler,
} from "@/lib/crm/ledger-travelers";
import { fundingPockets, payingCompanyLabels, type FundingCompany, type FundingPocket } from "@/lib/crm/funding-wallet";
import { tripPurposeLabel } from "@/lib/crm/trip-purpose";
import { statementBookingsFrom } from "@/lib/crm/statement-groups";
import { owedByPayer, payerSettlement } from "@/lib/crm/payer";
import {
  coverOwed,
  displayedEncours,
  isPendingSepaRow,
  isSepaLockId,
  pendingSepaTitle,
  roundSepaMoney,
  sepaFailureFromLabel,
  sepaFailuresFromRows,
  scheduledSepaFromRows,
  sepaHoldsFromRows,
  type SepaFailureView,
  type SepaHoldView,
} from "@/lib/crm/sepa-hold";
import {
  TX_KIND_LABELS,
  customerFullName,
  visibleServiceCopy,
  type CompanyRole,
  type CrmBalance,
  type CrmBillingCompany,
  type CrmCustomer,
  type CrmTransaction,
} from "@/lib/crm/types";

export type ClientLedgerAudience = "client" | "staff";

export type ClientLedgerBooking = {
  id: string;
  title: string | null;
  destination: string | null;
  reference: string;
  start_date: string | null;
  end_date: string | null;
  visible_to_client: boolean;
  payer_kind?: "company" | "personal" | null;
  trip_purpose?: string | null;
  /** Titulaire du dossier : le compte de rattachement du droit de dépense. */
  customer_id?: string | null;
  owner_name?: string | null;
  /** Prix affiché du séjour. Absent : la carte reprend les débits postés. */
  displayed_amount?: number | null;
  billing_company_id?: string | null;
  status?: string | null;
  total_amount?: number | string | null;
  agency_commission?: boolean | null;
  fee_mode?: string | null;
  client_settles_stay?: boolean | null;
  archived_at?: string | null;
};

export type ClientLedgerWallet = {
  currency: string;
  balanceValue: number;
  debits: number;
  remaining: number;
  remainingPct: number | null;
  creditCount: number;
  /** Somme des crédits postés. Absent : le relevé la recalcule, sans solde + dépenses. */
  credits?: number;
  /** Solde des lignes postées, avant réservation SEPA. */
  postedBalance?: number;
  /** Montant réservé par un prélèvement encore à la banque. */
  held?: number;
};

export type ClientLedgerView = {
  member: boolean;
  /** Devise principale (euros si le compte en a) : le règlement et les champs à plat la suivent. */
  currency: string;
  balanceValue: number;
  debits: number;
  remaining: number;
  remainingPct: number | null;
  creditCount: number;
  /** Un encours par devise de crm_customer_balances (un seul bloc dans le cas courant). */
  wallets: ClientLedgerWallet[];
  /**
   * Somme due, puis part société et part particulier.
   * `pooled` : un crédit libre existe, un seul montant, sans répartition.
   */
  owed: { total: number; company: number; personal: number; pooled: boolean };
  /** Crédit et Pro. Null : un seul encours. */
  pockets: FundingPocket[] | null;
  soleCompanyName: string | null;
  movements: LedgerMovementRow[];
  /** Null tant qu’aucun droit de dépense n’est fixé : le grand livre actuel reste. */
  spending: SpendingDesk | null;
  /** Prélèvements envoyés à la banque, pas encore encaissés. */
  sepaHolds: SepaHoldView[];
  /** Dernier refus par part. Vide quand le prélèvement est de nouveau en cours. */
  sepaFailures: SepaFailureView[];
  /**
   * Admin payeur ou co-admin d’une société partagée :
   * section société, puis section particulier. Absent pour un membre ou un conjoint.
   */
  shared?: SharedLedgerSplit | null;
  /** Métadonnées des dossiers du relevé, pour regrouper les lignes. */
  statementBookings?: import("@/lib/crm/statement-groups").StatementBookingMeta[];
};

function walletView(
  currency: string,
  balance: number,
  rows: { direction: "debit" | "credit"; amount: number | string; currency: string }[]
): ClientLedgerWallet {
  const inCurrency = rows.filter((row) => (row.currency || "EUR") === currency);
  const { credits, debits, settledPct } = postedLedgerTotals(inCurrency);
  return {
    currency,
    balanceValue: balance,
    debits,
    credits,
    remaining: Math.max(0, -balance),
    remainingPct: settledPct == null ? null : Math.max(0, 100 - settledPct),
    creditCount: inCurrency.filter((row) => row.direction === "credit").length,
  };
}

/** L’euro d’abord quand il existe, sinon la première devise. */
export function primaryWallet<T extends { currency: string }>(wallets: T[]): T | null {
  if (!wallets.length) return null;
  return wallets.find((wallet) => (wallet.currency || "EUR").toUpperCase() === "EUR") || wallets[0];
}

export function clientLedgerAdminHref(customerId: string) {
  return `/admin/clients/${customerId}?onglet=finances`;
}

/**
 * Même vue que Transactions de la fiche, réduite à un dossier.
 * Les lignes gardées sont les mêmes objets (titre, montant, PDF, actions).
 */
export function clientLedgerForBooking(view: ClientLedgerView, bookingId: string): ClientLedgerView {
  const id = bookingId.trim();
  const movements = view.movements.filter((row) => row.bookingId === id);
  const shared = view.shared
    ? {
        ...view.shared,
        company: {
          ...view.shared.company,
          movements: view.shared.company.movements.filter((row) => row.bookingId === id),
        },
        personal: {
          ...view.shared.personal,
          movements: view.shared.personal.movements.filter((row) => row.bookingId === id),
        },
      }
    : view.shared;
  return {
    ...view,
    movements,
    shared,
    creditCount: movements.filter((row) => row.credit).length,
    spending: view.spending
      ? {
          ...view.spending,
          cards: view.spending.cards.filter((card) => card.id === id),
          otherMovements: view.spending.otherMovements.filter((row) => row.bookingId === id),
        }
      : null,
    sepaHolds: view.sepaHolds.filter((hold) => hold.bookingId === id),
  };
}

export function shapeClientLedger(input: {
  companyRole: CompanyRole | null | undefined;
  travelerBookingIds: string[];
  rows: CrmTransaction[];
  walletBalance: number | null;
  currency: string;
  bookings: ClientLedgerBooking[];
  audience: ClientLedgerAudience;
  billingCompanyCount?: number;
  companyNames?: Map<string, string | null>;
  /** Tous les soldes du compte (une ligne par devise). Absent : le seul walletBalance / currency. */
  wallets?: { currency: string; balance: number }[];
  fundingCompanies?: FundingCompany[];
  viewerId?: string;
  spendAccounts?: SpendingAccountInput[];
  /** Jumeaux dont le carnet s’ouvre. Un collaborateur n’y entre pas. */
  openCarnetOwnerIds?: string[];
  /** Dossiers d’un autre titulaire où ce client voyage. */
  openCarnetBookingIds?: string[];
  mb3mByTransaction?: Map<string, { text: string; href: string | null }>;
  /** Cartes et voyageurs des séjours du livre. Absent : aucun nom. */
  parties?: { cards?: LedgerPartyCard[]; travelers?: LedgerPartyTraveler[] };
}): ClientLedgerView {
  const member = isCompanyMember({ company_role: input.companyRole ?? null });
  const offAgency = new Set(
    input.bookings.filter((booking) => booking.client_settles_stay === true).map((booking) => booking.id)
  );
  const keptRows = withoutOffAgencyStay(input.rows, offAgency);
  const dropped = input.rows.filter((row) => !keptRows.includes(row));
  const sharedCredits = member ? [] : keptRows.filter((row) => isSharedCompanyCredit(row));
  const personalKept = member ? keptRows : keptRows.filter((row) => !isSharedCompanyCredit(row));
  const personalScoped = filterClientLedgerRows(personalKept, {
    companyRole: input.companyRole,
    travelerBookingIds: input.travelerBookingIds,
  }).filter((row) => !isSepaLockId(row.external_id));
  const extraCredits = sharedCredits.filter(
    (row) => !isSepaLockId(row.external_id) && !personalScoped.some((item) => item.id === row.id)
  );
  const scoped = extraCredits.length
    ? [...personalScoped, ...extraCredits].sort((a, b) => String(b.occurred_on || "").localeCompare(String(a.occurred_on || "")))
    : personalScoped;
  const accounting = personalScoped.filter((row) => !row.status || row.status === "posted");
  const sepaHolds = member ? [] : sepaHoldsFromRows(personalScoped, input.companyNames);
  const sepaScheduled = member ? [] : scheduledSepaFromRows(personalScoped);
  const sepaFailures = member
    ? []
    : sepaFailuresFromRows(personalScoped).filter(
        (failure) =>
          !sepaHolds.some(
            (hold) => hold.payer === failure.payer && (hold.companyId || "") === (failure.companyId || "")
          )
      );
  const shown = visibleLedgerRows(scoped).filter((row) => {
    if (row.status !== "void") return true;
    if (!sepaFailureFromLabel(row.label)) return false;
    return sepaFailures.some((failure) => failure.paymentIntentId && failure.paymentIntentId === row.external_id);
  });
  const bookingById = new Map(input.bookings.map((booking) => [booking.id, booking]));
  const fundingLabels = payingCompanyLabels(input.fundingCompanies || []);
  const companyLabels = fundingLabels.size
    ? fundingLabels
    : (input.billingCompanyCount || 0) >= 2
      ? new Map(
          [...(input.companyNames || [])].flatMap(([id, name]) => {
            const label = (name || "").trim();
            return label ? ([[id, label]] as [string, string][]) : [];
          })
        )
      : new Map<string, string>();
  const movements = shown.map((row) => {
    const credit = row.direction === "credit";
    const booking = row.booking_id ? bookingById.get(row.booking_id) : undefined;
    // Référence, destination et dates restent sur le relevé, même si le dossier est encore masqué.
    const tripDates =
      booking && (booking.start_date || booking.end_date)
        ? formatDateRangeShort(booking.start_date, booking.end_date)
        : null;
    const place = ledgerPlace(booking);
    const reference = booking?.reference || null;
    const pending = isPendingSepaRow(row);
    const refused = !pending && row.status === "void" && Boolean(sepaFailureFromLabel(row.label));
    const rawTitle = pending
      ? pendingSepaTitle(row.label)
      : refused
        ? "Prélèvement SEPA refusé"
        : ledgerMovementTitle(row, TX_KIND_LABELS[row.kind] || row.kind);
    const carnet = carnetLink(
      booking,
      input.audience,
      input.viewerId,
      input.openCarnetOwnerIds,
      input.openCarnetBookingIds
    );
    const companyName = row.billing_company_id ? companyLabels.get(row.billing_company_id) : null;
    const travelerNames = movementTravelerNames({
      direction: row.direction,
      bookingId: row.booking_id,
      externalId: row.external_id,
      cards: input.parties?.cards || [],
      travelers: input.parties?.travelers || [],
    });
    return {
      id: row.id,
      credit: refused ? false : credit,
      title: pending || refused ? rawTitle : ledgerSubjectTitle(rawTitle, reference),
      amountLabel:
        pending || refused
          ? formatMoney(Number(row.amount), row.currency)
          : `${credit ? "+" : "−"}${formatMoney(Number(row.amount), row.currency)}`,
      badge: pending ? "En cours" : refused ? "Refusé" : null,
      occurredLabel: formatDateFr(row.occurred_on),
      kindLabel: TX_KIND_LABELS[row.kind] || row.kind,
      whenWhere: ledgerWhenWhere(tripDates, place),
      reference,
      carnetHref: carnet.href,
      carnetLabel: carnet.label,
      companyLabel: transactionCompanyLabel(
        Math.max(input.billingCompanyCount || 0, companyLabels.size),
        companyName
      ),
      tripPurposeLabel: booking ? tripPurposeLabel(booking.trip_purpose) : null,
      bookingId: row.booking_id,
      amountValue: Number(row.amount),
      source: row.source,
      cancellable: input.audience === "staff" && row.source === "manual" && !credit,
      unmatchable: input.audience === "staff" && isReleasableCredit(row),
      mb3mLabel: credit ? null : input.mb3mByTransaction?.get(row.id)?.text || null,
      mb3mHref: credit ? null : input.mb3mByTransaction?.get(row.id)?.href || null,
      travelerNames,
    };
  });

  // Le pourcentage suit les lignes postées. Une réservation SEPA n’est pas un encaissement.
  const { debits, settledPct } = postedLedgerTotals(accounting);
  const restored = (currency: string) =>
    dropped.reduce((sum, row) => {
      if ((row.currency || "EUR").toUpperCase() !== currency.toUpperCase()) return sum;
      const amount = Number(row.amount);
      return Number.isFinite(amount) ? sum + amount : sum;
    }, 0);
  const balanceValue = member
    ? -debits
    : input.walletBalance == null
      ? 0
      : input.walletBalance + restored(input.currency || "EUR");
  const currency = member ? scoped[0]?.currency || input.currency || "EUR" : input.currency || "EUR";
  const remaining = Math.max(0, -balanceValue);
  const payerByBooking = new Map(
    input.bookings.map((booking) => [booking.id, booking.payer_kind ?? null] as const)
  );
  const split = owedByPayer(accounting, payerByBooking, currency);
  const rawPockets = member ? null : fundingPockets(input.fundingCompanies || [], accounting, currency);
  const pockets = rawPockets
    ? rawPockets.map((pocket) => {
        const held = [...sepaHolds, ...sepaScheduled]
          .filter((hold) => hold.companyId && hold.companyId === pocket.companyId)
          .reduce((sum, hold) => sum + hold.amount, 0);
        const balance = displayedEncours(pocket.balance, held);
        return { ...pocket, balance, due: Math.max(0, roundSepaMoney(-balance)) };
      })
    : null;
  const soleCompanyName =
    (input.billingCompanyCount || 0) === 1
      ? [...(input.companyNames?.values() || [])][0] || null
      : null;
  const walletRows = member
    ? [{ currency, balance: balanceValue }]
    : input.wallets && input.wallets.length
      ? input.wallets.map((wallet) => ({
          currency: wallet.currency || "EUR",
          balance: (Number(wallet.balance) || 0) + restored(wallet.currency || "EUR"),
        }))
      : [{ currency, balance: balanceValue }];
  const wallets = walletRows.map((wallet) => {
    const view = walletView(wallet.currency, wallet.balance, accounting);
    if (member) return view;
    const held = [...sepaHolds, ...sepaScheduled]
      .filter((hold) => hold.currency.toUpperCase() === view.currency.toUpperCase())
      .reduce((sum, hold) => sum + hold.amount, 0);
    const postedBalance = view.balanceValue;
    const shownBalance = displayedEncours(postedBalance, held);
    return {
      ...view,
      postedBalance,
      held,
      balanceValue: shownBalance,
      remaining: Math.max(0, roundSepaMoney(-shownBalance)),
    };
  });
  const primaryHeld = wallets.find((wallet) => wallet.currency.toUpperCase() === currency.toUpperCase())?.held || 0;
  const shownBalance = member ? balanceValue : displayedEncours(balanceValue, primaryHeld);
  const shownRemaining = Math.max(0, roundSepaMoney(-shownBalance));
  const settlement = payerSettlement(split, shownRemaining);
  const owed = member
    ? { pooled: false as const, total: Math.max(0, roundLedger(remaining)), company: split.company, personal: split.personal }
    : settlement.pooled
      ? { pooled: true as const, total: shownRemaining, company: 0, personal: 0 }
      : { ...coverOwed(settlement, [...sepaHolds, ...sepaScheduled], currency), pooled: false as const };

  return {
    member,
    currency,
    balanceValue: shownBalance,
    debits,
    remaining: Math.max(0, roundSepaMoney(-shownBalance)),
    remainingPct: settledPct == null ? null : Math.max(0, 100 - settledPct),
    creditCount: accounting.filter((row) => row.direction === "credit").length,
    wallets,
    owed,
    pockets,
    soleCompanyName,
    movements,
    spending: input.spendAccounts?.length
      ? shapeSpendingDesk({
          member,
          viewerId: input.viewerId || "",
          currency,
          accounts: input.spendAccounts,
          bookings: input.bookings,
          movements,
          rows: accounting.map((row) => ({
            booking_id: row.booking_id,
            direction: row.direction,
            amount: row.amount,
            currency: row.currency,
            billing_company_id: row.billing_company_id,
          })),
          unlimitedCompanyIds: (input.fundingCompanies || [])
            .filter((company) => company.funding === "pro")
            .map((company) => company.id),
          companyLabels,
        })
      : null,
    sepaHolds,
    sepaFailures,
    statementBookings: statementBookingsFrom(input.bookings, input.parties?.travelers || []),
  };
}

function carnetLink(
  booking: ClientLedgerBooking | undefined,
  audience: ClientLedgerAudience,
  viewerId?: string,
  openCarnetOwnerIds?: string[],
  openCarnetBookingIds?: string[]
): { href: string | null; label: string | null } {
  if (!booking) return { href: null, label: null };
  if (audience === "staff") {
    return { href: `/admin/reservations/${booking.id}`, label: "Ouvrir le dossier" };
  }
  if (booking.customer_id && viewerId && booking.customer_id !== viewerId) {
    const ownerOk = Boolean(openCarnetOwnerIds?.includes(booking.customer_id));
    const travels = Boolean(openCarnetBookingIds?.includes(booking.id));
    if (!ownerOk && !travels) return { href: null, label: null };
  }
  if (booking.visible_to_client && booking.reference) {
    return {
      href: `/mon-compte/reservations/${booking.reference}`,
      label: "Accéder à ma réservation",
    };
  }
  return { href: null, label: null };
}

type SpendPerson = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  spending_allowance: number | string | null;
};

function spendPersonName(person: { first_name?: string | null; last_name?: string | null }) {
  return customerFullName({
    first_name: person.first_name || "",
    last_name: person.last_name || "",
  });
}

function serviceClientOrNull() {
  try {
    return createServiceClient();
  } catch {
    return null;
  }
}

/** Cases cochées et voyageurs des séjours déjà visibles dans ce livre. */
async function loadLedgerParties(reader: SupabaseClient, bookingIds: string[]) {
  const empty = { cards: [] as LedgerPartyCard[], travelers: [] as LedgerPartyTraveler[] };
  if (!bookingIds.length) return empty;
  try {
    const [{ data: items, error: itemsError }, { data: travelers, error: travelersError }] = await Promise.all([
      reader.from("crm_booking_items").select("id, booking_id, details").in("booking_id", bookingIds),
      reader
        .from("crm_booking_travelers")
        .select("id, booking_id, first_name, last_name, companion_id, is_account_holder")
        .in("booking_id", bookingIds)
        .order("created_at"),
    ]);
    if (itemsError || travelersError) {
      console.error("ledger-voyageurs", (itemsError || travelersError)?.code ?? "lecture");
      return empty;
    }
    return {
      cards: (items || []) as LedgerPartyCard[],
      travelers: (travelers || []) as LedgerPartyTraveler[],
    };
  } catch (error) {
    console.error("ledger-voyageurs", error instanceof Error ? error.message : "lecture");
    return empty;
  }
}

const SPEND_BOOKING_SELECT =
  "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, trip_purpose, customer_id, billing_company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay, archived_at";
const SPEND_BOOKING_SELECT_LEGACY =
  "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, customer_id, billing_company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay";

async function loadSpendBookingRows(reader: SupabaseClient, ids: string[]) {
  const first = await reader.from("crm_bookings").select(SPEND_BOOKING_SELECT).in("id", ids);
  if (first.error && missingDbColumn(first.error, "trip_purpose")) {
    return reader.from("crm_bookings").select(SPEND_BOOKING_SELECT_LEGACY).in("id", ids);
  }
  return first;
}

async function enrichSpendBookings(
  reader: SupabaseClient,
  bookings: ClientLedgerBooking[],
  people: Map<string, SpendPerson>
) {
  const priced = bookings.filter((booking) => booking.id);
  if (!priced.length) return bookings;
  let amounts = new Map<string, number>();
  try {
    amounts = await loadDisplayedStayAmounts(
      reader,
      priced.map((booking) => ({
        id: booking.id,
        status: booking.status || "confirmed",
        total_amount: booking.total_amount ?? 0,
        agency_commission: booking.agency_commission === true,
        fee_mode: booking.fee_mode,
      }))
    );
  } catch {
    amounts = new Map();
  }
  return bookings.map((booking) => {
    const owner = booking.customer_id ? people.get(booking.customer_id) : undefined;
    const displayed = amounts.get(booking.id);
    return {
      ...booking,
      owner_name: owner ? spendPersonName(owner) : booking.owner_name || null,
      displayed_amount: displayed == null ? booking.displayed_amount ?? null : displayed,
    };
  });
}

async function loadSepaLedgerRows(customerId: string): Promise<CrmTransaction[]> {
  const admin = serviceClientOrNull();
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from("crm_transactions")
      .select("*")
      .eq("customer_id", customerId)
      .eq("source", "stripe")
      .eq("direction", "credit")
      .in("status", ["pending", "void"]);
    if (error) return [];
    return ((data || []) as CrmTransaction[]).filter((row) => !isSepaLockId(row.external_id));
  } catch {
    return [];
  }
}

async function sharedCompanyCreditsFor(supabase: SupabaseClient, customerId: string): Promise<CrmTransaction[]> {
  try {
    const { data, error } = await supabase
      .from("crm_company_members")
      .select("company_id, role, left_at")
      .eq("customer_id", customerId);
    if (error || !data?.length) return [];
    const ids = (data as { company_id: string; role: string; left_at?: string | null }[])
      .filter((row) => !row.left_at && (row.role === "admin_payeur" || row.role === "co_admin"))
      .map((row) => row.company_id);
    if (!ids.length) return [];
    const txs = await supabase
      .from("crm_transactions")
      .select("*")
      .in("company_id", ids)
      .eq("payer_kind", "company")
      .eq("direction", "credit")
      .in("status", ["posted", "pending"]);
    if (txs.error) return [];
    return (txs.data || []) as CrmTransaction[];
  } catch {
    return [];
  }
}

async function loadClientLedgerRows(
  supabase: SupabaseClient,
  customer: Pick<CrmCustomer, "id" | "company_role"> &
    Partial<Pick<CrmCustomer, "first_name" | "last_name" | "usage_name" | "spending_allowance" | "billing_parent_id" | "stripe_customer_id">>,
  audiences: ClientLedgerAudience[]
): Promise<ClientLedgerView[]> {
  const viewerId = customer.id;
  const account = companyWalletSubject(customer);
  const reader = account.id === viewerId ? supabase : serviceClientOrNull() || supabase;
  const member = isCompanyMember(account);
  const { data: myBookings } = await reader
    .from("crm_bookings")
    .select("id")
    .eq("customer_id", account.id);
  const bookingIds = ((myBookings || []) as { id: string }[]).map((booking) => booking.id);

  let rows: CrmTransaction[] = [];
  let walletBalance: number | null = null;
  let currency = "EUR";
  let wallets: { currency: string; balance: number }[] = [];

  if (member) {
    if (bookingIds.length) {
      const { data: txs } = await reader
        .from("crm_transactions")
        .select("*")
        .eq("status", "posted")
        .eq("direction", "debit")
        .in("booking_id", bookingIds)
        .order("occurred_on", { ascending: false });
      rows = (txs || []) as CrmTransaction[];
    }
  } else {
    const [{ data: txs }, { data: balances }, sepaRows] = await Promise.all([
      reader
        .from("crm_transactions")
        .select("*")
        .eq("customer_id", account.id)
        .eq("status", "posted")
        .order("occurred_on", { ascending: false }),
      reader.from("crm_customer_balances").select("*").eq("customer_id", account.id),
      loadSepaLedgerRows(account.id),
    ]);
    rows = [...sepaRows, ...((txs || []) as CrmTransaction[])];
    // Un solde par devise : l’euro reste la devise principale (règlement), les autres ont leur bloc.
    wallets = ((balances || []) as CrmBalance[]).map((row) => ({
      currency: row.currency || "EUR",
      balance: alignPersonalBalance(Number(row.balance), rows, row.currency || "EUR"),
    }));
    const sharedCredits = await sharedCompanyCreditsFor(reader, account.id);
    const seen = new Set(rows.map((row) => row.id));
    rows = [...rows, ...sharedCredits.filter((row) => !seen.has(row.id))];
    const balance = primaryWallet(wallets);
    walletBalance = balance ? balance.balance : 0;
    currency = balance?.currency || "EUR";
  }

  const { data: companyRows } = await reader
    .from("crm_billing_companies")
    .select("id, company_name, funding, sort_order")
    .eq("customer_id", account.id)
    .order("sort_order");
  const billingCompanies = (companyRows || []) as Pick<
    CrmBillingCompany,
    "id" | "company_name" | "funding" | "sort_order"
  >[];
  const companyNames = new Map(billingCompanies.map((company) => [company.id, company.company_name]));
  const contextIds = [...new Set(rows.map((row) => row.booking_id).filter(Boolean))] as string[];
  let bookings: ClientLedgerBooking[] = [];
  if (contextIds.length) {
    const { data: linked } = await loadSpendBookingRows(reader, contextIds);
    bookings = (linked || []) as ClientLedgerBooking[];
  }

  const partyReader = serviceClientOrNull() || reader;
  const [spend, parties] = await Promise.all([
    loadSpendAccounts(reader, account, bookings, contextIds),
    loadLedgerParties(partyReader, contextIds),
  ]);
  bookings = spend.bookings;
  const shared = {
    companyRole: account.company_role,
    travelerBookingIds: bookingIds,
    rows,
    walletBalance,
    currency,
    bookings,
    billingCompanyCount: billingCompanies.length,
    companyNames,
    fundingCompanies: billingCompanies,
    wallets,
    viewerId,
    spendAccounts: spend.accounts,
    openCarnetOwnerIds: spend.openCarnetOwnerIds,
    openCarnetBookingIds: bookingIdsWhereClientTravels(customer, parties.travelers),
    parties,
  };
  const unique = [...new Set(audiences)];
  const links = await Promise.all(unique.map((audience) => mb3mLinksForLedger(customer.id, rows, audience)));
  const views = unique.map((audience, index) =>
    shapeClientLedger({
      ...shared,
      audience,
      mb3mByTransaction: links[index],
    })
  );
  if (member || isSpouseAdmin(account.company_role)) return views;
  const overlay = await loadSharedCompanyOverlay(account.id, unique);
  if (!overlay) return views;
  return views.map((view, index) => overlay[index] || view);
}

type SharedMemberRow = {
  company_id: string;
  customer_id: string;
  role: string;
  left_at?: string | null;
};

async function loadSharedCompanyOverlay(
  viewerId: string,
  audiences: ClientLedgerAudience[]
): Promise<ClientLedgerView[] | null> {
  const admin = serviceClientOrNull();
  if (!admin) return null;
  try {
    const memberships = await admin
      .from("crm_company_members")
      .select("company_id, customer_id, role, left_at")
      .eq("customer_id", viewerId);
    if (memberships.error || !memberships.data?.length) return null;
    const active = (memberships.data as SharedMemberRow[]).find(
      (row) => activeMembership({ leftAt: row.left_at }) && seesSharedCompanyEncours(parseSharedRole(row.role))
    );
    if (!active) return null;
    const role = parseSharedRole(active.role) as SharedRole;
    const { data: company } = await admin
      .from("crm_companies")
      .select("id, legal_name")
      .eq("id", active.company_id)
      .maybeSingle();
    if (!company) return null;
    const { data: memberRows } = await admin
      .from("crm_company_members")
      .select("company_id, customer_id, role, left_at")
      .eq("company_id", active.company_id);
    const members: SharedMember[] = ((memberRows || []) as SharedMemberRow[]).map((row) => ({
      customerId: row.customer_id,
      companyId: row.company_id,
      role: parseSharedRole(row.role) || "membre",
      leftAt: row.left_at,
    }));
    const memberIds = members.map((member) => member.customerId);
    if (!memberIds.length) return null;
    const [{ data: txs }, { data: bookingRows }] = await Promise.all([
      admin
        .from("crm_transactions")
        .select("*")
        .in("customer_id", memberIds)
        .eq("status", "posted")
        .order("occurred_on", { ascending: false }),
      admin
        .from("crm_bookings")
        .select(
          "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, trip_purpose, customer_id, billing_company_id, company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay, archived_at"
        )
        .in("customer_id", memberIds),
    ]);
    const lines = (txs || []) as CrmTransaction[];
    const bookings = (bookingRows || []) as (ClientLedgerBooking & { company_id?: string | null })[];
    const known = new Set(bookings.map((booking) => booking.id));
    const missingIds = [
      ...new Set(
        lines
          .map((row) => row.booking_id)
          .filter((id): id is string => typeof id === "string" && id.length > 0 && !known.has(id))
      ),
    ];
    if (missingIds.length) {
      const extra = await admin
        .from("crm_bookings")
        .select(
          "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, trip_purpose, customer_id, billing_company_id, company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay, archived_at"
        )
        .in("id", missingIds);
      for (const row of (extra.data || []) as (ClientLedgerBooking & { company_id?: string | null })[]) {
        if (!known.has(row.id)) {
          known.add(row.id);
          bookings.push(row);
        }
      }
    }
    const split = splitViewerRows({
      viewerId,
      companyId: active.company_id,
      rows: lines,
      bookings,
    });
    const companyBookingIds = [...new Set(split.companyRows.map((row) => row.booking_id).filter(Boolean))] as string[];
    const personalBookingIds = [...new Set(split.personalRows.map((row) => row.booking_id).filter(Boolean))] as string[];
    const [companyParties, personalParties] = await Promise.all([
      loadLedgerParties(admin, companyBookingIds),
      loadLedgerParties(admin, personalBookingIds),
    ]);
    return Promise.all(
      audiences.map(async (audience) => {
        const [companyLinks, personalLinks] = await Promise.all([
          mb3mLinksForLedger(viewerId, split.companyRows, audience),
          mb3mLinksForLedger(viewerId, split.personalRows, audience),
        ]);
        const companyView = shapeClientLedger({
          companyRole: null,
          travelerBookingIds: companyBookingIds,
          rows: split.companyRows,
          walletBalance: 0,
          currency: "EUR",
          bookings,
          audience,
          parties: companyParties,
          mb3mByTransaction: companyLinks,
          viewerId,
        });
        const personalView = shapeClientLedger({
          companyRole: null,
          travelerBookingIds: personalBookingIds,
          rows: split.personalRows,
          walletBalance: 0,
          currency: "EUR",
          bookings,
          audience,
          parties: personalParties,
          mb3mByTransaction: personalLinks,
          viewerId,
        });
        const personalNet = personalView.wallets[0];
        const personalBalance =
          (personalNet?.credits || 0) - (personalNet?.debits || 0);
        const personalShaped = shapeClientLedger({
          companyRole: null,
          travelerBookingIds: personalBookingIds,
          rows: split.personalRows,
          walletBalance: personalBalance,
          currency: "EUR",
          bookings,
          audience,
          parties: personalParties,
          mb3mByTransaction: personalLinks,
          viewerId,
        });
        return mergeSharedCompanyLedger({
          companyId: active.company_id,
          legalName: (company as { legal_name?: string }).legal_name || "Société",
          role,
          members,
          lines: lines,
          bookings,
          companyView,
          personalView: personalShaped,
        });
      })
    );
  } catch (error) {
    console.error("[societe] relevé", error instanceof Error ? error.message : "lecture");
    return null;
  }
}

export async function loadClientLedger(
  supabase: SupabaseClient,
  customer: Pick<CrmCustomer, "id" | "company_role"> &
    Partial<Pick<CrmCustomer, "first_name" | "last_name" | "usage_name" | "spending_allowance" | "billing_parent_id" | "stripe_customer_id">>,
  audience: ClientLedgerAudience
): Promise<ClientLedgerView> {
  const [view] = await loadClientLedgerRows(supabase, customer, [audience]);
  return view;
}

/** Une lecture des écritures, puis une vue par public (client, agence). */
export async function loadClientLedgerViews(
  supabase: SupabaseClient,
  customer: Pick<CrmCustomer, "id" | "company_role"> &
    Partial<Pick<CrmCustomer, "first_name" | "last_name" | "usage_name" | "spending_allowance" | "billing_parent_id" | "stripe_customer_id">>,
  audiences: ClientLedgerAudience[]
) {
  if (!audiences.length) return [] as ClientLedgerView[];
  return loadClientLedgerRows(supabase, customer, audiences);
}

async function mb3mLinksForLedger(_viewerId: string, rows: CrmTransaction[], audience: ClientLedgerAudience) {
  try {
    return await mb3mPieceLinksFor(rows.map((row) => row.id), { preview: audience === "staff" });
  } catch (error) {
    console.error("mb3m", error instanceof Error ? error.message : "lecture");
    return new Map<string, { text: string; href: string | null }>();
  }
}

function roundLedger(amount: number) {
  return Math.round(amount * 100) / 100;
}

export function expenseMovementTitle(title: string) {
  return `Dépense · ${visibleServiceCopy(title.trim())}`;
}

function shiftBalance(balance: number, debits: number, delta: number) {
  const credits = balance + debits;
  const nextDebits = roundLedger(debits + delta);
  const nextBalance = roundLedger(balance - delta);
  const settled = nextDebits > 0 ? Math.min(100, Math.round((credits / nextDebits) * 100)) : null;
  return {
    balanceValue: nextBalance,
    debits: nextDebits,
    remaining: Math.max(0, roundLedger(-nextBalance)),
    remainingPct: settled == null ? null : Math.max(0, 100 - settled),
  };
}

function patchExpenseMovements(
  rows: LedgerMovementRow[],
  change: {
    bookingId: string;
    itemId: string;
    previousTitle: string;
    title: string;
    amount: number;
    removed: boolean;
    currency: string;
  }
) {
  const previous = expenseMovementTitle(change.previousTitle);
  const next = expenseMovementTitle(change.title);
  let found = false;
  const mapped = rows.flatMap((row) => {
    const same =
      !row.credit &&
      row.bookingId === change.bookingId &&
      (row.title === previous || row.id === `expense:${change.itemId}`);
    if (!same) return [row];
    found = true;
    if (change.removed || change.amount <= 0) return [];
    return [{ ...row, id: row.id.startsWith("expense:") ? `expense:${change.itemId}` : row.id, title: next, amountLabel: `−${formatMoney(change.amount, change.currency)}` }];
  });
  if (!found && !change.removed && change.amount > 0) {
    mapped.unshift({
      id: `expense:${change.itemId}`,
      credit: false,
      title: next,
      amountLabel: `−${formatMoney(change.amount, change.currency)}`,
      occurredLabel: formatDateFr(new Date().toISOString().slice(0, 10)),
      kindLabel: "Dépense",
      whenWhere: null,
      reference: null,
      carnetHref: null,
      bookingId: change.bookingId,
    });
  }
  return mapped;
}

/** Le prix affiché dans Transactions suit la dépense tout de suite, avant le rechargement du dossier. */
export function applyExpenseLedgerChange(
  view: ClientLedgerView | null,
  change: {
    bookingId: string;
    itemId: string;
    previousTitle: string;
    title: string;
    previousAmount: number;
    amount: number;
    removed?: boolean;
    currency?: string;
  }
): ClientLedgerView | null {
  if (!view) return view;
  const currency = change.currency || view.currency || "EUR";
  const removed = change.removed === true;
  const delta = roundLedger((removed ? 0 : change.amount) - change.previousAmount);
  const patch = {
    bookingId: change.bookingId,
    itemId: change.itemId,
    previousTitle: change.previousTitle,
    title: change.title,
    amount: change.amount,
    removed,
    currency,
  };
  const shifted = shiftBalance(view.balanceValue, view.debits, delta);
  const owedRemaining = shifted.remaining;
  const solePersonal = view.owed.company <= 0;
  const soleCompany = view.owed.personal <= 0 && view.owed.company > 0;
  return {
    ...view,
    ...shifted,
    wallets: view.wallets.map((wallet) =>
      wallet.currency === currency ? { ...wallet, ...shiftBalance(wallet.balanceValue, wallet.debits, delta) } : wallet
    ),
    owed: view.owed.pooled
      ? { pooled: true, total: owedRemaining, company: 0, personal: 0 }
      : {
          pooled: false,
          total: owedRemaining,
          company: soleCompany ? roundLedger(Math.max(0, view.owed.company + delta)) : view.owed.company,
          personal: solePersonal ? roundLedger(Math.max(0, view.owed.personal + delta)) : view.owed.personal,
        },
    movements: patchExpenseMovements(view.movements, patch),
    spending: view.spending
      ? {
          ...view.spending,
          cards: view.spending.cards.map((card) =>
            card.id === change.bookingId
              ? { ...card, movements: patchExpenseMovements(card.movements, patch) }
              : card
          ),
          otherMovements: patchExpenseMovements(view.spending.otherMovements, patch),
        }
      : null,
  };
}

async function loadSpendAccounts(
  supabase: SupabaseClient,
  customer: Pick<CrmCustomer, "id" | "company_role"> &
    Partial<Pick<CrmCustomer, "first_name" | "last_name" | "spending_allowance" | "billing_parent_id">>,
  bookings: ClientLedgerBooking[],
  contextIds: string[]
): Promise<{
  bookings: ClientLedgerBooking[];
  accounts: SpendingAccountInput[];
  openCarnetOwnerIds: string[];
}> {
  let allowance = customer.spending_allowance;
  let firstName = customer.first_name;
  let lastName = customer.last_name;
  if (allowance === undefined || (!firstName && !lastName)) {
    const { data } = await supabase
      .from("crm_customers")
      .select("first_name, last_name, spending_allowance")
      .eq("id", customer.id)
      .maybeSingle();
    const row = data as SpendPerson | null;
    if (row) {
      if (allowance === undefined) allowance = row.spending_allowance == null ? null : Number(row.spending_allowance);
      firstName = firstName || row.first_name || undefined;
      lastName = lastName || row.last_name || undefined;
    }
  }

  const people = new Map<string, SpendPerson>();
  people.set(customer.id, {
    id: customer.id,
    first_name: firstName || null,
    last_name: lastName || null,
    spending_allowance: allowance ?? null,
  });

  const member = isCompanyMember(customer);
  const openCarnetOwnerIds = new Set<string>([customer.id]);
  if (!member && customer.company_role === "admin") {
    const admin = serviceClientOrNull();
    if (admin) {
      const { data: members } = await admin
        .from("crm_customers")
        .select("id, first_name, last_name, spending_allowance")
        .eq("billing_parent_id", customer.id)
        .eq("company_role", "member");
      for (const row of (members || []) as SpendPerson[]) {
        people.set(row.id, row);
      }

      if (contextIds.length) {
        const { data: linked } = await loadSpendBookingRows(admin, contextIds);
        const byId = new Map(bookings.map((booking) => [booking.id, booking]));
        for (const row of (linked || []) as ClientLedgerBooking[]) {
          const current = byId.get(row.id);
          byId.set(row.id, { ...current, ...row, customer_id: row.customer_id ?? current?.customer_id });
        }
        bookings = [...byId.values()];
      }
    }
  }

  const twins = await clientTwinIds(customer.id);
  for (const id of twins) openCarnetOwnerIds.add(id);

  const accounts: SpendingAccountInput[] = [...people.values()].map((person) => ({
    id: person.id,
    name: spendPersonName(person),
    allowance: person.spending_allowance == null ? null : Number(person.spending_allowance),
  }));
  const owners = [...openCarnetOwnerIds];
  if (!accounts.some((account) => hasSpendingAllowance(account.allowance))) {
    return { bookings, accounts: [], openCarnetOwnerIds: owners };
  }

  const reader = !member && customer.company_role === "admin" ? serviceClientOrNull() || supabase : supabase;
  return {
    bookings: await enrichSpendBookings(reader, bookings, people),
    accounts,
    openCarnetOwnerIds: owners,
  };
}

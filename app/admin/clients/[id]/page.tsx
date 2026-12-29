import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { Suspense } from "react";
import { redactVaultDocument } from "@/lib/crm/agency-access";
import { staffAllows } from "@/lib/crm/agency-guard";
import { requireStaffPage } from "@/lib/crm/auth";
import { CustomerEditor } from "@/components/admin/CustomerEditor";
import { openPersonalDossiers } from "@/lib/crm/company-dossiers";
import { TwinAccountPanel } from "@/components/admin/TwinAccountPanel";
import { SharedCompanyBlock } from "@/components/admin/SharedCompanyBlock";
import { TripPurposeBadge } from "@/components/crm/TripPurposeBadge";
import { staffCompanyViews } from "@/lib/crm/shared-company-store";
import { HotelAccessCard } from "@/components/admin/HotelAccessCard";
import { HotelDirectDesk, type DirectDeskStay } from "@/components/admin/HotelDirectDesk";
import { CLIENT_PHASE_LABEL, type ClientPhase } from "@/lib/crm/hotel-direct";
import { GroupedInvoicePanel } from "@/components/admin/GroupedInvoicePanel";
import { Mb3mFicheAction } from "@/components/admin/Mb3mFicheAction";
import {
  ArchiveBookingButton,
  DuplicateBookingButton,
  RestoreBookingButton,
} from "@/components/admin/ArchiveBookingButton";
import { ClientPaymentsSlot } from "@/components/admin/ClientPaymentsSlot";
import { DeleteCustomerButton } from "@/components/admin/DeleteCustomerButton";
import { MergeCustomersButton } from "@/components/admin/MergeCustomersButton";
import { InviteCustomerPanel } from "@/components/admin/InviteCustomerPanel";
import { TravelClubInvite } from "@/components/admin/TravelClubInvite";
import { referralAccountFor } from "@/lib/crm/signup-run";
import { REFERRAL_CAP } from "@/lib/crm/signup-options";
import { clubRenewalDue, formatClubDate } from "@/lib/crm/signup";
import { AgencyHistoryPanel } from "@/components/admin/AgencyHistoryPanel";
import { StatementRequest } from "@/components/account/StatementRequest";
import { ClientPayFollowUp } from "@/components/admin/ClientPayFollowUp";
import { ClientTransactionsPanel } from "@/components/account/ClientTransactionsPanel";
import { CustomerLoginLog } from "@/components/admin/CustomerLoginLog";
import { agencyPayFollowUp } from "@/lib/crm/client-pay";
import { formatCustomerLoginAt } from "@/lib/crm/customer-login";
import { repairCustomerDownloads } from "@/lib/crm/download-journal";
import { getPortalAccess } from "@/lib/crm/invite";
import { listCustomerTwins } from "@/lib/crm/customer-twins";
import { familyCustomerIds } from "@/lib/crm/family-vault";
import { activeTravelDocuments, isArchivedTravelDocument } from "@/lib/crm/passport-archive";
import { ArchivedPassportsPanel } from "@/components/admin/ArchivedPassportsPanel";
import { visibleFamilyCompanions, visibleFamilyDocuments } from "@/lib/crm/travel-kind";
import { createServiceClient } from "@/lib/supabase/admin";
import { readPendingAccess } from "@/lib/crm/hotel-access-run";
import { mb3mRealm } from "@/lib/crm/mb3m";
import { mb3mFicheBlocker } from "@/lib/crm/mb3m-party";
import {
  customerFullName,
  type CrmBalance,
  type CrmBooking,
  type CrmCompanion,
  type CrmCustomer,
  type CrmTransaction,
  type CrmBillingCompany,
  type CrmCustomerActivity,
  type CrmCustomerLogin,
  type CrmTravelDocument,
  DOC_TYPE_LABELS,
  filterAgencyReceipts,
} from "@/lib/crm/types";
import { documentExpiryStatus, greetingGivenName } from "@/lib/crm/identity";
import { loadClientDossierLinks } from "@/lib/crm/client-dossiers";
import { reviewIdentityPieces } from "@/lib/crm/trip-documents";
import { listStayTitle } from "@/lib/crm/carnet";
import { resolveListCovers } from "@/lib/crm/cover-resolve";
import { loadStayMaps } from "@/lib/crm/carnet-query";
import { StatusChip } from "@/components/crm/ui";
import { Icon } from "@/components/crm/icons";
import { BookingHero } from "@/components/crm/BookingHero";
import { FilePreviewLink } from "@/components/crm/FilePreview";
import { identityPreview } from "@/lib/crm/preview-files";
import { clientLedgerAdminHref } from "@/lib/crm/client-ledger";
import { loadClientLedger } from "@/lib/crm/client-ledger-load";
import { customerDeleteBlockReason } from "@/lib/crm/customer-delete-guard";
import { bookingIdsWhereClientTravels } from "@/lib/crm/company-role";
import { ficheBookingTravelerLine, ficheTravelerCaption, mergeFicheBookings } from "@/lib/crm/fiche-bookings";
import { formatDateFr, formatMoney, formatCreditDisponible } from "@/lib/crm/money";
import { displayedEncours, sepaHoldBadge } from "@/lib/crm/sepa-hold";
import { loadCustomerSepaState } from "@/lib/crm/sepa-ledger";
import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { SepaInFlight } from "@/components/account/SepaInFlight";
import { CUSTOMER_PICK_SELECT, type PickableCustomer } from "@/lib/crm/customer-search";
import { CLIENT_A_VERIFIER } from "@/lib/crm/client-review";
import { WhatsappThread } from "@/components/admin/WhatsappThread";
import { approvedManualTemplates } from "@/lib/crm/whatsapp-inbox";
import { isVercelPreview } from "@/lib/crm/preview-secrets";
import { threadIsPaused } from "@/lib/crm/whatsapp-takeover";
import { loadCustomerWhatsappMessages } from "@/lib/crm/whatsapp-dock-load";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const metadata = { title: "Fiche client" };

export default async function AdminClientDetailPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const onglet = (Array.isArray(query.onglet) ? query.onglet[0] : query.onglet) === "finances" ? "finances" : "fiche";
  const { supabase, staff } = await requireStaffPage();
  const { data: customer } = await supabase
    .from("crm_customers")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!customer) notFound();
  const c = customer as CrmCustomer;
  after(() => {
    void repairCustomerDownloads([id]).catch((error: unknown) => {
      console.error("[fiche] téléchargements", error instanceof Error ? error.message : error);
    });
  });
  const familyIds = await familyCustomerIds(createServiceClient(), id);
  console.time("[fiche] vague 1");
  const [
    hotelRequest,
    hotelStays,
    mb3mParty,
    { data: companions },
    { data: documents },
    { data: bookings },
    { data: billedBookings },
    { data: txs },
    { data: balances },
    { data: companyAdmins },
    { data: billingCompanies },
    portal,
    whatsappMessages,
    whatsappRequests,
    { data: loginRows, error: loginError },
    { data: activityRows, error: activityError },
    sepa,
    revealPassports,
    linkedDossiers,
  ] = await Promise.all([
    readPendingAccess(id).catch(() => null),
    loadDirectStays(id),
    createServiceClient()
      .from("crm_mb3m_parties")
      .select("id, billing_company_id")
      .eq("customer_id", id)
      .eq("realm", mb3mRealm())
      .then((result) => (result.error ? [] : result.data || [])),
    supabase.from("crm_travel_companions").select("*").in("customer_id", familyIds),
    supabase.from("crm_travel_documents").select("*").in("customer_id", familyIds),
    supabase.from("crm_bookings").select("*").eq("customer_id", id).order("start_date", { ascending: false }),
    supabase
      .from("crm_bookings")
      .select("*")
      .eq("billing_customer_id", id)
      .order("start_date", { ascending: false }),
    supabase
      .from("crm_transactions")
      .select("*")
      .eq("customer_id", id)
      .in("kind", ["transfer", "card_payment"])
      .eq("direction", "credit")
      .order("occurred_on", { ascending: false }),
    supabase.from("crm_customer_balances").select("*").eq("customer_id", id),
    supabase
      .from("crm_customers")
      .select(CUSTOMER_PICK_SELECT)
      .eq("company_role", "admin")
      .order("last_name"),
    supabase.from("crm_billing_companies").select("*").eq("customer_id", id).order("sort_order"),
    getPortalAccess(c),
    loadCustomerWhatsappMessages(supabase, id),
    supabase
      .from("crm_whatsapp_requests")
      .select("id, kind, body, booking_id, created_at")
      .eq("customer_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("crm_customer_logins")
      .select("id, customer_id, auth_user_id, method, created_at")
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .limit(80),
    supabase
      .from("crm_customer_activity")
      .select("id, customer_id, auth_user_id, action, summary, detail, path, booking_id, created_at")
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .limit(200),
    loadCustomerSepaState(c),
    staffAllows(staff, "passport_reveal"),
    loadClientDossierLinks(createServiceClient(), [c]).catch((error: unknown) => {
      console.error("[fiche] dossiers liés", error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  console.timeEnd("[fiche] vague 1");
  const mb3mRows = (mb3mParty || []) as { id: string; billing_company_id: string | null }[];
  const mb3mSent = mb3mRows.some((row) => !row.billing_company_id);
  const mb3mCompanyIds = mb3mRows.map((row) => row.billing_company_id).filter((value): value is string => Boolean(value));
  const logins = loginError ? [] : ((loginRows || []) as CrmCustomerLogin[]);
  const activity = activityError ? [] : ((activityRows || []) as CrmCustomerActivity[]);
  const foreignBilled = ((billedBookings || []) as CrmBooking[]).filter((row) => row.customer_id !== id);
  let traveledIds = new Set<string>();
  if (foreignBilled.length) {
    const { data: travelerRows } = await supabase
      .from("crm_booking_travelers")
      .select("booking_id, first_name, last_name")
      .in(
        "booking_id",
        foreignBilled.map((row) => row.id)
      );
    traveledIds = new Set(
      bookingIdsWhereClientTravels(
        c,
        (travelerRows || []) as { booking_id: string; first_name: string | null; last_name: string | null }[]
      )
    );
  }
  const ownedRows = (bookings || []) as CrmBooking[];
  const billedForFiche = ((billedBookings || []) as CrmBooking[]).filter(
    (row) => row.customer_id === id || traveledIds.has(row.id)
  );
  const hiddenTeamTrips = foreignBilled.filter((row) => !traveledIds.has(row.id)).length;
  const ledgerBookingIds = new Set([...ownedRows.map((row) => row.id), ...billedForFiche.map((row) => row.id)]);
  const linkedRows = linkedDossiers?.get(c.id) || linkedDossiers?.get(id) || [];
  const missingIds = linkedRows.map((row) => row.id).filter((bookingId) => !ledgerBookingIds.has(bookingId));
  let sharedRows: CrmBooking[] = [];
  if (missingIds.length) {
    const { data } = await supabase.from("crm_bookings").select("*").in("id", missingIds);
    sharedRows = (data || []) as CrmBooking[];
  }
  const bookingRows = mergeFicheBookings(mergeFicheBookings(ownedRows, billedForFiche), sharedRows);
  const activeBookings = bookingRows.filter((row) => !row.archived_at);
  const archivedBookings = bookingRows.filter((row) => row.archived_at);
  const twinIds = new Set(familyIds.filter((customerId) => customerId !== id));
  const travelerIds = [
    ...new Set([
      ...bookingRows.map((row) => row.customer_id).filter((customerId) => customerId !== id),
      ...twinIds,
    ]),
  ];
  const familyCompanions = (companions || []) as CrmCompanion[];
  const visibleCompanions = visibleFamilyCompanions(familyCompanions, id);
  const familyDocuments = (documents || []) as CrmTravelDocument[];
  const shownDocuments = visibleFamilyDocuments(familyDocuments, familyCompanions, id);
  const activeDocuments = activeTravelDocuments(shownDocuments);
  const archivedPassports = shownDocuments.filter(
    (doc) => doc.doc_type === "passport" && isArchivedTravelDocument(doc)
  );
  const vaultDocuments = activeDocuments.map((doc) => redactVaultDocument(doc, revealPassports));
  const identityPieces = reviewIdentityPieces(activeDocuments);
  const visiblePieces = reviewIdentityPieces(vaultDocuments);
  const piecesToCheck = identityPieces.filter((doc) => {
    const tone = documentExpiryStatus(doc.expires_on).tone;
    return tone === "red" || tone === "amber";
  }).length;
  const piecesSummary = identityPieces.length
    ? `${identityPieces.length} pièce${identityPieces.length > 1 ? "s" : ""}${
        piecesToCheck ? ` · ${piecesToCheck} à vérifier` : " · valides"
      }`
    : "Aucune pièce au coffre.";
  const receipts = filterAgencyReceipts((txs || []) as CrmTransaction[]);
  const personalBalanceRows = (balances || []) as CrmBalance[];
  let sharedHeader: { currency: string; balance: number } | null = null;
  try {
    const views = await staffCompanyViews(createServiceClient(), id);
    const managed = views.find((view) => view.signedBalance != null);
    if (managed) sharedHeader = { currency: managed.currency, balance: managed.signedBalance ?? -managed.encours };
  } catch {
    sharedHeader = null;
  }
  const balanceRows = sharedHeader
    ? [{ customer_id: id, currency: sharedHeader.currency, balance: sharedHeader.balance } as CrmBalance]
    : personalBalanceRows;
  const sepaHeld = sepa.holds.reduce((sum, hold) => sum + (hold.currency === "EUR" ? hold.amount : 0), 0);
  const stillOwes = balanceRows.some((row) => displayedEncours(Number(row.balance), row.currency === "EUR" ? sepaHeld : 0) < -0.5);
  const latestPay = activity.find((row) => row.action === "pay");
  const payFollowUp =
    stillOwes && !sepa.holds.length && latestPay
      ? agencyPayFollowUp({
          summary: latestPay.summary,
          detail: latestPay.detail,
          createdAt: latestPay.created_at,
        })
      : null;
  const travelerCount = 1 + visibleCompanions.length;
  const ownActiveBookings = activeBookings.filter((row) => !twinIds.has(row.customer_id));
  const ownArchivedBookings = archivedBookings.filter((row) => !twinIds.has(row.customer_id));
  const spouseActiveBookings = activeBookings.filter((row) => twinIds.has(row.customer_id));
  const spouseArchivedBookings = archivedBookings.filter((row) => twinIds.has(row.customer_id));
  const lastVisit = formatCustomerLoginAt(logins[0]?.created_at || portal.lastSignInAt) || "Jamais";
  const phoneLinks = clientPhoneLinks(c.phone);
  const coverInput = activeBookings.map((row) => ({ id: row.id, booking: row }));
  console.time("[fiche] vague 2");
  const [travelerRows, pauseRow, places] = await Promise.all([
    travelerIds.length
      ? supabase.from("crm_customers").select("id, first_name, last_name").in("id", travelerIds)
      : Promise.resolve({ data: [] as Pick<CrmCustomer, "id" | "first_name" | "last_name">[] }),
    c.phone
      ? supabase.from("crm_whatsapp_threads").select("paused_until").eq("phone", c.phone).maybeSingle()
      : Promise.resolve({ data: null }),
    loadStayMaps(
      supabase,
      bookingRows.map((row) => row.id)
    ),
  ]);
  const travelerNames = new Map<string, string>();
  for (const traveler of (travelerRows.data || []) as Pick<CrmCustomer, "id" | "first_name" | "last_name">[]) {
    travelerNames.set(traveler.id, greetingGivenName(traveler.first_name) || ficheTravelerCaption(traveler));
  }
  const covers = await resolveListCovers(
    coverInput.map((row) => ({ ...row, places: places.arrival[row.id] })),
    { geocode: false }
  );
  console.timeEnd("[fiche] vague 2");
  after(() => {
    void resolveListCovers(coverInput.map((row) => ({ ...row, places: places.arrival[row.id] }))).catch(() => undefined);
  });
  const conciergePaused = !pauseRow.data ? false : threadIsPaused(pauseRow.data.paused_until, new Date());
  const threadMessages = whatsappMessages;
  const { count: movementCount } = await supabase
    .from("crm_transactions")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", id);
  const deleteBlock = customerDeleteBlockReason({
    bookings: ownedRows.length + foreignBilled.length,
    movements: movementCount || 0,
  });
  const finance =
    onglet === "finances"
      ? {
          view: await loadClientLedger(supabase, c, "staff"),
          schedules: await (await import("@/lib/crm/sepa-schedule")).loadSepaScheduleViews(createServiceClient(), {
            customerId: c.id,
          }),
        }
      : null;
  const tabClass = (active: boolean) =>
    `admin-tap inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-semibold ${
      active ? "border-[var(--admin-navy)] bg-[var(--admin-navy)] text-white" : "border-[var(--border)] bg-white text-[var(--admin-navy)]"
    }`;
  return (
    <div className="space-y-5">
      <header className="admin-af-hero-band overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-end justify-between gap-5 px-6 py-6 sm:px-8">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--admin-gold)]">Fiche client</p>
            <h1 className="mt-2 break-words font-display text-3xl font-extrabold tracking-tight text-[#faf9f6] sm:text-4xl">
              {customerFullName(c)}
              {c.on_hold ? (
                <span className="ml-3 align-middle rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
                  En veille
                </span>
              ) : null}
              {(c.staff_note || "").includes(CLIENT_A_VERIFIER) ||
              bookingRows.some((row) => (row.notes_internal || "").includes(CLIENT_A_VERIFIER)) ? (
                <span className="ml-3 align-middle rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
                  Client à vérifier
                </span>
              ) : null}
              {c.hide_client_prices ? (
                <span className="ml-3 align-middle rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
                  Prix masqués au client
                </span>
              ) : null}
              {c.zero_fees ? (
                <span className="ml-3 align-middle rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
                  Zéro frais
                </span>
              ) : null}
            </h1>
            <p className="mt-2 flex max-w-xl flex-wrap items-center gap-x-2 gap-y-1 break-words text-sm text-white/70">
              {c.email ? (
                <a href={`mailto:${c.email}`} className="underline decoration-white/40 underline-offset-2 hover:text-white">
                  {c.email}
                </a>
              ) : null}
              {c.phone && phoneLinks.tel ? (
                <a href={phoneLinks.tel} className="underline decoration-white/40 underline-offset-2 hover:text-white">
                  {c.phone}
                </a>
              ) : null}
              {phoneLinks.wa ? (
                <a
                  href={phoneLinks.wa}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[var(--admin-gold)] underline-offset-2 hover:underline"
                >
                  WhatsApp
                </a>
              ) : null}
              <span>Dernière visite · {lastVisit}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/admin/reservations/nouveau?client=${encodeURIComponent(c.id)}`}
              className="admin-af-btn-accent inline-flex rounded-full px-5 py-2.5 text-sm"
            >
              + Nouveau dossier
            </Link>
            <div className="w-56 [&>div]:mt-0">
              <Suspense fallback={null}>
                <StatementRequest
                  endpoint={`/api/admin/clients/${c.id}/releve`}
                  audience="staff"
                  ficheHref={`/admin/clients/${c.id}#telephone`}
                />
              </Suspense>
            </div>
            <GroupedInvoicePanel customerId={c.id} />
            <Link
              href={clientLedgerAdminHref(c.id)}
              className="inline-flex rounded-full border border-white/40 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
            >
              Finances / Solde
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-2 border-t border-white/10 sm:grid-cols-4 sm:divide-x sm:divide-white/10">
          <Link href={clientLedgerAdminHref(c.id)} className="block px-6 py-4 transition hover:bg-white/5 sm:px-8">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--admin-gold)]">
              {balanceRows.some((row) => Number(row.balance) > 0) ? "Crédit" : "Encours"}
            </p>
            <p className="mt-1 break-words font-display text-xl font-bold text-[#faf9f6]">
              {balanceRows.length
                ? balanceRows
                    .map((row) => {
                      const held = row.currency === "EUR" ? sepaHeld : 0;
                      const value = displayedEncours(Number(row.balance), held);
                      return value > 0
                        ? formatCreditDisponible(value, row.currency)
                        : formatMoney(value, row.currency);
                    })
                    .join(" · ")
                : "—"}
            </p>
            {sepa.holds
              .filter((hold) => hold.currency === "EUR")
              .map((hold) => (
                <p key={hold.paymentIntentId || hold.launchedAt} className="mt-1 text-xs text-white/80">
                  {sepaHoldBadge(hold)}
                </p>
              ))}
          </Link>
          <div className="border-l border-white/10 px-6 py-4 sm:border-0 sm:px-8">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--admin-gold)]">Dossiers</p>
            <p className="mt-1 font-display text-xl font-bold text-[#faf9f6]">{ownActiveBookings.length}</p>
          </div>
          <div className="px-6 py-4 sm:px-8">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--admin-gold)]">Voyageurs</p>
            <p className="mt-1 font-display text-xl font-bold text-[#faf9f6]">{travelerCount}</p>
          </div>
          <div className="border-l border-white/10 px-6 py-4 sm:border-0 sm:px-8">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--admin-gold)]">Pièces</p>
            <p className="mt-1 font-display text-xl font-bold text-[#faf9f6]">
              {identityPieces.length}
              {piecesToCheck ? (
                <span className="ml-2 align-middle text-xs font-semibold tracking-normal text-[var(--admin-gold)]">
                  {piecesToCheck} à vérifier
                </span>
              ) : null}
            </p>
          </div>
        </div>
      </header>

      <nav className="flex flex-wrap gap-2" aria-label="Fiche client">
        <Link href={`/admin/clients/${c.id}`} aria-current={onglet === "fiche" ? "page" : undefined} className={tabClass(onglet === "fiche")}>
          Fiche & dossiers
        </Link>
        <Link
          href={`/admin/clients/${c.id}?onglet=finances`}
          aria-current={onglet === "finances" ? "page" : undefined}
          className={tabClass(onglet === "finances")}
        >
          Finances / Solde
        </Link>
      </nav>
      {onglet === "finances" && finance ? (
        <div className="max-w-[480px] space-y-4">
          {payFollowUp ? (
            <ClientPayFollowUp
              title={payFollowUp.title}
              next={payFollowUp.next}
              links={payFollowUp.href ? [{ href: payFollowUp.href, label: "Ouvrir À encaisser" }] : []}
            />
          ) : null}
          <ClientTransactionsPanel
            view={finance.view}
            statementEndpoint={`/api/admin/clients/${c.id}/releve`}
            statementAudience="staff"
            statementFicheHref={`/admin/clients/${c.id}#telephone`}
            schedules={finance.schedules}
          />
        </div>
      ) : (
      <>
      <HotelAccessCard
        customerId={c.id}
        enabled={c.hotel_booking_enabled === true}
        demo={c.hotel_demo === true}
        live={c.hotel_direct_live === true}
        leApi={c.hotel_le_api_booking === true}
        pendingAt={hotelRequest?.created_at || null}
        admin={staff.role === "admin"}
      />
      <HotelDirectDesk customerId={c.id} stays={hotelStays} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-5">
      <TwinAccounts customerId={c.id} customerName={customerFullName(c)} />
      <SharedCompanies customerId={c.id} />
      <CustomerEditor
        customer={c}
        companions={visibleCompanions}
        documents={vaultDocuments}
        companionSources={Object.fromEntries(
          [...travelerNames.entries()].map(([customerId, name]) => [customerId, name])
        )}
        companyAdmins={(companyAdmins || []) as PickableCustomer[]}
        billingCompanies={(billingCompanies || []) as CrmBillingCompany[]}
        personalDossiers={openPersonalDossiers(activeBookings.filter((booking) => ledgerBookingIds.has(booking.id))).map((booking) => ({
          id: booking.id,
          reference: booking.reference,
          title: booking.title,
          destination: booking.destination,
        }))}
      />
      <ArchivedPassportsPanel
        customerId={c.id}
        documents={archivedPassports.map((doc) => redactVaultDocument(doc, revealPassports))}
        holderName={customerFullName(c)}
        companionNames={Object.fromEntries(
          visibleCompanions.map((companion) => [
            companion.id,
            [companion.first_name, companion.last_name].filter(Boolean).join(" ") || "Accompagnateur",
          ])
        )}
      />
      <Mb3mFicheAction
        customerId={c.id}
        blocker={mb3mFicheBlocker(c, (billingCompanies || []) as CrmBillingCompany[])}
        sent={mb3mSent}
        companies={(billingCompanies || []) as CrmBillingCompany[]}
        sentCompanyIds={mb3mCompanyIds}
      />
      <Suspense fallback={null}>
        <ClientPaymentsSlot customer={c} />
      </Suspense>
      <section className="admin-af-card rounded-3xl px-5 py-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--admin-gold-dark)]">Séjours</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Dossiers</h2>
        </div>
        {hiddenTeamTrips ? (
          <p className="mt-2 text-xs text-muted">
            Les voyages des collaborateurs facturés sur ce compte ne figurent pas ici. Les dépenses restent dans les
            transactions.
          </p>
        ) : billedForFiche.some((row) => row.customer_id !== id) ? (
          <p className="mt-2 text-xs text-muted">
            Ce client voyage sur un dossier facturé ici. Le nom est celui du titulaire.
          </p>
        ) : null}
        {ownActiveBookings.length ? (
          <ul className="mt-3 divide-y divide-border text-sm">
            {ownActiveBookings.map((b) => {
              const travelerLine = ficheBookingTravelerLine(b, id, travelerNames);
              return (
                <li key={b.id} className="flex min-w-0 flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between">
                  <Link
                    href={`/admin/reservations/${b.id}`}
                    prefetch={false}
                    className="flex min-w-0 items-center gap-3 text-[var(--admin-navy)]"
                  >
                    <BookingHero
                      booking={b}
                      places={places.arrival[b.id]}
                      plain
                      list
                      resolvedSrc={covers[b.id] ?? null}
                      className="h-14 w-20 shrink-0 rounded-xl lg:w-24"
                    />
                    <span className="min-w-0">
                      <span className="block break-words font-medium lg:truncate">
                        {listStayTitle(b.title, b.destination, places.arrival[b.id], places.route[b.id], places.layovers[b.id], "Séjour", b.customer_id === c.id ? c.city : null)}
                      </span>
                      <span className="block break-words text-xs text-muted lg:truncate">
                        {b.reference} · {formatDateFr(b.start_date)}
                        {travelerLine ? ` · ${travelerLine}` : ""}
                      </span>
                      <span className="mt-1 inline-flex">
                        <TripPurposeBadge purpose={b.trip_purpose} />
                      </span>
                    </span>
                  </Link>
                  <div className="flex shrink-0 items-center gap-1">
                    <DuplicateBookingButton iconOnly bookingId={b.id} label={`${b.reference} — ${b.title}`} />
                    <ArchiveBookingButton
                      iconOnly
                      redirectTo={null}
                      bookingId={b.id}
                      label={`${b.reference} — ${b.title}`}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Aucun dossier pour ce client. Importez ses confirmations depuis Nouveau dossier.
          </p>
        )}
        {ownArchivedBookings.length ? (
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Archivés</h3>
            <ul className="mt-1 divide-y divide-border text-sm">
              {ownArchivedBookings.map((b) => {
                const travelerLine = ficheBookingTravelerLine(b, id, travelerNames);
                return (
                  <li key={b.id} className="flex min-w-0 flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <Link
                      href={`/admin/reservations/${b.id}`}
                      prefetch={false}
                      className="min-w-0 break-words text-[var(--admin-navy)] sm:truncate"
                    >
                      {b.reference} · {listStayTitle(b.title, b.destination, places.arrival[b.id], places.route[b.id], places.layovers[b.id], "Séjour", b.customer_id === c.id ? c.city : null)}
                      {travelerLine ? <span className="text-xs text-muted"> · {travelerLine}</span> : null}
                    </Link>
                    <RestoreBookingButton iconOnly bookingId={b.id} />
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
      {spouseActiveBookings.length || spouseArchivedBookings.length ? (
        <details className="admin-af-card group rounded-3xl">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden [&::marker]:content-none">
            <span className="min-w-0">
              <span className="block font-display text-lg font-bold text-[var(--admin-navy)]">Dossiers du conjoint</span>
              <span className="mt-0.5 block truncate text-sm text-muted">
                {spouseActiveBookings.length
                  ? `${spouseActiveBookings.length} dossier${spouseActiveBookings.length > 1 ? "s" : ""} visible${spouseActiveBookings.length > 1 ? "s" : ""}`
                  : "Aucun dossier visible"}
              </span>
            </span>
            <Icon name="expand_more" className="h-4 w-4 shrink-0 text-[var(--admin-navy)] transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t border-[var(--border)] px-5 py-3">
            {spouseActiveBookings.length ? (
              <ul className="divide-y divide-border text-sm">
                {spouseActiveBookings.map((b) => {
                  const travelerLine = ficheBookingTravelerLine(b, id, travelerNames);
                  return (
                    <li key={b.id} className="flex min-w-0 flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between">
                      <Link
                        href={`/admin/reservations/${b.id}`}
                        prefetch={false}
                        className="flex min-w-0 items-center gap-3 text-[var(--admin-navy)]"
                      >
                        <BookingHero
                          booking={b}
                          places={places.arrival[b.id]}
                          plain
                          list
                          resolvedSrc={covers[b.id] ?? null}
                          className="h-14 w-20 shrink-0 rounded-xl lg:w-24"
                        />
                        <span className="min-w-0">
                          <span className="block break-words font-medium lg:truncate">
                            {listStayTitle(b.title, b.destination, places.arrival[b.id], places.route[b.id], places.layovers[b.id], "Séjour", null)}
                          </span>
                          <span className="block break-words text-xs text-muted lg:truncate">
                            {b.reference} · {formatDateFr(b.start_date)}
                            {travelerLine ? ` · ${travelerLine}` : ""}
                            {travelerNames.get(b.customer_id) ? ` · ${travelerNames.get(b.customer_id)}` : ""}
                          </span>
                          <span className="mt-1 inline-flex">
                            <TripPurposeBadge purpose={b.trip_purpose} />
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucun dossier visible du conjoint.</p>
            )}
            {spouseArchivedBookings.length ? (
              <div className="mt-3 border-t border-[var(--border)] pt-3">
                <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Archivés</h3>
                <ul className="mt-1 divide-y divide-border text-sm">
                  {spouseArchivedBookings.map((b) => (
                    <li key={b.id} className="py-2">
                      <Link
                        href={`/admin/reservations/${b.id}`}
                        prefetch={false}
                        className="min-w-0 break-words text-[var(--admin-navy)]"
                      >
                        {b.reference} · {listStayTitle(b.title, b.destination, places.arrival[b.id], places.route[b.id], places.layovers[b.id], "Séjour", null)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
      <SepaEcheancier schedules={sepa.schedules || []} tone="admin" />
      <SepaInFlight holds={sepa.holds} failures={sepa.failures} tone="admin" />
      {payFollowUp ? (
        <ClientPayFollowUp
          title={payFollowUp.title}
          next={payFollowUp.next}
          links={[
            { href: clientLedgerAdminHref(c.id), label: "Finances / Solde" },
            ...(payFollowUp.href ? [{ href: payFollowUp.href, label: "Ouvrir À encaisser" }] : []),
          ]}
        />
      ) : null}
      <CustomerLoginLog logins={logins} activity={activity} />
      <WhatsappThread
        messages={threadMessages}
        requests={whatsappRequests.error ? [] : whatsappRequests.data || []}
        bookings={activeBookings.map((booking) => ({ id: booking.id, reference: booking.reference }))}
        phone={c.phone}
        customerId={c.id}
        customerName={[c.first_name, c.last_name].filter(Boolean).join(" ")}
        customerFirstName={c.first_name}
        paused={conciergePaused}
        pausedUntil={conciergePaused ? pauseRow.data?.paused_until || null : null}
        templates={approvedManualTemplates()}
        previewBlocked={isVercelPreview()}
      />
        </div>

        <aside className="space-y-3">
      <InviteCustomerPanel customerId={c.id} initial={portal} stacked />
      <TravelClubSlot
        customerId={c.id}
        firstName={c.first_name}
        startedOn={c.club_started_on || null}
        endsOn={c.club_ends_on || null}
      />
      <details className="admin-af-card group rounded-3xl">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden [&::marker]:content-none">
          <span className="min-w-0">
            <span className="block font-display text-lg font-bold text-[var(--admin-navy)]">Validation des pièces</span>
            <span className="mt-0.5 block truncate text-sm text-muted">{piecesSummary}</span>
          </span>
          <Icon name="expand_more" className="h-4 w-4 shrink-0 text-[var(--admin-navy)] transition-transform group-open:rotate-180" />
        </summary>
        {identityPieces.length ? (
          <ul className="divide-y divide-border border-t border-[var(--border)] px-5 text-sm">
            {visiblePieces.map((doc) => {
              const expiry = documentExpiryStatus(doc.expires_on);
              const preview = identityPreview(
                doc,
                [doc.first_name, doc.last_name].filter(Boolean).join(" ") ||
                  DOC_TYPE_LABELS[doc.doc_type] ||
                  "Pièce"
              );
              const who = [doc.first_name, doc.last_name].filter(Boolean).join(" ") || "Titulaire";
              return (
                <li key={doc.id} className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0 break-words text-[var(--admin-navy)] sm:truncate">
                    <span className="font-medium">
                      {DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}
                      {doc.number ? ` · ${doc.number}` : ""}
                    </span>
                    <span className="text-muted">
                      {` · ${who}`}
                      {doc.expires_on ? ` · expire le ${formatDateFr(doc.expires_on)}` : ""}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    {preview ? <FilePreviewLink file={preview} /> : null}
                    <StatusChip tone={expiry.tone}>{expiry.label}</StatusChip>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="border-t border-[var(--border)] px-5 py-4 text-sm text-muted">
            Les passeports et cartes d’identité du foyer apparaîtront ici.
          </p>
        )}
      </details>
      <AgencyHistoryPanel entity="client" entityId={c.id} />
      <details className="admin-af-card group rounded-3xl">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden [&::marker]:content-none">
          <span className="min-w-0">
            <span className="block font-display text-lg font-bold text-[var(--admin-navy)]">Encaissements</span>
            <span className="mt-0.5 block truncate text-sm text-muted">
              {receipts.length
                ? `${receipts.length} versement${receipts.length > 1 ? "s" : ""}`
                : "Aucun encaissement."}
            </span>
          </span>
          <Icon name="expand_more" className="h-4 w-4 shrink-0 text-[var(--admin-navy)] transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-[var(--border)] px-5 py-3">
          <div className="mb-2 text-right">
            <Link
              href={clientLedgerAdminHref(c.id)}
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Voir comme le client
            </Link>
          </div>
          {receipts.length ? (
            <ul className="divide-y divide-border text-sm">
              {receipts.map((t) => (
                <li key={t.id} className="flex min-w-0 items-baseline justify-between gap-2 py-2">
                  <span className="min-w-0 truncate">
                    {t.label} · {formatDateFr(t.occurred_on)}
                  </span>
                  <span className="shrink-0 font-medium text-[var(--admin-navy)]">
                    +{formatMoney(Number(t.amount), t.currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              Ils apparaissent après rapprochement Revolut, Stripe ou saisie manuelle.
            </p>
          )}
        </div>
      </details>
      {staff.role === "admin" ? (
        <div className="space-y-3">
          <MergeCustomersButton customerId={c.id} name={customerFullName(c)} />
          <DeleteCustomerButton customerId={c.id} name={customerFullName(c)} blockReason={deleteBlock} />
        </div>
      ) : null}
        </aside>
      </div>
      </>
      )}
    </div>
  );
}

async function SharedCompanies({ customerId }: { customerId: string }) {
  let companies: Awaited<ReturnType<typeof staffCompanyViews>> = [];
  try {
    const admin = createServiceClient();
    companies = await staffCompanyViews(admin, customerId);
    const { loadSepaScheduleViews } = await import("@/lib/crm/sepa-schedule");
    companies = await Promise.all(
      companies.map(async (company) => ({
        ...company,
        schedules: await loadSepaScheduleViews(admin, { companyId: company.id }),
      }))
    );
  } catch {
    companies = [];
  }
  return <SharedCompanyBlock companies={companies} />;
}

async function TwinAccounts({ customerId, customerName }: { customerId: string; customerName: string }) {
  let twins: { id: string; nom: string }[] = [];
  try {
    twins = await listCustomerTwins(createServiceClient(), customerId);
  } catch {
    twins = [];
  }
  return (
    <TwinAccountPanel
      key={twins.map((twin) => twin.id).join() || "aucun"}
      customerId={customerId}
      customerName={customerName}
      twins={twins}
    />
  );
}

async function loadDirectStays(customerId: string): Promise<DirectDeskStay[]> {
  try {
    const { data } = await createServiceClient()
      .from("crm_hotel_direct_stays")
      .select("id, phase, pay_method, trial, state")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(8);
    return ((data || []) as { id: string; phase: string; pay_method: string; trial: boolean; state: { confirmation?: string | null; hotelName?: string } }[])
      .filter((row) => row.phase in CLIENT_PHASE_LABEL)
      .map(
        (row): DirectDeskStay => ({
          id: row.id,
          phase: row.phase as ClientPhase,
          payMethod: row.pay_method,
          trial: row.trial !== false,
          hotel: row.state?.hotelName || "",
          confirmation: row.state?.confirmation || null,
        })
      );
  } catch {
    return [];
  }
}

function clientPhoneLinks(phone: string | null | undefined) {
  const raw = (phone || "").trim();
  const tel = raw.replace(/[^\d+]/g, "");
  const wa = raw.replace(/\D/g, "");
  return {
    tel: tel ? `tel:${tel}` : "",
    wa: wa ? `https://wa.me/${wa}` : "",
  };
}

async function TravelClubSlot({
  customerId,
  firstName,
  startedOn,
  endsOn,
}: {
  customerId: string;
  firstName: string;
  startedOn: string | null;
  endsOn: string | null;
}) {
  const balance = await referralAccountFor(customerId);
  return (
    <TravelClubInvite
      customerId={customerId}
      firstName={firstName}
      remaining={balance?.remaining ?? null}
      cap={balance?.cap ?? REFERRAL_CAP}
      membership={
        startedOn && endsOn
          ? { start: formatClubDate(startedOn), end: formatClubDate(endsOn), renewalDue: clubRenewalDue(endsOn) }
          : null
      }
    />
  );
}

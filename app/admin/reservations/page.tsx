import Link from "next/link";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { BookingsFilters } from "@/components/admin/BookingsFilters";
import { BookingsTable } from "@/components/admin/BookingsTable";
import { ReservationWeek, ReservationsViewToggle } from "@/components/admin/ReservationWeek";
import { CoherenceList } from "@/components/admin/CoherencePanel";
import { FormalitesPanel } from "@/components/admin/dossiers/FormalitesPanel";
import { ServicesPanel } from "@/components/admin/dossiers/ServicesPanel";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { loadStayMaps } from "@/lib/crm/carnet-query";
import { loadDisplayedStayAmounts } from "@/lib/crm/displayed-stay";
import { customerFullName, type CrmBooking } from "@/lib/crm/types";
import { todayIsoDate } from "@/lib/crm/money";
import type { CustomerNameRow } from "@/lib/crm/customer-search";
import { bookingListSearchText } from "@/lib/crm/booking-search";
import { directoryRank, directoryTokens } from "@/lib/crm/directory-search";
import { directoryIlike, loadBookingDirectory, searchSurfaceMissing, type DirectoryDb } from "@/lib/crm/directory-query";
import { bookingPayerLabel, type FundingCompany } from "@/lib/crm/funding-wallet";
import { smartSearchMatch } from "@/lib/crm/smart-search";
import {
  ADMIN_PAGE_SIZE,
  BOOKING_SORTS,
  bookingSortParam,
  compareBookingsByProximity,
  firstParam,
  listHref,
  pageOverflow,
  pageRange,
  parseBookingSort,
  parseBookingState,
  parsePage,
  sortBookingsByProximity,
  type FilterableQuery,
  type SearchParamValue,
} from "@/lib/crm/admin-list";
import { resolveListCovers } from "@/lib/crm/cover-resolve";
import { DOSSIERS_VIEW_HELP, dossiersViewFromParam } from "@/lib/crm/dossiers-views";
import { reservationWeek } from "@/lib/crm/reservation-week";
import { stayToday } from "@/lib/crm/stay-moment";
import { loadAssignableColleagues, ownerLabelsFor } from "@/lib/crm/dossier-responsables";
import { bookingMatchesOwner, chargeSelectOptions, ownerFilterParam, parseOwnerFilter } from "@/lib/crm/owner-filter";
import { staffAllows } from "@/lib/crm/agency-guard";
import { COHERENCE_LIST_DAYS, loadDepartureCoherence } from "@/lib/crm/coherence-load";
import { compareCoherenceReports, recount } from "@/lib/crm/coherence";
import { createServiceClient } from "@/lib/supabase/admin";

type Props = {
  searchParams: Promise<Record<string, SearchParamValue>>;
};

type ListCustomer = CustomerNameRow & {
  company_name: string | null;
  email: string | null;
  phone: string | null;
  usage_name?: string | null;
};

function pickRecord<T>(source: Record<string, T>, ids: Set<string>) {
  const out: Record<string, T> = {};
  for (const id of ids) {
    if (source[id] != null) out[id] = source[id];
  }
  return out;
}

export const metadata = { title: "Dossiers" };

const NEW_BOOKING_ACTION = (
  <Link href="/admin/reservations/nouveau" className="admin-af-btn admin-tap inline-flex items-center rounded-xl px-4 py-2.5 text-sm">
    + Nouveau dossier
  </Link>
);

export default async function AdminReservationsPage({ searchParams }: Props) {
  const params = await searchParams;
  const page = parsePage(params.page);
  const q = (firstParam(params.q) || "").trim();
  const state = parseBookingState(params.etat);
  const sort = parseBookingSort(params.tri);
  const view = dossiersViewFromParam(firstParam(params.vue));
  const vue = view === "liste" ? "liste" : null;
  const charge = parseOwnerFilter(firstParam(params.qui));
  const qui = ownerFilterParam(charge);
  const listView = view === "liste" || Boolean(q || state || sort !== "proche" || page > 1);
  const today = stayToday();
  const { supabase, staff } = await requireStaffPage();

  if (view === "formalites" || view === "services" || view === "controle") {
    let coherence: Awaited<ReturnType<typeof loadDepartureCoherence>> | null = null;
    let coherenceIndisponible = false;
    if (view === "controle") {
      try {
        const montants = await staffAllows(staff, "view_margins");
        const loaded = await loadDepartureCoherence(COHERENCE_LIST_DAYS);
        coherence = {
          ...loaded,
          reports: loaded.reports
            .map((report) => recount(report, montants))
            .filter((report) => report.findings.length > 0)
            .sort(compareCoherenceReports),
        };
      } catch {
        coherenceIndisponible = true;
        coherence = { jours: COHERENCE_LIST_DAYS, tronque: false, reports: [] };
      }
    }
    return (
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle title="Dossiers" subtitle={DOSSIERS_VIEW_HELP[view]} actions={NEW_BOOKING_ACTION} />
        <div className="mt-6 space-y-6">
          <ReservationsViewToggle active={view} listeHref={listHref("/admin/reservations", { vue: "liste" })} />
          <h2 className="sr-only">
            {view === "formalites" ? "Formalités" : view === "services" ? "Services à confirmer" : "Contrôle"}
          </h2>
          {view === "formalites" ? <FormalitesPanel supabase={supabase} /> : null}
          {view === "services" ? <ServicesPanel supabase={supabase} /> : null}
          {view === "controle" && coherence ? (
            <CoherenceList
              reports={coherence.reports}
              jours={coherence.jours}
              tronque={coherence.tronque}
              indisponible={coherenceIndisponible}
            />
          ) : null}
        </div>
      </div>
    );
  }
  const listeHref = listHref(
    "/admin/reservations",
    {
      q: q || null,
      etat: state,
      tri: bookingSortParam(sort),
      vue: "liste",
      qui,
    },
    page
  );
  const colleaguesPromise = loadAssignableColleagues(createServiceClient()).catch(() => []);

  if (!listView) {
    const [{ data: travellingRows, error: travelError }, { data: upcomingRows, error: upcomingError }] = await Promise.all([
      supabase
        .from("crm_bookings")
        .select("*")
        .lt("start_date", today)
        .neq("status", "cancelled")
        .is("archived_at", null)
        .or(`end_date.gte.${today},end_date.is.null`)
        .order("end_date", { ascending: true, nullsFirst: false })
        .limit(200),
      supabase
        .from("crm_bookings")
        .select("*")
        .gte("start_date", today)
        .neq("status", "cancelled")
        .is("archived_at", null)
        .order("start_date", { ascending: true })
        .limit(400),
    ]);
    const boardError = travelError || upcomingError;
    if (boardError) {
      console.error("[admin/reservations]", boardError.code ?? "?", boardError.message ?? "");
      throw new Error("Dossiers indisponibles");
    }
    const all = [...((travellingRows || []) as CrmBooking[]), ...((upcomingRows || []) as CrmBooking[])];
    const pool = all.filter((row) => bookingMatchesOwner(row.owner_staff_id, charge, staff.id));
    const columns = reservationWeek(pool, today);
    const shown = columns.flatMap((column) => column.entries.map((entry) => entry.booking));
    const customerIds = [...new Set(shown.map((row) => row.customer_id).filter(Boolean))];
    const walletIds = [
      ...new Set(shown.flatMap((row) => [row.billing_customer_id, row.customer_id].filter(Boolean))),
    ];
    const [{ data: customerRows }, { data: companyRows }, maps, displayed] = await Promise.all([
      customerIds.length
        ? supabase.from("crm_customers").select("id, first_name, last_name, company_name, email, phone").in("id", customerIds)
        : Promise.resolve({ data: [] as ListCustomer[] }),
      walletIds.length
        ? supabase
            .from("crm_billing_companies")
            .select("id, customer_id, company_name, funding, sort_order")
            .in("customer_id", walletIds)
        : Promise.resolve({ data: [] as (FundingCompany & { customer_id: string })[] }),
      loadStayMaps(
        supabase,
        shown.map((row) => row.id)
      ),
      loadDisplayedStayAmounts(supabase, shown),
    ]);
    const customersById = new Map(((customerRows || []) as ListCustomer[]).map((row) => [row.id, row]));
    const companiesByCustomer = new Map<string, (FundingCompany & { customer_id: string })[]>();
    for (const company of (companyRows || []) as (FundingCompany & { customer_id: string })[]) {
      const list = companiesByCustomer.get(company.customer_id) || [];
      list.push(company);
      companiesByCustomer.set(company.customer_id, list);
    }
    const payerLabels: Record<string, string> = {};
    for (const row of shown) {
      const label = bookingPayerLabel(row, companiesByCustomer.get(row.billing_customer_id || row.customer_id) || []);
      if (label) payerLabels[row.id] = label;
    }
    const names = new Map(
      [...customersById.entries()].map(([id, row]) => [id, customerFullName(row)])
    );
    const coverRows = shown.map((row) => ({ id: row.id, booking: row, places: maps.arrival[row.id] }));
    console.time("[dossiers] semaine");
    const [covers, owners, colleagues] = await Promise.all([
      resolveListCovers(coverRows, { geocode: false }),
      ownerLabelsFor(createServiceClient(), shown),
      colleaguesPromise,
    ]);
    console.timeEnd("[dossiers] semaine");
    after(() => {
      void resolveListCovers(coverRows).catch(() => undefined);
    });

    return (
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle title="Dossiers" subtitle={DOSSIERS_VIEW_HELP.semaine} actions={NEW_BOOKING_ACTION} />
        <div className="mt-6 space-y-3">
          <ReservationsViewToggle active="semaine" listeHref={listeHref} />
          <BookingsFilters
            q=""
            etat={null}
            tri={sort}
            qui={qui}
            chargeOptions={chargeSelectOptions(colleagues)}
            revision="semaine"
          />
          <ReservationWeek
            columns={columns}
            names={names}
            places={maps}
            amounts={displayed}
            payerLabels={payerLabels}
            owners={owners}
            covers={covers}
          />
        </div>
      </div>
    );
  }

  function applyFilters(query: FilterableQuery, archivedOnly: boolean) {
    let next = query;
    if (archivedOnly) next = next.not("archived_at", "is", null);
    else next = next.is("archived_at", null);
    if (charge.kind === "mine") next = next.eq("owner_staff_id", staff.id);
    if (charge.kind === "none") next = next.is("owner_staff_id", null);
    if (charge.kind === "staff") next = next.eq("owner_staff_id", charge.id);
    if (!archivedOnly && state === "preparation") {
      next = next.eq("visible_to_client", false).neq("status", "cancelled");
    }
    if (!archivedOnly && state === "montre") {
      next = next.eq("visible_to_client", true).neq("status", "cancelled");
    }
    if (!archivedOnly && state === "annule") next = next.eq("status", "cancelled");
    if (!archivedOnly && state === "a-venir") {
      next = next.gte("start_date", todayIsoDate()).neq("status", "cancelled");
    }
    return next;
  }

  const { from, to } = pageRange(page);
  const order = BOOKING_SORTS[sort];
  const listQuery = supabase.from("crm_bookings").select("*", { count: "exact" });
  // Au-delà, la recherche reste sur le tri demandé. Une agence tient largement en dessous.
  const SEARCH_SCAN = 400;
  const PROXIMITY_PAGE = 1000;

  function filtered(archivedOnly: boolean, withCount: boolean) {
    const query = withCount ? listQuery : supabase.from("crm_bookings").select("*");
    return applyFilters(query as unknown as FilterableQuery, archivedOnly) as unknown as typeof listQuery;
  }

  function ordered(archivedOnly: boolean, withCount: boolean) {
    const query = filtered(archivedOnly, withCount);
    if (order.proximity) {
      // Les plus anciennes dates sortent du plafond : elles sont en bas du tri proche.
      return query.order("start_date", { ascending: false, nullsFirst: false });
    }
    return query
      .order(order.column, { ascending: order.ascending, nullsFirst: false })
      .order("created_at", { ascending: false });
  }

  async function loadByProximity(archivedOnly: boolean) {
    const rows: CrmBooking[] = [];
    let count: number | null = null;
    let error: { code?: string; message?: string } | null = null;
    for (let offset = 0; offset < 10000; offset += PROXIMITY_PAGE) {
      const pageResult = await filtered(archivedOnly, offset === 0)
        .order("id", { ascending: true })
        .range(offset, offset + PROXIMITY_PAGE - 1);
      if (pageResult.error) {
        error = pageResult.error;
        break;
      }
      if (offset === 0) count = pageResult.count;
      const batch = (pageResult.data || []) as CrmBooking[];
      rows.push(...batch);
      if (batch.length < PROXIMITY_PAGE) break;
    }
    return {
      scanned: sortBookingsByProximity(rows, today),
      archived: [] as CrmBooking[],
      count: count ?? rows.length,
      error,
      paged: false,
      archivedCount: 0,
    };
  }

  const textPage = q
    ? await (async () => {
        try {
          const indexed = await loadBookingDirectory<CrmBooking>(supabase as unknown as DirectoryDb, {
            q,
            archived: state === "archive",
            state,
            ownerId: charge.kind === "mine" ? staff.id : charge.kind === "staff" ? charge.id : null,
            unassigned: charge.kind === "none",
            today: todayIsoDate(),
            from,
            to,
            columns: "*",
          });
          if (indexed) return indexed;
        } catch (error) {
          console.error("[admin/reservations]", error instanceof Error ? error.message : error);
          throw new Error("Dossiers indisponibles");
        }
        if (!directoryTokens(q).length) return { rows: [] as CrmBooking[], count: 0, archivedCount: 0 };
        const main = await directoryIlike(filtered(state === "archive", true), "list_text", q)
          .order("start_date", { ascending: false, nullsFirst: false })
          .order("id")
          .range(from, to);
        if (main.error) {
          if (searchSurfaceMissing(main.error)) return null;
          console.error("[admin/reservations]", main.error.code ?? "?", main.error.message ?? "");
          throw new Error("Dossiers indisponibles");
        }
        let archivedCount = 0;
        if (state !== "archive") {
          const archived = await directoryIlike(filtered(true, true), "list_text", q).order("id").range(0, 0);
          if (!archived.error) archivedCount = archived.count ?? 0;
        }
        return {
          rows: (main.data || []) as CrmBooking[],
          count: main.count ?? (main.data || []).length,
          archivedCount,
        };
      })()
    : null;

  const listResult = textPage
    ? {
        scanned: textPage.rows,
        archived: [] as CrmBooking[],
        count: textPage.count,
        error: null,
        paged: true,
        archivedCount: textPage.archivedCount,
      }
    : q
    ? await (async () => {
        const [main, archived] = await Promise.all([
          ordered(state === "archive", false).limit(SEARCH_SCAN),
          state === "archive"
            ? Promise.resolve({ data: [] as CrmBooking[] | null, error: null })
            : ordered(true, false).limit(SEARCH_SCAN),
        ]);
        return {
          scanned: (main.data || []) as CrmBooking[],
          archived: (archived.data || []) as CrmBooking[],
          count: null as number | null,
          error: main.error || archived.error,
          paged: false,
          archivedCount: 0,
        };
      })()
    : order.proximity
      ? await loadByProximity(state === "archive")
      : await (async () => {
          const main = await ordered(state === "archive", true).range(from, to);
          return {
            scanned: (main.data || []) as CrmBooking[],
            archived: [] as CrmBooking[],
            count: main.count,
            error: main.error,
            paged: false,
            archivedCount: 0,
          };
        })();
  // Lecture en échec : la page d’erreur (« Réessayer ») plutôt qu’un faux « Aucune réservation trouvée ».
  if (listResult.error) {
    console.error("[admin/reservations]", listResult.error.code ?? "?", listResult.error.message ?? "");
    throw new Error("Dossiers indisponibles");
  }
  const pool = q && !listResult.paged ? [...listResult.scanned, ...listResult.archived] : listResult.scanned;
  const customerIds = [...new Set(pool.map((row) => row.customer_id).filter(Boolean))];
  const walletIds = [
    ...new Set(pool.flatMap((row) => [row.billing_customer_id, row.customer_id].filter(Boolean))),
  ];
  const [{ data: customerRows }, { data: companyRows }, { data: travelerRows }, { data: companionRows }, maps, displayed, owners, colleagues] = await Promise.all([
    customerIds.length
      ? supabase
          .from("crm_customers")
          .select("id, first_name, last_name, usage_name, company_name, email, phone")
          .in("id", customerIds)
      : Promise.resolve({ data: [] as ListCustomer[] }),
    walletIds.length
      ? supabase
          .from("crm_billing_companies")
          .select("id, customer_id, company_name, funding, sort_order")
          .in("customer_id", walletIds)
      : Promise.resolve({ data: [] as (FundingCompany & { customer_id: string })[] }),
    q && pool.length
      ? supabase.from("crm_booking_travelers").select("booking_id, first_name, last_name").in(
          "booking_id",
          pool.map((row) => row.id)
        )
      : Promise.resolve({ data: [] as { booking_id: string; first_name: string | null; last_name: string | null }[] }),
    q && customerIds.length
      ? supabase.from("crm_travel_companions").select("customer_id, first_name, last_name, usage_name").in("customer_id", customerIds)
      : Promise.resolve({ data: [] as { customer_id: string; first_name: string | null; last_name: string | null; usage_name: string | null }[] }),
    loadStayMaps(
      supabase,
      pool.map((row) => row.id)
    ),
    loadDisplayedStayAmounts(supabase, pool),
    ownerLabelsFor(createServiceClient(), pool),
    colleaguesPromise,
  ]);
  const customersById = new Map(((customerRows || []) as ListCustomer[]).map((row) => [row.id, row]));
  const travelerNames = new Map<string, string[]>();
  for (const person of (travelerRows || []) as { booking_id: string; first_name: string | null; last_name: string | null }[]) {
    const name = [person.first_name, person.last_name].filter(Boolean).join(" ");
    if (!name) continue;
    const list = travelerNames.get(person.booking_id) || [];
    list.push(name);
    travelerNames.set(person.booking_id, list);
  }
  const companionNames = new Map<string, string[]>();
  for (const person of (companionRows || []) as {
    customer_id: string;
    first_name: string | null;
    last_name: string | null;
    usage_name: string | null;
  }[]) {
    const name = [person.first_name, person.last_name, person.usage_name].filter(Boolean).join(" ");
    if (!name) continue;
    const list = companionNames.get(person.customer_id) || [];
    list.push(name);
    companionNames.set(person.customer_id, list);
  }
  const companiesByCustomer = new Map<string, (FundingCompany & { customer_id: string })[]>();
  for (const company of (companyRows || []) as (FundingCompany & { customer_id: string })[]) {
    const list = companiesByCustomer.get(company.customer_id) || [];
    list.push(company);
    companiesByCustomer.set(company.customer_id, list);
  }
  const payerLabels: Record<string, string> = {};
  for (const row of pool) {
    const label = bookingPayerLabel(
      row,
      companiesByCustomer.get(row.billing_customer_id || row.customer_id) || []
    );
    if (label) payerLabels[row.id] = label;
  }
  const searchText = new Map<string, string>();
  for (const row of pool) {
    const customer = customersById.get(row.customer_id);
    searchText.set(
      row.id,
      bookingListSearchText({
        reference: row.reference,
        title: row.title,
        destination: row.destination,
        status: row.status,
        start_date: row.start_date,
        end_date: row.end_date,
        archived_at: row.archived_at,
        visible_to_client: row.visible_to_client,
        currency: row.currency,
        customer: customer
          ? [customer.first_name, customer.last_name, customer.usage_name, customerFullName(customer)].filter(Boolean).join(" ")
          : "",
        company: [customer?.company_name, payerLabels[row.id]].filter(Boolean).join(" "),
        email: customer?.email,
        phone: customer?.phone,
        places: maps.arrival[row.id],
        routes: maps.route[row.id],
        layovers: maps.layovers[row.id],
        people: [...(travelerNames.get(row.id) || []), ...(companionNames.get(row.customer_id) || [])],
        amount: displayed.get(row.id) ?? Number(row.total_amount),
        assignee: owners[row.id] || "À prendre",
      })
    );
  }
  const matchesSearch = (id: string) => {
    const text = searchText.get(id) || "";
    return directoryRank(q, text) != null || smartSearchMatch(q, text);
  };
  const matchedRaw = q && !listResult.paged ? listResult.scanned.filter((row) => matchesSearch(row.id)) : listResult.scanned;
  const matched = q && !listResult.paged
    ? matchedRaw.slice().sort((a, b) => {
        const left = directoryRank(q, searchText.get(a.id) || "") ?? 3;
        const right = directoryRank(q, searchText.get(b.id) || "") ?? 3;
        if (left !== right) return left - right;
        return order.proximity ? compareBookingsByProximity(a, b, today) : 0;
      })
    : matchedRaw;
  const total = listResult.paged ? (listResult.count ?? matched.length) : q ? matched.length : (listResult.count ?? matched.length);
  // `?page=999` : on renvoie sur la dernière page plutôt qu’un résumé « 301-312 » au-dessus d’une liste vide.
  const lastPage = pageOverflow(page, total);
  if (lastPage != null) {
    redirect(listHref("/admin/reservations", { q, etat: state, tri: bookingSortParam(sort), qui }, lastPage));
  }
  const rows = listResult.paged ? matched : q || order.proximity ? matched.slice(from, to + 1) : matched;
  const coverRows = rows.map((row) => ({ id: row.id, booking: row, places: maps.arrival[row.id] }));
  console.time("[dossiers] liste");
  const covers = await resolveListCovers(coverRows, { geocode: false });
  console.timeEnd("[dossiers] liste");
  after(() => {
    void resolveListCovers(coverRows).catch(() => undefined);
  });
  const hiddenArchiveHits = listResult.paged
    ? listResult.archivedCount
    : q && state !== "archive"
      ? listResult.archived.filter((row) => matchesSearch(row.id)).length
      : 0;
  const rowIds = new Set(rows.map((row) => row.id));
  const customers = [...customersById.values()].filter((row) => rows.some((booking) => booking.customer_id === row.id));
  const visibleSearch: Record<string, string> = {};
  const displayAmounts: Record<string, number> = {};
  for (const id of rowIds) {
    visibleSearch[id] = searchText.get(id) || "";
    const amount = displayed.get(id);
    if (amount != null) displayAmounts[id] = amount;
  }

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle title="Dossiers" subtitle={DOSSIERS_VIEW_HELP.liste} actions={NEW_BOOKING_ACTION} />
      <div className="mt-6 space-y-3">
        <ReservationsViewToggle active="liste" listeHref={listeHref} />
        <BookingsTable
          bookings={rows}
          customers={customers.map((row) => ({ id: row.id, first_name: row.first_name, last_name: row.last_name }))}
          places={pickRecord(maps.arrival, rowIds)}
          routes={pickRecord(maps.route, rowIds)}
          layovers={pickRecord(maps.layovers, rowIds)}
          displayAmounts={displayAmounts}
          searchText={visibleSearch}
          payerLabels={payerLabels}
          owners={owners}
          page={page}
          pageSize={ADMIN_PAGE_SIZE}
          total={total}
          filters={{ q, etat: state, tri: sort, vue, qui }}
          hiddenArchiveHits={hiddenArchiveHits}
          covers={covers}
          chargeOptions={chargeSelectOptions(colleagues)}
        />
      </div>
    </div>
  );
}

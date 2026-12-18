import Link from "next/link";
import { after } from "next/server";
import { Suspense } from "react";
import { requireStaffPage } from "@/lib/crm/auth";
import { staffAllows } from "@/lib/crm/agency-guard";
import { customerFullName, type CrmBalance, type CrmBooking } from "@/lib/crm/types";
import { formatRemainingDue } from "@/lib/crm/money";
import { addIsoDays } from "@/lib/crm/dates";
import { loadAgencyAccounts } from "@/lib/crm/agency-accounts";
import { AgencyAccountBalances } from "@/components/admin/AccountBalance";
import { ClientActivity } from "@/components/admin/ClientActivity";
import { loadClientActivityFeed } from "@/lib/crm/client-activity-feed";
import { DashboardWeek } from "@/components/admin/DashboardWeek";
import { dashboardWeek } from "@/lib/crm/dashboard-week";
import { resolveListCovers } from "@/lib/crm/cover-resolve";
import { loadStayMaps } from "@/lib/crm/carnet-query";
import { loadDisplayedStayAmounts } from "@/lib/crm/displayed-stay";
import { cachedAdminBadges } from "@/lib/crm/admin-badges";
import { adminTodoLines } from "@/lib/crm/admin-todo";
import { visaRelaunchTodos } from "@/lib/crm/visa-traveler-write";
import { loadAccueilTodoCounts } from "@/lib/crm/admin-todo-load";
import { ADMIN_ROUTES } from "@/lib/crm/admin-nav";
import { CUSTOMER_NAME_SELECT, type CustomerNameRow } from "@/lib/crm/customer-search";
import { ownerLabelsFor } from "@/lib/crm/dossier-responsables";
import { createServiceClient } from "@/lib/supabase/admin";
import { loadAutonomousDesk } from "@/lib/crm/hotel-auto-run";
import { HotelAutoDesk } from "@/components/admin/HotelAutoDesk";

/** Colonnes lues par la semaine. Pas le dossier entier. */
const WEEK_BOOKING_SELECT =
  "id, customer_id, owner_staff_id, reference, title, destination, start_date, end_date, status, archived_at, visible_to_client, total_amount, currency, cover_image_path, cover_credit, updated_at";

export async function AccueilTodo({ today }: { today: string }) {
  console.time("[accueil] a-faire");
  const { supabase } = await requireStaffPage();
  const [badges, tripTodo, whatsappOpen, autonomous, relaunches] = await Promise.all([
    cachedAdminBadges(),
    loadAccueilTodoCounts(supabase, today),
    supabase.from("crm_whatsapp_requests").select("id", { count: "exact", head: true }).eq("status", "open"),
    loadAutonomousDesk(createServiceClient()).catch(() => []),
    visaRelaunchTodos(supabase, today).catch(() => []),
  ]);
  const todo = [
    ...adminTodoLines({
      whatsapp: whatsappOpen.error ? 0 : whatsappOpen.count ?? 0,
      unread: badges.whatsapp,
      hotels: badges.hotels,
      paymentLinks: tripTodo.paymentLinks,
      visas: tripTodo.visas,
      checkins: tripTodo.checkins,
    }),
    ...relaunches,
  ];
  console.timeEnd("[accueil] a-faire");

  return (
    <>
      <section aria-labelledby="a-faire-titre">
        <h2 id="a-faire-titre" className="font-display text-lg font-bold text-[var(--admin-navy)]">
          À faire aujourd’hui
        </h2>
        {todo.length ? (
          <ul className="mt-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap">
            {todo.map((row) => (
              <li key={row.id} className="min-w-0 lg:shrink-0">
                <Link
                  href={row.href}
                  className="flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--admin-gold)]/30 bg-[#f8f4ed] px-4 py-3 text-[var(--admin-navy)] transition hover:border-[var(--admin-gold)] lg:min-w-[12.5rem]"
                >
                  <span className="font-display text-2xl font-bold tabular-nums text-[var(--admin-gold)]">{row.count}</span>
                  <span className="max-w-[11rem] text-sm font-semibold leading-snug">{todoCaption(row.label)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">Rien en attente. Bonne journée.</p>
        )}
      </section>
      <HotelAutoDesk lines={autonomous} />
    </>
  );
}

export async function AccueilWeek({ today }: { today: string }) {
  console.time("[accueil] semaine");
  const { supabase } = await requireStaffPage();
  const horizon = addIsoDays(today, 7);
  const [{ data: travellingRows }, { data: upcomingRows }] = await Promise.all([
    supabase
      .from("crm_bookings")
      .select(WEEK_BOOKING_SELECT)
      .lt("start_date", today)
      .neq("status", "cancelled")
      .is("archived_at", null)
      .or(`end_date.gte.${today},end_date.is.null`)
      .order("end_date", { ascending: true, nullsFirst: false })
      .limit(40),
    supabase
      .from("crm_bookings")
      .select(WEEK_BOOKING_SELECT)
      .gte("start_date", today)
      .lte("start_date", horizon)
      .neq("status", "cancelled")
      .is("archived_at", null)
      .order("start_date")
      .limit(40),
  ]);
  const weekBookings = [...((travellingRows || []) as CrmBooking[]), ...((upcomingRows || []) as CrmBooking[])];
  const week = dashboardWeek(weekBookings, today);
  const shown = [...week.travelling, ...week.soon, ...week.week].map((entry) => entry.booking);
  const nameIds = [...new Set(shown.map((row) => row.customer_id).filter(Boolean))];
  const [{ data: customers }, displayedStayAmounts, places, owners] = await Promise.all([
    nameIds.length
      ? supabase.from("crm_customers").select(CUSTOMER_NAME_SELECT).in("id", nameIds)
      : Promise.resolve({ data: [] as CustomerNameRow[] }),
    loadDisplayedStayAmounts(supabase, shown),
    loadStayMaps(
      supabase,
      shown.map((row) => row.id)
    ),
    ownerLabelsFor(createServiceClient(), shown),
  ]);
  const byId = new Map(((customers || []) as CustomerNameRow[]).map((row) => [row.id, customerFullName(row)]));
  const coverRows = shown.map((row) => ({
    id: row.id,
    booking: row,
    places: places.arrival[row.id],
    countries: places.countries[row.id],
  }));
  const covers = await resolveListCovers(coverRows, { geocode: false });
  console.timeEnd("[accueil] semaine");
  after(() => {
    void resolveListCovers(coverRows).catch(() => undefined);
  });
  return <DashboardWeek groups={week} names={byId} places={places} amounts={displayedStayAmounts} covers={covers} owners={owners} />;
}

export async function AccueilMoney() {
  console.time("[accueil] argent");
  const { supabase, staff } = await requireStaffPage();
  if (!(await staffAllows(staff, "view_finances"))) {
    console.timeEnd("[accueil] argent");
    return null;
  }
  const { data: balances } = await supabase.from("crm_customer_balances").select("balance, currency");
  const remainingDue = formatRemainingDue((balances || []) as Pick<CrmBalance, "balance" | "currency">[]);
  console.timeEnd("[accueil] argent");
  return (
    <section aria-labelledby="argent-titre" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="argent-titre" className="font-display text-lg font-bold text-[var(--admin-navy)]">
          Argent
        </h2>
        <Link href={ADMIN_ROUTES.argent} className="text-sm font-semibold text-[var(--admin-navy)] underline">
          Tout voir
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(13.5rem,1fr))]">
        <Link
          href={`${ADMIN_ROUTES.clients}?filtre=debiteur`}
          className="rounded-2xl border border-[var(--admin-gold)]/40 bg-[#f8f4ed] px-5 py-4 text-[var(--admin-navy)] transition hover:border-[var(--admin-gold)]"
        >
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Reste à encaisser</p>
          <p className="mt-2 font-display text-3xl font-bold tabular-nums">{remainingDue}</p>
          <p className="mt-1 text-xs text-muted">Somme des comptes débiteurs, par devise</p>
        </Link>
        <Suspense fallback={<p className="text-sm text-muted">Soldes…</p>}>
          <DashboardAccountStrip />
        </Suspense>
      </div>
    </section>
  );
}

async function DashboardAccountStrip() {
  console.time("[accueil] soldes");
  const accounts = await loadAgencyAccounts();
  console.timeEnd("[accueil] soldes");
  return <AgencyAccountBalances accounts={accounts} bare />;
}

export async function AccueilActivity({ today }: { today: string }) {
  console.time("[accueil] activite");
  const { supabase } = await requireStaffPage();
  const groups = await loadClientActivityFeed(supabase, today);
  console.timeEnd("[accueil] activite");
  return <ClientActivity groups={groups} today={today} collapsed />;
}

function todoCaption(label: string) {
  return label.replace(/^\d+\s+/, "");
}

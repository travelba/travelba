import { Suspense } from "react";
import { toPublicBooking } from "@/lib/crm/public-booking";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ensureCustomerForUser, getSessionUser } from "@/lib/crm/auth";
import type { CrmBalance, CrmCustomer } from "@/lib/crm/types";
import { isClientUpcomingStay } from "@/lib/crm/client-stays";
import { encoursCaption, formatDateRangeShort, formatMoney, jMinusLabel } from "@/lib/crm/money";
import { isCompanyMember } from "@/lib/crm/company-role";
import { companyLedgerOwnerId } from "@/lib/crm/spouse-admin";
import { createServiceClient } from "@/lib/supabase/admin";
import { clientBookingScope, clientTwinIds } from "@/lib/crm/company-peers";
import { stayHeroPlace } from "@/lib/crm/carnet";
import { applyClientStayFace } from "@/lib/crm/client-stay-face";
import { loadClientCarnets, sortBookingsByStart } from "@/lib/crm/carnet-query";
import { stayTransitionName } from "@/lib/crm/account-motion";
import { BookingHero } from "@/components/crm/BookingHero";
import { AccountPage } from "@/components/account/AccountPage";
import { StayConfirmedNote } from "@/components/account/StayConfirmedNote";
import { RememberEspace } from "@/components/account/RememberEspace";
import { TravelNotices } from "@/components/account/TravelNotices";
import { loadClientNotices } from "@/lib/crm/client-notices-load";
import { hotelBookingEnabled, showHotelButton } from "@/lib/crm/hotel-access";
import { readHotelButtonVisibility } from "@/lib/crm/hotel-access-run";
import {
  BoardingPassSkeleton,
  HomeBoardingPass,
  HomeDepartureWord,
  HomeWeatherChip,
  WeatherChipSkeleton,
} from "@/components/account/HomeTripExtras";
import { Icon } from "@/components/crm/icons";
import { greetingGivenName } from "@/lib/crm/identity";
import { TRAVEL_CLUB_OFFER } from "@/lib/crm/signup-options";
import { formatClubDate } from "@/lib/crm/signup";
import { clientHidesPrices, foreignPriceOwnerIds, stayHidesPrices, stripClientMoneyItem } from "@/lib/crm/client-price-privacy";
import { hiddenPriceCustomerIds } from "@/lib/crm/client-price-privacy-load";

async function HomeHotels({
  customer,
  visibility,
}: {
  customer: CrmCustomer;
  visibility: ReturnType<typeof readHotelButtonVisibility>;
}) {
  const hotels = showHotelButton({
    enabled: hotelBookingEnabled(customer),
    visibility: await visibility,
  });
  if (!hotels) return null;
  return (
    <Link
      href="/mon-compte/hotels"
      prefetch
      className="account-press flex items-center justify-between bg-[#f4efe6] px-4 py-4 text-[#1a1a1a]"
    >
      <span>
        <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8c7352]">Hôtels</span>
        <span className="text-[15px] font-semibold">Réserver un séjour</span>
      </span>
      <Icon name="arrow_forward" className="h-4 w-4 text-[#8c7352]" />
    </Link>
  );
}

export default async function AccountHomePage({ searchParams }: { searchParams: Promise<{ confirme?: string }> }) {
  const { confirme } = await searchParams;
  const { supabase, user } = await getSessionUser();
  if (!user) redirect("/connexion");
  const customer = await ensureCustomerForUser(user);
  if (!customer) redirect("/connexion");

  const firstName = greetingGivenName(customer.first_name) || customer.email.split("@")[0];
  const hotels = readHotelButtonVisibility();
  const notices = await loadClientNotices(supabase, customer).catch(() => []);

  return (
    <AccountPage>
      <div className="space-y-3">
        {confirme === "1" ? <StayConfirmedNote /> : null}
        <section className="flex flex-col gap-1 pt-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9e7e51]">Travel Club TBA</p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Bonjour {firstName}</h1>
          <ClubHomeLine customer={customer} />
        </section>

        <TravelNotices initialNotices={notices} />

        <Suspense fallback={null}>
          <HomeHotels customer={customer} visibility={hotels} />
        </Suspense>

        {clientHidesPrices(customer) ? null : (
          <Suspense fallback={<HomeEncoursSkeleton />}>
            <HomeEncours customer={customer} />
          </Suspense>
        )}

        <Suspense fallback={<HomeTripSkeleton />}>
          <HomeNextStay customer={customer} greeting={firstName} />
        </Suspense>
      </div>
    </AccountPage>
  );
}

function ClubHomeLine({ customer }: { customer: CrmCustomer }) {
  const start = customer.club_started_on;
  const end = customer.club_ends_on;
  if (customer.club_rank === "platinum" && start && end) {
    return (
      <p className="text-sm leading-relaxed text-muted">
        Adhésion Platinum, du {formatClubDate(start)} au {formatClubDate(end)}. Elle est nominative et réservée à vos
        propres réservations.
      </p>
    );
  }
  return <p className="text-sm leading-relaxed text-muted">{TRAVEL_CLUB_OFFER}</p>;
}

function HomeEncoursSkeleton() {
  return <div className="h-11 animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />;
}

function HomeTripSkeleton() {
  return <div className="h-[22rem] animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />;
}

async function HomeEncours({ customer }: { customer: CrmCustomer }) {
  const { supabase } = await getSessionUser();
  const member = isCompanyMember(customer);
  const ownerId = member ? customer.id : await companyLedgerOwnerId(customer);
  const reader = ownerId === customer.id ? supabase : createServiceClient();
  const { data: balances } = member
    ? { data: [] as CrmBalance[] }
    : await reader.from("crm_customer_balances").select("*").eq("customer_id", ownerId);

  const balanceRows = ((balances || []) as CrmBalance[]).map((row) => ({
    currency: row.currency || "EUR",
    value: Number(row.balance),
  }));
  const shownBalances = balanceRows.length ? balanceRows : [{ currency: "EUR", value: 0 }];
  const owing = shownBalances.filter((row) => row.value < 0);

  if (member) {
    return (
      <Link
        href="/mon-compte/transactions"
        transitionTypes={["nav-forward"]}
        className="account-press flex h-11 items-center justify-between rounded-2xl border border-[var(--admin-gold)]/55 bg-white px-4 text-sm font-semibold text-[var(--admin-navy)] shadow-sm"
      >
        Voir les frais de vos voyages
        <Icon name="arrow_forward" className="h-4 w-4 text-[var(--admin-gold-dark)]" />
      </Link>
    );
  }
  if (owing.length) {
    return (
      <Link
        href="/mon-compte/transactions"
        transitionTypes={["nav-forward"]}
        className="account-press block rounded-2xl border border-[var(--admin-gold)] bg-[#f8f3eb] p-4 shadow-sm hover:border-[var(--admin-gold)]"
      >
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Encours</p>
        <ul className="mt-2 space-y-2">
          {owing.map((row) => (
            <li key={row.currency}>
              <p className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">
                {formatMoney(row.value, row.currency)}
              </p>
              <p className="text-xs text-muted">{encoursCaption(row.value)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[var(--admin-navy)]">
          Voir les transactions
          <Icon name="arrow_forward" className="h-3.5 w-3.5 text-[var(--admin-gold-dark)]" />
        </p>
      </Link>
    );
  }
  return (
    <Link
      href="/mon-compte/transactions"
      transitionTypes={["nav-forward"]}
      className="account-press inline-flex items-center gap-1 text-sm font-semibold text-[var(--admin-navy)]"
    >
      Voir les transactions
      <Icon name="arrow_forward" className="h-3.5 w-3.5 text-[var(--admin-gold-dark)]" />
    </Link>
  );
}

async function HomeNextStay({ customer, greeting }: { customer: CrmCustomer; greeting: string }) {
  const { supabase } = await getSessionUser();
  const [scope, twinIds] = await Promise.all([clientBookingScope(customer), clientTwinIds(customer.id)]);
  const { bookings, faces } = await loadClientCarnets(
    supabase,
    customer.id,
    [...scope.ownerIds],
    customer.city,
    [...scope.travelerBookingIds]
  );
  const shown = bookings.map((booking) => applyClientStayFace(booking, faces[booking.id]));
  const shellStays = shown.map((booking) => {
    const face = faces[booking.id];
    const title = face?.title || booking.title || "Séjour";
    return {
      reference: booking.reference,
      title,
      when: formatDateRangeShort(booking.start_date, booking.end_date),
      place: stayHeroPlace(title, face?.destination || booking.destination, face?.items) || "",
      upcoming: isClientUpcomingStay(booking),
    };
  });
  const memory = <RememberEspace userId={customer.id} greeting={greeting} stays={shellStays} />;
  const nextTrip =
    sortBookingsByStart(
      shown.filter((b) => isClientUpcomingStay(b)),
      "asc"
    )[0] || null;

  if (!nextTrip) {
    return (
      <>
        {memory}
        <article className="rounded-2xl border border-[#e5e3dc] bg-white p-5 shadow-sm">
          <h2 className="font-display text-xl font-bold text-[var(--admin-navy)]">Aucun voyage planifié</h2>
          <p className="mt-1 text-sm text-muted">L’agence publiera le carnet ici dès que le dossier sera prêt.</p>
        </article>
      </>
    );
  }

  const face = faces[nextTrip.id];
  const hiddenOwners = clientHidesPrices(customer)
    ? new Set<string>()
    : await hiddenPriceCustomerIds(foreignPriceOwnerIds(customer.id, [nextTrip.customer_id], twinIds));
  const hideMoney = stayHidesPrices(customer, nextTrip.customer_id, hiddenOwners);
  const heroItems = hideMoney ? face?.items?.map((item) => stripClientMoneyItem(item)) : face?.items;
  const countdown = jMinusLabel(nextTrip.start_date);
  const tripHref = `/mon-compte/reservations/${nextTrip.reference}`;
  const tripName = face?.title || nextTrip.title || "Prochain séjour";
  const tripPlace = stayHeroPlace(tripName, face?.destination || nextTrip.destination, face?.items);

  return (
    <>
      {memory}
      <article
        data-tba-trip=""
        data-tba-title={tripName}
        data-tba-when={formatDateRangeShort(nextTrip.start_date, nextTrip.end_date)}
        data-tba-href={tripHref}
        className="account-press overflow-hidden rounded-2xl border border-[#e5e3dc] shadow-xl"
      >
        <BookingHero
          booking={toPublicBooking(nextTrip)}
          places={face?.places}
          items={heroItems}
          priority
          frameClassName="relative h-[22rem] w-full"
          transitionName={stayTransitionName(nextTrip.reference)}
        >
          <div className="flex h-full min-w-0 flex-col justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              {countdown ? (
                <p className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--admin-gold)]/30 bg-white/95 px-3 py-1 text-[12px] font-semibold text-[var(--admin-navy)] shadow-sm">
                  <Icon name="timer" className="h-[15px] w-[15px] shrink-0 text-[var(--admin-gold)]" />
                  <span className="font-bold">{countdown}</span>
                  {countdown.startsWith("J") ? (
                    <Suspense fallback={<span className="font-normal text-[#5a5c60]">avant le départ</span>}>
                      <HomeDepartureWord bookingId={nextTrip.id} />
                    </Suspense>
                  ) : null}
                </p>
              ) : null}
              <Suspense fallback={<WeatherChipSkeleton />}>
                <HomeWeatherChip destination={face?.destination || nextTrip.destination} title={tripName} />
              </Suspense>
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--admin-gold)]">
                  <Icon name="flight_takeoff" className="h-3.5 w-3.5" />
                  {formatDateRangeShort(nextTrip.start_date, nextTrip.end_date)}
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold leading-tight text-white">{tripName}</h2>
                {tripPlace ? <p className="line-clamp-2 text-[13px] text-white/80">{tripPlace}</p> : null}
              </div>
              <Link
                href={tripHref}
                prefetch
                transitionTypes={["nav-forward"]}
                className="account-press flex h-12 w-full items-center justify-center gap-3 rounded-full bg-white px-5 text-sm font-semibold text-[var(--admin-navy)] shadow-md"
              >
                Accéder à ma réservation
                <Icon name="arrow_forward" className="h-5 w-5 text-[var(--admin-gold)]" />
              </Link>
            </div>
          </div>
        </BookingHero>
      </article>
      <Suspense fallback={<BoardingPassSkeleton />}>
        <HomeBoardingPass booking={nextTrip} />
      </Suspense>
    </>
  );
}

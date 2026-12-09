import { Suspense } from "react";
import Link from "next/link";
import { toPublicBooking } from "@/lib/crm/public-booking";
import { AccountPage } from "@/components/account/AccountPage";
import { BookingHero } from "@/components/crm/BookingHero";
import { Icon } from "@/components/crm/icons";
import { HomeWeatherChip, WeatherChipSkeleton } from "@/components/account/HomeTripExtras";
import { loadPreviewCatalogue, openClientPreview } from "@/lib/crm/client-preview-open";
import { previewHidesMoney } from "@/lib/crm/client-preview";
import { isCompanyMember } from "@/lib/crm/company-role";
import { greetingGivenName } from "@/lib/crm/identity";
import { TRAVEL_CLUB_OFFER } from "@/lib/crm/signup-options";
import { formatClubDate } from "@/lib/crm/signup";
import { stripClientMoneyItem } from "@/lib/crm/client-price-privacy";
import { stayHeroPlace } from "@/lib/crm/carnet";
import { isClientUpcomingStay } from "@/lib/crm/client-stays";
import { sortBookingsByStart } from "@/lib/crm/carnet-query";
import { stayTransitionName } from "@/lib/crm/account-motion";
import { encoursCaption, formatDateRangeShort, formatMoney, jMinusLabel } from "@/lib/crm/money";
import { loadClientLedger } from "@/lib/crm/client-ledger-load";
import { createServiceClient } from "@/lib/supabase/admin";
import type { CrmCustomer } from "@/lib/crm/types";

export default async function ClientPreviewHome({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { customer, basePath } = await openClientPreview(id);
  const firstName = greetingGivenName(customer.first_name) || customer.email?.split("@")[0] || "vous";

  return (
    <AccountPage>
      <div className="space-y-3">
        <section className="flex flex-col gap-1 pt-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9e7e51]">Travel Club TBA</p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Bonjour {firstName}</h1>
          <ClubLine customer={customer} />
        </section>
        {previewHidesMoney(customer, customer.id, new Set()) ? null : (
          <Suspense fallback={<div className="h-11 animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />}>
            <PreviewEncours customer={customer} basePath={basePath} />
          </Suspense>
        )}
        <Suspense fallback={<div className="h-[22rem] animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />}>
          <PreviewNextStay customer={customer} basePath={basePath} />
        </Suspense>
      </div>
    </AccountPage>
  );
}

function ClubLine({ customer }: { customer: CrmCustomer }) {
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

async function PreviewEncours({ customer, basePath }: { customer: CrmCustomer; basePath: string }) {
  const href = `${basePath}/transactions`;
  if (isCompanyMember(customer)) {
    return (
      <Link
        href={href}
        className="account-press flex h-11 items-center justify-between rounded-2xl border border-[var(--admin-gold)]/55 bg-white px-4 text-sm font-semibold text-[var(--admin-navy)] shadow-sm"
      >
        Voir les frais de vos voyages
        <Icon name="arrow_forward" className="h-4 w-4 text-[var(--admin-gold-dark)]" />
      </Link>
    );
  }
  const view = await loadClientLedger(createServiceClient(), customer, "client", { reconcile: false });
  const owing = view.wallets.filter((row) => row.balanceValue < 0);
  if (!owing.length) {
    return (
      <Link href={href} className="account-press inline-flex items-center gap-1 text-sm font-semibold text-[var(--admin-navy)]">
        Voir les transactions
        <Icon name="arrow_forward" className="h-3.5 w-3.5 text-[var(--admin-gold-dark)]" />
      </Link>
    );
  }
  return (
    <Link href={href} className="account-press block rounded-2xl border border-[var(--admin-gold)] bg-[#f8f3eb] p-4 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Encours</p>
      <ul className="mt-2 space-y-2">
        {owing.map((row) => (
          <li key={row.currency}>
            <p className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">
              {formatMoney(row.balanceValue, row.currency)}
            </p>
            <p className="text-xs text-muted">{encoursCaption(row.balanceValue)}</p>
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

async function PreviewNextStay({ customer, basePath }: { customer: CrmCustomer; basePath: string }) {
  const { shown, faces, hidesStay } = await loadPreviewCatalogue(customer);
  const nextTrip = sortBookingsByStart(shown.filter((row) => isClientUpcomingStay(row)), "asc")[0] || null;
  if (!nextTrip) {
    return (
      <article className="rounded-2xl border border-[#e5e3dc] bg-white p-5 shadow-sm">
        <h2 className="font-display text-xl font-bold text-[var(--admin-navy)]">Aucun voyage planifié</h2>
        <p className="mt-1 text-sm text-muted">L’agence publiera le carnet ici dès que le dossier sera prêt.</p>
      </article>
    );
  }
  const face = faces[nextTrip.id];
  const hideMoney = hidesStay(nextTrip.customer_id);
  const heroItems = hideMoney ? face?.items?.map((item) => stripClientMoneyItem(item)) : face?.items;
  const countdown = jMinusLabel(nextTrip.start_date);
  const tripHref = `${basePath}/reservations/${nextTrip.reference}`;
  const tripName = face?.title || nextTrip.title || "Prochain séjour";
  const tripPlace = stayHeroPlace(tripName, face?.destination || nextTrip.destination, face?.items);
  return (
    <article className="account-press overflow-hidden rounded-2xl border border-[#e5e3dc] shadow-xl">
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
              className="account-press flex h-12 w-full items-center justify-center gap-3 rounded-full bg-white px-5 text-sm font-semibold text-[var(--admin-navy)] shadow-md"
            >
              Accéder à ma réservation
              <Icon name="arrow_forward" className="h-5 w-5 text-[var(--admin-gold)]" />
            </Link>
          </div>
        </div>
      </BookingHero>
    </article>
  );
}

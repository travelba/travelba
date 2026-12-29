import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { serviceRefusalFromRow, type ServiceRefusal } from "@/lib/crm/extras";
import { formatDateFr, formatMoney, todayIsoDate } from "@/lib/crm/money";
import { formalitiesReadyToFile } from "@/lib/crm/visa-flow";
import { fileReadyFormalities } from "@/lib/crm/formality-ready";
import { piecesActives } from "@/lib/crm/dossier-piece";
import { carnetVisible, clientVisibleItems, stayHeroPlace } from "@/lib/crm/carnet";
import { HiddenStayNotice } from "@/components/account/HiddenStayNotice";
import { applyClientStayFace, clientStayFace } from "@/lib/crm/client-stay-face";
import { siteConfig } from "@/lib/site";
import { BookingHero } from "@/components/crm/BookingHero";
import { AccountPage } from "@/components/account/AccountPage";
import { StayConfirmedNote } from "@/components/account/StayConfirmedNote";
import { stayTransitionName } from "@/lib/crm/account-motion";
import { withoutHotelRosterItems } from "@/lib/crm/hotel-contact";
import { loadFamilyVault } from "@/lib/crm/family-vault";
import { createServiceClient } from "@/lib/supabase/admin";
import { loadClientStay, loadClientStayItems } from "@/lib/crm/client-stay-load";
import { loadFlightPartySources, withFlightPartyPassengers } from "@/lib/crm/flight-party";
import { ClientStayRest, StayRestSkeleton } from "@/components/account/ClientStayRest";
import type { ClientVisaStep } from "@/lib/crm/visa-flow";
import { type CrmBookingDocument, type CrmBookingTraveler } from "@/lib/crm/types";
import { toPublicBooking } from "@/lib/crm/public-booking";
import { applyClientBookingScope, type ClientBookingScope } from "@/lib/crm/company-role";
import { clientBookingScope, clientTwinIds } from "@/lib/crm/company-peers";
import { clientHidesPrices, foreignPriceOwnerIds, stayHidesPricesForViewer, stripClientMoneyItem } from "@/lib/crm/client-price-privacy";
import { TripPurposeBadge } from "@/components/crm/TripPurposeBadge";
import { hiddenPriceCustomerIds } from "@/lib/crm/client-price-privacy-load";

type Props = { params: Promise<{ reference: string }>; searchParams: Promise<{ confirme?: string }> };

/**
 * Titre d’onglet : « {titre du séjour} · {référence} — TBA », seulement pour un dossier du client,
 * montré et non archivé. Sinon le titre reste neutre : un dossier en préparation ne se devine pas.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { reference } = await params;
  const neutral = { title: `Réservation · ${reference} — ${siteConfig.shortName}` };
  const { user, customer, booking } = await loadClientStay(reference);
  if (!user || !customer || !booking || !booking.visible_to_client || booking.archived_at) return neutral;
  const itemRows = await loadClientStayItems(booking.id);
  const face = clientStayFace({
    title: booking.title,
    destination: booking.destination,
    startDate: booking.start_date,
    endDate: booking.end_date,
    items: itemRows || [],
    homeCity: customer.city,
    fallback: "Réservation",
  });
  return { title: `${face.title} · ${booking.reference || reference} — ${siteConfig.shortName}` };
}

/** Le dossier est bien à ce client mais la RLS le cache (dépublié, archivé) : on l’explique, pas un 404. */
async function stayExistsForCustomer(scope: ClientBookingScope, reference: string) {
  if (!scope.ownerIds.length && !scope.travelerBookingIds.length) return false;
  try {
    const admin = createServiceClient();
    const { data } = await applyClientBookingScope(
      admin.from("crm_bookings").select("id").eq("reference", reference).limit(1),
      scope
    );
    return Boolean(data?.length);
  } catch {
    return false;
  }
}

export default async function ReservationDetailPage({ params, searchParams }: Props) {
  const { reference } = await params;
  const { confirme } = await searchParams;
  const { supabase, user, customer, booking } = await loadClientStay(reference);
  if (!user) redirect("/connexion");
  if (!customer) redirect("/connexion");
  if (!booking) {
    const scope = await clientBookingScope(customer);
    if (await stayExistsForCustomer(scope, reference)) return <HiddenStayNotice reference={reference} />;
    notFound();
  }
  if (booking.archived_at) return <HiddenStayNotice reference={booking.reference} />;

  const [loadedItems, flightSources, { data: travelers }, { data: docs }, vault, { data: declined }, { data: visaRows }] =
    await Promise.all([
      loadClientStayItems(booking.id),
      Promise.resolve()
        .then(() => loadFlightPartySources(createServiceClient(), booking.id))
        .catch(() => null),
      supabase.from("crm_booking_travelers").select("*").eq("booking_id", booking.id),
      supabase.from("crm_booking_documents").select("*").eq("booking_id", booking.id).eq("visible_to_client", true),
      loadFamilyVault(createServiceClient(), customer.id),
      supabase.from("crm_declined_services").select("kind, service_leg, place, moment").eq("booking_id", booking.id),
      supabase.from("crm_visa_requests").select("id, country, step, status, accepted_at, traveler_ids").eq("booking_id", booking.id),
    ]);

  const identity = vault.documents;
  const visaList = (visaRows || []) as {
    id?: string;
    country: string;
    step?: ClientVisaStep;
    status?: string;
    accepted_at?: string | null;
    traveler_ids?: string[] | null;
  }[];
  const readyFormalities = new Set(
    formalitiesReadyToFile({
      requests: visaList.filter((row): row is typeof row & { id: string } => Boolean(row.id)),
      documents: identity,
      bookingId: booking.id,
      on: todayIsoDate(),
      partyIds: ((travelers || []) as { id: string }[]).map((row) => row.id),
    })
  );
  if (readyFormalities.size) {
    try {
      await fileReadyFormalities(createServiceClient(), booking.id, [...readyFormalities]);
      for (const row of visaList) {
        if (row.id && readyFormalities.has(row.id)) {
          row.step = "piece";
          row.status = "piece";
        }
      }
    } catch {
      readyFormalities.clear();
    }
  }

  const allItems = withFlightPartyPassengers(loadedItems, flightSources);
  const rawItems = clientVisibleItems(allItems);
  if (!carnetVisible(booking, rawItems)) return <HiddenStayNotice reference={booking.reference} />;

  const face = clientStayFace({
    title: booking.title,
    destination: booking.destination,
    startDate: booking.start_date,
    endDate: booking.end_date,
    items: allItems,
    homeCity: customer.city,
  });
  const b = applyClientStayFace(booking, face);
  const pub = toPublicBooking(b);
  const headline = face.title || "Séjour";
  const placeLine = stayHeroPlace(headline, face.destination, face.items);
  const refusals = ((declined || []) as { kind?: string | null; service_leg?: string | null; place?: string | null; moment?: string | null }[])
    .map(serviceRefusalFromRow)
    .filter((row): row is ServiceRefusal => Boolean(row));
  const hiddenOwners = clientHidesPrices(customer)
    ? new Set<string>()
    : await hiddenPriceCustomerIds(foreignPriceOwnerIds(customer.id, [b.customer_id], await clientTwinIds(customer.id)));
  const hideMoney = stayHidesPricesForViewer(customer, b.customer_id, hiddenOwners, b.trip_purpose);
  const heroItems = hideMoney ? withoutHotelRosterItems(face.items).map((item) => stripClientMoneyItem(item)) : withoutHotelRosterItems(face.items);

  return (
    <AccountPage>
      <div className="space-y-5">
        {confirme === "1" ? (
          <StayConfirmedNote
            reference={b.reference}
            confirmation={rawItems.find((item) => item.kind === "hotel")?.confirmation_ref}
            summary={`${headline} · ${formatDateFr(b.start_date)} — ${formatDateFr(b.end_date)}`}
            price={hideMoney ? undefined : formatMoney(Number(b.total_amount) || 0, b.currency || "EUR")}
            calendarHref={`/mon-compte/reservations/${b.reference}/agenda.ics`}
            manageHref="#sejour"
          />
        ) : null}
        <Link
          href="/mon-compte/reservations"
          transitionTypes={["nav-back"]}
          className="account-press inline-flex text-sm font-semibold text-[var(--aura-blue)]"
        >
          ← Réservations
        </Link>

        <BookingHero
          booking={pub}
          places={face.places}
          items={heroItems}
          priority
          className="rounded-2xl shadow-[0_16px_36px_rgba(11,31,58,0.25)]"
          transitionName={stayTransitionName(b.reference)}
        >
          <div className="absolute inset-0 flex flex-col justify-between p-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="rounded-full bg-black/35 px-3 py-1 text-[11px] font-bold backdrop-blur">
                {b.reference}
              </span>
              <TripPurposeBadge purpose={b.trip_purpose} className="bg-black/35 text-white ring-white/30" />
            </div>
            <div>
              <h1 className="font-display text-[1.7rem] font-extrabold leading-tight">{headline}</h1>
              {placeLine ? <p className="text-sm text-white/75">{placeLine}</p> : null}
              <p className="text-sm text-white/75">
                {formatDateFr(b.start_date)} — {formatDateFr(b.end_date)}
              </p>
            </div>
          </div>
        </BookingHero>

        {pub.notes_client ? (
          <p className="aura-card whitespace-pre-line rounded-[1.25rem] bg-white p-4 text-sm leading-relaxed text-[var(--admin-navy)]">
            {pub.notes_client}
          </p>
        ) : null}

        <Suspense fallback={<StayRestSkeleton />}>
          <div id="sejour">
          <ClientStayRest
            supabase={supabase}
            customer={customer}
            booking={b}
            allItems={allItems}
            rawItems={rawItems}
            travelers={(travelers || []) as CrmBookingTraveler[]}
            docs={piecesActives((docs || []) as CrmBookingDocument[])}
            identityDocs={identity}
            companions={vault.companions}
            refusals={refusals}
            visaRows={visaList}
            hidePrices={hideMoney}
          />
          </div>
        </Suspense>
      </div>
    </AccountPage>
  );
}

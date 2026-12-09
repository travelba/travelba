import Link from "next/link";
import { notFound } from "next/navigation";
import { AccountPage } from "@/components/account/AccountPage";
import { BookingHero } from "@/components/crm/BookingHero";
import { CarnetItinerary } from "@/components/account/CarnetItinerary";
import { loadPreviewCatalogue, openClientPreview } from "@/lib/crm/client-preview-open";
import { previewShownCards } from "@/lib/crm/client-preview";
import { carnetVisible, stayHeroPlace } from "@/lib/crm/carnet";
import { applyClientBookingScope } from "@/lib/crm/company-role";
import { clientBookingScope } from "@/lib/crm/company-peers";
import { applyClientStayFace, clientStayFace } from "@/lib/crm/client-stay-face";
import { stripClientMoneyItem, withoutClientInvoices } from "@/lib/crm/client-price-privacy";
import { withoutHotelRosterItems } from "@/lib/crm/hotel-contact";
import {
  countsAsCarnetCard,
  isActiveItem,
  type CrmBooking,
  type CrmBookingDocument,
  type CrmBookingItem,
} from "@/lib/crm/types";
import { toPublicBooking } from "@/lib/crm/public-booking";
import { stayTransitionName } from "@/lib/crm/account-motion";
import { formatDateFr } from "@/lib/crm/money";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function ClientPreviewStay({
  params,
}: {
  params: Promise<{ id: string; reference: string }>;
}) {
  const { id, reference } = await params;
  const { customer, basePath } = await openClientPreview(id);
  const admin = createServiceClient();
  const scope = await clientBookingScope(customer);
  const { data } = await applyClientBookingScope(
    admin.from("crm_bookings").select("*").eq("reference", reference).limit(1),
    scope
  );
  const booking = ((data || []) as CrmBooking[])[0] || null;
  if (!booking) notFound();

  const { data: itemRows } = await admin
    .from("crm_booking_items")
    .select("*")
    .eq("booking_id", booking.id)
    .order("sort_order");
  const items = (itemRows || []) as CrmBookingItem[];
  if (!booking.visible_to_client || booking.archived_at || !carnetVisible(booking, items)) {
    return (
      <AccountPage>
        <HiddenNotice reference={booking.reference || reference} backHref={`${basePath}/reservations`} />
      </AccountPage>
    );
  }

  const { hidesStay } = await loadPreviewCatalogue(customer);
  const hideMoney = hidesStay(booking.customer_id);
  const face = clientStayFace({
    title: booking.title,
    destination: booking.destination,
    startDate: booking.start_date,
    endDate: booking.end_date,
    items,
    homeCity: customer.city,
  });
  const shown = applyClientStayFace(booking, face);
  const cards = previewShownCards(items).filter((item) => countsAsCarnetCard(item.kind) && isActiveItem(item));
  const roster = withoutHotelRosterItems(cards);
  const visibleCards = hideMoney ? roster.map((item) => stripClientMoneyItem(item)) : roster;
  const headline = face.title || "Séjour";
  const placeLine = stayHeroPlace(headline, face.destination, face.items);
  const { data: docRows } = await admin
    .from("crm_booking_documents")
    .select("*")
    .eq("booking_id", booking.id)
    .eq("visible_to_client", true);
  const documents = (docRows || []) as CrmBookingDocument[];
  const docs = hideMoney ? withoutClientInvoices(documents) : documents;

  return (
    <AccountPage>
      <div className="space-y-5">
        <Link href={`${basePath}/reservations`} className="account-press inline-flex text-sm font-semibold text-[var(--aura-blue)]">
          ← Réservations
        </Link>
        <BookingHero
          booking={toPublicBooking(shown)}
          places={face.places}
          items={hideMoney ? face.items.map((item) => stripClientMoneyItem(item)) : face.items}
          priority
          className="rounded-2xl shadow-[0_16px_36px_rgba(11,31,58,0.25)]"
          transitionName={stayTransitionName(shown.reference)}
        >
          <div className="absolute inset-0 flex flex-col justify-between p-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="rounded-full bg-black/35 px-3 py-1 text-[11px] font-bold backdrop-blur">{shown.reference}</span>
            </div>
            <div>
              <h1 className="font-display text-[1.7rem] font-extrabold leading-tight">{headline}</h1>
              {placeLine ? <p className="text-sm text-white/75">{placeLine}</p> : null}
              <p className="text-sm text-white/75">
                {formatDateFr(shown.start_date)} — {formatDateFr(shown.end_date)}
              </p>
            </div>
          </div>
        </BookingHero>
        {toPublicBooking(shown).notes_client ? (
          <p className="whitespace-pre-line rounded-[1.25rem] bg-white p-4 text-sm leading-relaxed text-[var(--admin-navy)]">
            {toPublicBooking(shown).notes_client}
          </p>
        ) : null}
        <CarnetItinerary
          booking={toPublicBooking(shown)}
          items={visibleCards}
          docs={docs}
          pricesVisible={!hideMoney && shown.prices_visible !== false}
          cardPrices={!hideMoney && shown.prices_visible !== false}
        />
      </div>
    </AccountPage>
  );
}

function HiddenNotice({ reference, backHref }: { reference: string; backHref: string }) {
  return (
    <div className="space-y-4">
      <Link href={backHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--aura-blue)]">
        ← Réservations
      </Link>
      <section className="space-y-3 rounded-[1.35rem] bg-white p-5">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">{reference}</p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Ce séjour n’est plus affiché.</h1>
        <p className="text-sm leading-relaxed text-muted">Le client ne le voit pas. Aucun message ne part depuis cet aperçu.</p>
      </section>
    </div>
  );
}

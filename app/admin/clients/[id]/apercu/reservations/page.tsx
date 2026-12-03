import Link from "next/link";
import { AccountPage } from "@/components/account/AccountPage";
import { BookingHero } from "@/components/crm/BookingHero";
import { Icon } from "@/components/crm/icons";
import { EmptyState } from "@/components/crm/ui";
import { loadPreviewCatalogue, openClientPreview } from "@/lib/crm/client-preview-open";
import { HIDDEN_PRICE_LABEL, stayHeroPlace } from "@/lib/crm/carnet";
import { isClientPastStay, isClientUpcomingStay } from "@/lib/crm/client-stays";
import { sortBookingsByStart } from "@/lib/crm/carnet-query";
import { stayTransitionName } from "@/lib/crm/account-motion";
import { formatDateRangeShort, formatMoney, jMinusLabel, tripDurationDays } from "@/lib/crm/money";
import { loadDisplayedStayAmounts } from "@/lib/crm/displayed-stay";
import { stripClientMoneyItem } from "@/lib/crm/client-price-privacy";
import { resolveListCovers } from "@/lib/crm/cover-resolve";
import { toPublicBooking } from "@/lib/crm/public-booking";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function ClientPreviewReservations({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const { customer, basePath } = await openClientPreview(id);
  const { shown, faces, viewerHides, hidesStay } = await loadPreviewCatalogue(customer);
  const upcoming = sortBookingsByStart(shown.filter((row) => isClientUpcomingStay(row)), "asc");
  const past = sortBookingsByStart(shown.filter((row) => isClientPastStay(row)), "desc");
  const showPast = tab === "passes";
  const list = showPast ? past : upcoming;
  const priced = viewerHides ? [] : shown.filter((row) => !hidesStay(row.customer_id));
  const displayedAmounts = priced.length
    ? await loadDisplayedStayAmounts(createServiceClient(), priced).catch(() => new Map<string, number>())
    : new Map<string, number>();
  const covers = await resolveListCovers(
    list.map((row) => ({
      id: row.id,
      booking: row,
      places: faces[row.id]?.places,
      items: faces[row.id]?.items,
    })),
    { geocode: false }
  );

  return (
    <AccountPage>
      <div className="space-y-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#b89768]">Mon espace voyage</p>
          <h1 className="mt-1 font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">
            Réservations
          </h1>
          <p className="mt-1 text-[13px] text-muted">Itinéraires publiés par l’agence, billets et vouchers du dossier.</p>
        </div>
        <div className="flex rounded-full border border-[#c5c6cd]/40 bg-[#efeeeb] p-1" role="tablist">
          <Tab href={basePath + "/reservations"} selected={!showPast} label="À venir" count={upcoming.length} icon="flight_takeoff" />
          <Tab
            href={basePath + "/reservations?tab=passes"}
            selected={showPast}
            label="Passés"
            count={past.length}
            icon="history_edu"
          />
        </div>
        <ul className="space-y-6" data-preview-count={shown.length}>
          {list.map((booking) => {
            const countdown = !showPast ? jMinusLabel(booking.start_date) : null;
            const nights = tripDurationDays(booking.start_date, booking.end_date);
            const hideMoney = hidesStay(booking.customer_id);
            const displayed = hideMoney ? null : displayedAmounts.get(booking.id);
            const amountLabel = hideMoney
              ? null
              : booking.prices_visible === false
                ? HIDDEN_PRICE_LABEL
                : displayed == null
                  ? "—"
                  : formatMoney(displayed, booking.currency);
            const title = faces[booking.id]?.title || booking.title || "Séjour";
            const place = stayHeroPlace(title, faces[booking.id]?.destination || booking.destination, faces[booking.id]?.items);
            return (
              <li key={booking.id}>
                <article className="account-press relative overflow-hidden rounded-xl border border-[#c5c6cd]/35 bg-white shadow-sm">
                  <BookingHero
                    booking={toPublicBooking(booking)}
                    places={faces[booking.id]?.places}
                    items={
                      hideMoney
                        ? faces[booking.id]?.items?.map((item) => stripClientMoneyItem(item))
                        : faces[booking.id]?.items
                    }
                    width={800}
                    list
                    resolvedSrc={covers[booking.id] ?? null}
                    transitionName={stayTransitionName(booking.reference)}
                  >
                    <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                      {countdown ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--admin-gold)]/30 bg-[#faf9f6]/95 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--admin-navy)] shadow-sm">
                          <Icon name="timer" className="h-[14px] w-[14px] text-[#b89768]" />
                          {countdown}
                        </span>
                      ) : (
                        <span />
                      )}
                    </div>
                    <div className="absolute bottom-3 left-3 right-3 text-white">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--admin-gold)]">
                        {formatDateRangeShort(booking.start_date, booking.end_date)}
                        {nights ? ` (${nights} jour${nights > 1 ? "s" : ""})` : ""}
                      </p>
                      <h2 className="font-display text-2xl font-bold leading-tight">{title}</h2>
                      {place ? <p className="line-clamp-2 text-[13px] text-white/80">{place}</p> : null}
                    </div>
                  </BookingHero>
                  <div className="flex flex-col gap-3 bg-white p-4">
                    <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#c5c6cd]/25 bg-[#f4f3f0] p-2.5 min-[400px]:grid-cols-2">
                      <div className="flex flex-col">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#44474c]">Référence</span>
                        <span className="whitespace-nowrap text-[16px] font-bold tabular-nums text-[var(--admin-navy)]">
                          {booking.reference}
                        </span>
                      </div>
                      {amountLabel ? (
                        <div className="flex flex-col min-[400px]:items-end min-[400px]:text-right">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#44474c]">Montant</span>
                          <span className="text-[16px] font-bold tabular-nums text-[var(--admin-navy)]">{amountLabel}</span>
                        </div>
                      ) : null}
                    </div>
                    <Link
                      href={`${basePath}/reservations/${booking.reference}`}
                      className="account-press inline-flex h-11 w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-3 text-sm font-semibold text-white"
                    >
                      Accéder à ma réservation
                    </Link>
                  </div>
                </article>
              </li>
            );
          })}
          {!list.length ? (
            <li>
              <EmptyState
                title={showPast ? "Aucun voyage passé" : "Aucun voyage à venir"}
                description={
                  showPast
                    ? "Vos voyages terminés apparaîtront ici."
                    : "L’agence publiera le carnet dès que le dossier sera prêt."
                }
              />
            </li>
          ) : null}
        </ul>
      </div>
    </AccountPage>
  );
}

function Tab({
  href,
  selected,
  label,
  count,
  icon,
}: {
  href: string;
  selected: boolean;
  label: string;
  count: number;
  icon: "flight_takeoff" | "history_edu";
}) {
  return (
    <Link
      href={href}
      aria-selected={selected}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] transition ${
        selected ? "bg-[var(--admin-navy)] text-white shadow-sm" : "text-[#44474c] hover:text-[var(--admin-navy)]"
      }`}
    >
      <Icon name={icon} className={`h-4 w-4 ${selected && icon === "flight_takeoff" ? "text-[var(--admin-gold)]" : ""}`} />
      {label}
      <span
        className={`rounded-full px-1.5 text-[10px] font-bold ${
          selected ? "bg-[var(--admin-gold)] text-[var(--admin-navy)]" : "bg-[#e3e2e0] text-[#44474c]"
        }`}
      >
        {count}
      </span>
    </Link>
  );
}

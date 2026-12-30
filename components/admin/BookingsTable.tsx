import Link from "next/link";
import { BookingsFilters } from "@/components/admin/BookingsFilters";
import { customerFullName, type CrmBooking } from "@/lib/crm/types";
import type { CustomerNameRow } from "@/lib/crm/customer-search";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { BookingHero } from "@/components/crm/BookingHero";
import { bookingsListEmptyMessage } from "@/lib/crm/launch-status";
import { listStayTitle } from "@/lib/crm/carnet";
import {
  ArchiveBookingButton,
  DuplicateBookingButton,
  RestoreBookingButton,
} from "@/components/admin/ArchiveBookingButton";
import { staffStayLabel } from "@/lib/crm/staff-stay";
import { Pagination } from "@/components/admin/Pagination";
import { OwnerBadge } from "@/components/admin/OwnerBadge";
import { TripPurposeBadge } from "@/components/crm/TripPurposeBadge";
import {
  ADMIN_PAGE_SIZE,
  bookingSortParam,
  DEFAULT_BOOKING_SORT,
  listHref,
  type BookingSort,
  type CarnetVisibilityFilter,
  type TripStatusFilter,
} from "@/lib/crm/admin-list";

export type BookingsListFilters = {
  q: string;
  etat: TripStatusFilter | null;
  visibilite?: CarnetVisibilityFilter | null;
  tri: BookingSort;
  vue?: "liste" | null;
  /** `moi`, `personne`, ou l’identifiant du collègue en charge. */
  qui?: string | null;
};

/** Liste paginée côté serveur : la recherche met l’URL à jour pendant la saisie. */
export function BookingsTable({
  bookings,
  customers,
  places = {},
  routes = {},
  layovers = {},
  displayAmounts = {},
  page = 1,
  pageSize = ADMIN_PAGE_SIZE,
  total = bookings.length,
  filters = { q: "", etat: null, tri: DEFAULT_BOOKING_SORT },
  hiddenArchiveHits = 0,
  searchText = {},
  payerLabels = {},
  owners = {},
  covers = {},
  chargeOptions = [],
}: {
  bookings: CrmBooking[];
  customers: CustomerNameRow[];
  places?: Record<string, string[]>;
  routes?: Record<string, string[]>;
  layovers?: Record<string, string[]>;
  displayAmounts?: Record<string, number>;
  page?: number;
  pageSize?: number;
  total?: number;
  filters?: BookingsListFilters;
  hiddenArchiveHits?: number;
  /** Texte déjà composé pour la recherche (ville, client, date, montant). */
  searchText?: Record<string, string>;
  /** Société qui règle, quand le client en a plusieurs. */
  payerLabels?: Record<string, string>;
  /** Prénom du collègue en charge. Absent : le dossier est à prendre. */
  owners?: Record<string, string>;
  /** Photo déjà résolue quand le catalogue local ne connaît pas le lieu. */
  covers?: Record<string, string | null>;
  /** Sélecteur En charge. Vide : Tous, Moi et Personne seulement. */
  chargeOptions?: { value: string; label: string }[];
}) {
  const byId = new Map(customers.map((c) => [c.id, customerFullName(c)]));
  const urlFilters = {
    q: filters.q,
    etat: filters.etat,
    visibilite: filters.visibilite || null,
    tri: bookingSortParam(filters.tri),
    vue: filters.vue === "liste" ? "liste" : null,
    qui: filters.qui || null,
  };
  const filtering = Boolean(filters.q || filters.etat || filters.visibilite);
  const archivedOnly = filters.etat === "archive";

  return (
    <div className="space-y-3">
      <BookingsFilters
        q={filters.q}
        etat={filters.etat}
        visibilite={filters.visibilite}
        tri={filters.tri}
        vue={filters.vue}
        qui={filters.qui}
        chargeOptions={chargeOptions}
        revision={bookings.map((b) => b.id).join(",")}
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        total={total}
        label={total > 1 ? "dossiers" : "dossier"}
        hrefFor={(next) => listHref("/admin/reservations", urlFilters, next)}
      />
      <ul id="dossiers-liste" className="admin-af-card divide-y divide-border overflow-hidden rounded-2xl">
        {bookings.map((b) => (
          <li
            key={b.id}
            data-search={searchText[b.id] || ""}
            style={{ contentVisibility: "auto", containIntrinsicSize: "auto 88px" }}
            className="flex flex-col gap-3 px-4 py-4 transition hover:bg-[var(--admin-sky)]/40 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
          >
            <Link
              href={`/admin/reservations/${b.id}`}
              prefetch={false}
              className="flex min-w-0 flex-1 flex-col gap-2 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="flex min-w-0 items-center gap-3">
              <BookingHero
                booking={b}
                places={places[b.id]}
                plain
                list
                resolvedSrc={covers[b.id] ?? null}
                className="h-14 w-20 shrink-0 rounded-xl sm:h-16 sm:w-28"
              />
                <div className="min-w-0">
                  <p className="break-words font-semibold text-[var(--admin-navy)]">
                    {b.reference} · {listStayTitle(b.title, b.destination, places[b.id], routes[b.id], layovers[b.id])}
                  </p>
                  <p className="text-xs text-muted">
                    {byId.get(b.customer_id) || "Client"} · {formatDateFr(b.start_date)} →{" "}
                    {formatDateFr(b.end_date)}
                  </p>
                  {payerLabels[b.id] ? (
                    <p className="text-xs font-semibold text-[var(--admin-navy)]">{payerLabels[b.id]}</p>
                  ) : null}
                </div>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <OwnerBadge name={owners[b.id]} />
                <TripPurposeBadge purpose={b.trip_purpose} />
                <span className="rounded-full bg-[var(--admin-peach)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--admin-navy)]">
                  {staffStayLabel(b)}
                </span>
                <span className="text-sm font-semibold">
                  {formatMoney(displayAmounts[b.id] ?? Number(b.total_amount), b.currency)}
                </span>
              </div>
            </Link>
            <div className="flex shrink-0 items-center justify-end gap-1 self-end lg:self-center">
              <DuplicateBookingButton iconOnly bookingId={b.id} label={`${b.reference} — ${b.title}`} />
              {b.archived_at ? (
                <RestoreBookingButton iconOnly bookingId={b.id} />
              ) : (
                <ArchiveBookingButton
                  iconOnly
                  redirectTo={null}
                  bookingId={b.id}
                  label={`${b.reference} — ${b.title}`}
                />
              )}
            </div>
          </li>
        ))}
        <li data-search-empty hidden className="px-5 py-8 text-center text-sm text-muted">
          Aucune réservation trouvée.
        </li>
        {!bookings.length ? (
          <li className="px-5 py-8 text-center text-sm text-muted">
            {archivedOnly
              ? "Aucun dossier archivé."
              : filtering
                ? "Aucune réservation trouvée."
                : bookingsListEmptyMessage(total > 0)}
          </li>
        ) : null}
        {hiddenArchiveHits > 0 ? (
          <li className="px-5 py-3 text-center text-xs text-muted">
            <Link href={listHref("/admin/reservations", { ...urlFilters, etat: "archive" })} className="underline">
              {hiddenArchiveHits > 1
                ? `${hiddenArchiveHits} dossiers archivés correspondent. Voir les archivés pour les réactiver.`
                : "Un dossier archivé correspond. Voir les archivés pour le réactiver."}
            </Link>
          </li>
        ) : null}
      </ul>
      {total > pageSize ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          label={total > 1 ? "dossiers" : "dossier"}
          hrefFor={(next) => listHref("/admin/reservations", urlFilters, next)}
        />
      ) : null}
    </div>
  );
}

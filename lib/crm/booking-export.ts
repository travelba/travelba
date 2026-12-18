import type { BookingSort, CarnetVisibilityFilter, FilterableQuery, TripStatusFilter } from "./admin-list";
import { BOOKING_SORTS } from "./admin-list";
import { csvDocument } from "./csv";
import type { OwnerFilter } from "./owner-filter";

export function applyBookingListFilters(
  query: FilterableQuery,
  input: {
    archivedOnly: boolean;
    trip: TripStatusFilter | null;
    visibility: CarnetVisibilityFilter | null;
    legacyVisibility: boolean;
    charge: OwnerFilter;
    staffId: string;
    today: string;
  }
) {
  let next = query;
  if (input.archivedOnly) next = next.not("archived_at", "is", null);
  else next = next.is("archived_at", null);
  if (input.charge.kind === "mine") next = next.eq("owner_staff_id", input.staffId);
  if (input.charge.kind === "none") next = next.is("owner_staff_id", null);
  if (input.charge.kind === "staff") next = next.eq("owner_staff_id", input.charge.id);
  if (!input.archivedOnly && input.trip === "annule") next = next.eq("status", "cancelled");
  if (!input.archivedOnly && input.trip === "a-venir") next = next.gte("start_date", input.today).neq("status", "cancelled");
  if (!input.archivedOnly && input.trip === "en-cours") {
    next = next.lt("start_date", input.today).or(`end_date.gte.${input.today},end_date.is.null`).neq("status", "cancelled");
  }
  if (!input.archivedOnly && input.trip === "passes") next = next.lt("end_date", input.today).neq("status", "cancelled");
  if (input.visibility === "visible") next = next.eq("visible_to_client", true);
  if (input.visibility === "non-visible") next = next.eq("visible_to_client", false);
  if (!input.archivedOnly && input.legacyVisibility) next = next.neq("status", "cancelled");
  return next;
}

export function bookingExportOrder(sort: BookingSort) {
  return BOOKING_SORTS[sort];
}

export function bookingsCsv(
  rows: readonly {
    reference: string;
    client: string;
    title: string;
    destination: string;
    start: string;
    end: string;
    status: string;
    visibility: string;
    amount: string | number;
    currency: string;
    owner: string;
  }[]
) {
  return csvDocument(
    ["Référence", "Client", "Titre", "Destination", "Départ", "Retour", "Statut", "Visibilité", "Montant", "Devise", "En charge"],
    rows.map((row) => [
      row.reference,
      row.client,
      row.title,
      row.destination,
      row.start,
      row.end,
      row.status,
      row.visibility,
      row.amount,
      row.currency,
      row.owner,
    ])
  );
}

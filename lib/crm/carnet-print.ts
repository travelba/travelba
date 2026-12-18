import { flightCardSubtitle, flightCardTitle, itemClock, sortItemsByOrder } from "./carnet";
import { formatDateFr } from "./dates";
import { BOOKING_ITEM_LABELS, isActiveItem, isLedgerExpenseKind, type CrmBookingItem } from "./types";

export type CarnetPrintLine = {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  when: string;
  note: string;
};

function noteOf(item: CrmBookingItem) {
  const details = item.details || {};
  const raw = details.notes ?? details.note ?? details.client_note;
  const text = typeof raw === "string" ? raw.trim() : "";
  const flight = typeof details.flight_number === "string" ? details.flight_number.trim() : "";
  const ref = (item.confirmation_ref || "").trim();
  return [flight, ref, text].filter(Boolean).join(" · ");
}

function whenOf(item: CrmBookingItem) {
  const startDay = formatDateFr(item.start_at);
  const endDay = item.end_at ? formatDateFr(item.end_at) : "";
  const clock = itemClock(item.start_at);
  const endClock = itemClock(item.end_at);
  const start = clock && startDay !== "—" ? `${startDay} ${clock}` : startDay;
  if (!item.end_at || endDay === startDay || endDay === "—") return endClock && endClock !== clock ? `${start} – ${endClock}` : start;
  const end = endClock ? `${endDay} ${endClock}` : endDay;
  return `${start} – ${end}`;
}

/** Étapes du carnet client : cartes actives montrées, sans frais ni dépense. */
export function carnetPrintLines(items: readonly CrmBookingItem[]): CarnetPrintLine[] {
  const cards = items.filter(
    (item) => isActiveItem(item) && item.visible_to_client !== false && item.kind !== "fee" && !isLedgerExpenseKind(item.kind)
  );
  return sortItemsByOrder(cards).map((item) => ({
    id: item.id,
    kind: BOOKING_ITEM_LABELS[item.kind] || item.kind,
    title: item.kind === "flight" ? flightCardTitle(item) : item.title,
    subtitle: item.kind === "flight" ? flightCardSubtitle(item) : "",
    when: whenOf(item),
    note: noteOf(item),
  }));
}

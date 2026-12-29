import { dossierFaceLabel } from "@/lib/crm/dossier-status";
import type { LedgerMovementRow } from "@/lib/crm/ledger-movement";
import { formatDateRangeShort } from "@/lib/crm/money";
import { tripPurposeLabel } from "@/lib/crm/trip-purpose";

export type StatementBookingMeta = {
  id: string;
  reference: string;
  title: string | null;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  statusLabel: string;
  travelers: string[];
  holder: string | null;
  tripPurpose: string | null;
};

export type StatementDossierGroup = {
  bookingId: string;
  reference: string;
  destination: string;
  dates: string;
  travelers: string[];
  statusLabel: string;
  holder: string | null;
  tripPurpose: string | null;
  tripPurposeLabel: string | null;
  startDate: string | null;
  expenses: LedgerMovementRow[];
  payments: LedgerMovementRow[];
  billed: number;
  paid: number;
  remaining: number;
  settled: boolean;
};

export type StatementGroups = {
  dossiers: StatementDossierGroup[];
  globalPayments: LedgerMovementRow[];
  other: LedgerMovementRow[];
};

function roundMoney(amount: number) {
  return Math.round(amount * 100) / 100;
}

function posted(row: LedgerMovementRow) {
  return row.badge !== "En cours" && row.badge !== "Refusé";
}

function amountOf(row: LedgerMovementRow) {
  const amount = Math.abs(Number(row.amountValue));
  return Number.isFinite(amount) ? amount : 0;
}

export function statementStatusLabel(booking: {
  archived_at?: string | null;
  archived?: boolean | null;
  status?: string | null;
  visible_to_client?: boolean | null;
}) {
  if (booking.archived_at || booking.archived) return "Archivée";
  return dossierFaceLabel(booking);
}

export function statementBookingsFrom(
  bookings: {
    id: string;
    reference: string;
    title?: string | null;
    destination?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    visible_to_client?: boolean | null;
    status?: string | null;
    archived_at?: string | null;
    trip_purpose?: string | null;
    owner_name?: string | null;
  }[],
  travelers: { booking_id: string; first_name?: string | null; last_name?: string | null }[] = []
): StatementBookingMeta[] {
  const names = new Map<string, string[]>();
  for (const person of travelers) {
    const name = `${person.first_name || ""} ${person.last_name || ""}`.replace(/\s+/g, " ").trim();
    if (!name) continue;
    const list = names.get(person.booking_id) || [];
    if (!list.some((row) => row.localeCompare(name, "fr", { sensitivity: "accent" }) === 0)) list.push(name);
    names.set(person.booking_id, list);
  }
  return bookings.map((booking) => ({
    id: booking.id,
    reference: booking.reference,
    title: booking.title || null,
    destination: booking.destination || null,
    startDate: booking.start_date || null,
    endDate: booking.end_date || null,
    statusLabel: statementStatusLabel(booking),
    travelers: names.get(booking.id) || [],
    holder: (booking.owner_name || "").trim() || null,
    tripPurpose: booking.trip_purpose || null,
  }));
}

function destinationOf(booking: StatementBookingMeta | undefined, rows: LedgerMovementRow[]) {
  const destination = (booking?.destination || "").trim();
  if (destination) return destination;
  const title = (booking?.title || "").trim();
  if (title) return title;
  return rows.find((row) => row.whenWhere)?.whenWhere || "Dossier";
}

function datesOf(booking: StatementBookingMeta | undefined) {
  if (!booking) return "";
  if (!booking.startDate && !booking.endDate) return "";
  return formatDateRangeShort(booking.startDate, booking.endDate);
}

function referenceFromRows(rows: LedgerMovementRow[]) {
  for (const row of rows) {
    const match = `${row.reference || ""} ${row.title}`.match(/TB-\d{4}-\d{3,}/);
    if (match) return match[0];
  }
  return "";
}

function datesFromRows(rows: LedgerMovementRow[]) {
  const when = rows.find((row) => row.whenWhere)?.whenWhere || "";
  return when.split("·")[0]?.trim() || "";
}

function compareDossiers(left: StatementDossierGroup, right: StatementDossierGroup) {
  const leftDate = left.startDate || "";
  const rightDate = right.startDate || "";
  if (leftDate && rightDate && leftDate !== rightDate) return rightDate.localeCompare(leftDate);
  if (leftDate && !rightDate) return -1;
  if (!leftDate && rightDate) return 1;
  return right.reference.localeCompare(left.reference, "fr");
}

/** Regroupe les mouvements par dossier. Les montants restent ceux des lignes, sans nouveau calcul de solde. */
export function groupLedgerByDossier(
  movements: LedgerMovementRow[],
  bookings: StatementBookingMeta[] = []
): StatementGroups {
  const meta = new Map(bookings.map((booking) => [booking.id, booking]));
  const byBooking = new Map<string, LedgerMovementRow[]>();
  const globalPayments: LedgerMovementRow[] = [];
  const other: LedgerMovementRow[] = [];

  for (const row of movements) {
    const bookingId = (row.bookingId || "").trim();
    if (!bookingId) {
      if (row.credit) globalPayments.push(row);
      else other.push(row);
      continue;
    }
    const list = byBooking.get(bookingId) || [];
    list.push(row);
    byBooking.set(bookingId, list);
  }

  const dossiers = [...byBooking.entries()].map(([bookingId, rows]) => {
    const booking = meta.get(bookingId);
    const expenses = rows.filter((row) => !row.credit);
    const payments = rows.filter((row) => row.credit);
    let billed = 0;
    let paid = 0;
    for (const row of rows) {
      if (!posted(row)) continue;
      if (row.credit) paid += amountOf(row);
      else billed += amountOf(row);
    }
    billed = roundMoney(billed);
    paid = roundMoney(paid);
    const remaining = roundMoney(billed - paid);
    const travelers =
      booking?.travelers?.length
        ? booking.travelers
        : [...new Set(rows.flatMap((row) => row.travelerNames || []).filter(Boolean))];
    return {
      bookingId,
      reference: booking?.reference || rows.find((row) => row.reference)?.reference || referenceFromRows(rows),
      destination: destinationOf(booking, rows),
      dates: datesOf(booking) || datesFromRows(rows),
      travelers,
      statusLabel: booking?.statusLabel || "",
      holder: booking?.holder || null,
      tripPurpose: booking?.tripPurpose || null,
      tripPurposeLabel: booking ? tripPurposeLabel(booking.tripPurpose) : rows.find((row) => row.tripPurposeLabel)?.tripPurposeLabel || null,
      startDate: booking?.startDate || null,
      expenses,
      payments,
      billed,
      paid,
      remaining,
      settled: billed > 0 && remaining <= 0,
    } satisfies StatementDossierGroup;
  });

  dossiers.sort(compareDossiers);
  return { dossiers, globalPayments, other };
}

export function groupCompanyStatement(groups: StatementGroups) {
  const sections: { key: string; label: string; dossiers: StatementDossierGroup[] }[] = [
    { key: "pro", label: "Pro · 100 % entreprise", dossiers: [] },
    { key: "perso_entreprise", label: "Perso · imputé entreprise", dossiers: [] },
    { key: "perso", label: "Perso · payé par le client", dossiers: [] },
    { key: "a_confirmer", label: "À confirmer", dossiers: [] },
  ];
  for (const dossier of groups.dossiers) {
    const key =
      dossier.tripPurpose === "pro" || dossier.tripPurpose === "perso_entreprise" || dossier.tripPurpose === "perso"
        ? dossier.tripPurpose
        : "a_confirmer";
    sections.find((section) => section.key === key)?.dossiers.push(dossier);
  }
  return sections.filter((section) => section.dossiers.length);
}

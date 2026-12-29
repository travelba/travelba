/** Objet du voyage. Null = À confirmer. Ne change ni le payeur ni l’encours. */

export const TRIP_PURPOSES = ["pro", "perso_entreprise", "perso"] as const;

export type TripPurpose = (typeof TRIP_PURPOSES)[number];

export const TRIP_PURPOSE_LABELS: Record<TripPurpose, string> = {
  pro: "Pro · 100 % entreprise",
  perso_entreprise: "Perso · imputé entreprise",
  perso: "Perso · payé par le client",
};

export const TRIP_PURPOSE_PENDING_LABEL = "À confirmer";

export const TRIP_PURPOSE_FILTERS = ["tous", "pro", "perso_entreprise", "perso"] as const;

export type TripPurposeFilter = (typeof TRIP_PURPOSE_FILTERS)[number];

export const TRIP_PURPOSE_FILTER_LABELS: Record<TripPurposeFilter, string> = {
  tous: "Tous",
  pro: "Entreprise",
  perso_entreprise: "Perso imputé entreprise",
  perso: "Perso",
};

export function parseTripPurpose(value: unknown): TripPurpose | null {
  const raw = String(value ?? "").trim();
  if (raw === "pro" || raw === "perso_entreprise" || raw === "perso") return raw;
  return null;
}

/** Chaîne vide ou « a_confirmer » efface l’objet. Une valeur inconnue est refusée. */
export function tripPurposeField(value: unknown): { purpose: TripPurpose | null } | { error: string } {
  if (value == null) return { purpose: null };
  const raw = String(value).trim();
  if (!raw || raw === "a_confirmer" || raw === "null") return { purpose: null };
  const purpose = parseTripPurpose(raw);
  if (!purpose) return { error: "Indiquez si le voyage est Pro, Perso imputé entreprise ou Perso." };
  return { purpose };
}

export function tripPurposeLabel(value: string | null | undefined) {
  const purpose = parseTripPurpose(value);
  return purpose ? TRIP_PURPOSE_LABELS[purpose] : TRIP_PURPOSE_PENDING_LABEL;
}

export function parseTripPurposeFilter(value: unknown): TripPurposeFilter {
  const raw = String(value ?? "").trim();
  if (raw === "pro" || raw === "perso_entreprise" || raw === "perso") return raw;
  return "tous";
}

export function bookingMatchesTripPurposeFilter(
  purpose: string | null | undefined,
  filter: TripPurposeFilter
) {
  if (filter === "tous") return true;
  return parseTripPurpose(purpose) === filter;
}

/** Le conjoint ne voit un dossier du titulaire que pour un séjour perso où elle voyage. */
export function spouseMaySeeTripPurpose(value: string | null | undefined) {
  const purpose = parseTripPurpose(value);
  return purpose === "perso" || purpose === "perso_entreprise";
}

/** Sur un séjour perso imputé entreprise, le conjoint voyageur peut lire les montants. */
export function spouseMaySeeTripAmounts(value: string | null | undefined) {
  return parseTripPurpose(value) === "perso_entreprise";
}

export function groupBookingsByTripPurpose<T extends { trip_purpose?: string | null }>(bookings: T[]) {
  const groups: { key: TripPurpose | "a_confirmer"; label: string; bookings: T[] }[] = [
    { key: "pro", label: TRIP_PURPOSE_LABELS.pro, bookings: [] },
    { key: "perso_entreprise", label: TRIP_PURPOSE_LABELS.perso_entreprise, bookings: [] },
    { key: "perso", label: TRIP_PURPOSE_LABELS.perso, bookings: [] },
    { key: "a_confirmer", label: TRIP_PURPOSE_PENDING_LABEL, bookings: [] },
  ];
  for (const booking of bookings) {
    const purpose = parseTripPurpose(booking.trip_purpose);
    const group = groups.find((row) => row.key === (purpose || "a_confirmer"));
    group?.bookings.push(booking);
  }
  return groups;
}

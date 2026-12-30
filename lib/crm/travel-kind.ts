/** Nature du voyageur. Null = À confirmer. Distinct du lien et de la fidélité. */

export const TRAVEL_KINDS = ["pro", "perso"] as const;

export type TravelKind = (typeof TRAVEL_KINDS)[number];

export const TRAVEL_KIND_LABELS: Record<TravelKind, string> = {
  perso: "Perso · famille",
  pro: "Pro · société",
};

export const TRAVEL_KIND_PENDING_LABEL = "À confirmer";

export const TRAVEL_KIND_GROUPS: { key: TravelKind | "a_confirmer"; label: string }[] = [
  { key: "perso", label: TRAVEL_KIND_LABELS.perso },
  { key: "pro", label: TRAVEL_KIND_LABELS.pro },
  { key: "a_confirmer", label: TRAVEL_KIND_PENDING_LABEL },
];

export function parseTravelKind(value: unknown): TravelKind | null {
  const raw = String(value ?? "").trim();
  if (raw === "pro" || raw === "perso") return raw;
  return null;
}

/** Chaîne vide ou « a_confirmer » efface la nature. Une valeur inconnue est refusée. */
export function travelKindField(value: unknown): { kind: TravelKind | null } | { error: string } {
  if (value == null) return { kind: null };
  const raw = String(value).trim();
  if (!raw || raw === "a_confirmer" || raw === "null") return { kind: null };
  const kind = parseTravelKind(raw);
  if (!kind) return { error: "Indiquez si le voyageur est Perso ou Pro." };
  return { kind };
}

export function travelKindLabel(value: string | null | undefined) {
  const kind = parseTravelKind(value);
  return kind ? TRAVEL_KIND_LABELS[kind] : TRAVEL_KIND_PENDING_LABEL;
}

export function travelKindColumnReady(rows: Array<{ travel_kind?: string | null } | object>) {
  return rows.some((row) => Object.prototype.hasOwnProperty.call(row, "travel_kind"));
}

/** Ses voyageurs restent. Ceux de la fiche liée seulement s’ils sont perso, une fois la colonne en base. */
export function companionVisibleToViewer(
  companion: { customer_id: string; travel_kind?: string | null },
  viewerId: string,
  kindReady: boolean
) {
  if (companion.customer_id === viewerId) return true;
  if (!kindReady) return true;
  return parseTravelKind(companion.travel_kind) === "perso";
}

export function documentVisibleToViewer(
  doc: { customer_id: string; companion_id?: string | null },
  companions: Array<{ id: string; customer_id: string; travel_kind?: string | null }>,
  viewerId: string,
  kindReady: boolean
) {
  if (doc.customer_id === viewerId) return true;
  if (!kindReady) return true;
  if (!doc.companion_id) return true;
  const companion = companions.find((row) => row.id === doc.companion_id);
  if (!companion) return false;
  return companionVisibleToViewer(companion, viewerId, kindReady);
}

export function visibleFamilyCompanions<T extends { customer_id: string; travel_kind?: string | null }>(
  companions: T[],
  viewerId: string
) {
  const kindReady = travelKindColumnReady(companions);
  return companions.filter((row) => companionVisibleToViewer(row, viewerId, kindReady));
}

export function visibleFamilyDocuments<
  D extends { customer_id: string; companion_id?: string | null },
  C extends { id: string; customer_id: string; travel_kind?: string | null },
>(documents: D[], companions: C[], viewerId: string) {
  const kindReady = travelKindColumnReady(companions);
  return documents.filter((doc) => documentVisibleToViewer(doc, companions, viewerId, kindReady));
}

export function groupCompanionsByTravelKind<T extends { travel_kind?: string | null }>(companions: T[]) {
  const groups: { key: TravelKind | "a_confirmer"; label: string; companions: T[] }[] = TRAVEL_KIND_GROUPS.map(
    (group) => ({ ...group, companions: [] as T[] })
  );
  for (const companion of companions) {
    const kind = parseTravelKind(companion.travel_kind);
    const group = groups.find((row) => row.key === (kind || "a_confirmer"));
    group?.companions.push(companion);
  }
  return groups;
}

export function travelKindPatchFromBody(body: Record<string, unknown>) {
  if (!Object.prototype.hasOwnProperty.call(body, "travel_kind")) return {};
  const parsed = travelKindField(body.travel_kind);
  if ("error" in parsed) return parsed;
  return { travel_kind: parsed.kind };
}

import { formatDateFr } from "./dates";
import type { BookingExtract } from "./ingest-types";
import { redactIngestValue } from "./ingest-redact";
import { findMatchingItem, type MatchableItem } from "./item-match";
import { cardsInListOrder, chronoRank, spliceCardsByDate, stepChronoKey, type ChronoCard } from "./item-order";
import { namesReferToSamePerson, type PersonName } from "./person-match";
import { serviceRequestPrefill, type ServiceNeighbor } from "./service-request";
import type { BookingItemKind } from "./types";

/** Types proposés dans la popup. L’hôtel est ajouté : c’est déjà une carte du carnet. */
export const STEP_ADD_KINDS = ["rail", "flight", "transfer", "activity", "hotel", "other"] as const;
export type StepAddKind = (typeof STEP_ADD_KINDS)[number];

export const STEP_ADD_LABEL: Record<StepAddKind, string> = {
  rail: "Train",
  flight: "Avion",
  transfer: "Transfert",
  activity: "Activité",
  hotel: "Hôtel",
  other: "Autres",
};

export const STEP_ADD_MANUAL: { kind: StepAddKind; label: string }[] = STEP_ADD_KINDS.map((kind) => ({
  kind,
  label: STEP_ADD_LABEL[kind],
}));

export type StepSide = "avant" | "apres" | "fin";
export type StepPlacement = "clicked" | "chrono";
export type DuplicateAction = "merge" | "replace" | "create";

export type StepTraveler = {
  partyKey: string;
  first_name: string;
  last_name: string;
};

export type StepNeighbor = {
  id: string;
  kind: string;
  title: string;
  city?: string | null;
  from?: string | null;
  to?: string | null;
  start_at?: string | null;
  end_at?: string | null;
};

export type StepDraft = {
  key: string;
  kind: StepAddKind;
  title: string;
  supplier: string;
  confirmation_ref: string;
  start_at: string;
  end_at: string;
  amount: number | null;
  details: Record<string, unknown>;
  doubts: Record<string, string>;
  warnings: string[];
  duplicate: { id: string; title: string } | null;
  duplicateAction: DuplicateAction | "";
  partyKeys: string[];
  sourceName: string | null;
  sourcePath: string | null;
  verified: boolean;
  documentVisible: boolean;
};

const MAX_STEPS = 12;
const MAX_FILES = 8;

export function stepAddAllowed(role: string | null | undefined) {
  return role === "admin" || role === "manager" || role === "agent" || role === "comptable";
}

export function storedKind(kind: StepAddKind): BookingItemKind {
  return kind;
}

function day(value: string | null | undefined) {
  const raw = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function detail(details: Record<string, unknown> | null | undefined, key: string) {
  return text(details?.[key]);
}

/** Jour proposé à l’endroit cliqué, à partir de l’étape voisine. */
export function suggestedWhen(input: { side: StepSide; anchor: { start_at?: string | null; end_at?: string | null } | null }) {
  const start = day(input.anchor?.start_at);
  const end = day(input.anchor?.end_at) || start;
  if (input.side === "avant") return { start, end: start };
  return { start: end, end };
}

function neighborOf(anchor: StepNeighbor | null): ServiceNeighbor | null {
  if (!anchor) return null;
  return {
    id: anchor.id,
    kind: anchor.kind,
    title: anchor.title,
    city: anchor.city,
    from: anchor.from,
    to: anchor.to,
    start: anchor.start_at,
    end: anchor.end_at,
  };
}

function blank(kind: StepAddKind, partial: Partial<StepDraft> & { partyKeys: string[] }): StepDraft {
  return {
    key: partial.key || crypto.randomUUID(),
    kind,
    title: partial.title || "",
    supplier: partial.supplier || "",
    confirmation_ref: partial.confirmation_ref || "",
    start_at: partial.start_at || "",
    end_at: partial.end_at || "",
    amount: partial.amount ?? null,
    details: partial.details || {},
    doubts: partial.doubts || {},
    warnings: partial.warnings || [],
    duplicate: partial.duplicate || null,
    duplicateAction: partial.duplicateAction || "",
    partyKeys: partial.partyKeys,
    sourceName: partial.sourceName || null,
    sourcePath: partial.sourcePath || null,
    verified: partial.verified ?? false,
    documentVisible: partial.documentVisible ?? (kind === "rail" || kind === "flight"),
  };
}

/** Formulaire vide, date et villes déduites du voisin. Aucun prix inventé. */
export function manualStep(input: {
  kind: StepAddKind;
  side: StepSide;
  anchor: StepNeighbor | null;
  homeCity?: string | null;
  partyKeys: string[];
}): StepDraft {
  const when = suggestedWhen(input);
  const neighbor = neighborOf(input.anchor);
  const place = (input.anchor?.city || input.anchor?.to || input.anchor?.from || input.anchor?.title || "").trim();
  const details: Record<string, unknown> = { price_mode: "sans" };
  let title = "";
  const supplier = "";
  if ((input.kind === "rail" || input.kind === "flight") && neighbor) {
    const filled = serviceRequestPrefill({
      kind: input.kind === "flight" ? "flight" : "train",
      side: input.side === "avant" ? "avant" : "apres",
      neighbor,
      homeCity: input.homeCity,
    });
    if (filled.depart) details.city_from = filled.depart;
    if (filled.arrivee) details.city_to = filled.arrivee;
    if (filled.depart && filled.arrivee) title = `${filled.depart} → ${filled.arrivee}`;
  } else if (input.kind === "transfer") {
    if (input.side === "avant" && place) details.dropoff = place;
    if (input.side !== "avant" && place) details.pickup = place;
    title = "Transfert";
  } else if (input.kind === "hotel") {
    if (place && input.anchor?.kind !== "hotel") details.city = place;
  } else if (place && input.anchor?.kind !== "hotel") {
    details.city = place;
  }
  if (input.kind === "activity") title = "";
  const end = input.kind === "hotel" && when.start && when.end === when.start ? addDay(when.start) : when.end;
  return blank(input.kind, {
    partyKeys: input.partyKeys,
    title,
    supplier,
    start_at: when.start,
    end_at: input.kind === "hotel" ? end : when.start && when.end !== when.start ? when.end : "",
    details,
  });
}

function addDay(iso: string) {
  const [year, month, dayNum] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, dayNum + 1)).toISOString().slice(0, 10);
}

/** Champs encore vides après une lecture. La raison déjà écrite reste sur `lecture`. */
export function readingDoubts(draft: {
  kind: string;
  title?: string | null;
  start_at?: string | null;
  details?: Record<string, unknown> | null;
}): Record<string, string> {
  const details = draft.details || {};
  const out: Record<string, string> = {};
  const missing = (key: string, reason: string) => {
    if (!detail(details, key)) out[key] = reason;
  };
  if (draft.kind === "flight") {
    missing("flight_number", "Le numéro de vol n’a pas été lu.");
    if (!detail(details, "city_from") && !detail(details, "from")) out.city_from = "Le départ n’a pas été lu.";
    if (!detail(details, "city_to") && !detail(details, "to")) out.city_to = "L’arrivée n’a pas été lue.";
    if (!day(draft.start_at)) out.start_at = "La date de départ n’a pas été lue.";
  } else if (draft.kind === "rail") {
    missing("train_number", "Le numéro de train n’a pas été lu.");
    missing("city_from", "La gare de départ n’a pas été lue.");
    missing("city_to", "La gare d’arrivée n’a pas été lue.");
    if (!day(draft.start_at)) out.start_at = "La date n’a pas été lue.";
  } else if (draft.kind === "transfer") {
    missing("pickup", "La prise en charge n’a pas été lue.");
    missing("dropoff", "La dépose n’a pas été lue.");
    if (!day(draft.start_at)) out.start_at = "La date n’a pas été lue.";
  } else if (draft.kind === "activity") {
    if (!text(draft.title)) out.title = "Le nom de l’activité n’a pas été lu.";
    if (!day(draft.start_at)) out.start_at = "La date n’a pas été lue.";
  } else if (draft.kind === "hotel") {
    const name = detail(details, "hotel_name") || text(draft.title);
    const city = detail(details, "city");
    if (!name) out.title = "Le nom de l’hôtel n’a pas été lu.";
    else if (city && name.localeCompare(city, "fr", { sensitivity: "accent" }) === 0) {
      out.title = "Le nom lu est la ville, pas l’établissement.";
    }
    if (!day(draft.start_at)) out.start_at = "Les dates n’ont pas été lues.";
  } else if (!text(draft.title)) {
    out.title = "Le titre n’a pas été lu.";
  }
  const reason = detail(details, "review_reason");
  if (details.needs_review === true && reason.length >= 8) out.lecture = /[.!?…]$/.test(reason) ? reason : `${reason}.`;
  return out;
}

export function outsideStayWarning(start: string | null | undefined, end: string | null | undefined, stayStart: string | null | undefined, stayEnd: string | null | undefined) {
  const from = day(stayStart);
  const to = day(stayEnd);
  const a = day(start);
  const b = day(end) || a;
  if (!a || !from || !to) return "";
  if (b < from || a > to) {
    return `La date (${formatDateFr(a)}) est en dehors du séjour (${formatDateFr(from)} – ${formatDateFr(to)}).`;
  }
  return "";
}

function personOf(first: string, last: string): PersonName {
  return { first_name: first, last_name: last };
}

export function unknownPassengerWarning(
  passengers: { first_name?: string | null; last_name?: string | null }[],
  travelers: StepTraveler[]
) {
  const named = passengers
    .map((row) => ({ first: text(row.first_name), last: text(row.last_name) }))
    .filter((row) => row.first || row.last);
  if (!named.length || !travelers.length) return "";
  const missing = named.filter(
    (row) =>
      !travelers.some((traveler) =>
        namesReferToSamePerson(personOf(row.first, row.last), personOf(traveler.first_name, traveler.last_name))
      )
  );
  if (!missing.length) return "";
  const label = missing.map((row) => [row.first, row.last].filter(Boolean).join(" ")).join(", ");
  return missing.length > 1
    ? `Ces passagers ne sont pas sur le dossier : ${label}.`
    : `${label} n’est pas sur le dossier.`;
}

export type ExistingStep = MatchableItem & {
  id: string;
  title?: string | null;
  lifecycle?: string | null;
  sort_order?: number | null;
};

export function duplicateOf(existing: ExistingStep[], incoming: MatchableItem) {
  const active = existing.filter((row) => row.lifecycle !== "cancelled" && row.lifecycle !== "superseded");
  const hit = findMatchingItem(active, incoming);
  if (!hit || !("id" in hit) || typeof hit.id !== "string") return null;
  return { id: hit.id, title: text(hit.title) || "Étape déjà au dossier" };
}

const KIND_FROM_EXTRACT: Record<string, StepAddKind> = {
  flight: "flight",
  rail: "rail",
  transfer: "transfer",
  car: "transfer",
  activity: "activity",
  hotel: "hotel",
  cruise: "other",
  insurance: "other",
  fee: "other",
  other: "other",
};

export function detectStepKind(kinds: string[]): { kind: StepAddKind; mixed: boolean } | null {
  const mapped = kinds.map((kind) => KIND_FROM_EXTRACT[kind]).filter((kind): kind is StepAddKind => Boolean(kind));
  if (!mapped.length) return null;
  const kind = mapped[0];
  return { kind, mixed: mapped.some((row) => row !== kind) };
}

const KEPT_DETAILS = [
  "airline",
  "flight_number",
  "pnr",
  "from",
  "to",
  "city_from",
  "city_to",
  "cabin",
  "terminal",
  "seat",
  "train_number",
  "voiture",
  "coach",
  "places",
  "hotel_name",
  "city",
  "room",
  "address",
  "pickup",
  "dropoff",
  "pickup_note",
  "vehicle",
  "driver",
  "phone",
  "meeting_point",
  "duration",
  "notes",
  "linked_item_id",
  "document_amount",
  "document_currency",
  "needs_review",
  "review_reason",
  "passengers",
  "source_file_name",
] as const;

function keptDetails(source: Record<string, unknown> | null | undefined) {
  const details: Record<string, unknown> = {};
  for (const key of KEPT_DETAILS) {
    if (source && key in source && source[key] != null && source[key] !== "") details[key] = source[key];
  }
  if (Array.isArray(details.passengers)) {
    details.passengers = details.passengers.map((row) => {
      const person = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      return {
        first_name: text(person.first_name),
        last_name: text(person.last_name),
        seat: text(person.seat),
        voiture: text(person.voiture),
      };
    });
  }
  return redactIngestValue(details);
}

function passengersOf(details: Record<string, unknown>) {
  if (!Array.isArray(details.passengers)) return [];
  return details.passengers as { first_name?: string; last_name?: string }[];
}

export function stepTitle(draft: {
  kind: string;
  title?: string | null;
  details?: Record<string, unknown> | null;
}) {
  const details = draft.details || {};
  if (draft.kind === "flight" || draft.kind === "rail") {
    const from = detail(details, "city_from") || detail(details, "from");
    const to = detail(details, "city_to") || detail(details, "to");
    if (from && to) return `${from} → ${to}`;
  }
  if (draft.kind === "hotel") return detail(details, "hotel_name") || text(draft.title);
  if (draft.kind === "transfer") {
    const pickup = detail(details, "pickup");
    const dropoff = detail(details, "dropoff");
    if (pickup && dropoff) return `${pickup} → ${dropoff}`;
    return text(draft.title) || "Transfert";
  }
  return text(draft.title);
}

type ExtractItem = BookingExtract["items"][number];

export function draftsFromExtract(input: {
  items: ExtractItem[];
  travelers: StepTraveler[];
  existing: ExistingStep[];
  stayStart?: string | null;
  stayEnd?: string | null;
  partyKeys: string[];
}): StepDraft[] {
  const drafts: StepDraft[] = [];
  for (const item of input.items) {
    const kind = KIND_FROM_EXTRACT[item.kind || ""];
    if (!kind) continue;
    const details = keptDetails((item.details || {}) as Record<string, unknown>);
    if (item.confirmation_ref && !detail(details, "pnr") && kind === "flight") details.pnr = item.confirmation_ref;
    const title = stepTitle({ kind, title: item.title, details });
    const draft = blank(kind, {
      partyKeys: input.partyKeys,
      title,
      supplier: text(item.supplier),
      confirmation_ref: text(item.confirmation_ref),
      start_at: text(item.start_at),
      end_at: text(item.end_at),
      amount: null,
      details,
      sourceName: detail(details, "source_file_name") || null,
      sourcePath: null,
    });
    draft.doubts = readingDoubts(draft);
    const warnings = [
      outsideStayWarning(draft.start_at, draft.end_at, input.stayStart, input.stayEnd),
      unknownPassengerWarning(passengersOf(details), input.travelers),
    ].filter(Boolean);
    draft.warnings = warnings;
    draft.duplicate = duplicateOf(input.existing, {
      kind: storedKind(kind),
      title: draft.title,
      supplier: draft.supplier,
      confirmation_ref: draft.confirmation_ref,
      start_at: draft.start_at,
      end_at: draft.end_at,
      details: draft.details,
    });
    drafts.push(draft);
  }
  return drafts.sort((a, b) => stepChronoKey(a).localeCompare(stepChronoKey(b)) || a.key.localeCompare(b.key));
}

export function clickedIndex(cards: { id: string }[], anchorId: string | null, side: StepSide) {
  if (!anchorId || side === "fin") return cards.length;
  const index = cards.findIndex((card) => card.id === anchorId);
  if (index < 0) return cards.length;
  return side === "avant" ? index : index + 1;
}

export function orderForNewSteps(input: {
  existing: ChronoCard[];
  incoming: { key: string; kind: string; start_at?: string | null }[];
  anchorId: string | null;
  side: StepSide;
  choice: StepPlacement;
  custom: boolean;
}) {
  const list = cardsInListOrder(input.existing);
  const incoming = chronoRank(
    input.incoming.map((row, index) => ({
      id: `new:${row.key}`,
      kind: row.kind,
      start_at: row.start_at,
      sort_order: index,
    }))
  );
  const at = clickedIndex(list, input.anchorId, input.side);
  const chronoList = input.custom ? spliceCardsByDate(list, incoming) : chronoRank([...list, ...incoming]);
  const clickedList = list.slice();
  clickedList.splice(at, 0, ...incoming);
  const forceChrono = incoming.length > 1 || input.choice === "chrono";
  const chosen = forceChrono ? chronoList : clickedList;
  const chronoIds = chronoRank(chosen).map((card) => card.id).join("\0");
  const ids = chosen.map((card) => card.id);
  return {
    order: ids.map((id, sort) => ({ id, sort })),
    custom: ids.join("\0") !== chronoIds,
    differs: clickedList.map((card) => card.id).join("\0") !== chronoList.map((card) => card.id).join("\0"),
    clicked: at,
    chrono: Math.max(0, chronoList.findIndex((card) => card.id.startsWith("new:"))),
  };
}

function clip(value: unknown, max: number) {
  return text(value).slice(0, max);
}

function money(value: unknown) {
  if (value == null || value === "") return null;
  const amount = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return null;
  return Math.round(amount * 100) / 100;
}

export type StepCommit = {
  placement: StepPlacement;
  anchorId: string | null;
  side: StepSide;
  replaceItemId: string | null;
  paths: string[];
  steps: StepDraft[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Corps confirmé par l’agent. Les champs inconnus sont ignorés. */
export function parseStepCommit(body: unknown): { ok: true; value: StepCommit } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Demande invalide." };
  const raw = body as Record<string, unknown>;
  const placement = raw.placement === "chrono" ? "chrono" : "clicked";
  const side: StepSide = raw.side === "avant" || raw.side === "apres" || raw.side === "fin" ? raw.side : "fin";
  const anchorId = text(raw.anchorId);
  const replaceItemId = text(raw.replaceItemId);
  if (anchorId && !UUID.test(anchorId)) return { ok: false, error: "Étape introuvable." };
  if (replaceItemId && !UUID.test(replaceItemId)) return { ok: false, error: "Étape introuvable." };
  const paths = Array.isArray(raw.paths) ? raw.paths.map((path) => text(path)).filter(Boolean) : [];
  if (paths.length > MAX_FILES) return { ok: false, error: "Huit fichiers au plus." };
  const rows = Array.isArray(raw.steps) ? raw.steps : [];
  if (!rows.length) return { ok: false, error: "Aucune étape à ajouter." };
  if (rows.length > MAX_STEPS) return { ok: false, error: "Douze étapes au plus pour un même document." };
  if (replaceItemId && rows.length !== 1) return { ok: false, error: "Un seul document remplace la pièce de cette étape." };
  const steps: StepDraft[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") return { ok: false, error: "Étape invalide." };
    const item = row as Record<string, unknown>;
    const kind = text(item.kind);
    if (!(STEP_ADD_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Type d’étape inconnu." };
    const details = keptDetails(item.details && typeof item.details === "object" ? (item.details as Record<string, unknown>) : {});
    const amount = money(item.amount);
    const draft = blank(kind as StepAddKind, {
      key: clip(item.key, 40) || crypto.randomUUID(),
      title: clip(item.title, 180),
      supplier: clip(item.supplier, 120),
      confirmation_ref: clip(item.confirmation_ref, 80),
      start_at: clip(item.start_at, 40),
      end_at: clip(item.end_at, 40),
      amount,
      details,
      partyKeys: Array.isArray(item.partyKeys)
        ? item.partyKeys.map((key) => clip(key, 80)).filter((key) => key === "holder" || key.startsWith("companion:") || key.startsWith("traveler:")).slice(0, 20)
        : [],
      sourceName: clip(item.sourceName, 80) || null,
      sourcePath: clip(item.sourcePath, 240) || null,
      verified: item.verified === true,
      documentVisible: item.documentVisible === true,
      duplicateAction: item.duplicateAction === "merge" || item.duplicateAction === "replace" || item.duplicateAction === "create" ? item.duplicateAction : "",
    });
    const duplicateId = item.duplicate && typeof item.duplicate === "object" ? text((item.duplicate as { id?: unknown }).id) : "";
    if (duplicateId) {
      if (!UUID.test(duplicateId)) return { ok: false, error: "Doublon introuvable." };
      draft.duplicate = { id: duplicateId, title: clip((item.duplicate as { title?: unknown }).title, 180) || "Étape" };
    }
    draft.title = stepTitle(draft);
    if (!draft.title) return { ok: false, error: "Titre requis." };
    draft.doubts = draft.verified ? {} : readingDoubts(draft);
    if (draft.duplicate && !draft.duplicateAction) return { ok: false, error: "Choisissez : fusionner, remplacer, ou créer une étape à part." };
    steps.push(draft);
  }
  return {
    ok: true,
    value: { placement, anchorId: anchorId || null, side, replaceItemId: replaceItemId || null, paths, steps },
  };
}

/** Détails écrits en base. Une création reste cachée. Une lecture non vérifiée reste à vérifier. */
export function detailsToStore(draft: StepDraft, mode: "create" | "replace") {
  const details = redactIngestValue({ ...draft.details });
  delete details.field_doubts;
  if (draft.partyKeys.length) details.party_keys = draft.partyKeys;
  else delete details.party_keys;
  const priced = draft.amount != null && draft.amount > 0;
  details.price_mode = priced ? "avec" : "sans";
  if (draft.verified || !Object.keys(draft.doubts).length) {
    delete details.needs_review;
    delete details.review_reason;
  } else {
    details.needs_review = true;
    const reason = draft.doubts.lecture || Object.values(draft.doubts)[0] || "";
    if (reason) details.review_reason = reason.slice(0, 280);
  }
  if (Object.keys(draft.doubts).length && !draft.verified) details.field_doubts = draft.doubts;
  if (mode === "create") details.client_hidden = true;
  if (draft.sourceName) details.source_file_name = draft.sourceName;
  return details;
}

export const STEP_READ_LIMIT = MAX_FILES;

export type StepReadFile = {
  name: string;
  path: string | null;
  error: string | null;
};

export type StepReadResult = {
  ok: true;
  files: StepReadFile[];
  steps: StepDraft[];
  manual: boolean;
  paths: string[];
  message: string;
};

import type { SupabaseClient } from "@supabase/supabase-js";
import type { BookingExtract } from "./ingest-types";
import { assertStaffIngestPath, ingestTmpPath } from "./ingest-storage";
import { stampRailPassengerSeats } from "./document-passengers";
import { stepJournalDiff, updatedStepSummary } from "./step-journal";
import { inspectStepUpload, stepFileLabel } from "./step-file";
import {
  detailsToStore,
  draftsFromExtract,
  orderForNewSteps,
  STEP_READ_LIMIT,
  stepAddAllowed,
  storedKind,
  type ExistingStep,
  type StepCommit,
  type StepDraft,
  type StepReadFile,
  type StepReadResult,
  type StepTraveler,
} from "./step-add";

type Upload = (path: string, bytes: Buffer, mime: string) => Promise<void>;

export type StepReadDeps = {
  upload: Upload;
  remove: (paths: string[]) => Promise<void>;
  extract: (files: { name: string; type: string; bytes: Uint8Array }[]) => Promise<{
    extract: Pick<BookingExtract, "document_status" | "items">;
  }>;
};

const MANUAL = "Lecture impossible. Saisissez l’étape à la main : le fichier reste joint.";

function batchId() {
  return crypto.randomUUID();
}

/**
 * Lit les documents sans créer d’étape.
 * Un fichier refusé (type, taille) n’est pas stocké. Une pièce d’identité est effacée.
 */
export async function stageStepReading(
  input: {
    staffId: string;
    files: { name: string; bytes: Uint8Array }[];
    travelers: StepTraveler[];
    existing: ExistingStep[];
    stayStart?: string | null;
    stayEnd?: string | null;
    partyKeys: string[];
  },
  deps: StepReadDeps
): Promise<StepReadResult | { ok: false; error: string }> {
  if (!input.files.length) return { ok: false, error: "Ajoutez un document." };
  if (input.files.length > STEP_READ_LIMIT) return { ok: false, error: "Huit fichiers au plus." };
  const lot = batchId();
  const files: StepReadFile[] = [];
  const ready: { name: string; path: string; mime: string; bytes: Uint8Array }[] = [];
  for (const file of input.files) {
    const label = stepFileLabel(file.name);
    const inspected = inspectStepUpload(file.bytes);
    if (!inspected.ok) {
      files.push({ name: label, path: null, error: inspected.reason });
      continue;
    }
    const path = ingestTmpPath(input.staffId, lot, label);
    await deps.upload(path, Buffer.from(file.bytes), inspected.file.mime);
    ready.push({ name: label, path, mime: inspected.file.mime, bytes: file.bytes });
    files.push({ name: label, path, error: null });
  }
  if (!ready.length) {
    return { ok: true, files, steps: [], manual: true, paths: [], message: files[0]?.error || MANUAL };
  }
  let extract: Pick<BookingExtract, "document_status" | "items">;
  try {
    const read = await deps.extract(ready.map((file) => ({ name: file.name, type: file.mime, bytes: file.bytes })));
    extract = read.extract;
  } catch {
    return { ok: true, files, steps: [], manual: true, paths: ready.map((file) => file.path), message: MANUAL };
  }
  if (extract.document_status === "identity") {
    await deps.remove(ready.map((file) => file.path));
    return {
      ok: false,
      error: "Ce document ressemble à une pièce d’identité. Déposez-le dans les pièces du client, pas sur une étape.",
    };
  }
  const steps = draftsFromExtract({
    items: extract.items || [],
    travelers: input.travelers,
    existing: input.existing,
    stayStart: input.stayStart,
    stayEnd: input.stayEnd,
    partyKeys: input.partyKeys,
  });
  if (!steps.length) {
    return { ok: true, files, steps: [], manual: true, paths: ready.map((file) => file.path), message: MANUAL };
  }
  const pathByName = new Map(ready.map((file) => [file.name, file.path]));
  for (const step of steps) {
    if (!step.sourceName && ready.length === 1) step.sourceName = ready[0].name;
    step.sourcePath = (step.sourceName && pathByName.get(step.sourceName)) || (ready.length === 1 ? ready[0].path : null);
  }
  return { ok: true, files, steps, manual: false, paths: ready.map((file) => file.path), message: "" };
}

export type LoadedCard = ExistingStep & {
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | null;
  visible_to_client?: boolean | null;
  details?: Record<string, unknown> | null;
};

export type StepWriteDeps = {
  download: (path: string) => Promise<Uint8Array>;
  remove: (paths: string[]) => Promise<void>;
  insertCard: (row: Record<string, unknown>) => Promise<{ id: string }>;
  updateCard: (id: string, patch: Record<string, unknown>) => Promise<void>;
  writeOrder: (order: { id: string; sort: number }[], custom: boolean) => Promise<void>;
  attach: (itemId: string, file: { name: string; type: string; bytes: Buffer }, visible: boolean) => Promise<void>;
  unlinkConfirmations: (itemId: string) => Promise<void>;
  journal: (summary: string, action: "create" | "update", diff: unknown) => Promise<void>;
  ledger: () => Promise<void>;
};

function empty(value: unknown) {
  return value == null || value === "";
}

function mergedDetails(current: Record<string, unknown>, incoming: Record<string, unknown>) {
  const details = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "client_hidden" || key === "field_doubts") continue;
    if (empty(details[key])) details[key] = value;
  }
  if (incoming.needs_review !== true) {
    delete details.needs_review;
    delete details.review_reason;
    delete details.field_doubts;
  }
  return details;
}

async function filesOf(commit: StepCommit, staffId: string, deps: StepWriteDeps) {
  const files: { name: string; type: string; bytes: Buffer }[] = [];
  for (const path of commit.paths) {
    assertStaffIngestPath(path, staffId);
    const bytes = await deps.download(path);
    const inspected = inspectStepUpload(bytes);
    if (!inspected.ok) throw new Error("Le fichier temporaire n’est pas un document accepté.");
    const name = stepFileLabel(path.split("/").pop() || "document");
    files.push({ name, type: inspected.file.mime, bytes: Buffer.from(bytes) });
  }
  return files;
}

async function attachAll(itemId: string, files: { name: string; type: string; bytes: Buffer }[], visible: boolean, deps: StepWriteDeps) {
  for (const file of files) await deps.attach(itemId, file, visible);
}

function cardPatch(draft: StepDraft, mode: "create" | "replace") {
  let details = detailsToStore(draft, mode);
  if (draft.kind === "rail") details = stampRailPassengerSeats(details);
  const priced = details.price_mode === "avec";
  return {
    kind: storedKind(draft.kind),
    title: draft.title,
    supplier: draft.supplier || null,
    confirmation_ref: draft.confirmation_ref || null,
    start_at: draft.start_at || null,
    end_at: draft.end_at || null,
    amount: priced ? draft.amount : draft.amount,
    include_in_ledger: priced,
    details,
    price_mode: priced ? "avec" : "sans",
    ...(draft.duplicateAction === "create" ? { forcer_doublon: true, duplicateAction: "create" } : {}),
  };
}

/**
 * Écrit les étapes confirmées, joint les fichiers relus, puis efface le temporaire.
 * Annuler n’appelle pas cette fonction.
 */
export async function commitAddedSteps(
  input: { staffId: string; commit: StepCommit; existing: LoadedCard[]; custom: boolean },
  deps: StepWriteDeps
): Promise<{ ok: true; ids: string[]; notice: string } | { ok: false; error: string }> {
  const createdIds: string[] = [];
  try {
    const files = await filesOf(input.commit, input.staffId, deps);
    const stored = input.commit.paths.map((path, index) => ({ path, file: files[index] })).filter((row) => row.file);
    const forStep = (draft: StepDraft) => {
      if (!draft.sourcePath) return files;
      const hit = stored.filter((row) => row.path === draft.sourcePath).map((row) => row.file);
      return hit.length ? hit : files;
    };
    if (input.commit.replaceItemId) {
      const current = input.existing.find((row) => row.id === input.commit.replaceItemId);
      if (!current) throw new Error("Étape introuvable.");
      const draft = input.commit.steps[0];
      const patch = cardPatch(draft, "replace");
      if (current.details?.client_hidden === true) patch.details.client_hidden = true;
      await deps.updateCard(current.id, patch);
      if (files.length) {
        await deps.unlinkConfirmations(current.id);
        await attachAll(current.id, forStep(draft), draft.documentVisible, deps);
      }
      await deps.journal(updatedStepSummary(draft.title), "update", stepJournalDiff(patch));
      await deps.ledger();
      await deps.remove(input.commit.paths);
      return { ok: true, ids: [current.id], notice: "Document remplacé. L’étape n’a pas changé de visibilité." };
    }
    const fresh: { key: string; id: string; kind: string; start_at: string | null }[] = [];
    for (const draft of input.commit.steps) {
      const patch = cardPatch(draft, "create");
      const target = draft.duplicate && (draft.duplicateAction === "merge" || draft.duplicateAction === "replace") ? draft.duplicate.id : "";
      if (target) {
        const current = input.existing.find((row) => row.id === target);
        if (!current) throw new Error("Étape introuvable.");
        if (draft.duplicateAction === "merge") {
          const details = mergedDetails((current.details || {}) as Record<string, unknown>, patch.details);
          await deps.updateCard(target, {
            title: current.title || patch.title,
            supplier: current.supplier || patch.supplier,
            confirmation_ref: current.confirmation_ref || patch.confirmation_ref,
            start_at: current.start_at || patch.start_at,
            end_at: current.end_at || patch.end_at,
            amount: current.amount ?? patch.amount,
            details,
          });
          await deps.journal(`Étape complétée : ${current.title || patch.title}`, "update", stepJournalDiff({ ...patch, title: current.title || patch.title, details }));
        } else {
          await deps.updateCard(target, patch);
          await deps.journal(updatedStepSummary(patch.title), "update", stepJournalDiff(patch));
        }
        await attachAll(target, forStep(draft), draft.documentVisible, deps);
        createdIds.push(target);
        continue;
      }
      const inserted = await deps.insertCard({ ...patch, visible_to_client: false, sort_order: input.existing.length });
      fresh.push({ key: draft.key, id: inserted.id, kind: patch.kind, start_at: patch.start_at });
      await attachAll(inserted.id, forStep(draft), draft.documentVisible, deps);
      await deps.journal(`Étape ajoutée : ${patch.title}`, "create", stepJournalDiff(patch));
      createdIds.push(inserted.id);
    }
    if (fresh.length) {
      const plan = orderForNewSteps({
        existing: input.existing,
        incoming: fresh,
        anchorId: input.commit.anchorId,
        side: input.commit.side,
        choice: fresh.length > 1 ? "chrono" : input.commit.placement,
        custom: input.custom,
      });
      const known = new Map(fresh.map((row) => [row.key, row.id]));
      const order = plan.order
        .map((row) => ({
          id: row.id.startsWith("new:") ? known.get(row.id.slice(4)) || "" : row.id,
          sort: row.sort,
        }))
        .filter((row) => row.id);
      await deps.writeOrder(order, plan.custom);
    }
    await deps.ledger();
    await deps.remove(input.commit.paths);
    const count = input.commit.steps.length;
    return {
      ok: true,
      ids: createdIds,
      notice: count > 1 ? `${count} étapes ajoutées. Elles restent cachées tant qu’elles ne sont pas montrées.` : "Étape ajoutée. Elle reste cachée tant qu’elle n’est pas montrée.",
    };
  } catch (err) {
    await deps.remove(input.commit.paths).catch(() => undefined);
    const message = err instanceof Error && /introuvable|accepté|invalide|Titre|Choisissez/i.test(err.message) ? err.message : "L’étape n’a pas été ajoutée.";
    return { ok: false, error: message };
  }
}

export async function loadStepContext(supabase: SupabaseClient, bookingId: string) {
  const booking = await supabase
    .from("crm_bookings")
    .select("id, start_date, end_date, items_order_custom")
    .eq("id", bookingId)
    .maybeSingle();
  if (booking.error || !booking.data) return null;
  const items = await supabase
    .from("crm_booking_items")
    .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, sort_order, lifecycle, details, visible_to_client")
    .eq("booking_id", bookingId);
  if (items.error) throw new Error("Étapes illisibles.");
  const people = await supabase
    .from("crm_booking_travelers")
    .select("id, first_name, last_name, is_account_holder, companion_id")
    .eq("booking_id", bookingId);
  if (people.error) throw new Error("Voyageurs illisibles.");
  const travelers: StepTraveler[] = ((people.data || []) as {
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    is_account_holder?: boolean | null;
    companion_id?: string | null;
  }[]).map((row) => ({
    partyKey: row.is_account_holder ? "holder" : row.companion_id ? `companion:${row.companion_id}` : `traveler:${row.id}`,
    first_name: row.first_name || "",
    last_name: row.last_name || "",
  }));
  const stay = booking.data as { start_date?: string | null; end_date?: string | null; items_order_custom?: boolean | null };
  return {
    stayStart: stay.start_date || null,
    stayEnd: stay.end_date || null,
    custom: stay.items_order_custom === true,
    existing: (items.data || []) as LoadedCard[],
    travelers,
    partyKeys: travelers.map((row) => row.partyKey),
  };
}

export function discardStepPaths(paths: string[], staffId: string) {
  const clean: string[] = [];
  for (const path of paths) {
    assertStaffIngestPath(path, staffId);
    clean.push(path);
  }
  return clean;
}

export { stepAddAllowed };

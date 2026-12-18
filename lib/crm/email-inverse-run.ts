import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import {
  closeInverse,
  itemSnapshot,
  latestOpenInverse,
  planRevert,
  withInverses,
  type ImportInverse,
  type InverseSnapshot,
} from "@/lib/crm/email-inverse";
import { hasWave1Mark } from "@/lib/crm/email-wave1";
import type { CrmEmailIngest } from "@/lib/crm/types";

type Admin = SupabaseClient;

const ITEM_COLUMNS =
  "id, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, visible_to_client, include_in_ledger, details";

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function loadBookingItems(admin: Admin, bookingId: string) {
  const { data, error } = await admin.from("crm_booking_items").select(ITEM_COLUMNS).eq("booking_id", bookingId);
  if (error) return [];
  return data || [];
}

export async function loadBookingDocumentLinks(admin: Admin, bookingId: string) {
  const { data, error } = await admin.from("crm_booking_documents").select("id, booking_item_id").eq("booking_id", bookingId);
  if (error) return [];
  return (data || []) as { id: string; booking_item_id: string | null }[];
}

export function inversesFromDeposit(input: {
  bookingId: string;
  at: string;
  beforeItems: { id: string; [key: string]: unknown }[];
  afterItems: { id: string; [key: string]: unknown }[];
  beforeDocuments: { id: string; booking_item_id: string | null }[];
  afterDocuments: { id: string; booking_item_id: string | null }[];
}): ImportInverse[] {
  const before = new Map(input.beforeItems.map((row) => [String(row.id), row]));
  const out: ImportInverse[] = [];
  for (const row of input.afterItems) {
    const id = String(row.id);
    const previous = before.get(id);
    const apres = itemSnapshot(row as Parameters<typeof itemSnapshot>[0]);
    if (!previous) {
      out.push({
        version: 1,
        id: `create_item:${id}:${input.at}`,
        action: "create_item",
        at: input.at,
        booking_id: input.bookingId,
        item_id: id,
        document_id: null,
        avant: null,
        apres,
      });
      continue;
    }
    const avant = itemSnapshot(previous as Parameters<typeof itemSnapshot>[0]);
    if (JSON.stringify(avant) === JSON.stringify(apres)) continue;
    out.push({
      version: 1,
      id: `merge_item:${id}:${input.at}`,
      action: "merge_item",
      at: input.at,
      booking_id: input.bookingId,
      item_id: id,
      document_id: null,
      avant,
      apres,
    });
  }
  const previousDocs = new Map(input.beforeDocuments.map((row) => [row.id, row.booking_item_id]));
  for (const row of input.afterDocuments) {
    const previous = previousDocs.get(row.id);
    if (previous === undefined && !row.booking_item_id) continue;
    if (previous === row.booking_item_id) continue;
    out.push({
      version: 1,
      id: `attach_document:${row.id}:${input.at}`,
      action: "attach_document",
      at: input.at,
      booking_id: input.bookingId,
      item_id: row.booking_item_id,
      document_id: row.id,
      avant: { booking_item_id: previous ?? null },
      apres: { booking_item_id: row.booking_item_id },
    });
  }
  return out;
}

export async function storeInverses(admin: Admin, row: CrmEmailIngest, additions: ImportInverse[], summary: string) {
  if (!additions.length || !hasWave1Mark(row.warnings)) return;
  const warnings = withInverses(row.warnings, additions);
  await admin.from("crm_email_ingest").update({ warnings }).eq("id", row.id);
  row.warnings = warnings as CrmEmailIngest["warnings"];
  const { error } = await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "auto",
      action: "inverse_import",
      emailIngestId: row.id,
      bookingId: additions[0]?.booking_id || null,
      summary,
      detail: { inverses: additions },
    })
  );
  if (error) console.error("[audit] inverse d’import non écrit");
}

export async function rememberDepositInverse(
  admin: Admin,
  row: CrmEmailIngest,
  bookingId: string,
  beforeItems: { id: string }[],
  beforeDocuments: { id: string; booking_item_id: string | null }[]
) {
  if (!hasWave1Mark(row.warnings)) return;
  const at = new Date().toISOString();
  const [afterItems, afterDocuments] = await Promise.all([
    loadBookingItems(admin, bookingId),
    loadBookingDocumentLinks(admin, bookingId),
  ]);
  const additions = inversesFromDeposit({
    bookingId,
    at,
    beforeItems,
    afterItems,
    beforeDocuments,
    afterDocuments,
  });
  await storeInverses(admin, row, additions, "Import réversible enregistré.");
}

function restorePatch(snapshot: InverseSnapshot | null) {
  if (!snapshot) return null;
  const detailsPatch = snapshot.client_hidden ? { client_hidden: true } : {};
  return {
    title: snapshot.title ?? null,
    supplier: snapshot.supplier ?? null,
    confirmation_ref: snapshot.confirmation_ref ?? null,
    start_at: snapshot.start_at ?? null,
    end_at: snapshot.end_at ?? null,
    amount: snapshot.amount ?? null,
    lifecycle: snapshot.lifecycle || "active",
    visible_to_client: snapshot.visible_to_client === true,
    include_in_ledger: snapshot.include_in_ledger !== false,
    ...(Object.keys(detailsPatch).length ? { details_client_hidden: true } : { details_client_hidden: false }),
  };
}

export async function revertImportInverse(
  admin: Admin,
  row: CrmEmailIngest,
  actorId: string | null
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  if (!hasWave1Mark(row.warnings)) {
    return { ok: false, message: "Ce mail est antérieur à la coupure. Il n’est pas repris." };
  }
  const inverse = latestOpenInverse(row.warnings);
  if (!inverse) return { ok: false, message: "Aucun geste d’import à annuler." };
  const now = new Date().toISOString();
  if (inverse.action === "attach_document" && inverse.document_id) {
    const { data: doc } = await admin
      .from("crm_booking_documents")
      .select("id, booking_item_id")
      .eq("id", inverse.document_id)
      .maybeSingle();
    const current: InverseSnapshot | null = doc ? { booking_item_id: text(doc.booking_item_id) || null } : null;
    const plan = planRevert(inverse, current);
    if (!plan.ok) return plan;
    const { error } = await admin
      .from("crm_booking_documents")
      .update({ booking_item_id: inverse.avant?.booking_item_id ?? null })
      .eq("id", inverse.document_id);
    if (error) return { ok: false, message: "La pièce n’a pas pu être détachée." };
  } else if (inverse.item_id) {
    const { data: item } = await admin.from("crm_booking_items").select(ITEM_COLUMNS).eq("id", inverse.item_id).maybeSingle();
    const current = item ? itemSnapshot(item) : null;
    const plan = planRevert(inverse, current);
    if (!plan.ok) return plan;
    if (inverse.action === "create_item") {
      await admin.from("crm_booking_documents").update({ booking_item_id: null }).eq("booking_item_id", inverse.item_id);
      const { error } = await admin.from("crm_booking_items").delete().eq("id", inverse.item_id).eq("booking_id", inverse.booking_id);
      if (error) return { ok: false, message: "La carte créée n’a pas pu être retirée." };
    } else {
      const patch = restorePatch(inverse.avant);
      if (!patch || !item) return { ok: false, message: "La carte n’est plus sur le dossier. Rien n’est écrasé." };
      const details = { ...((item.details || {}) as Record<string, unknown>) };
      if (patch.details_client_hidden) details.client_hidden = true;
      else delete details.client_hidden;
      const { details_client_hidden: _hidden, ...fields } = patch;
      const { error } = await admin.from("crm_booking_items").update({ ...fields, details }).eq("id", inverse.item_id);
      if (error) return { ok: false, message: "La carte n’a pas pu être rétablie." };
    }
  } else {
    return { ok: false, message: "Ce geste ne peut pas être annulé." };
  }
  const warnings = closeInverse(row.warnings, inverse.id, now);
  await admin.from("crm_email_ingest").update({ warnings }).eq("id", row.id);
  await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "human",
      actorId,
      action: "revenir_import",
      emailIngestId: row.id,
      bookingId: inverse.booking_id,
      summary: "Import annulé par l’agence.",
      detail: { inverse_id: inverse.id, action: inverse.action, at: inverse.at },
    })
  );
  return { ok: true, message: "Le geste d’import est annulé. Le prix de vente saisi à la main n’a pas été écrasé." };
}

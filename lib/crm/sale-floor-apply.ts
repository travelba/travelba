import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import { refreshBookingLedger } from "@/lib/crm/bookings";
import { missingDbColumn } from "@/lib/crm/optional-column";
import {
  planSaleFloor,
  readStayFloorMode,
  saleFloorMessages,
  type SaleFloorItem,
  type SaleFloorRaise,
} from "@/lib/crm/sale-floor";

type ItemRow = SaleFloorItem & { booking_id?: string; price_mode?: string | null };

const ITEM_COLUMNS =
  "id, booking_id, kind, title, amount, details, lifecycle, confirmation_ref, start_at, supplier, price_mode, include_in_ledger";

export type SaleFloorResult = {
  ecrit: boolean;
  messages: string[];
  reference?: string | null;
  titre?: string | null;
};

function asDetails(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

async function loadFloorInputs(admin: SupabaseClient, bookingId: string) {
  const [items, costs] = await Promise.all([
    admin.from("crm_booking_items").select(ITEM_COLUMNS).eq("booking_id", bookingId),
    admin.from("crm_trip_costs").select("booking_item_id, amount_eur").eq("booking_id", bookingId),
  ]);
  let booking = await admin
    .from("crm_bookings")
    .select("id, reference, title, price_mode, forfait_amount, status, archived_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (booking.error && (missingDbColumn(booking.error, "price_mode") || missingDbColumn(booking.error, "forfait_amount"))) {
    booking = await admin.from("crm_bookings").select("id, reference, title, status, archived_at").eq("id", bookingId).maybeSingle();
  }
  if (items.error) throw new Error(items.error.message);
  if (costs.error && !missingDbColumn(costs.error, "booking_item_id")) throw new Error(costs.error.message);
  if (booking.error) throw new Error(booking.error.message);
  const debits = new Map<string, number[]>();
  for (const row of (costs.data || []) as { booking_item_id?: string | null; amount_eur?: number | string | null }[]) {
    if (!row.booking_item_id) continue;
    const amount = Number(row.amount_eur);
    if (!Number.isFinite(amount)) continue;
    const list = debits.get(row.booking_item_id) || [];
    list.push(amount);
    debits.set(row.booking_item_id, list);
  }
  const cards = ((items.data || []) as ItemRow[]).map((row) => ({
    ...row,
    details: asDetails(row.details),
    debits: debits.get(row.id) || [],
  }));
  const stay = booking.data as {
    reference?: string | null;
    title?: string | null;
    price_mode?: string | null;
    forfait_amount?: number | string | null;
    archived_at?: string | null;
    status?: string | null;
  } | null;
  return { cards, stay };
}

async function writeRaise(admin: SupabaseClient, bookingId: string, raise: SaleFloorRaise) {
  const payload: Record<string, unknown> = {
    amount: raise.amount,
    details: raise.details,
    include_in_ledger: raise.includeInLedger,
    price_mode: raise.kind === "expense" ? undefined : "avec",
  };
  if (payload.price_mode == null) delete payload.price_mode;
  const first = await admin.from("crm_booking_items").update(payload).eq("id", raise.id).eq("booking_id", bookingId);
  if (!first.error) return;
  if (payload.price_mode && missingDbColumn(first.error, "price_mode")) {
    delete payload.price_mode;
    const second = await admin.from("crm_booking_items").update(payload).eq("id", raise.id).eq("booking_id", bookingId);
    if (second.error) throw new Error(second.error.message);
    return;
  }
  throw new Error(first.error.message);
}

/** Relève les prix d’un dossier. N’écrit rien si tout est déjà au-dessus du coût. */
export async function applySaleFloor(
  admin: SupabaseClient,
  bookingId: string,
  options?: { refresh?: boolean; actorId?: string | null }
): Promise<SaleFloorResult> {
  const { cards, stay } = await loadFloorInputs(admin, bookingId);
  if (!stay || stay.archived_at || stay.status === "cancelled") {
    return { ecrit: false, messages: [], reference: stay?.reference, titre: stay?.title };
  }
  const pricing = readStayFloorMode(stay);
  const plan = planSaleFloor(cards, pricing);
  const messages = saleFloorMessages(plan);
  if (!plan.cards.length && !plan.forfait) {
    return { ecrit: false, messages: [], reference: stay.reference, titre: stay.title };
  }
  for (const raise of plan.cards) await writeRaise(admin, bookingId, raise);
  if (plan.forfait) {
    const updated = await admin.from("crm_bookings").update({ forfait_amount: plan.forfait.apres }).eq("id", bookingId);
    if (updated.error && !missingDbColumn(updated.error, "forfait_amount")) throw new Error(updated.error.message);
  }
  const audit = await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: options?.actorId ? "human" : "auto",
      actorId: options?.actorId || null,
      action: "prix_releve_cout",
      bookingId,
      summary: messages.join(" "),
      detail: { releves: plan.cards.map((row) => ({ carte: row.title, avant: row.avant, apres: row.apres })) },
      source: "prix",
    })
  );
  if (audit.error) console.error("[prix]", audit.error.code || "journal");
  if (options?.refresh !== false) await refreshBookingLedger(admin, bookingId);
  return { ecrit: true, messages, reference: stay.reference, titre: stay.title };
}

export async function previewSaleFloor(admin: SupabaseClient, bookingId: string): Promise<SaleFloorResult> {
  const { cards, stay } = await loadFloorInputs(admin, bookingId);
  if (!stay) return { ecrit: false, messages: [] };
  const plan = planSaleFloor(cards, readStayFloorMode(stay));
  return {
    ecrit: false,
    messages: saleFloorMessages(plan),
    reference: stay.reference,
    titre: stay.title,
  };
}

type GapRow = {
  id: string;
  booking_id: string;
  kind?: string | null;
  title?: string | null;
  amount?: number | string | null;
  lifecycle?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  supplier?: string | null;
  supplier_net?: string | number | null;
  supplier_net_eur?: string | number | null;
  supplier_currency?: string | null;
  document_amount?: string | number | null;
  document_currency?: string | null;
  pnr?: string | null;
  detail_price_mode?: string | null;
  amount_is_total?: string | boolean | null;
  ticket_count?: string | number | null;
  from_iata?: string | null;
  to_iata?: string | null;
};

const GAP_SELECT = [
  "id",
  "booking_id",
  "kind",
  "title",
  "amount",
  "lifecycle",
  "confirmation_ref",
  "start_at",
  "supplier",
  "supplier_net:details->>supplier_net",
  "supplier_net_eur:details->>supplier_net_eur",
  "supplier_currency:details->>supplier_currency",
  "document_amount:details->>document_amount",
  "document_currency:details->>document_currency",
  "pnr:details->>pnr",
  "detail_price_mode:details->>price_mode",
  "amount_is_total:details->>amount_is_total",
  "ticket_count:details->>ticket_count",
  "from_iata:details->>from",
  "to_iata:details->>to",
].join(", ");

function present(value: unknown) {
  return value != null && value !== "";
}

function gapDetails(row: GapRow) {
  const details: Record<string, unknown> = {};
  if (present(row.supplier_net)) details.supplier_net = row.supplier_net;
  if (present(row.supplier_net_eur)) details.supplier_net_eur = row.supplier_net_eur;
  if (present(row.supplier_currency)) details.supplier_currency = row.supplier_currency;
  if (present(row.document_amount)) details.document_amount = row.document_amount;
  if (present(row.document_currency)) details.document_currency = row.document_currency;
  if (present(row.pnr)) details.pnr = row.pnr;
  if (present(row.detail_price_mode)) details.price_mode = row.detail_price_mode;
  if (row.amount_is_total === true || row.amount_is_total === "true") details.amount_is_total = true;
  if (present(row.ticket_count)) details.ticket_count = row.ticket_count;
  if (present(row.from_iata)) details.from = row.from_iata;
  if (present(row.to_iata)) details.to = row.to_iata;
  return details;
}

const LIST_CAP = 40;

/** Aperçu des dossiers où une vente est sous le coût. N’écrit rien. */
export async function listSaleFloorGaps(admin: SupabaseClient): Promise<{
  dossiers: { reference: string | null; titre: string | null; messages: string[] }[];
  tronque: boolean;
}> {
  const marked = await admin
    .from("crm_booking_items")
    .select("booking_id")
    .or("details->>supplier_net.not.is.null,details->>supplier_net_eur.not.is.null,details->>document_amount.not.is.null");
  const costs = await admin.from("crm_trip_costs").select("booking_id");
  if (marked.error) throw new Error(marked.error.message);
  const ids = new Set<string>();
  for (const row of (marked.data || []) as { booking_id?: string }[]) {
    if (row.booking_id) ids.add(row.booking_id);
  }
  if (!costs.error) {
    for (const row of (costs.data || []) as { booking_id?: string }[]) {
      if (row.booking_id) ids.add(row.booking_id);
    }
  }
  const all = [...ids];
  const slice = all.slice(0, 200);
  if (!slice.length) return { dossiers: [], tronque: false };
  const [bookings, items, attached] = await Promise.all([
    admin.from("crm_bookings").select("id, reference, title, status, archived_at, price_mode, forfait_amount").in("id", slice),
    admin.from("crm_booking_items").select(GAP_SELECT).in("booking_id", slice),
    admin.from("crm_trip_costs").select("booking_id, booking_item_id, amount_eur").in("booking_id", slice),
  ]);
  if (bookings.error) throw new Error(bookings.error.message);
  if (items.error) throw new Error(items.error.message);
  const open = new Map<
    string,
    { reference: string | null; title: string | null; price_mode?: string | null; forfait_amount?: number | string | null }
  >();
  for (const row of (bookings.data || []) as {
    id: string;
    reference?: string | null;
    title?: string | null;
    status?: string | null;
    archived_at?: string | null;
    price_mode?: string | null;
    forfait_amount?: number | string | null;
  }[]) {
    if (row.archived_at || row.status === "cancelled") continue;
    open.set(row.id, {
      reference: row.reference ?? null,
      title: row.title ?? null,
      price_mode: row.price_mode,
      forfait_amount: row.forfait_amount,
    });
  }
  const debits = new Map<string, number[]>();
  if (!attached.error) {
    for (const row of (attached.data || []) as { booking_item_id?: string | null; amount_eur?: number | string | null }[]) {
      if (!row.booking_item_id) continue;
      const amount = Number(row.amount_eur);
      if (!Number.isFinite(amount)) continue;
      const list = debits.get(row.booking_item_id) || [];
      list.push(amount);
      debits.set(row.booking_item_id, list);
    }
  }
  const byBooking = new Map<string, SaleFloorItem[]>();
  for (const row of (items.data || []) as unknown as GapRow[]) {
    if (!open.has(row.booking_id)) continue;
    const list = byBooking.get(row.booking_id) || [];
    list.push({
      id: row.id,
      kind: row.kind,
      title: row.title,
      amount: row.amount,
      lifecycle: row.lifecycle,
      confirmation_ref: row.confirmation_ref,
      start_at: row.start_at,
      supplier: row.supplier,
      details: gapDetails(row),
      debits: debits.get(row.id) || [],
    });
    byBooking.set(row.booking_id, list);
  }
  const dossiers: { reference: string | null; titre: string | null; messages: string[] }[] = [];
  for (const [id, stay] of open) {
    const plan = planSaleFloor(byBooking.get(id) || [], readStayFloorMode(stay));
    const messages = saleFloorMessages(plan);
    if (!messages.length) continue;
    dossiers.push({ reference: stay.reference || null, titre: stay.title || null, messages });
    if (dossiers.length >= LIST_CAP) break;
  }
  return { dossiers, tronque: dossiers.length >= LIST_CAP || all.length > slice.length };
}

export async function resolveSaleFloorBooking(admin: SupabaseClient, input: { dossierId?: string | null; reference?: string | null }) {
  const id = (input.dossierId || "").trim();
  if (id) return id;
  const reference = (input.reference || "").trim();
  if (!reference) return null;
  const { data, error } = await admin.from("crm_bookings").select("id").eq("reference", reference).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ? String(data.id) : null;
}

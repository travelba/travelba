import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import {
  applyAnomalyDecision,
  detailsWithAnomalies,
  readLeAnomalies,
  reconcileLeMailToApi,
  type LeAnomalyDecision,
  type LeMailStay,
  type LeStay,
} from "@/lib/crm/le-mail-reconcile";

type ItemRow = LeStay & { id: string; booking_id?: string };

function hotelsOf(extract: unknown, documentStatus?: string | null): LeMailStay[] {
  const body = extract && typeof extract === "object" ? (extract as { document_status?: string | null; items?: LeMailStay[] }) : null;
  return (body?.items || [])
    .filter((item) => item?.kind === "hotel")
    .map((item) => ({ ...item, kind: "hotel", document_status: item.document_status || documentStatus || body?.document_status || null }));
}

/** Écrit les écarts sur la carte API. Un même champ reste une seule ligne ouverte. */
export async function persistLeAnomalies(
  admin: SupabaseClient,
  cardId: string,
  details: Record<string, unknown> | null | undefined,
  incoming: ReturnType<typeof readLeAnomalies>,
  emailId?: string | null
) {
  if (!incoming.length) return details || {};
  const next = detailsWithAnomalies(details, incoming, emailId);
  const { error } = await admin.from("crm_booking_items").update({ details: next }).eq("id", cardId);
  if (error) throw new Error("Anomalie Little Emperors non enregistrée.");
  return next;
}

/** Après un dépôt : si le mail contredit la carte API, une anomalie, pas une étape. */
export async function noteLeMailAnomalies(
  admin: SupabaseClient,
  bookingId: string,
  extract: unknown,
  emailId: string | null
) {
  const hotels = hotelsOf(extract);
  if (!hotels.length) return;
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, details")
    .eq("booking_id", bookingId)
    .eq("kind", "hotel");
  if (error) return;
  const cards = (data || []) as ItemRow[];
  for (const hotel of hotels) {
    const decision = reconcileLeMailToApi(cards, hotel);
    if (decision.kind !== "rattacher" || !decision.anomalies.length) continue;
    const card = cards.find((row) => row.id === decision.carte_id);
    if (!card) continue;
    const details = await persistLeAnomalies(admin, card.id, card.details, decision.anomalies, emailId);
    card.details = details;
  }
}

export async function listLeAnomalies(admin: SupabaseClient, input?: { dossierId?: string | null; reference?: string | null }) {
  let dossierId = (input?.dossierId || "").trim();
  const reference = (input?.reference || "").trim();
  if (!dossierId && reference) {
    const { data } = await admin.from("crm_bookings").select("id").eq("reference", reference).maybeSingle();
    dossierId = (data?.id as string) || "";
  }
  let query = admin
    .from("crm_booking_items")
    .select("id, booking_id, title, confirmation_ref, details")
    .eq("kind", "hotel")
    .eq("details->>le_ecarts_ouverts", "oui")
    .order("updated_at", { ascending: false })
    .limit(40);
  if (dossierId) query = query.eq("booking_id", dossierId);
  const { data, error } = await query;
  if (error) return [];
  const rows = (data || []) as {
    id: string;
    booking_id: string;
    title: string | null;
    confirmation_ref: string | null;
    details?: Record<string, unknown> | null;
  }[];
  const ids = [...new Set(rows.map((row) => row.booking_id))];
  const bookings = ids.length
    ? await admin.from("crm_bookings").select("id, reference").in("id", ids)
    : { data: [] };
  const references = new Map(
    ((bookings.data || []) as { id: string; reference: string | null }[]).map((row) => [row.id, row.reference])
  );
  return rows.flatMap((row) =>
    readLeAnomalies(row.details)
      .filter((item) => item.statut === "ouverte")
      .map((item) => ({
        id: item.id,
        carte_id: row.id,
        dossier_id: row.booking_id,
        reference: references.get(row.booking_id) || null,
        reservation: item.reference,
        hotel: row.title,
        champ: item.champ,
        api: item.api,
        mail: item.mail,
        lien: `/admin/reservations/${row.booking_id}`,
      }))
  );
}

export async function resolveLeAnomaly(
  admin: SupabaseClient,
  input: { id: string; decision: LeAnomalyDecision; confirmer?: boolean; actorId?: string | null }
) {
  const id = input.id.trim();
  const cut = id.lastIndexOf(":");
  const cardId = cut > 0 ? id.slice(0, cut) : "";
  if (!cardId) return { ok: false as const, error: "Indiquez l’anomalie." };
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("id, booking_id, title, confirmation_ref, details, start_at, end_at, amount, lifecycle")
    .eq("id", cardId)
    .maybeSingle();
  if (error || !data) return { ok: false as const, error: "Anomalie introuvable." };
  const details = (data.details || {}) as Record<string, unknown>;
  const current = readLeAnomalies(details).find((row) => row.id === id);
  if (!current) return { ok: false as const, error: "Anomalie introuvable." };
  const applied = applyAnomalyDecision(details, id, input.decision);
  if (!applied.ok) return applied;
  const { data: booking } = await admin.from("crm_bookings").select("reference").eq("id", data.booking_id).maybeSingle();
  const apercu = {
    id,
    reference: (booking?.reference as string | null) || null,
    reservation: current.reference,
    hotel: data.title,
    champ: current.champ,
    decision: input.decision,
    api: current.api,
    mail: current.mail,
  };
  if (input.confirmer !== true) return { ok: true as const, ecrit: false, apercu };
  const { error: writeError } = await admin.from("crm_booking_items").update(applied.patch).eq("id", cardId);
  if (writeError) return { ok: false as const, error: "Anomalie non résolue." };
  if (typeof applied.patch.lifecycle === "string") {
    const { syncBookingLedger, syncBookingTotalFromItems } = await import("@/lib/crm/bookings");
    await syncBookingTotalFromItems(admin, data.booking_id);
    const { data: bookingRow } = await admin.from("crm_bookings").select("*").eq("id", data.booking_id).maybeSingle();
    if (bookingRow) await syncBookingLedger(admin, bookingRow);
  }
  const summary =
    input.decision === "mail"
      ? `Écart Little Emperors : valeur du mail retenue (${current.champ}).`
      : input.decision === "api"
        ? `Écart Little Emperors : valeur de l’API retenue (${current.champ}).`
        : `Écart Little Emperors ignoré (${current.champ}).`;
  await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: input.actorId ? "human" : "auto",
      actorId: input.actorId,
      action: "le_anomalie",
      bookingId: data.booking_id,
      summary,
      detail: { champ: current.champ, decision: input.decision, reservation: current.reference },
    })
  );
  return { ok: true as const, ecrit: true, apercu, statut: input.decision === "ignorer" ? "ignoree" : input.decision };
}

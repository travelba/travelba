import "server-only";

import { hotelPayReadiness, thawLockedStayCards } from "@/lib/crm/hotel-auto";
import { unlockPliantCard } from "@/lib/crm/pliant";
import { ARRIVAL_STATUS_LABELS } from "@/lib/crm/hotel-arrival";
import { advanceHotelItem, liveHotelArrivalDeps } from "@/lib/crm/hotel-arrival-run";
import { findChromiumBin } from "@/lib/crm/chromium-pack";
import type { HotelArrivalStatus } from "@/lib/crm/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

type ArrivalRow = {
  id: string;
  booking_item_id: string;
  status: string;
  blocked_reason: string | null;
  task_note: string | null;
  task_open: boolean | null;
  payment_url: string | null;
  requested_at: string | null;
  relance_count: number | null;
  paid_at: string | null;
  pliant_card_id: string | null;
  card_limit_cents: number | null;
  amount_cents: number | null;
  currency: string | null;
};

function maskLink(url: string | null) {
  if (!url) return null;
  try {
    return `https://${new URL(url).host}/…`;
  } catch {
    return "lien reçu";
  }
}

function face(status: string) {
  return ARRIVAL_STATUS_LABELS[status as HotelArrivalStatus] || status;
}

async function bookingOf(admin: Admin, input: { dossierId?: string | null; reference?: string | null }) {
  const query = admin.from("crm_bookings").select("id, reference, title, status, currency");
  const { data } = input.dossierId
    ? await query.eq("id", input.dossierId).maybeSingle()
    : await query.eq("reference", input.reference || "").maybeSingle();
  return (data || null) as { id: string; reference: string; title: string | null; status: string; currency: string | null } | null;
}

async function latestStamp(admin: Admin, table: string, column: string) {
  try {
    const { data, error } = await admin.from(table).select(column).order(column, { ascending: false }).limit(1);
    if (error) return null;
    const row = Array.isArray(data) ? data[0] : data;
    const value = row && typeof row === "object" ? (row as Record<string, unknown>)[column] : null;
    return typeof value === "string" && value ? value : null;
  } catch {
    return null;
  }
}

/** Variables, worker, cron et dernière exécution. Aucun secret, aucune adresse. */
export async function readHotelChainProduction(admin: Admin) {
  const [lastChargeAt, lastArrivalAt] = await Promise.all([
    latestStamp(admin, "crm_hotel_charge_jobs", "claimed_at"),
    latestStamp(admin, "crm_hotel_arrivals", "requested_at"),
  ]);
  return hotelPayReadiness({
    chargeWorker: process.env.HOTEL_CHARGE_WORKER,
    autoPayLive: process.env.HOTEL_AUTO_PAY_LIVE,
    testInboxSet: (process.env.HOTEL_DIRECT_TEST_TO || "").includes("@"),
    chromium: Boolean(findChromiumBin()),
    lastChargeAt,
    lastArrivalAt,
  });
}

export async function readHotelChain(
  admin: Admin,
  input: { dossierId?: string | null; reference?: string | null }
) {
  const booking = await bookingOf(admin, input);
  if (!booking) return { ok: false as const, message: "Dossier introuvable." };
  const [{ data: arrivals }, { data: items }, { data: jobs }, { data: pieces }] = await Promise.all([
    admin.from("crm_hotel_arrivals").select("*").eq("booking_id", booking.id),
    admin.from("crm_booking_items").select("id, title, kind, supplier, details").eq("booking_id", booking.id).eq("kind", "hotel"),
    admin.from("crm_hotel_charge_jobs").select("id, booking_item_id, status, reason, screenshot_path").eq("booking_id", booking.id),
    admin
      .from("crm_booking_documents")
      .select("id, booking_item_id, kind, file_name, visible_to_client")
      .eq("booking_id", booking.id)
      .eq("kind", "justificatif"),
  ]);
  const hotels = new Map(
    ((items || []) as { id: string; title?: string | null; supplier?: string | null; details?: { hotel_name?: string } | null }[]).map(
      (row) => [row.id, row]
    )
  );
  const chargeByItem = new Map(
    ((jobs || []) as { booking_item_id?: string | null; status?: string; reason?: string | null; screenshot_path?: string | null }[]).map(
      (row) => [row.booking_item_id || "", row]
    )
  );
  const proofs = (pieces || []) as { booking_item_id?: string | null; file_name?: string | null }[];
  const chaines = ((arrivals || []) as ArrivalRow[]).map((row) => {
    const hotel = hotels.get(row.booking_item_id);
    const job = chargeByItem.get(row.booking_item_id);
    const files = proofs.filter((piece) => piece.booking_item_id === row.booking_item_id);
    return {
      carte_id: row.booking_item_id,
      hotel: hotel?.details?.hotel_name || hotel?.title || booking.title,
      fournisseur: hotel?.supplier || null,
      arrivee: face(row.status),
      motif: row.blocked_reason,
      note: row.task_note,
      carte_pliant: Boolean(row.pliant_card_id),
      plafond_centimes: row.card_limit_cents,
      montant_centimes: row.amount_cents,
      devise: row.currency,
      demande_envoyee: Boolean(row.requested_at),
      relances: row.relance_count || 0,
      lien: maskLink(row.payment_url),
      paiement: job?.status || (row.paid_at ? "paid" : null),
      paiement_note: job?.reason || null,
      justificatif: {
        capture: Boolean(job?.screenshot_path) || files.some((file) => /paiement/i.test(file.file_name || "")),
        recu: files.some((file) => /reçu|recu|receipt|facture/i.test(file.file_name || "")),
      },
    };
  });
  return { ok: true as const, reference: booking.reference, dossier_id: booking.id, chaines };
}

export async function resumeHotelChain(
  admin: Admin,
  input: { dossierId?: string | null; reference?: string | null; confirmer: boolean }
) {
  const current = await readHotelChain(admin, input);
  if (!current.ok) return current;
  const blocked = current.chaines.filter((row) => row.motif === "pliant" || row.arrivee === "À traiter");
  if (!input.confirmer) {
    return {
      ok: true as const,
      apercu: true as const,
      envoi: false as const,
      reference: current.reference,
      effet:
        "La ligne bloquée redevient en attente. Une carte Pliant gelée est dégelée : c’est la même carte, aucune nouvelle n’est créée. La demande de lien part si la fenêtre de deux jours ouvrés est ouverte.",
      chaines: current.chaines,
      a_reprendre: blocked.length,
    };
  }
  const { data: arrivals } = await admin.from("crm_hotel_arrivals").select("*").eq("booking_id", current.dossier_id);
  const rows = (arrivals || []) as ArrivalRow[];
  try {
    await thawLockedStayCards(
      admin,
      rows.map((row) => row.pliant_card_id || ""),
      unlockPliantCard
    );
  } catch {
    return { ok: false as const, message: "La carte gelée n’a pas pu être dégelée. Aucune nouvelle carte n’est créée." };
  }
  for (const row of rows) {
    if (row.status !== "blocked" || row.blocked_reason !== "pliant") continue;
    await admin
      .from("crm_hotel_arrivals")
      .update({ status: "pending", blocked_reason: null, task_open: false, task_note: null })
      .eq("id", row.id);
  }
  const deps = liveHotelArrivalDeps();
  for (const row of rows) {
    await advanceHotelItem(admin as never, current.dossier_id, row.booking_item_id, deps);
  }
  const next = await readHotelChain(admin, input);
  if (!next.ok) return next;
  return { ...next, apercu: false as const, envoi: true as const };
}

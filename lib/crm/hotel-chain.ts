import "server-only";

import { hotelPayReadiness, latestKnownInstant, thawLockedStayCards } from "@/lib/crm/hotel-auto";
import { readHotelCronPassage } from "@/lib/crm/hotel-cron-passage";
import { lockPliantCard, unlockPliantCard } from "@/lib/crm/pliant";
import {
  ARRIVAL_STATUS_LABELS,
  cardIsFrozen,
  chainActionReport,
  chainLineHold,
  mergeCardStatuses,
  pauseArrivalPatch,
  previewLinkDispatch,
  stayCardResumePlan,
} from "@/lib/crm/hotel-arrival";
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
  chain_paused?: boolean | null;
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
    // DESC sans nullsFirst met les dates vides en tête : le passage semblait absent.
    const { data, error } = await admin
      .from(table)
      .select(column)
      .order(column, { ascending: false, nullsFirst: false })
      .limit(1);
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
  const [lastChargeAt, lastArrivalAt, arrivalRun, chargeRun] = await Promise.all([
    latestStamp(admin, "crm_hotel_charge_jobs", "claimed_at"),
    latestStamp(admin, "crm_hotel_arrivals", "requested_at"),
    readHotelCronPassage(admin, "arrivee"),
    readHotelCronPassage(admin, "paiement"),
  ]);
  return hotelPayReadiness({
    chargeWorker: process.env.HOTEL_CHARGE_WORKER,
    autoPayLive: process.env.HOTEL_AUTO_PAY_LIVE,
    testInboxSet: (process.env.HOTEL_DIRECT_TEST_TO || "").includes("@"),
    chromium: Boolean(findChromiumBin()),
    lastChargeAt: latestKnownInstant(chargeRun, lastChargeAt),
    lastArrivalAt: latestKnownInstant(arrivalRun, lastArrivalAt),
  });
}

export async function readHotelChain(
  admin: Admin,
  input: {
    dossierId?: string | null;
    reference?: string | null;
    readCardStatus?: (cardId: string) => Promise<string | null>;
  }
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
  const rows = (arrivals || []) as ArrivalRow[];
  const cardIds = [...new Set(rows.map((row) => row.pliant_card_id).filter((id): id is string => Boolean(id)))];
  let cardStatus = new Map<string, string>();
  if (cardIds.length) {
    const [{ data: bookingCards }, { data: registryCards }] = await Promise.all([
      admin.from("crm_booking_cards").select("pliant_card_id, status").in("pliant_card_id", cardIds),
      admin.from("crm_pliant_cards").select("pliant_card_id, status").in("pliant_card_id", cardIds),
    ]);
    const booking = (bookingCards || []) as { pliant_card_id?: string; status?: string }[];
    const registry = (registryCards || []) as { pliant_card_id?: string; status?: string }[];
    const local = mergeCardStatuses(booking, registry);
    const live: { id: string; status: string | null }[] = [];
    if (input.readCardStatus) {
      for (const id of cardIds) {
        const status = await input.readCardStatus(id).catch(() => null);
        live.push({ id, status });
        if (cardIsFrozen(status) && !cardIsFrozen(local.get(id))) {
          try {
            await admin.from("crm_booking_cards").update({ status: "locked" }).eq("pliant_card_id", id);
            await admin.from("crm_pliant_cards").update({ status: "locked", updated_at: new Date().toISOString() }).eq("pliant_card_id", id);
          } catch {
            // Le gel reste affiché même si la base n’a pas suivi.
          }
        }
      }
    }
    cardStatus = mergeCardStatuses(booking, registry, live);
  }
  const chaines = rows.map((row) => {
    const hotel = hotels.get(row.booking_item_id);
    const job = chargeByItem.get(row.booking_item_id);
    const files = proofs.filter((piece) => piece.booking_item_id === row.booking_item_id);
    const hold = chainLineHold({
      chainPaused: row.chain_paused,
      blockedReason: row.blocked_reason,
      cardStatus: row.pliant_card_id ? cardStatus.get(row.pliant_card_id) : null,
    });
    return {
      carte_id: row.booking_item_id,
      hotel: hotel?.details?.hotel_name || hotel?.title || booking.title,
      fournisseur: hotel?.supplier || null,
      arrivee: face(row.status),
      motif: row.blocked_reason,
      pause: hold.pause,
      note: row.task_note,
      carte_pliant: Boolean(row.pliant_card_id),
      carte_gelee: hold.carte_gelee,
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

function resumeEffect(input: { pause?: boolean; nouvelleCarte?: boolean }) {
  if (input.pause === true) return "La ligne passe en pause. Aucun lien n’est demandé et aucun paiement ne part.";
  if (input.pause === false && input.nouvelleCarte) {
    return "La pause est levée. L’ancienne carte est gelée et une carte neuve en euros, au montant exact, est émise.";
  }
  if (input.pause === false) return "La pause est levée. La carte gelée est dégelée, c’est la même carte.";
  if (input.nouvelleCarte) return "L’ancienne carte est gelée. Une carte neuve en euros est émise au montant exact du séjour.";
  return "Une carte gelée est dégelée : c’est la même carte, aucune nouvelle n’est créée. La demande de lien part si la fenêtre est ouverte.";
}

function scopedChains<T extends { carte_id: string }>(rows: T[], carteId?: string | null) {
  if (!carteId) return rows;
  return rows.filter((row) => row.carte_id === carteId);
}

function linkGuards() {
  return {
    live: process.env.HOTEL_AUTO_PAY_LIVE === "1",
    testInbox: (process.env.HOTEL_DIRECT_TEST_TO || "").includes("@"),
  };
}

export async function resumeHotelChain(
  admin: Admin,
  input: {
    dossierId?: string | null;
    reference?: string | null;
    confirmer: boolean;
    pause?: boolean;
    nouvelleCarte?: boolean;
    /** Envoie la demande de lien tout de suite, sans attendre les deux jours ouvrés. */
    maintenant?: boolean;
    /** Remet le paiement en file pour le prochain cron. N’ouvre pas la page. */
    paiement?: boolean;
    carteId?: string | null;
    readCardStatus?: (cardId: string) => Promise<string | null>;
  }
) {
  const current = await readHotelChain(admin, input);
  if (!current.ok) return current;
  if (input.paiement === true) {
    const { requeueHotelCharge } = await import("./hotel-charge-run");
    const replay = await requeueHotelCharge(admin, {
      bookingId: current.dossier_id,
      reference: current.reference,
      carteId: input.carteId,
      confirmer: input.confirmer,
    });
    return { ...replay, chaines: current.chaines };
  }
  const scope = scopedChains(current.chaines, input.carteId);
  if (input.carteId && !scope.length) return { ok: false as const, message: "Ligne introuvable." };
  const held = scope.filter((row) => row.pause);
  const guards = linkGuards();
  const preview = scope.length
    ? previewLinkDispatch({
        maintenant: input.maintenant === true,
        pause: input.pause === true || (held.length > 0 && input.pause !== false),
        deja: scope.every((row) => row.demande_envoyee),
        live: guards.live,
        testInbox: guards.testInbox,
      })
    : { envoi_programme: false, motif: "Aucune ligne de chaîne." };
  const demande = scope.some((row) => row.demande_envoyee);
  if (!input.confirmer) {
    const report = chainActionReport({
      confirmer: false,
      sent: false,
      programmed: input.maintenant === true && preview.envoi_programme,
      demandeEnvoyee: demande,
      motif: input.maintenant === true ? preview.motif : resumeEffect(input),
    });
    return {
      ok: true as const,
      reference: current.reference,
      effet: input.maintenant ? preview.motif : resumeEffect(input),
      chaines: current.chaines,
      a_reprendre: held.length || scope.length,
      ...report,
    };
  }
  const { data: arrivals } = await admin.from("crm_hotel_arrivals").select("*").eq("booking_id", current.dossier_id);
  const loaded = (arrivals || []) as ArrivalRow[];
  const rows = input.carteId ? loaded.filter((row) => row.booking_item_id === input.carteId) : loaded;
  if (input.carteId && !rows.length) return { ok: false as const, message: "Ligne introuvable." };
  if (input.pause === true) {
    for (const row of rows) {
      await admin.from("crm_hotel_arrivals").update(pauseArrivalPatch(true, row)).eq("id", row.id);
    }
    const next = await readHotelChain(admin, input);
    if (!next.ok) return next;
    const report = chainActionReport({
      confirmer: true,
      sent: false,
      programmed: false,
      demandeEnvoyee: scopedChains(next.chaines, input.carteId).some((row) => row.demande_envoyee),
      motif: "La ligne passe en pause. Aucun lien n’est demandé.",
    });
    return { ...next, ...report };
  }
  if (held.length && input.pause !== false) {
    return { ok: false as const, message: "La chaîne est en pause. pause false pour la reprendre." };
  }
  for (const row of rows) {
    if (input.pause === false || row.blocked_reason === "pause" || row.chain_paused) {
      await admin.from("crm_hotel_arrivals").update(pauseArrivalPatch(false, row)).eq("id", row.id);
      row.chain_paused = false;
      row.blocked_reason = row.blocked_reason === "pause" ? null : row.blocked_reason;
      row.status = row.requested_at ? "link_requested" : "pending";
    }
    const locked = current.chaines.find((line) => line.carte_id === row.booking_item_id)?.carte_gelee === true;
    const plan = stayCardResumePlan({ cardId: row.pliant_card_id, nouvelleCarte: input.nouvelleCarte === true, locked });
    if (plan.action === "replace" && plan.cardId) {
      try {
        await lockPliantCard(plan.cardId);
      } catch {
        return { ok: false as const, message: "L’ancienne carte n’a pas pu être gelée. Aucune carte neuve n’est créée." };
      }
      await admin.from("crm_booking_cards").update({ status: "locked" }).eq("pliant_card_id", plan.cardId);
      await admin.from("crm_pliant_cards").update({ status: "locked" }).eq("pliant_card_id", plan.cardId);
      await admin.from("crm_hotel_arrivals").update({ pliant_card_id: null, card_last4: null }).eq("id", row.id);
      row.pliant_card_id = null;
    }
    if (plan.action === "thaw" && plan.cardId) {
      try {
        await thawLockedStayCards(admin, [plan.cardId], unlockPliantCard);
      } catch {
        return { ok: false as const, message: "La carte gelée n’a pas pu être dégelée. Aucune nouvelle carte n’est créée." };
      }
    }
    if (row.status === "blocked" && row.blocked_reason === "pliant") {
      await admin
        .from("crm_hotel_arrivals")
        .update({ status: "pending", blocked_reason: null, task_open: false, task_note: null })
        .eq("id", row.id);
    }
  }
  const deps = liveHotelArrivalDeps();
  deps.forceRequest = input.maintenant === true;
  let sent = false;
  let motif: string | null = null;
  for (const row of rows) {
    const step = await advanceHotelItem(admin as never, current.dossier_id, row.booking_item_id, deps);
    if (step.envoi) sent = true;
    else if (!motif && step.motif) motif = step.motif;
  }
  const next = await readHotelChain(admin, input);
  if (!next.ok) return next;
  const report = chainActionReport({
    confirmer: true,
    sent,
    programmed: false,
    demandeEnvoyee: scopedChains(next.chaines, input.carteId).some((row) => row.demande_envoyee),
    motif: sent ? null : motif || preview.motif,
  });
  return { ...next, ...report };
}

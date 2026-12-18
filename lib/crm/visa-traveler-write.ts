import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { refreshBookingLedger } from "@/lib/crm/bookings";
import { recordCustomerActivity } from "@/lib/crm/customer-activity";
import { createBookingExtra } from "@/lib/crm/extras-write";
import { findVisaExtra, visaItemPayload, VISA_EUR } from "@/lib/crm/extras";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import type { AdminTodoLine } from "@/lib/crm/admin-todo";
import { travelerDisplayName } from "@/lib/crm/trip-documents";
import type { CrmBooking, CrmBookingItem, CrmBookingTraveler, CrmCompanion, CrmCustomer } from "@/lib/crm/types";
import { formalityName } from "@/lib/crm/visa-flow";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import { ETA_IL_FILL_STALE_MS, etaIlFillRunnable } from "@/lib/crm/eta-il-fill";
import {
  last4Reference,
  nextVisaFee,
  parisDay,
  scrubRefusal,
  visaRelaunchAlert,
  visaRelaunchJournal,
  type TravelerFormalityStatus,
} from "@/lib/crm/visa-traveler";

export const VISA_TRAVELER_COLUMNS =
  "traveler_id, customer_id, country, status, sent_at, decided_at, refusal_reason, relaunch_count, last_relaunch_at, relaunched_by, external_ref_last4, updated_at";

const VISA_TRAVELER_COLUMNS_FILL = `${VISA_TRAVELER_COLUMNS}, fill_state`;

export const VISA_FILL_STATES = ["a_lancer", "en_cours", "pret", "bloque"] as const;

export type VisaFillState = (typeof VISA_FILL_STATES)[number];

export type VisaTravelerRow = {
  traveler_id: string;
  customer_id: string | null;
  country: string;
  status: string;
  sent_at: string | null;
  decided_at: string | null;
  refusal_reason: string | null;
  relaunch_count: number | null;
  last_relaunch_at: string | null;
  relaunched_by: string | null;
  external_ref_last4: string | null;
  fill_state?: string | null;
  updated_at?: string | null;
};

export function missingVisaTravelerTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /crm_visa_traveler_status/i.test(error.message || "");
}

export function missingVisaFillColumn(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return /fill_state/i.test(error.message || "");
}

export async function loadVisaTravelerRows(supabase: SupabaseClient, bookingId: string) {
  const first = await supabase.from("crm_visa_traveler_status").select(VISA_TRAVELER_COLUMNS_FILL).eq("booking_id", bookingId);
  if (first.error && missingVisaFillColumn(first.error) && !missingVisaTravelerTable(first.error)) {
    const second = await supabase.from("crm_visa_traveler_status").select(VISA_TRAVELER_COLUMNS).eq("booking_id", bookingId);
    if (second.error) {
      if (!missingVisaTravelerTable(second.error)) console.error("[visa] statuts voyageurs", second.error.code || "illisible");
      return [] as VisaTravelerRow[];
    }
    return (second.data || []) as VisaTravelerRow[];
  }
  if (first.error) {
    if (!missingVisaTravelerTable(first.error)) console.error("[visa] statuts voyageurs", first.error.code || "illisible");
    return [] as VisaTravelerRow[];
  }
  return (first.data || []) as VisaTravelerRow[];
}

export async function saveVisaTravelerStatus(
  supabase: SupabaseClient,
  input: {
    bookingId: string;
    travelerId: string;
    customerId?: string | null;
    country: VisaCorridor;
    status: TravelerFormalityStatus;
    sentAt?: string | null;
    decidedAt?: string | null;
    refusalReason?: string | null;
    externalRef?: string | null;
    relaunchCount?: number;
    lastRelaunchAt?: string | null;
    relaunchedBy?: "client" | "agence" | null;
    fillState?: VisaFillState | null;
  }
) {
  const now = new Date().toISOString();
  const row: Record<string, unknown> = {
    booking_id: input.bookingId,
    traveler_id: input.travelerId,
    customer_id: input.customerId || null,
    country: input.country,
    status: input.status,
    sent_at: input.sentAt ?? null,
    decided_at: input.decidedAt ?? null,
    refusal_reason: input.status === "refuse" ? scrubRefusal(input.refusalReason) : null,
    relaunch_count: Math.max(0, Math.floor(input.relaunchCount || 0)),
    last_relaunch_at: input.lastRelaunchAt ?? null,
    relaunched_by: input.relaunchedBy ?? null,
    external_ref_last4: last4Reference(input.externalRef),
    updated_at: now,
  };
  if (input.fillState) row.fill_state = input.fillState;
  let { error } = await supabase.from("crm_visa_traveler_status").upsert(row, {
    onConflict: "booking_id,traveler_id,country",
  });
  if (error && input.fillState && missingVisaFillColumn(error)) {
    delete row.fill_state;
    const retry = await supabase.from("crm_visa_traveler_status").upsert(row, {
      onConflict: "booking_id,traveler_id,country",
    });
    error = retry.error;
  }
  if (error) {
    if (missingVisaTravelerTable(error)) return false;
    throw new Error("Le statut du voyageur n’a pas pu être enregistré.");
  }
  return true;
}

/** État du remplissage ETA-IL, sans toucher au statut ni à l’étape. La colonne absente est ignorée. */
export async function setTravelerFillState(
  supabase: SupabaseClient,
  bookingId: string,
  travelerIds: string[],
  fill: VisaFillState
) {
  const ids = [...new Set(travelerIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return false;
  const { error } = await supabase
    .from("crm_visa_traveler_status")
    .update({ fill_state: fill, updated_at: new Date().toISOString() })
    .eq("booking_id", bookingId)
    .eq("country", "IL")
    .in("traveler_id", ids);
  if (error) {
    if (missingVisaTravelerTable(error) || missingVisaFillColumn(error)) return false;
    console.error("[visa] remplissage", error.code || "illisible");
    return false;
  }
  return true;
}

/** Prend les voyageurs encore lançables. Un « en cours » récent ou un formulaire prêt n’est pas repris. */
export async function claimEtaIlTravelers(
  supabase: SupabaseClient,
  bookingId: string,
  travelerIds: string[],
  nowMs = Date.now()
) {
  const ids = [...new Set(travelerIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return [] as string[];
  const rows = await loadVisaTravelerRows(supabase, bookingId);
  const known = rows.filter((row) => row.country === "IL" && ids.includes(row.traveler_id));
  const runnable = etaIlFillRunnable(
    known.map((row) => ({
      travelerId: row.traveler_id,
      fillState: row.fill_state || null,
      updatedAt: row.updated_at || null,
    })),
    ids,
    nowMs
  );
  if (!runnable.length) return [] as string[];
  const present = new Set(known.map((row) => row.traveler_id));
  const missing = runnable.filter((id) => !present.has(id));
  const open = runnable.filter((id) => known.find((row) => row.traveler_id === id)?.fill_state !== "en_cours");
  const stale = runnable.filter((id) => known.find((row) => row.traveler_id === id)?.fill_state === "en_cours");
  const nowIso = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - ETA_IL_FILL_STALE_MS).toISOString();
  const claimed = new Set<string>(missing);

  const take = (data: { traveler_id: string }[] | null) => {
    for (const row of data || []) claimed.add(row.traveler_id);
  };
  const giveUp = (error: { code?: string; message?: string } | null) =>
    Boolean(error && (missingVisaFillColumn(error) || missingVisaTravelerTable(error)));

  if (open.length) {
    const { data, error } = await supabase
      .from("crm_visa_traveler_status")
      .update({ fill_state: "en_cours", updated_at: nowIso })
      .eq("booking_id", bookingId)
      .eq("country", "IL")
      .in("traveler_id", open)
      .or("fill_state.eq.a_lancer,fill_state.eq.bloque,fill_state.is.null")
      .select("traveler_id");
    if (giveUp(error)) return ids;
    if (error) console.error("[visa] prise du remplissage", error.code || "illisible");
    else take((data || []) as { traveler_id: string }[]);
  }
  if (stale.length) {
    const aged = await supabase
      .from("crm_visa_traveler_status")
      .update({ fill_state: "en_cours", updated_at: nowIso })
      .eq("booking_id", bookingId)
      .eq("country", "IL")
      .eq("fill_state", "en_cours")
      .in("traveler_id", stale)
      .lt("updated_at", staleBefore)
      .select("traveler_id");
    if (giveUp(aged.error)) return ids;
    if (aged.error) console.error("[visa] prise du remplissage", aged.error.code || "illisible");
    else take((aged.data || []) as { traveler_id: string }[]);
    const undated = await supabase
      .from("crm_visa_traveler_status")
      .update({ fill_state: "en_cours", updated_at: nowIso })
      .eq("booking_id", bookingId)
      .eq("country", "IL")
      .eq("fill_state", "en_cours")
      .in("traveler_id", stale)
      .is("updated_at", null)
      .select("traveler_id");
    if (!undated.error) take((undated.data || []) as { traveler_id: string }[]);
  }
  return [...claimed];
}

/** Pouls d’un remplissage encore vivant. Ne change pas l’état. */
export async function touchEtaIlFill(supabase: SupabaseClient, bookingId: string, travelerIds: string[]) {
  const ids = [...new Set(travelerIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return;
  const { error } = await supabase
    .from("crm_visa_traveler_status")
    .update({ updated_at: new Date().toISOString() })
    .eq("booking_id", bookingId)
    .eq("country", "IL")
    .eq("fill_state", "en_cours")
    .in("traveler_id", ids);
  if (error && !missingVisaTravelerTable(error) && !missingVisaFillColumn(error)) {
    console.error("[visa] pouls remplissage", error.code || "illisible");
  }
}

/** Passe en bloqué les remplissages ETA-IL sans pouls. */
export async function releaseStaleEtaIlFills(supabase: SupabaseClient, nowMs = Date.now()) {
  const staleBefore = new Date(nowMs - ETA_IL_FILL_STALE_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const aged = await supabase
    .from("crm_visa_traveler_status")
    .update({ fill_state: "bloque", updated_at: nowIso })
    .eq("country", "IL")
    .eq("fill_state", "en_cours")
    .lt("updated_at", staleBefore)
    .select("booking_id, traveler_id");
  if (aged.error) {
    if (!missingVisaTravelerTable(aged.error) && !missingVisaFillColumn(aged.error)) {
      console.error("[visa] remplissage figé", aged.error.code || "illisible");
    }
    return [] as { booking_id: string; traveler_id: string }[];
  }
  const undated = await supabase
    .from("crm_visa_traveler_status")
    .update({ fill_state: "bloque", updated_at: nowIso })
    .eq("country", "IL")
    .eq("fill_state", "en_cours")
    .is("updated_at", null)
    .select("booking_id, traveler_id");
  const rows = [...((aged.data || []) as { booking_id: string; traveler_id: string }[])];
  if (!undated.error) rows.push(...((undated.data || []) as { booking_id: string; traveler_id: string }[]));
  return rows;
}

/** Remplissages ETA-IL encore à lancer, du plus ancien au plus récent. */
export async function listEtaIlWaitingFill(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("crm_visa_traveler_status")
    .select("booking_id, traveler_id, updated_at")
    .eq("country", "IL")
    .eq("fill_state", "a_lancer")
    .order("updated_at", { ascending: true })
    .limit(40);
  if (error) {
    if (!missingVisaTravelerTable(error) && !missingVisaFillColumn(error)) {
      console.error("[visa] file de remplissage", error.code || "illisible");
    }
    return [] as { booking_id: string; traveler_id: string }[];
  }
  return (data || []) as { booking_id: string; traveler_id: string }[];
}

/** Passe les voyageurs ajoutés ou repris en cours, sans toucher aux autres. */
export async function markTravelersInProgress(
  supabase: SupabaseClient,
  input: {
    bookingId: string;
    customerId: string | null;
    country: VisaCorridor;
    travelerIds: string[];
    renewIds?: string[];
  }
) {
  const existing = await loadVisaTravelerRows(supabase, input.bookingId);
  const renew = new Set(input.renewIds || []);
  for (const travelerId of input.travelerIds) {
    const prior = existing.find((row) => row.traveler_id === travelerId && row.country === input.country);
    const restart = renew.has(travelerId);
    await saveVisaTravelerStatus(supabase, {
      bookingId: input.bookingId,
      travelerId,
      customerId: input.customerId,
      country: input.country,
      status: "en_cours",
      sentAt: restart ? null : prior?.sent_at || null,
      decidedAt: restart ? null : prior?.decided_at || null,
      refusalReason: restart ? null : prior?.refusal_reason,
      externalRef: restart ? null : prior?.external_ref_last4,
      relaunchCount: prior?.relaunch_count || 0,
      lastRelaunchAt: prior?.last_relaunch_at || null,
      relaunchedBy: prior?.relaunched_by === "client" || prior?.relaunched_by === "agence" ? prior.relaunched_by : null,
      fillState:
        input.country === "IL"
          ? restart || prior?.fill_state !== "pret"
            ? "a_lancer"
            : "pret"
          : undefined,
    });
  }
}

/** Ajoute le forfait 25 € seulement pour les voyageurs nouveaux ou repris. Aucun paiement Pliant. */
export async function chargeAddedVisaTravelers(
  supabase: SupabaseClient,
  input: {
    booking: CrmBooking;
    items: CrmBookingItem[];
    travelers: CrmBookingTraveler[];
    holder: CrmCustomer;
    companions: CrmCompanion[];
    added: CrmBookingTraveler[];
  }
) {
  if (!input.added.length) return { billed: 0, pliant: false as const };
  const extra = findVisaExtra(input.items);
  if (!extra || !("id" in extra) || !extra.id) {
    await createBookingExtra(supabase, {
      booking: input.booking,
      items: input.items,
      travelers: input.added,
      holder: input.holder,
      companions: input.companions,
      kind: "visa",
      leg: null,
      enforceWindow: false,
    });
    return { billed: input.added.length, pliant: false as const };
  }
  const storedPassengers = Number((extra.details as { passengers?: number } | null)?.passengers) || 0;
  const fromAmount = extra.amount ? Math.round(Number(extra.amount) / VISA_EUR) : 0;
  const current = storedPassengers || fromAmount;
  const fee = nextVisaFee(current, input.added.length);
  const payload = visaItemPayload({
    travelerCount: fee.passengers,
    visibleToClient: extra.visible_to_client !== false && input.booking.visible_to_client,
  });
  const { error } = await supabase
    .from("crm_booking_items")
    .update({
      amount: payload.amount,
      title: payload.title,
      details: { ...(extra.details || {}), passengers: fee.passengers, unit_eur: VISA_EUR, extra: true },
    })
    .eq("id", extra.id);
  if (error) throw new Error("Le forfait des voyageurs ajoutés n’a pas pu être enregistré.");
  await refreshBookingLedger(supabase, input.booking.id);
  return { billed: input.added.length, pliant: false as const };
}

export async function clearVisaTravelerStatuses(supabase: SupabaseClient, bookingId: string, country: VisaCorridor) {
  const { error } = await supabase.from("crm_visa_traveler_status").delete().eq("booking_id", bookingId).eq("country", country);
  if (error && !missingVisaTravelerTable(error)) console.error("[visa] retrait statuts", error.code || "illisible");
}

export async function recordClientVisaRelaunch(
  supabase: SupabaseClient,
  input: {
    booking: CrmBooking;
    traveler: CrmBookingTraveler;
    country: VisaCorridor;
    customerId: string;
    authUserId: string;
    prior: VisaTravelerRow | null;
  }
) {
  const count = Math.max(0, Math.floor(Number(input.prior?.relaunch_count) || 0)) + 1;
  const now = new Date().toISOString();
  await saveVisaTravelerStatus(supabase, {
    bookingId: input.booking.id,
    travelerId: input.traveler.id,
    customerId: input.customerId,
    country: input.country,
    status: "en_cours",
    sentAt: input.prior?.sent_at || null,
    decidedAt: input.prior?.decided_at || null,
    refusalReason: input.prior?.refusal_reason,
    externalRef: input.prior?.external_ref_last4,
    relaunchCount: count,
    lastRelaunchAt: now,
    relaunchedBy: "client",
  });
  const name = travelerDisplayName(input.traveler);
  const summary = visaRelaunchJournal({ country: input.country, traveler: name, reference: input.booking.reference });
  await recordCustomerActivity({
    customerId: input.customerId,
    authUserId: input.authUserId,
    action: "visa",
    summary,
    bookingId: input.booking.id,
  });
  return {
    alerte: visaRelaunchAlert({ country: input.country, traveler: name, reference: input.booking.reference }),
    journal: summary,
    relances: count,
    whatsapp: false as const,
  };
}

export async function visaRelaunchTodos(supabase: SupabaseClient, today: string): Promise<AdminTodoLine[]> {
  const since = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("crm_visa_traveler_status")
    .select("booking_id, traveler_id, country, last_relaunch_at")
    .eq("relaunched_by", "client")
    .gte("last_relaunch_at", since)
    .order("last_relaunch_at", { ascending: false })
    .limit(40);
  if (error || !data?.length) return [];
  const rows = (data as { booking_id: string; traveler_id: string; country: string; last_relaunch_at?: string | null }[]).filter(
    (row) => row.last_relaunch_at && parisDay(row.last_relaunch_at) === today
  );
  const bookingIds = [...new Set(rows.map((row) => row.booking_id))];
  const [{ data: bookings }, { data: travelers }] = await Promise.all([
    supabase.from("crm_bookings").select("id, reference").in("id", bookingIds),
    supabase.from("crm_booking_travelers").select("*").in("booking_id", bookingIds),
  ]);
  const references = new Map(((bookings || []) as { id: string; reference: string }[]).map((row) => [row.id, row.reference]));
  const names = new Map(
    ((travelers || []) as CrmBookingTraveler[]).map((row) => [row.id, travelerDisplayName(row)])
  );
  return rows.flatMap((row) => {
    const country = row.country === "IL" || row.country === "US" || row.country === "GB" ? row.country : null;
    const reference = references.get(row.booking_id);
    if (!country || !reference) return [];
    return [
      {
        id: `visa-relance-${row.booking_id}-${row.traveler_id}-${country}`,
        count: 1,
        label: visaRelaunchAlert({
          country,
          traveler: names.get(row.traveler_id) || "voyageur",
          reference,
        }),
        href: `/admin/reservations/${row.booking_id}?tab=a-faire`,
      },
    ];
  });
}

export async function noteAgencyVisaStatus(
  supabase: SupabaseClient,
  input: { staffId: string | null; bookingId: string; country: VisaCorridor; traveler: string; status: string; path: string }
) {
  await recordAgencyJournal({
    staffId: input.staffId,
    action: "update",
    entityType: "dossier",
    entityId: input.bookingId,
    summary: `${formalityName(input.country)} : ${input.traveler} — ${input.status}.`.slice(0, 240),
    path: input.path,
  });
}

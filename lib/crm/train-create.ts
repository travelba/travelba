import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyTrainBot } from "./train-bot";
import { appendTrainJournal, type TrainJournalEntry } from "./train-journal";
import { ageOnDate, partyHasChild, seatingPreference, TRAIN_DEFAULT_OUTBOUND, TRAIN_DEFAULT_RETURN, TRAIN_STATUS_LABEL } from "./train-request";
import { normalizeTrainTestPhone, trainWhatsappRecipient } from "./train-phone";
import { insertionPlan, serviceKindOf, serviceRequestCard, type ServiceSide } from "./service-request";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function trainSlotLabel(value: string | null | undefined, fallback: string) {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  const match = raw.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return raw.slice(0, 40);
  const hour = Number(match[1]);
  const minute = match[2] || "00";
  if (hour > 23 || Number(minute) > 59) return fallback;
  if (minute === "00") return `À partir de ${hour}h`;
  return `À partir de ${String(hour).padStart(2, "0")}h${minute}`;
}

export async function createTrainRequest(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    depart?: string;
    arrivee?: string;
    allerDate?: string;
    retourDate?: string;
    allerCreneau?: string;
    retourCreneau?: string;
    simple?: boolean;
    voyageurIds?: string[];
    notes?: string;
    telephoneTest?: string;
    kind?: unknown;
    anchorItemId?: string;
    anchorSide?: string;
    write: boolean;
  }
) {
  const { data: booking, error: bookingError } = await admin
    .from("crm_bookings")
    .select("id, customer_id, reference, status, archived_at, start_date, end_date")
    .eq("id", input.bookingId)
    .maybeSingle();
  if (bookingError || !booking || booking.archived_at || booking.status === "cancelled") return { error: "Dossier introuvable." };
  const holder = await admin.from("crm_customers").select("birth_date, city, phone, first_name").eq("id", booking.customer_id).maybeSingle();
  const home = String((holder.data as { city?: string | null } | null)?.city || "").trim();
  const depart = (input.depart || "").trim() || home;
  const arrivee = (input.arrivee || "").trim();
  if (!depart) return { error: "La ville de départ est obligatoire : le domicile n’est pas connu." };
  if (!arrivee) return { error: "Indiquez la ville d’arrivée." };
  const allerDate = (input.allerDate || "").trim() || String(booking.start_date || "").slice(0, 10);
  const simple = input.simple === true;
  const retourDate = simple ? "" : (input.retourDate || "").trim() || String(booking.end_date || "").slice(0, 10);
  if (!DAY.test(allerDate)) return { error: "Date d’aller invalide." };
  if (!simple && !DAY.test(retourDate)) return { error: "Date de retour invalide." };
  const phoneTest = normalizeTrainTestPhone(input.telephoneTest);
  if (!phoneTest.ok) return { error: phoneTest.error };
  const { data: travelers } = await admin.from("crm_booking_travelers").select("id, companion_id, first_name, last_name").eq("booking_id", booking.id);
  const people = (travelers || []) as { id: string; companion_id: string | null; first_name: string | null; last_name: string | null }[];
  const known = new Set(people.map((traveler) => traveler.id));
  const ids = (input.voyageurIds || []).filter((value) => typeof value === "string" && value.trim());
  const chosen = ids.length ? ids : people.map((traveler) => traveler.id);
  if (!chosen.length) return { error: "Choisissez au moins un voyageur." };
  if (chosen.some((travelerId) => !known.has(travelerId))) return { error: "Voyageur hors de ce dossier." };
  const open = await admin
    .from("crm_train_requests")
    .select("id")
    .eq("booking_id", booking.id)
    .in("status", ["nouvelle", "recherche", "propositions", "en_attente", "prix_a_reconfirmer", "choix"])
    .limit(1);
  if (open.error?.code === "42P01") return { error: "La migration des demandes de train n’est pas appliquée." };
  if ((open.data || []).length) return { error: "Une demande de train est déjà en cours sur ce dossier." };
  const selected = people.filter((traveler) => chosen.includes(traveler.id));
  const companionIds = selected.map((person) => person.companion_id).filter((value): value is string => Boolean(value));
  const companions = companionIds.length
    ? await admin.from("crm_travel_companions").select("id, birth_date").in("id", companionIds)
    : { data: [] };
  const births = new Map(((companions.data || []) as { id: string; birth_date: string | null }[]).map((row) => [row.id, row.birth_date]));
  const ages = selected.map((person) =>
    ageOnDate(person.companion_id ? births.get(person.companion_id) : (holder.data as { birth_date?: string | null } | null)?.birth_date, allerDate)
  );
  const placement = seatingPreference({ count: chosen.length, child: partyHasChild(ages) });
  const allerCreneau = trainSlotLabel(input.allerCreneau, TRAIN_DEFAULT_OUTBOUND);
  const retourCreneau = simple ? null : trainSlotLabel(input.retourCreneau, TRAIN_DEFAULT_RETURN);
  const customerPhone = (holder.data as { phone?: string | null } | null)?.phone || "";
  const destinataire = trainWhatsappRecipient({ telephone_test: phoneTest.numero, customer_phone: customerPhone });
  const notes = (input.notes || "").trim().slice(0, 400);
  const now = new Date().toISOString();
  let journal: TrainJournalEntry[] = appendTrainJournal([], { at: now, texte: "Demande créée.", ia: false, kind: "creation" });
  if (notes) journal = appendTrainJournal(journal, { at: now, texte: `Note : ${notes}`, ia: false, kind: "note" });
  if (phoneTest.numero) {
    journal = appendTrainJournal(journal, {
      at: now,
      texte: `Numéro de test ${phoneTest.numero}. La fiche client n’est pas modifiée.`,
      ia: false,
      kind: "telephone_test",
    });
  }
  const preview = {
    dossier_id: booking.id,
    reference: booking.reference,
    depart,
    arrivee,
    date_aller: allerDate,
    heure_aller_min: allerCreneau,
    date_retour: simple ? null : retourDate,
    heure_retour_min: retourCreneau,
    aller_simple: simple,
    voyageurs: selected.map((person) => ({ voyageur_id: person.id, nom: [person.first_name, person.last_name].filter(Boolean).join(" ") })),
    placement,
    ville_domicile: home || null,
    dates_sejour: { debut: String(booking.start_date || "").slice(0, 10) || null, fin: String(booking.end_date || "").slice(0, 10) || null },
    destinataire: destinataire.numero || null,
    destinataire_test: destinataire.test,
    telephone_fiche: customerPhone || null,
    notes: notes || null,
    envoie_whatsapp: false as const,
    bot: "demande_creee" as const,
  };
  if (!input.write) return { ecrit: false as const, preview };
  const kind = serviceKindOf(input.kind);
  const anchorId = input.anchorItemId || "";
  const anchorSide: ServiceSide | "" = input.anchorSide === "avant" || input.anchorSide === "apres" ? input.anchorSide : "";
  let sortOrder: number | null = null;
  if (anchorId && anchorSide) {
    const existing = await admin.from("crm_booking_items").select("id, sort_order").eq("booking_id", booking.id);
    if (existing.error) return { error: "Lecture des cartes impossible." };
    const plan = insertionPlan((existing.data || []) as { id: string; sort_order: number | null }[], anchorId, anchorSide);
    if ("error" in plan) return { error: plan.error || "Carte introuvable." };
    sortOrder = plan.sortOrder;
    for (const shift of plan.shifts) {
      const moved = await admin.from("crm_booking_items").update({ sort_order: shift.sort_order }).eq("id", shift.id).eq("booking_id", booking.id);
      if (moved.error) return { error: "Le rang des cartes n’a pas pu être décalé." };
    }
  }
  const inserted = await admin
    .from("crm_train_requests")
    .insert({
      booking_id: booking.id,
      customer_id: booking.customer_id,
      kind,
      status: "nouvelle",
      depart_ville: depart,
      arrivee_ville: arrivee,
      aller_date: allerDate,
      aller_creneau: allerCreneau,
      retour_date: simple ? null : retourDate,
      retour_creneau: retourCreneau,
      voyageur_ids: chosen,
      placement,
      ...(phoneTest.numero ? { telephone_test: phoneTest.numero } : {}),
      ...(notes || phoneTest.numero ? { journal } : {}),
      ...(anchorId && anchorSide ? { anchor_item_id: anchorId, anchor_side: anchorSide } : {}),
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) return { error: "Enregistrement impossible." };
  const { addStaffBookingCard } = await import("./booking-item-write");
  const card = await addStaffBookingCard(
    admin,
    booking.id,
    serviceRequestCard({ kind, depart, arrivee, allerDate, sortOrder, requestId: inserted.data.id })
  );
  if (!("error" in card)) {
    await admin.from("crm_train_requests").update({ item_id: card.item.id }).eq("id", inserted.data.id);
  }
  const bot = await notifyTrainBot({
    evenement: "demande_creee",
    demande_id: inserted.data.id,
    dossier_id: booking.id,
    reference: booking.reference,
  });
  return {
    preview,
    ecrit: true as const,
    demande_id: inserted.data.id,
    statut: "nouvelle",
    statut_libelle: TRAIN_STATUS_LABEL.nouvelle,
    placement,
    bot,
  };
}

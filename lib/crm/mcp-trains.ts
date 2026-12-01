import type { SupabaseClient } from "@supabase/supabase-js";
import { runIfConfirmed } from "./mcp-preview";
import { McpWriteError } from "./mcp-write";
import { notifyTrainBot } from "./train-bot";
import { TRAIN_DESK_ACTIONS, type TrainDeskAction } from "./train-desk";
import { loadTrainDeskRow, runTrainDesk } from "./train-desk-run";
import { ageOnDate, partyHasChild, seatingPreference, TRAIN_STATUS_LABEL, type TrainStatus } from "./train-request";
import { availableTrainFares } from "./train-fares";
import { trainWhatsappRecipient } from "./train-phone";
import { parseTrainOffers, planTrainAccord, planTrainCombinations, planTrainLegQuestion, quoteTotal, trainChoiceSummary, trainGreeting, trainUnavailableBody, type TrainOffer, type TrainPlan } from "./train-whatsapp";
import { decodeUploadedBytes } from "./mcp-piece";
import { createTrainRequest } from "./train-create";

export const TRAIN_QUEUE_STATUSES = ["nouvelle", "recherche", "propositions", "en_attente", "prix_a_reconfirmer", "choix"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ["nouvelle", "recherche", "propositions", "en_attente", "prix_a_reconfirmer", "choix"];

type Row = {
  id: string;
  booking_id: string;
  customer_id: string;
  status: TrainStatus;
  depart_ville: string;
  arrivee_ville: string;
  aller_date: string;
  aller_creneau: string;
  retour_date: string | null;
  retour_creneau: string | null;
  voyageur_ids: string[];
  placement: string;
  aller: TrainOffer[];
  retour: TrainOffer[];
  step: string;
  choix_aller: number | null;
  choix_retour: number | null;
  classe: "2de" | "1re" | null;
  tarif: "non_remboursable" | "flex" | null;
  reference_sncf: string | null;
  prix_paye: number | null;
  suite: string | null;
  item_id: string | null;
  telephone_test?: string | null;
};

async function outboundPhone(admin: SupabaseClient, row: { customer_id: string; telephone_test?: string | null }) {
  const { data } = await admin.from("crm_customers").select("phone").eq("id", row.customer_id).maybeSingle();
  return trainWhatsappRecipient({
    telephone_test: row.telephone_test,
    customer_phone: (data as { phone?: string | null } | null)?.phone,
  });
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function missing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /crm_train_requests|crm_sncf_cards/.test(error.message || "");
}

async function db() {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  return createServiceClient();
}

async function load(admin: SupabaseClient, id: string) {
  const { data, error } = await admin.from("crm_train_requests").select("*").eq("id", id).maybeSingle();
  if (missing(error)) throw new McpWriteError("La migration des demandes de train n’est pas appliquée.");
  if (error || !data) throw new McpWriteError("Demande introuvable.");
  return data as Row;
}

export async function demandesTrain(input: Record<string, unknown>) {
  const admin = await db();
  const statut = text(input.statut);
  let query = admin.from("crm_train_requests").select("id, booking_id, status, depart_ville, arrivee_ville, aller_date, retour_date, placement, updated_at").order("updated_at", { ascending: false }).limit(40);
  query = statut ? query.eq("status", statut) : query.in("status", [...TRAIN_QUEUE_STATUSES]);
  const { data, error } = await query;
  if (missing(error)) return { demandes: [], message: "La migration des demandes de train n’est pas appliquée." };
  if (error) throw new McpWriteError("Lecture impossible.");
  const ids = [...new Set((data || []).map((row) => String((row as { booking_id: string }).booking_id)))];
  const refs = ids.length ? await admin.from("crm_bookings").select("id, reference").in("id", ids) : { data: [] };
  const byId = new Map(((refs.data || []) as { id: string; reference: string }[]).map((row) => [row.id, row.reference]));
  const listed = (data || []) as unknown as {
    id: string;
    booking_id: string;
    status: TrainStatus;
    depart_ville: string;
    arrivee_ville: string;
    aller_date: string;
    retour_date: string | null;
    placement: string;
  }[];
  return {
    demandes: listed.map((row) => ({
      demande_id: row.id,
      dossier_id: row.booking_id,
      reference: byId.get(row.booking_id) || null,
      statut: row.status,
      statut_libelle: TRAIN_STATUS_LABEL[row.status] || row.status,
      trajet: `${row.depart_ville} → ${row.arrivee_ville}`,
      aller: String(row.aller_date).slice(0, 10),
      retour: row.retour_date ? String(row.retour_date).slice(0, 10) : null,
      placement: row.placement,
    })),
  };
}

export async function lireDemandeTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  if (!UUID.test(id)) throw new McpWriteError("Demande invalide.");
  const admin = await db();
  const row = await load(admin, id);
  const [{ data: booking }, { data: customer }, { data: travelers }] = await Promise.all([
    admin.from("crm_bookings").select("id, reference").eq("id", row.booking_id).maybeSingle(),
    admin.from("crm_customers").select("id, email, phone, first_name, last_name, loyalty, birth_date").eq("id", row.customer_id).maybeSingle(),
    admin.from("crm_booking_travelers").select("id, companion_id, is_account_holder, first_name, last_name").eq("booking_id", row.booking_id),
  ]);
  const people = ((travelers || []) as { id: string; companion_id: string | null; is_account_holder: boolean; first_name: string | null; last_name: string | null }[]).filter(
    (person) => row.voyageur_ids.includes(person.id)
  );
  const companionIds = people.map((person) => person.companion_id).filter((value): value is string => Boolean(value));
  const docs = await admin
    .from("crm_travel_documents")
    .select("companion_id, doc_type, first_name, last_name, birth_date")
    .eq("customer_id", row.customer_id)
    .in("doc_type", ["passport", "passeport"]);
  const companions = companionIds.length
    ? await admin.from("crm_travel_companions").select("id, birth_date, loyalty").in("id", companionIds)
    : { data: [] };
  const [holderCards, companionCards] = await Promise.all([
    admin.from("crm_sncf_cards").select("customer_id, companion_id, card_type, card_number, valid_until").eq("customer_id", row.customer_id),
    companionIds.length
      ? admin.from("crm_sncf_cards").select("customer_id, companion_id, card_type, card_number, valid_until").in("companion_id", companionIds)
      : Promise.resolve({ data: [] as { customer_id: string | null; companion_id: string | null; card_type: string; card_number: string; valid_until: string | null }[] }),
  ]);
  const birth = new Map(((companions.data || []) as { id: string; birth_date: string | null; loyalty?: Record<string, string | null> | null }[]).map((item) => [item.id, item]));
  const documents = (docs.data || []) as { companion_id: string | null; first_name: string | null; last_name: string | null; birth_date: string | null }[];
  const sncf = [
    ...((holderCards.data || []) as { customer_id: string | null; companion_id: string | null; card_type: string; card_number: string; valid_until: string | null }[]),
    ...((companionCards.data || []) as { customer_id: string | null; companion_id: string | null; card_type: string; card_number: string; valid_until: string | null }[]),
  ];
  const day = String(row.aller_date).slice(0, 10);
  const voyageurs = people.map((person) => {
    const piece = documents.find((doc) => (person.companion_id ? doc.companion_id === person.companion_id : !doc.companion_id));
    const born = person.companion_id ? birth.get(person.companion_id)?.birth_date : (customer as { birth_date?: string | null } | null)?.birth_date;
    const age = ageOnDate(piece?.birth_date || born, day);
    const card = sncf.find((item) => (person.companion_id ? item.companion_id === person.companion_id : item.customer_id === row.customer_id && !item.companion_id));
    const loyalty = person.companion_id ? birth.get(person.companion_id)?.loyalty : (customer as { loyalty?: Record<string, string | null> | null } | null)?.loyalty;
    return {
      voyageur_id: person.id,
      prenom: piece?.first_name || person.first_name,
      nom: piece?.last_name || person.last_name,
      naissance: (piece?.birth_date || born || "").slice(0, 10) || null,
      age,
      carte_sncf: card ? { type: card.card_type, numero: card.card_number, validite: card.valid_until } : null,
      grand_voyageur: loyalty?.grand_voyageur || null,
    };
  });
  const ages = voyageurs.map((person) => person.age);
  return {
    demande_id: row.id,
    dossier_id: row.booking_id,
    reference: (booking as { reference?: string } | null)?.reference || null,
    statut: row.status,
    statut_libelle: TRAIN_STATUS_LABEL[row.status],
    itineraire: { depart: row.depart_ville, arrivee: row.arrivee_ville },
    aller: { date: day, creneau: row.aller_creneau },
    retour: row.retour_date ? { date: String(row.retour_date).slice(0, 10), creneau: row.retour_creneau } : null,
    placement: row.placement || seatingPreference({ count: voyageurs.length, child: partyHasChild(ages) }),
    voyageurs,
    client: {
      email: (customer as { email?: string | null } | null)?.email || null,
      telephone: (customer as { phone?: string | null } | null)?.phone || null,
    },
    telephone_test: row.telephone_test || null,
    destinataire: trainWhatsappRecipient({
      telephone_test: row.telephone_test,
      customer_phone: (customer as { phone?: string | null } | null)?.phone,
    }).numero || null,
    choix: row.classe
      ? {
          aller: row.aller[row.choix_aller ?? -1] || null,
          retour: row.choix_retour == null ? null : row.retour[row.choix_retour] || null,
          classe: row.classe,
          tarif: row.tarif,
        }
      : null,
    propositions: { aller: row.aller, retour: row.retour },
    paiement: {
      outil: "creer_carte_pliant",
      trois_ds: false,
      lecture: "lire_carte_pliant",
      note: "Sans 3DS. Cette réponse ne contient aucun numéro de carte bancaire. carte_arrivee est la carte d’arrivée hôtel, pas le paiement du train.",
    },
  };
}

export async function prendreDemandeTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  if (!UUID.test(id)) throw new McpWriteError("Demande invalide.");
  const admin = await db();
  const row = await load(admin, id);
  const preview = { demande_id: id, statut: "recherche", statut_libelle: TRAIN_STATUS_LABEL.recherche, envoie: false as const };
  return runIfConfirmed(input, preview, async () => {
    if (row.status !== "nouvelle" && row.status !== "recherche") throw new McpWriteError("Cette demande n’est plus à prendre.");
    const { error } = await admin.from("crm_train_requests").update({ status: "recherche", updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new McpWriteError("Mise à jour impossible.");
    const { syncServiceCardStatus } = await import("./service-request");
    await syncServiceCardStatus(admin, id, "recherche");
    return { ecrit: true, ...preview };
  });
}

export async function deposerPropositionsTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  if (!UUID.test(id)) throw new McpWriteError("Demande invalide.");
  const aller = parseTrainOffers(input.aller, "Aller", { min: 3, max: 9 });
  if ("error" in aller) throw new McpWriteError(aller.error || "Trains illisibles.");
  const admin = await db();
  const row = await load(admin, id);
  const retourRaw = input.retour;
  const hasReturn = Boolean(row.retour_date);
  const retour = hasReturn ? parseTrainOffers(retourRaw, "Retour", { min: 3, max: 9 }) : { offers: [] as TrainOffer[] };
  if ("error" in retour) throw new McpWriteError(retour.error || "Trains illisibles.");
  if (!OPEN.includes(row.status) || row.status === "choix" || row.status === "commande") {
    throw new McpWriteError("Cette demande n’attend plus de propositions.");
  }
  const { data: customer } = await admin.from("crm_customers").select("first_name, last_name, sex").eq("id", row.customer_id).maybeSingle();
  const person = customer as { first_name?: string | null; last_name?: string | null; sex?: string | null } | null;
  const plan = planTrainLegQuestion({
    greeting: trainGreeting({ sex: person?.sex, lastName: person?.last_name, firstName: person?.first_name }),
    route: `${row.depart_ville} → ${row.arrivee_ville}`,
    date: String(row.aller_date).slice(0, 10),
    leg: "aller",
    offers: aller.offers,
    sessionOpen: false,
  });
  const dest = await outboundPhone(admin, row);
  const preview = {
    demande_id: id,
    messages: [{ partie: "aller", texte: plan.corps }],
    destinataire: dest.numero || null,
    destinataire_test: dest.test,
    envoie: true as const,
    note: "Rien n’est acheté. L’accord du client viendra après la classe et le tarif.",
  };
  return runIfConfirmed(input, preview, async () => {
    const { error } = await admin
      .from("crm_train_requests")
      .update({
        aller: aller.offers,
        retour: retour.offers,
        status: "propositions",
        step: "aller",
        choix_aller: null,
        choix_retour: null,
        classe: null,
        tarif: null,
        ambigu_compte: 0,
        besoin_agence: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new McpWriteError("Enregistrement impossible.");
    const { syncServiceCardStatus } = await import("./service-request");
    await syncServiceCardStatus(admin, id, "propositions");
    const sent = await sendTrainPlan(admin, row, plan);
    return { ecrit: true, envoye: sent.ok, ...(sent.ok ? { sid: sent.sid } : { raison: sent.raison }), ...preview };
  });
}

async function sendTrainPlan(admin: SupabaseClient, row: { customer_id: string; telephone_test?: string | null }, plan: TrainPlan) {
  const dest = await outboundPhone(admin, row);
  if (!dest.numero) return { ok: false as const, raison: dest.erreur || (dest.test ? "Numéro de test invalide." : "Téléphone absent"), sid: undefined };
  const { deliverTrainPlan } = await import("./train-send");
  return deliverTrainPlan({ phone: dest.numero, plan });
}

export async function signalerTrainIndisponible(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  const train = text(input.train).slice(0, 20);
  if (!UUID.test(id) || !train) throw new McpWriteError("Indiquez la demande et le train.");
  const corps = trainUnavailableBody(train);
  const admin = await db();
  const current = await load(admin, id);
  const dest = await outboundPhone(admin, current);
  return runIfConfirmed(
    input,
    { demande_id: id, texte: corps, statut: "recherche", destinataire: dest.numero || null, destinataire_test: dest.test, envoie: true as const },
    async () => {
    const { error } = await admin
      .from("crm_train_requests")
      .update({ status: "recherche", step: "aller", choix_aller: null, choix_retour: null, classe: null, tarif: null, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new McpWriteError("Mise à jour impossible.");
    const sent = await sendTrainPlan(admin, current, { modele: "train_indisponible", corps });
    return { ecrit: true, envoye: sent.ok, ...(sent.ok ? { sid: sent.sid } : { raison: sent.raison }), texte: corps };
  });
}

export async function enregistrerCommandeTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  const reference = text(input.reference_sncf).slice(0, 40);
  const prix = Number(input.prix);
  if (!UUID.test(id) || !reference) throw new McpWriteError("Indiquez la demande et la référence SNCF.");
  if (!Number.isFinite(prix) || prix <= 0) throw new McpWriteError("Prix payé invalide.");
  const preview = { demande_id: id, reference_sncf: reference, prix, carte: "train", visible: false, envoie: false as const };
  return runIfConfirmed(input, preview, async () => {
    const admin = await db();
    const row = await load(admin, id);
    if (row.status !== "choix") throw new McpWriteError("Le client n’a pas encore confirmé.");
    const offer = row.aller[row.choix_aller ?? -1];
    if (!offer) throw new McpWriteError("Train aller manquant.");
    const { addStaffBookingCard } = await import("./booking-item-write");
    const { attachBookingDocument } = await import("./booking-document-write");
    const { fulfilledTrainCard } = await import("./service-request");
    const bytes = input.contenu ? decodeUploadedBytes(input.contenu) : null;
    const bought = fulfilledTrainCard({
      depart: offer.depart_gare,
      arrivee: offer.arrivee_gare,
      date: offer.date,
      heureDepart: offer.heure_depart,
      heureArrivee: offer.heure_arrivee,
      numero: offer.numero,
      reference,
      prix,
      classe: row.classe,
      tarif: row.tarif,
      requestId: row.id,
      voyageurs: row.voyageur_ids.length || 1,
    });
    let carteId = row.item_id || "";
    if (carteId) {
      const { error: cardError } = await admin.from("crm_booking_items").update(bought).eq("id", carteId).eq("booking_id", row.booking_id);
      if (cardError) throw new McpWriteError("La carte du fil n’a pas pu devenir le train.");
    } else {
      const card = await addStaffBookingCard(admin, row.booking_id, bought);
      if ("error" in card) throw new McpWriteError(card.error);
      carteId = String(card.item.id);
    }
    let documentId: string | null = null;
    if (bytes) {
      const saved = await attachBookingDocument(admin, {
        bookingId: row.booking_id,
        itemId: carteId,
        kind: "billet de train",
        visibleToClient: false,
        file: { name: text(input.nom_fichier) || "billet-train.pdf", type: "application/pdf", size: bytes.length, bytes },
      });
      if ("error" in saved) throw new McpWriteError(saved.error);
      documentId = String(saved.document.id || "") || null;
    }
    await admin.from("crm_train_requests").update({ status: "commande", reference_sncf: reference, prix_paye: prix, item_id: carteId, updated_at: new Date().toISOString() }).eq("id", id);
    return { ecrit: true, carte_id: carteId, document_id: documentId, statut: "commande", ...preview };
  });
}

export async function piloterDemandeTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  const action = text(input.action);
  if (!UUID.test(id) || !TRAIN_DESK_ACTIONS.includes(action as TrainDeskAction)) throw new McpWriteError("Action invalide.");
  const admin = await db();
  const loaded = await loadTrainDeskRow(admin, id);
  if ("error" in loaded) throw new McpWriteError(loaded.error || "Demande introuvable.");
  const preview = await runTrainDesk(admin, loaded.row, action as TrainDeskAction, {
    envoyer: false,
    texte: text(input.texte),
    ia: input.ia === false ? false : input.ia === true ? true : null,
    aller_date: text(input.aller_date),
    retour_date: text(input.retour_date),
    aller_creneau: text(input.aller_creneau),
    retour_creneau: text(input.retour_creneau),
    telephone_test: text(input.telephone_test),
  });
  return runIfConfirmed(input, { demande_id: id, action, texte: preview.texte, envoie: preview.envoie !== "aucun", destinataire: preview.destinataire, destinataire_test: preview.destinataire_test }, async () => {
    const done = await runTrainDesk(admin, loaded.row, action as TrainDeskAction, {
      envoyer: true,
      texte: text(input.texte),
      ia: input.ia === false ? false : input.ia === true ? true : null,
      aller_date: text(input.aller_date),
      retour_date: text(input.retour_date),
      aller_creneau: text(input.aller_creneau),
      retour_creneau: text(input.retour_creneau),
      telephone_test: text(input.telephone_test),
    });
    return { ecrit: true, demande_id: id, action, texte: done.texte, envoye: done.envoye, destinataire: done.destinataire, raison: "raison" in done ? done.raison : "" };
  });
}

export async function reproposerTarifTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  if (!UUID.test(id)) throw new McpWriteError("Demande invalide.");
  const admin = await db();
  const row = await load(admin, id);
  if (row.status === "commande" || row.status === "annulee") throw new McpWriteError("Cette demande n’attend plus de tarif.");
  if (row.choix_aller == null) throw new McpWriteError("L’aller n’est pas choisi.");
  const aller = row.aller[row.choix_aller];
  if (!aller) throw new McpWriteError("Train aller manquant.");
  const retour = row.choix_retour == null ? null : row.retour[row.choix_retour] || null;
  if ((row.retour_date || row.retour.length) && !retour) throw new McpWriteError("Le retour n’est pas choisi.");
  const fares = availableTrainFares(retour ? [aller, retour] : [aller]);
  if (!fares.length) throw new McpWriteError("Aucun tarif n’est chiffré sur ces trains.");
  const seul = fares.length === 1 ? fares[0] : null;
  const { data: customer } = seul
    ? await admin.from("crm_customers").select("first_name, last_name, sex").eq("id", row.customer_id).maybeSingle()
    : { data: null };
  const person = customer as { first_name?: string | null; last_name?: string | null; sex?: string | null } | null;
  const quote = seul
    ? quoteTotal({ aller, retour, classe: seul.classe, tarif: seul.tarif, voyageurs: row.voyageur_ids.length || 1 })
    : null;
  const plan = seul && quote
    ? planTrainAccord({
        greeting: trainGreeting({ sex: person?.sex, lastName: person?.last_name, firstName: person?.first_name }),
        summary: trainChoiceSummary({ aller, retour, classe: seul.classe, tarif: seul.tarif }),
        total: quote.libelle,
      })
    : planTrainCombinations(fares);
  const dest = await outboundPhone(admin, row);
  const preview = {
    demande_id: id,
    aller: aller.numero,
    retour: retour?.numero || null,
    combinaisons: fares.map((fare) => fare.titre),
    texte: plan.corps,
    boutons: plan.boutons || [],
    destinataire: dest.numero || null,
    destinataire_test: dest.test,
    envoie: true as const,
    note: seul
      ? "Un seul tarif : pas de question. Le récapitulatif part avec le prix. L’aller et le retour choisis restent."
      : "Le prix est au récapitulatif. L’aller et le retour choisis restent.",
  };
  return runIfConfirmed(input, preview, async () => {
    const { error } = await admin
      .from("crm_train_requests")
      .update({
        status: "propositions",
        step: seul ? "accord" : "tarif",
        classe: seul?.classe || null,
        tarif: seul?.tarif || null,
        ambigu_compte: 0,
        besoin_agence: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new McpWriteError("Mise à jour impossible.");
    const { syncServiceCardStatus } = await import("./service-request");
    await syncServiceCardStatus(admin, id, "propositions");
    const sent = await sendTrainPlan(admin, row, plan);
    return { ecrit: true, envoye: sent.ok, ...(sent.ok ? { sid: sent.sid } : { raison: sent.raison }), ...preview };
  });
}

export async function annulerDemandeTrain(input: Record<string, unknown>) {
  const id = text(input.demande_id);
  if (!UUID.test(id)) throw new McpWriteError("Demande invalide.");
  return runIfConfirmed(input, { demande_id: id, statut: "annulee", envoie: false as const }, async () => {
    const admin = await db();
    const row = await load(admin, id);
    if (row.status === "commande") throw new McpWriteError("La commande est déjà passée. Une annulation de billet passe par le message du client.");
    const { error } = await admin.from("crm_train_requests").update({ status: "annulee", updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new McpWriteError("Annulation impossible.");
    const { syncServiceCardStatus } = await import("./service-request");
    await syncServiceCardStatus(admin, id, "annulee");
    await notifyTrainBot({ evenement: "refus", demande_id: id, dossier_id: row.booking_id });
    return { ecrit: true, statut: "annulee" };
  });
}

export async function creerDemandeTrain(input: Record<string, unknown>) {
  const dossier = text(input.dossier_id);
  const reference = text(input.reference);
  if (!dossier && !reference) throw new McpWriteError("Indiquez le dossier.");
  const admin = await db();
  const column = UUID.test(dossier) ? "id" : "reference";
  const value = UUID.test(dossier) ? dossier : reference || dossier;
  const found = await admin.from("crm_bookings").select("id").eq(column, value).limit(2);
  const rows = (found.data || []) as { id: string }[];
  if (found.error || rows.length !== 1) throw new McpWriteError("Dossier introuvable.");
  const ids = Array.isArray(input.voyageur_ids) ? input.voyageur_ids.map((value) => text(value)).filter(Boolean) : [];
  const created = await createTrainRequest(admin, {
    bookingId: rows[0].id,
    depart: text(input.depart),
    arrivee: text(input.arrivee),
    allerDate: text(input.date_aller),
    retourDate: text(input.date_retour),
    allerCreneau: text(input.heure_aller_min) || "08:00",
    retourCreneau: text(input.heure_retour_min) || "16:00",
    simple: input.aller_simple === true,
    voyageurIds: ids,
    notes: text(input.notes),
    telephoneTest: text(input.telephone_test),
    write: false,
  });
  if ("error" in created) throw new McpWriteError(created.error || "Enregistrement impossible.");
  return runIfConfirmed(input, { ...created.preview, envoie: false as const }, async () => {
    const written = await createTrainRequest(admin, {
      bookingId: rows[0].id,
      depart: text(input.depart),
      arrivee: text(input.arrivee),
      allerDate: text(input.date_aller),
      retourDate: text(input.date_retour),
      allerCreneau: text(input.heure_aller_min) || "08:00",
      retourCreneau: text(input.heure_retour_min) || "16:00",
      simple: input.aller_simple === true,
      voyageurIds: ids,
      notes: text(input.notes),
      telephoneTest: text(input.telephone_test),
      write: true,
    });
    if ("error" in written) throw new McpWriteError(written.error || "Enregistrement impossible.");
    return written;
  });
}

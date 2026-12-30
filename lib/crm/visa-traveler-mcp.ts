import "server-only";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { scheduleEtaIlFill } from "@/lib/crm/eta-il-schedule";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpReadError } from "@/lib/crm/mcp-passport";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { documentMatchesTraveler, travelerDisplayName } from "@/lib/crm/trip-documents";
import type { CrmBooking, CrmBookingTraveler, CrmTravelDocument } from "@/lib/crm/types";
import { formalityName, parseVisaCorridor } from "@/lib/crm/visa-flow";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import {
  buildFormalityBoard,
  last4Reference,
  scrubRefusal,
  TRAVELER_FORMALITY_STATUSES,
  travelerNeedsPortalFill,
  type TravelerFormalityStatus,
} from "@/lib/crm/visa-traveler";
import { loadVisaTravelerRows, saveVisaTravelerStatus, type VisaFillState } from "@/lib/crm/visa-traveler-write";
import { createServiceClient } from "@/lib/supabase/admin";
import { todayIsoDate } from "@/lib/crm/money";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function corridorOf(value: unknown): VisaCorridor {
  const country = parseVisaCorridor(value);
  if (!country) throw new McpWriteError("Indiquez le pays : Israël, États-Unis ou Royaume-Uni.");
  return country;
}

async function loadDossier(admin: ReturnType<typeof createServiceClient>, args: Record<string, unknown>) {
  const dossierId = text(args.dossier_id);
  const reference = text(args.reference);
  if (!dossierId && !reference) throw new McpWriteError("Indiquez le dossier.");
  if (dossierId && !UUID.test(dossierId)) throw new McpWriteError("Dossier invalide.");
  let query = admin.from("crm_bookings").select("id, reference, customer_id, end_date, visible_to_client").limit(2);
  query = dossierId ? query.eq("id", dossierId) : query.eq("reference", reference);
  const { data, error } = await query;
  if (error) throw new McpWriteError("Dossier illisible.");
  const rows = (data || []) as Pick<CrmBooking, "id" | "reference" | "customer_id" | "end_date" | "visible_to_client">[];
  if (rows.length !== 1) throw new McpWriteError("Dossier introuvable.");
  return rows[0];
}

function given(traveler: CrmBookingTraveler) {
  return (traveler.first_name || "").trim().split(/\s+/)[0] || travelerDisplayName(traveler).split(" ")[0] || "voyageur";
}

export async function lireVisaVoyageurs(args: Record<string, unknown>) {
  const admin = createServiceClient();
  const booking = await loadDossier(admin, args).catch((err) => {
    if (err instanceof McpWriteError) throw new McpReadError(err.message);
    throw err;
  });
  const countryFilter = text(args.pays) ? parseVisaCorridor(args.pays) : null;
  if (text(args.pays) && !countryFilter) throw new McpReadError("Pays non pris en charge.");
  const [{ data: travelers }, { data: documents }, { data: requests }, stored] = await Promise.all([
    admin.from("crm_booking_travelers").select("*").eq("booking_id", booking.id),
    admin.from("crm_travel_documents").select("*").eq("customer_id", booking.customer_id),
    admin.from("crm_visa_requests").select("country, status, accepted_at, traveler_ids").eq("booking_id", booking.id),
    loadVisaTravelerRows(admin, booking.id),
  ]);
  const party = (travelers || []) as CrmBookingTraveler[];
  const docs = ((documents || []) as CrmTravelDocument[]).filter((doc) => !doc.archived_at);
  const today = todayIsoDate();
  const countries = (countryFilter ? [countryFilter] : ["IL", "US", "GB"]) as VisaCorridor[];
  const lignes = countries.flatMap((country) => {
    const request = ((requests || []) as { country: string; status?: string; accepted_at?: string | null; traveler_ids?: string[] }[]).find(
      (row) => row.country === country
    );
    if (!request && countryFilter == null && !stored.some((row) => row.country === country)) return [];
    const board = buildFormalityBoard({
      travelers: party.map((traveler) => ({
        id: traveler.id,
        firstName: given(traveler),
        hasPassport: docs.some(
          (doc) => doc.doc_type === "passport" && doc.issuing_country === "FR" && doc.number && documentMatchesTraveler(doc, traveler)
        ),
      })),
      country,
      on: today,
      returnOn: booking.end_date,
      bookingId: booking.id,
      documents: docs,
      request: request
        ? {
            accepted: Boolean(request.accepted_at),
            travelerIds: request.traveler_ids || [],
            status: request.status,
            acceptedAt: request.accepted_at,
          }
        : null,
      stored: stored.filter((row) => row.country === country),
    });
    return [
      {
        pays: country,
        formalite: formalityName(country),
        prets: board.ready,
        voyageurs_total: board.total,
        pourcent: board.percent,
        voyageurs: board.rows.map((row) => ({
          voyageur_id: row.travelerId,
          prenom: row.firstName,
          statut: row.status,
          phrase: row.phrase,
          envoye_le: row.sentAt ? row.sentAt.slice(0, 10) : null,
          decision_le: row.decidedAt ? row.decidedAt.slice(0, 10) : null,
          relances: row.relaunchCount,
          relance_par: row.relaunchedBy,
          reference_4: row.externalRefLast4,
          motif: row.refusalReason,
          remplissage: row.fillState,
        })),
      },
    ];
  });
  return { reference: booking.reference, formalites: lignes };
}

export async function mettreAJourVisaVoyageur(args: Record<string, unknown>) {
  const country = corridorOf(args.pays);
  const travelerId = text(args.voyageur_id);
  if (!UUID.test(travelerId)) throw new McpWriteError("Indiquez le voyageur.");
  const decision = text(args.decision);
  const asked = text(args.statut);
  const status = (decision || asked) as TravelerFormalityStatus;
  if (!(TRAVELER_FORMALITY_STATUSES as readonly string[]).includes(status)) {
    throw new McpWriteError("Statut attendu : non_demande, en_cours, pret, refuse, expire ou document_manquant.");
  }
  const admin = createServiceClient();
  const booking = await loadDossier(admin, args);
  const { data: traveler } = await admin.from("crm_booking_travelers").select("*").eq("id", travelerId).eq("booking_id", booking.id).maybeSingle();
  if (!traveler) throw new McpWriteError("Ce voyageur n’est pas sur le dossier.");
  const prior = (await loadVisaTravelerRows(admin, booking.id)).find((row) => row.traveler_id === travelerId && row.country === country);
  const sentOn = text(args.envoyee_le);
  const preview = {
    apercu: true,
    ecrit: false,
    reference: booking.reference,
    formalite: formalityName(country),
    prenom: given(traveler as CrmBookingTraveler),
    statut: status,
    envoyee_le: /^\d{4}-\d{2}-\d{2}$/.test(sentOn) ? sentOn : prior?.sent_at?.slice(0, 10) || null,
    reference_4: last4Reference(text(args.reference_externe) || prior?.external_ref_last4),
    motif: status === "refuse" ? scrubRefusal(text(args.motif) || prior?.refusal_reason) : null,
    payee: args.payee === true,
    paiement_pliant: false,
    whatsapp: false,
    message: "Rien n’est écrit.",
  };
  if (args.confirmer !== true) return preview;
  const sentAt = /^\d{4}-\d{2}-\d{2}$/.test(sentOn) ? `${sentOn}T12:00:00.000Z` : prior?.sent_at || null;
  const decided = status === "pret" || status === "refuse" || status === "expire" ? new Date().toISOString() : null;
  const saved = await saveVisaTravelerStatus(admin, {
    bookingId: booking.id,
    travelerId,
    customerId: booking.customer_id,
    country,
    status,
    sentAt,
    decidedAt: decided,
    refusalReason: text(args.motif) || prior?.refusal_reason,
    externalRef: text(args.reference_externe) || prior?.external_ref_last4,
    relaunchCount: prior?.relaunch_count || 0,
    lastRelaunchAt: prior?.last_relaunch_at || null,
    relaunchedBy: prior?.relaunched_by === "client" || prior?.relaunched_by === "agence" ? prior.relaunched_by : null,
  });
  if (!saved) throw new McpWriteError("Le suivi par voyageur n’est pas encore en place.");
  if (args.payee === true) {
    await admin
      .from("crm_visa_requests")
      .update({ status: "paye" })
      .eq("booking_id", booking.id)
      .eq("country", country)
      .neq("status", "piece");
  }
  const staffId = currentMcpAccess().staff?.id || null;
  await recordAgencyJournal({
    staffId,
    action: "update",
    entityType: "dossier",
    entityId: booking.id,
    summary: `${formalityName(country)} : ${given(traveler as CrmBookingTraveler)} — ${status}.`.slice(0, 240),
    path: "/api/mcp",
  });
  return { ...preview, apercu: false, ecrit: true, message: "Statut enregistré. Aucun WhatsApp. Aucun nouveau paiement." };
}

export async function deposerAutorisationVisa(args: Record<string, unknown>) {
  const country = corridorOf(args.pays);
  const travelerId = text(args.voyageur_id);
  const documentId = text(args.document_id);
  if (!UUID.test(travelerId) || !UUID.test(documentId)) throw new McpWriteError("Indiquez le voyageur et la pièce.");
  const admin = createServiceClient();
  const booking = await loadDossier(admin, args);
  const { data: traveler } = await admin.from("crm_booking_travelers").select("*").eq("id", travelerId).eq("booking_id", booking.id).maybeSingle();
  if (!traveler) throw new McpWriteError("Ce voyageur n’est pas sur le dossier.");
  const person = traveler as CrmBookingTraveler;
  const { data: travelDoc } = await admin.from("crm_travel_documents").select("*").eq("id", documentId).maybeSingle();
  const doc = travelDoc as CrmTravelDocument | null;
  if (doc && doc.customer_id !== booking.customer_id) throw new McpWriteError("Cette pièce n’est pas au coffre de ce client.");
  let storage = doc?.storage_path || "";
  let expires = doc?.expires_on || null;
  if (!doc) {
    const { data: bookingDoc } = await admin
      .from("crm_booking_documents")
      .select("id, storage_path, visible_to_client")
      .eq("id", documentId)
      .eq("booking_id", booking.id)
      .maybeSingle();
    const piece = bookingDoc as { storage_path?: string; visible_to_client?: boolean } | null;
    if (!piece?.storage_path) throw new McpWriteError("Pièce introuvable sur ce dossier.");
    storage = piece.storage_path;
  }
  const preview = {
    apercu: true,
    ecrit: false,
    reference: booking.reference,
    formalite: formalityName(country),
    prenom: given(person),
    visible_client: false,
    whatsapp: false,
    message: "La pièce reste masquée. Rien n’est écrit.",
  };
  if (args.confirmer !== true) return preview;
  if (doc) {
    const { error } = await admin
      .from("crm_travel_documents")
      .update({
        traveler_id: person.id,
        booking_id: booking.id,
        companion_id: person.companion_id,
        issuing_country: country,
        doc_type: doc.doc_type === "visa" ? "visa" : "eta",
      })
      .eq("id", doc.id);
    if (error) throw new McpWriteError("La pièce n’a pas pu être rattachée.");
    expires = doc.expires_on;
  } else {
    const { error } = await admin.from("crm_travel_documents").insert({
      customer_id: booking.customer_id,
      companion_id: person.companion_id,
      traveler_id: person.id,
      booking_id: booking.id,
      doc_type: "eta",
      issuing_country: country,
      storage_path: storage,
      expires_on: null,
    });
    if (error) throw new McpWriteError("La pièce n’a pas pu être rattachée.");
  }
  const today = todayIsoDate();
  const returnOn = booking.end_date;
  const expired = Boolean(expires && (expires < today || (returnOn && expires < returnOn)));
  await saveVisaTravelerStatus(admin, {
    bookingId: booking.id,
    travelerId: person.id,
    customerId: booking.customer_id,
    country,
    status: expired ? "expire" : "pret",
    sentAt: null,
    decidedAt: new Date().toISOString(),
  });
  return {
    ...preview,
    apercu: false,
    ecrit: true,
    statut: expired ? "expire" : "pret",
    message: "Pièce rattachée, masquée au client tant que le séjour ne la montre pas. Aucun WhatsApp.",
  };
}

/** Relance le remplissage ETA-IL d’un voyageur déjà ajouté. Ne change pas l’étape, ne facture pas, n’envoie pas le formulaire. */
export async function relancerRemplissageVisa(args: Record<string, unknown>) {
  const country = corridorOf(args.pays);
  if (country !== "IL") throw new McpWriteError("Le remplissage automatique concerne l’ETA-IL.");
  const travelerId = text(args.voyageur_id);
  if (!UUID.test(travelerId)) throw new McpWriteError("Indiquez le voyageur.");
  const admin = createServiceClient();
  const booking = await loadDossier(admin, args);
  const { data, error } = await admin
    .from("crm_visa_requests")
    .select("step, accepted_at, traveler_ids")
    .eq("booking_id", booking.id)
    .eq("country", "IL")
    .maybeSingle();
  if (error) throw new McpWriteError("La demande est illisible.");
  const request = data as { step?: string | null; accepted_at?: string | null; traveler_ids?: string[] | null } | null;
  if (!request?.accepted_at) throw new McpWriteError("La demande n’est pas lancée.");
  if (!(request.traveler_ids || []).includes(travelerId)) throw new McpWriteError("Ce voyageur n’est pas sur la demande.");
  const stored = await loadVisaTravelerRows(admin, booking.id);
  const row = stored.find((item) => item.traveler_id === travelerId && item.country === "IL");
  const fill = (row?.fill_state || null) as VisaFillState | null;
  const needs = travelerNeedsPortalFill({
    country: "IL",
    status: row?.status || "en_cours",
    fillState: fill,
    sentAt: row?.sent_at,
    updatedAt: row?.updated_at,
  });
  if (!needs) {
    return {
      deja: true,
      voyageur_id: travelerId,
      etape: request.step || null,
      remplissage: fill || (row?.sent_at ? "envoye" : "pret"),
      message:
        fill === "en_cours"
          ? "Le remplissage de ce voyageur est déjà en cours. Rien n’est relancé."
          : "Le formulaire de ce voyageur est déjà prêt. Rien n’est relancé.",
    };
  }
  if (args.confirmer !== true) {
    return {
      apercu: true,
      voyageur_id: travelerId,
      etape: request.step || null,
      remplissage: fill || "a_lancer",
      message: "Confirmez pour relancer le remplissage de ce voyageur. L’étape ne change pas. Rien n’est envoyé ni payé.",
    };
  }
  if (!row) {
    await saveVisaTravelerStatus(admin, {
      bookingId: booking.id,
      travelerId,
      customerId: booking.customer_id,
      country: "IL",
      status: "en_cours",
      fillState: "a_lancer",
    });
  }
  scheduleEtaIlFill(booking.id, [travelerId]);
  return {
    lance: true,
    voyageur_id: travelerId,
    etape: request.step || null,
    remplissage: "a_lancer",
    message: "Le remplissage est lancé pour ce voyageur. L’étape de la demande ne change pas. Rien n’est envoyé ni payé.",
  };
}

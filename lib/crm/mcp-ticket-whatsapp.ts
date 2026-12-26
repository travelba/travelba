import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "./audit-events";
import { pieceEstRetiree } from "./dossier-piece";
import { freeMessageSignedPath } from "./free-message-link";
import { greetingGivenName } from "./identity";
import { toE164 } from "./phone";
import { boardingPassAlreadySent, isBoardingPassDocument } from "./flight-ticket-send";
import { isTicketDocument } from "./ticket-document-visibility";
import { resolveTrainBilletSid } from "./train-billet-whatsapp";
import { planTicketWhatsappSend, resolveBilletVoyageSid } from "./billet-voyage-whatsapp";
import { flightTicketLabel, railTicketLabel, ticketFallbackPlace, ticketPassengerPhrase, type TicketPerson } from "./ticket-passenger";
import { sendContentTemplate } from "./whatsapp";
import { proactiveWhatsappAllowed } from "./whatsapp-concierge";
import { McpWriteError } from "./mcp-write";
import { createServiceClient } from "@/lib/supabase/admin";
import { twinIdsOf } from "./customer-twins";
import { noteWhatsappBotMessage } from "./whatsapp-bot-webhook";
import { givenNamesAlign, spouseTravelsOnBooking, type ShareCompanion, type ShareSpouse, type ShareTraveler } from "./spouse-share";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SENT = new Set(["sent", "delivered", "read", "queued"]);

export type TicketWhatsappDeps = {
  resolveSid?: () => Promise<string | null>;
  resolveVoyageSid?: () => Promise<string | null>;
  send?: (input: {
    phone: string;
    contentSid: string;
    variables: Record<string, string> | null;
  }) => Promise<{ ok: true; sid: string } | { ok: false; detail?: string; reason?: string }>;
  sign?: (documentId: string, filename: string) => string | null;
};

function text(value: unknown, max = 80) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function bookingOf(admin: SupabaseClient, input: Record<string, unknown>) {
  const id = text(input.dossier_id, 80);
  const reference = text(input.reference, 40);
  if (!id && !reference) throw new McpWriteError("Indiquez le dossier ou la référence.");
  let query = admin.from("crm_bookings").select("id, reference, customer_id, visible_to_client, status, archived_at");
  query = id && UUID.test(id) ? query.eq("id", id) : query.eq("reference", reference || id);
  const { data, error } = await query.maybeSingle();
  if (error || !data) throw new McpWriteError("Dossier introuvable.");
  return data as {
    id: string;
    reference: string | null;
    customer_id: string | null;
    visible_to_client?: boolean | null;
    status?: string | null;
    archived_at?: string | null;
  };
}

/**
 * Envoie les billets du dossier avec le modèle train_billet.
 * Jamais un message libre. Sans confirmer, l’appelant ne doit pas arriver ici.
 */
export async function envoyerBilletWhatsapp(
  input: Record<string, unknown>,
  admin?: SupabaseClient,
  deps: TicketWhatsappDeps = {}
) {
  const db = admin || createServiceClient();
  const booking = await bookingOf(db, input);
  if (booking.archived_at || booking.status === "cancelled") throw new McpWriteError("Dossier annulé ou archivé.");
  const voyageSid = await (deps.resolveVoyageSid ?? resolveBilletVoyageSid)();
  const sid = voyageSid || (await (deps.resolveSid ?? resolveTrainBilletSid)());
  const { resolveLot2Sid } = await import("./lot2-whatsapp");
  const flightH24 = await resolveLot2Sid("vol_depart_h24");
  const trainH24 = await resolveLot2Sid("train_depart_h24");
  if (!sid && !flightH24 && !trainH24) throw new McpWriteError("Aucun modèle WhatsApp de billet n’est disponible. Rien n’est envoyé.");

  const [{ data: customer }, { data: items }, { data: documents }, { data: travelers }] = await Promise.all([
    db
      .from("crm_customers")
      .select("id, first_name, last_name, phone, whatsapp_opt_in_at, whatsapp_opt_out_at")
      .eq("id", booking.customer_id || "")
      .maybeSingle(),
    db
      .from("crm_booking_items")
      .select("id, kind, title, start_at, end_at, details, lifecycle, visible_to_client")
      .eq("booking_id", booking.id)
      .in("kind", ["rail", "flight"]),
    db
      .from("crm_booking_documents")
      .select("id, booking_item_id, kind, file_name, mime_type, extracted, storage_path")
      .eq("booking_id", booking.id),
    db
      .from("crm_booking_travelers")
      .select("id, companion_id, is_account_holder, first_name, last_name, usage_name, birth_date, whatsapp_travel_updates")
      .eq("booking_id", booking.id),
  ]);

  const holder = customer as {
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    whatsapp_opt_in_at?: string | null;
    whatsapp_opt_out_at?: string | null;
  } | null;
  if (!holder) throw new McpWriteError("Client introuvable.");

  const wantedTraveler = text(input.voyageur_id, 80);
  const wantedDoc = text(input.document_id, 80);
  const itemRows = ((items || []) as {
    id: string;
    kind?: string | null;
    title?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    details?: Record<string, unknown> | null;
    lifecycle?: string | null;
  }[]).filter((row) => row.lifecycle !== "cancelled" && row.lifecycle !== "superseded");
  const itemById = new Map(itemRows.map((row) => [row.id, row]));

  const docs = ((documents || []) as {
    id: string;
    booking_item_id?: string | null;
    kind?: string | null;
    file_name?: string | null;
    mime_type?: string | null;
    extracted?: unknown;
    storage_path?: string | null;
  }[]).filter((doc) => {
    if (pieceEstRetiree(doc.extracted)) return false;
    if (wantedDoc && doc.id !== wantedDoc) return false;
    const item = doc.booking_item_id ? itemById.get(doc.booking_item_id) : null;
    if (isBoardingPassDocument({ kind: doc.kind, fileName: doc.file_name })) return false;
    return isTicketDocument({ kind: doc.kind, fileName: doc.file_name, itemKind: item?.kind });
  });
  if (!docs.length) throw new McpWriteError("Aucun billet PDF à envoyer sur ce dossier.");

  const companionIds = ((travelers || []) as { companion_id?: string | null }[])
    .map((row) => row.companion_id)
    .filter((id): id is string => Boolean(id));
  const companions = companionIds.length
    ? (
        await db
          .from("crm_travel_companions")
          .select("id, customer_id, relationship, phone, first_name, last_name, usage_name, birth_date, whatsapp_opt_out_at")
          .in("id", companionIds)
      ).data || []
    : [];
  const companionRows = companions as {
    id: string;
    customer_id?: string | null;
    relationship?: string | null;
    phone?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    usage_name?: string | null;
    birth_date?: string | null;
    whatsapp_opt_out_at?: string | null;
  }[];
  const companionById = new Map(companionRows.map((row) => [row.id, row]));
  const shareCompanions: ShareCompanion[] = companionRows.map((row) => ({
    id: row.id,
    customerId: row.customer_id || "",
    relationship: row.relationship,
    first_name: row.first_name || null,
    last_name: row.last_name || null,
    usage_name: row.usage_name,
    birth_date: row.birth_date,
  }));
  const twinIds = booking.customer_id ? await twinIdsOf(db, booking.customer_id) : [];
  const twins = twinIds.length
    ? (
        await db
          .from("crm_customers")
          .select("id, first_name, last_name, usage_name, birth_date, phone, whatsapp_opt_in_at, whatsapp_opt_out_at")
          .in("id", twinIds)
      ).data || []
    : [];
  const twinRows = twins as {
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    usage_name?: string | null;
    birth_date?: string | null;
    phone?: string | null;
    whatsapp_opt_in_at?: string | null;
    whatsapp_opt_out_at?: string | null;
  }[];

  type Recipient = { travelerId: string | null; phone: string; firstName: string };
  const recipients: Recipient[] = [];
  const seen = new Set<string>();
  const travelerRows = (travelers || []) as {
    id: string;
    companion_id?: string | null;
    is_account_holder?: boolean | null;
    first_name?: string | null;
    last_name?: string | null;
    usage_name?: string | null;
    birth_date?: string | null;
    whatsapp_travel_updates?: boolean | null;
  }[];
  const shareTravelers: ShareTraveler[] = travelerRows.map((row) => ({
    isAccountHolder: row.is_account_holder === true,
    companionId: row.companion_id,
    firstName: row.first_name,
    lastName: row.last_name,
    usageName: row.usage_name,
    birthDate: row.birth_date,
  }));
  if (wantedTraveler && !travelerRows.some((row) => row.id === wantedTraveler)) {
    throw new McpWriteError("Ce voyageur n’est pas sur ce dossier.");
  }

  const includeHolder = !wantedTraveler || travelerRows.some((row) => row.id === wantedTraveler && row.is_account_holder);
  const holderPhone = holder.phone ? toE164(holder.phone, "FR") : null;
  if (includeHolder && holderPhone && proactiveWhatsappAllowed(holder)) {
    recipients.push({ travelerId: travelerRows.find((row) => row.is_account_holder)?.id || null, phone: holderPhone, firstName: holder.first_name || "" });
    seen.add(holderPhone);
  }
  for (const traveler of travelerRows) {
    if (wantedTraveler && traveler.id !== wantedTraveler) continue;
    if (traveler.is_account_holder || traveler.whatsapp_travel_updates === false) continue;
    const companion = traveler.companion_id ? companionById.get(traveler.companion_id) : undefined;
    if (companion?.whatsapp_opt_out_at) continue;
    let phone = companion?.phone ? toE164(companion.phone, "FR") : null;
    let firstName = companion?.first_name || traveler.first_name || "";
    if (!phone) {
      const twin = twinRows.find((row) => {
        const spouse: ShareSpouse = {
          id: row.id,
          first_name: row.first_name || null,
          last_name: row.last_name || null,
          usage_name: row.usage_name,
          birth_date: row.birth_date,
        };
        if (
          !spouseTravelsOnBooking({
            spouse,
            travelers: shareTravelers,
            companions: shareCompanions,
          })
        ) {
          return false;
        }
        const partyFirst = companion?.first_name || traveler.first_name;
        return givenNamesAlign(spouse.first_name, partyFirst);
      });
      if (twin && proactiveWhatsappAllowed(twin)) {
        phone = twin.phone ? toE164(twin.phone, "FR") : null;
        firstName = twin.first_name || firstName;
      }
    }
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    recipients.push({
      travelerId: traveler.id,
      phone,
      firstName,
    });
  }
  if (!recipients.length) throw new McpWriteError("Aucun voyageur joignable par WhatsApp.");
  const knownPeople: TicketPerson[] = [
    { firstName: holder.first_name || "", lastName: holder.last_name || "" },
    ...travelerRows.map((traveler) => {
      const companion = traveler.companion_id ? companionById.get(traveler.companion_id) : undefined;
      return {
        firstName: companion?.first_name || traveler.first_name || "",
        lastName: companion?.last_name || traveler.last_name || "",
      };
    }),
  ];

  const priorBoarding = (
    await db
      .from("crm_whatsapp_messages")
      .select("status, template_key, body, payload")
      .eq("booking_id", booking.id)
      .in("template_key", ["carte_embarquement", "cartes_embarquement"])
  ).data || [];
  const send = deps.send ?? sendContentTemplate;
  const sign = deps.sign ?? ((documentId, filename) => freeMessageSignedPath(documentId, filename));
  const envois: { document_id: string; voyageur: string; statut: string; sid?: string; raison?: string }[] = [];

  for (const recipient of recipients) {
    for (const doc of docs) {
      const item = doc.booking_item_id ? itemById.get(doc.booking_item_id) : itemRows[0];
      const details = item?.details || {};
      const flight = item?.kind === "flight";
      const rawLabel =
        (typeof details.train_number === "string" && details.train_number) ||
        (typeof details.flight_number === "string" && details.flight_number) ||
        item?.title ||
        "billet";
      if (
        flight &&
        item &&
        boardingPassAlreadySent({
          itemId: item.id,
          flight: String(rawLabel),
          documents: ((documents || []) as { id: string; booking_item_id?: string | null; kind?: string | null; file_name?: string | null }[]).map(
            (row) => ({ id: row.id, itemId: row.booking_item_id, kind: row.kind, fileName: row.file_name })
          ),
          messages: priorBoarding as {
            status?: string | null;
            template_key?: string | null;
            body?: string | null;
            payload?: { document_id?: string; booking_item_id?: string } | null;
          }[],
        })
      ) {
        envois.push({ document_id: doc.id, voyageur: recipient.firstName || "voyageur", statut: "deja_couvert" });
        continue;
      }
      const passenger = ticketPassengerPhrase({
        fileName: doc.file_name,
        extracted: doc.extracted,
        cardPassengers: details.passengers,
        travelers: knownPeople,
      });
      const label = flight
        ? flightTicketLabel({
            flight: String(rawLabel),
            airline: typeof details.airline === "string" ? details.airline : "",
            title: item?.title,
          })
        : railTicketLabel(String(rawLabel));
      const route = item?.title || "trajet";
      const when = item?.start_at ? String(item.start_at).slice(0, 16).replace("T", " ") : "départ";
      const place = ticketFallbackPlace({
        passenger,
        seat: typeof details.seat === "string" ? details.seat : "",
        pnr: typeof details.pnr === "string" ? details.pnr : "",
        place: typeof details.voiture === "string" ? `voiture ${details.voiture}` : "",
      });
      const filename = (doc.file_name || "billet.pdf").toLowerCase().endsWith(".pdf") ? doc.file_name || "billet.pdf" : "billet.pdf";
      const mediaPath = sign(doc.id, filename);
      const { lot2Preview, trainDepartH24Variables, volDepartH24Variables } = await import("./lot2-whatsapp");
      const ends = String(route).split(/\s*(?:→|->)\s*/);
      const planned = mediaPath
        ? flight && flightH24
          ? (() => {
              const variables = volDepartH24Variables({
                firstName: recipient.firstName,
                flight: String(rawLabel),
                departClock: when,
                departPlace: ends[0] || String(route),
                arrivePlace: ends[1] || "",
                arriveClock: item?.end_at ? String(item.end_at).slice(11, 16).replace(":", "h") : "",
                reference: typeof details.pnr === "string" ? details.pnr : "",
                mediaPath,
              });
              return variables
                ? { templateKey: "vol_depart_h24", contentSid: flightH24, variables, preview: lot2Preview("vol_depart_h24", variables) || "" }
                : null;
            })()
          : !flight && trainH24
            ? (() => {
                const variables = trainDepartH24Variables({
                  firstName: recipient.firstName,
                  train: String(rawLabel),
                  departClock: when,
                  departStation: ends[0] || String(route),
                  arriveStation: ends[1] || "",
                  arriveClock: item?.end_at ? String(item.end_at).slice(11, 16).replace(":", "h") : "",
                  reference: typeof details.pnr === "string" ? details.pnr : "",
                  mediaPath,
                });
                return variables
                  ? { templateKey: "train_depart_h24", contentSid: trainH24, variables, preview: lot2Preview("train_depart_h24", variables) || "" }
                  : null;
              })()
            : flight
              ? null
              : await planTicketWhatsappSend({
                  firstName: greetingGivenName(recipient.firstName) || recipient.firstName,
                  passenger,
                  label: String(label),
                  route: String(route),
                  when,
                  fallbackPlace: place,
                  mediaPath,
                  resolveVoyageSid: async () => null,
                  resolveTrainSid: async () => sid,
                })
        : null;
      if (!planned) {
        envois.push({
          document_id: doc.id,
          voyageur: recipient.firstName || "voyageur",
          statut: "echec",
          raison: "lien du billet impossible",
        });
        continue;
      }
      const key = `mcp-train-billet:${booking.id}:${doc.id}:${recipient.phone.replace(/\D/g, "").slice(-12)}`.slice(0, 180);
      const prior = await db.from("crm_whatsapp_messages").select("id, status").eq("dedupe_key", key).maybeSingle();
      const priorStatus = (prior.data as { status?: string } | null)?.status || "";
      if (SENT.has(priorStatus) && input.forcer !== true) {
        envois.push({ document_id: doc.id, voyageur: recipient.firstName || "voyageur", statut: "deja_envoye" });
        continue;
      }
      const sent = await send({ phone: recipient.phone, contentSid: planned.contentSid, variables: planned.variables });
      const journal = await db.from("crm_whatsapp_messages").insert({
        customer_id: holder.id,
        booking_id: booking.id,
        direction: "outbound",
        template_key: planned.templateKey,
        body: planned.preview,
        twilio_sid: sent.ok ? sent.sid : null,
        status: sent.ok ? "sent" : "failed",
        phone: recipient.phone,
        error: sent.ok ? null : (sent.detail || sent.reason || "echec").slice(0, 160),
        dedupe_key: key,
        media_path: doc.storage_path || null,
        payload: { document_id: doc.id, passenger: passenger || null },
      }).select("id").maybeSingle();
      if (sent.ok) noteWhatsappBotMessage((journal.data as { id?: string } | null)?.id);
      if (!sent.ok) {
        envois.push({
          document_id: doc.id,
          voyageur: recipient.firstName || "voyageur",
          statut: "echec",
          raison: sent.detail || sent.reason || "envoi refusé",
        });
        continue;
      }
      envois.push({
        document_id: doc.id,
        voyageur: recipient.firstName || "voyageur",
        statut: "envoye",
        sid: sent.sid,
      });
    }
  }

  await db.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "auto",
      action: "whatsapp_train_billet",
      bookingId: booking.id,
      customerId: holder.id,
      summary: `Billets WhatsApp · ${envois.filter((row) => row.statut === "envoye").length} envoyé(s)`,
      detail: { modele: voyageSid ? "billet_voyage" : "train_billet", envois: envois.map((row) => ({ document_id: row.document_id, statut: row.statut })) },
      source: "mcp",
    })
  );

  return {
    dossier_id: booking.id,
    reference: booking.reference,
    modele: voyageSid ? "billet_voyage" : "train_billet",
    envoye: envois.some((row) => row.statut === "envoye"),
    envois,
  };
}

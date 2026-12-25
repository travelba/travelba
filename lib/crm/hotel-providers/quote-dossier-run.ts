import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { addStaffBookingCard } from "@/lib/crm/booking-item-write";
import { isUuid } from "@/lib/crm/ids";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { hotelQuoteAttachPreview, hotelQuoteProposalCard, parseHotelQuoteAttach, type HotelQuoteAttachInput } from "./quote-dossier";

type BookingRow = {
  id: string;
  reference: string;
  title: string | null;
  status: string | null;
  archived_at: string | null;
};

async function loadDossier(supabase: SupabaseClient, dossierId: string, reference?: string) {
  let query = supabase.from("crm_bookings").select("id, reference, title, status, archived_at");
  if (dossierId && isUuid(dossierId)) query = query.eq("id", dossierId);
  else if (reference) query = query.eq("reference", reference);
  else throw new McpWriteError("Indiquez le dossier.");
  const { data, error } = await query.limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as BookingRow[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  const booking = rows[0];
  if (booking.archived_at) throw new McpWriteError("Ce dossier est archivé.");
  if (booking.status === "cancelled") throw new McpWriteError("Ce dossier est annulé.");
  return booking;
}

export async function previewHotelQuoteAttach(
  supabase: SupabaseClient,
  input: HotelQuoteAttachInput | Record<string, unknown>
) {
  const parsed = "options" in input && Array.isArray((input as HotelQuoteAttachInput).options) && "dossierId" in input
    ? { ok: true as const, input: input as HotelQuoteAttachInput }
    : parseHotelQuoteAttach(input);
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  const booking = await loadDossier(supabase, parsed.input.dossierId);
  return {
    apercu: true,
    ecrit: false,
    reservation: false,
    paiement: false,
    dossier_id: booking.id,
    cartes: parsed.input.options.map((option) => hotelQuoteAttachPreview(option, booking)),
  };
}

export async function attachHotelQuotesToDossier(
  supabase: SupabaseClient,
  input: HotelQuoteAttachInput | Record<string, unknown>
) {
  const parsed = "options" in input && Array.isArray((input as HotelQuoteAttachInput).options) && "dossierId" in input
    ? { ok: true as const, input: input as HotelQuoteAttachInput }
    : parseHotelQuoteAttach(input);
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  const booking = await loadDossier(supabase, parsed.input.dossierId);
  const cartes = [];
  for (const option of parsed.input.options) {
    const saved = await addStaffBookingCard(supabase, booking.id, hotelQuoteProposalCard(option) as Record<string, unknown>);
    if ("error" in saved) throw new McpWriteError(saved.error);
    cartes.push({
      carte_id: saved.item.id,
      hotel: option.hotel.name,
      visible_to_client: false,
    });
  }
  return {
    apercu: false,
    ecrit: true,
    reservation: false,
    paiement: false,
    dossier_id: booking.id,
    reference: booking.reference,
    cartes,
    ledger_warning: null as string | null,
  };
}

export async function attachHotelQuotesFromMcp(
  supabase: SupabaseClient,
  args: Record<string, unknown>
) {
  const dossierId = typeof args.dossier_id === "string" ? args.dossier_id.trim() : "";
  const reference = typeof args.reference === "string" ? args.reference.trim() : "";
  const booking = await loadDossier(supabase, dossierId, reference);
  const parsed = parseHotelQuoteAttach({ ...args, dossier_id: booking.id });
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  if (args.confirmer !== true) return previewHotelQuoteAttach(supabase, parsed.input);
  return attachHotelQuotesToDossier(supabase, parsed.input);
}

import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpWriteError } from "@/lib/crm/mcp-write";
import {
  createVoyageShare,
  revokeVoyageShare,
  voyageShareCreatedSummary,
  voyageShareRevokedSummary,
} from "@/lib/crm/voyage-share";
import { siteConfig } from "@/lib/site";
import { createServiceClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(args: Record<string, unknown>, key: string) {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

async function findBooking(admin: SupabaseClient, args: Record<string, unknown>) {
  const id = text(args, "dossier_id");
  const reference = text(args, "reference");
  if (!id && !reference) throw new McpWriteError("Indiquez le dossier.");
  let query = admin.from("crm_bookings").select("id, reference");
  query = id && UUID.test(id) ? query.eq("id", id) : query.eq("reference", reference || id);
  const { data, error } = await query.limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as { id: string; reference: string }[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  return rows[0];
}

async function journal(input: { action: "create" | "update"; bookingId: string; summary: string }) {
  const staff = currentMcpAccess().staff;
  await recordAgencyJournal({
    staffId: staff?.id ?? null,
    action: input.action,
    entityType: "dossier",
    entityId: input.bookingId,
    summary: input.summary,
    path: "/api/mcp",
  });
}

/**
 * Crée, régénère ou désactive le lien public du voyage.
 * La réponse peut porter l’URL une fois. Le journal ne contient pas le jeton.
 */
export async function partagerVoyage(args: Record<string, unknown>) {
  const action = text(args, "action");
  if (action !== "creer" && action !== "regenerer" && action !== "desactiver") {
    throw new McpWriteError("Indiquez creer, regenerer ou desactiver.");
  }
  const admin = createServiceClient();
  const booking = await findBooking(admin, args);
  if (action === "desactiver") {
    const revoked = await revokeVoyageShare(admin, { bookingId: booking.id });
    if (!revoked.ok) throw new McpWriteError(revoked.error);
    if (!revoked.deja) {
      await journal({
        action: "update",
        bookingId: booking.id,
        summary: voyageShareRevokedSummary(revoked.reference),
      });
    }
    return { actif: false, deja: revoked.deja, reference: revoked.reference, dossier_id: booking.id };
  }
  const created = await createVoyageShare(admin, {
    bookingId: booking.id,
    staffId: currentMcpAccess().staff?.id ?? null,
    origin: siteConfig.url,
    replace: action === "regenerer",
  });
  if (!created.ok) throw new McpWriteError(created.error);
  await journal({
    action: "create",
    bookingId: booking.id,
    summary: voyageShareCreatedSummary(created.reference, created.remplace),
  });
  return {
    url: created.url,
    partage_id: created.partage_id,
    reference: created.reference,
    dossier_id: booking.id,
    remplace: created.remplace,
    actif: true,
  };
}

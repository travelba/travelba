import { isStaffRoleValue, roleAllows } from "@/lib/crm/agency-access";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import {
  createInternalShare,
  internalShareDays,
  revokeInternalShare,
  shareCreatedSummary,
  shareRevokedSummary,
} from "@/lib/crm/internal-share";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { siteConfig } from "@/lib/site";
import { createServiceClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type BookingHit = { id: string; reference: string; visible_to_client?: boolean | null };

function text(args: Record<string, unknown>, key: string) {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

function mayIncludeCosts() {
  const staff = currentMcpAccess().staff;
  if (!staff) return true;
  if (staff.allows && typeof staff.allows.view_margins === "boolean") return staff.allows.view_margins;
  if (!isStaffRoleValue(staff.role)) return false;
  return roleAllows(staff.role, "view_margins", null);
}

async function findBooking(admin: SupabaseClient, args: Record<string, unknown>) {
  const id = text(args, "dossier_id");
  const reference = text(args, "reference");
  if (!id && !reference) throw new McpWriteError("Indiquez le dossier.");
  let query = admin.from("crm_bookings").select("id, reference, visible_to_client");
  query = id && UUID.test(id) ? query.eq("id", id) : query.eq("reference", reference || id);
  const { data, error } = await query.limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as BookingHit[];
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

/** Lien interne. Aucun message. La visibilité du dossier ne change pas. */
export async function partagerDossierInterne(args: Record<string, unknown>) {
  const days = internalShareDays(args.duree_jours);
  if (days == null) throw new McpWriteError("La durée est entre 1 et 30 jours.");
  const includeCosts = args.avec_couts === true;
  if (includeCosts && !mayIncludeCosts()) {
    throw new McpWriteError("Les coûts et marges ne sont pas ouverts pour votre rôle.");
  }
  const admin = createServiceClient();
  const booking = await findBooking(admin, args);
  const before = booking.visible_to_client === true;
  const created = await createInternalShare(admin, {
    bookingId: booking.id,
    includeCosts,
    days,
    staffId: currentMcpAccess().staff?.id ?? null,
    origin: siteConfig.url,
  });
  if (!created.ok) throw new McpWriteError(created.error);
  if (created.visible_to_client !== before) throw new McpWriteError("Partage impossible.");
  await journal({
    action: "create",
    bookingId: booking.id,
    summary: shareCreatedSummary({ reference: created.reference, days: created.duree_jours, includeCosts: created.avec_couts }),
  });
  return {
    url: created.url,
    expire_le: created.expire_le,
    partage_id: created.partage_id,
    avec_couts: created.avec_couts,
    duree_jours: created.duree_jours,
    reference: created.reference,
  };
}

/** Révoque un lien, ou tous les liens encore ouverts du dossier. */
export async function revoquerPartageInterne(args: Record<string, unknown>) {
  const shareId = text(args, "partage_id");
  const admin = createServiceClient();
  let bookingId = "";
  if (!shareId) {
    bookingId = (await findBooking(admin, args)).id;
  } else if (text(args, "dossier_id") || text(args, "reference")) {
    bookingId = (await findBooking(admin, args)).id;
  }
  const revoked = await revokeInternalShare(admin, {
    shareId: shareId || undefined,
    bookingId: bookingId || undefined,
  });
  if (!revoked.ok) throw new McpWriteError(revoked.error);
  if (!revoked.deja) {
    await journal({
      action: "update",
      bookingId: revoked.booking_id,
      summary: shareRevokedSummary(revoked.reference),
    });
  }
  return {
    revoque: revoked.revoque,
    deja: revoked.deja,
    reference: revoked.reference,
    dossier_id: revoked.booking_id,
  };
}

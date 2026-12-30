/**
 * Attribuer un dossier : le même geste que « En charge » sur la fiche.
 * Null = à prendre. Aucun message au client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { responsableChangeAllowed, responsableChangeSummary, roleAllows } from "@/lib/crm/agency-access";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { loadAssignableColleagues, loadStaffNames } from "@/lib/crm/dossier-responsables";
import { isUuid } from "@/lib/crm/ids";
import { mcpActingStaff } from "@/lib/crm/mcp-auth";
import { holdUnlessConfirmed } from "@/lib/crm/mcp-preview";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { foldName } from "@/lib/crm/person-match";
import type { StaffRole } from "@/lib/crm/staff-team";
import { createServiceClient } from "@/lib/supabase/admin";
import { MCP_BOOKING_COLUMNS } from "@/lib/crm/mcp-columns";
import type { CrmBooking } from "@/lib/crm/types";

type Admin = SupabaseClient;

type StaffHit = { id: string; name: string; email: string };

function client(admin?: Admin) {
  return admin ?? createServiceClient();
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function flag(value: unknown, label: string) {
  if (value == null || value === "") return false;
  if (value === true) return true;
  if (value === false) return false;
  throw new McpWriteError(`${label} : vrai ou faux.`);
}

async function loadBooking(db: Admin, input: Record<string, unknown>) {
  const id = text(input.dossier_id) || text(input.id);
  const reference = text(input.reference);
  if (!id && !reference) throw new McpWriteError("Indiquez l’identifiant ou la référence du dossier.");
  if (id && !isUuid(id)) throw new McpWriteError("Dossier invalide.");
  let query = db.from("crm_bookings").select(MCP_BOOKING_COLUMNS);
  query = id ? query.eq("id", id) : query.eq("reference", reference);
  const { data, error } = await query.limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as CrmBooking[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  return rows[0];
}

function candidateLine(row: StaffHit) {
  return `${row.name} (${row.email || "sans e-mail"}, ${row.id})`;
}

/** staff_id, e-mail ou nom. Plusieurs hits : erreur qui liste les candidats. */
export function resolveAssignableMember(query: string, colleagues: StaffHit[]): StaffHit {
  const raw = query.trim();
  if (!raw) throw new McpWriteError("Indiquez le membre : identifiant, e-mail ou nom.");
  if (isUuid(raw)) {
    const hit = colleagues.find((row) => row.id === raw);
    if (!hit) throw new McpWriteError("Ce collègue ne peut pas être en charge.");
    return hit;
  }
  const folded = foldName(raw);
  const email = raw.toLowerCase();
  const hits = colleagues.filter((row) => {
    if (row.email && row.email.toLowerCase() === email) return true;
    const name = foldName(row.name);
    if (name && name === folded) return true;
    const parts = name.split(" ").filter(Boolean);
    const first = parts[0] || "";
    const last = parts[parts.length - 1] || "";
    if (folded && (first === folded || last === folded)) return true;
    const tokens = folded.split(" ").filter(Boolean);
    return tokens.length > 0 && tokens.every((token) => parts.includes(token));
  });
  if (!hits.length) throw new McpWriteError("Aucun membre ne correspond.");
  if (hits.length > 1) {
    throw new McpWriteError(`Plusieurs membres correspondent : ${hits.map(candidateLine).join(" ; ")}.`);
  }
  return hits[0];
}

async function loadAssignableStaff(db: Admin): Promise<StaffHit[]> {
  const colleagues = await loadAssignableColleagues(db);
  const ids = colleagues.map((row) => row.id);
  const emails = new Map<string, string>();
  if (ids.length) {
    const { data } = await db.from("crm_staff").select("id, email").in("id", ids);
    for (const row of (data || []) as { id: string; email?: string | null }[]) {
      emails.set(row.id, (row.email || "").trim());
    }
  }
  return colleagues.map((row) => ({ id: row.id, name: row.name, email: emails.get(row.id) || "" }));
}

function actorRights() {
  const staff = mcpActingStaff();
  if (!staff) return { actorId: "", canReassign: true, canEdit: true, selfTake: false };
  const role = staff.role as StaffRole;
  const canReassign =
    staff.allows && typeof staff.allows.reassign_dossier === "boolean"
      ? staff.allows.reassign_dossier
      : roleAllows(role, "reassign_dossier");
  const canEdit =
    staff.allows && typeof staff.allows.edit_dossiers === "boolean"
      ? staff.allows.edit_dossiers
      : roleAllows(role, "edit_dossiers");
  return { actorId: staff.id, canReassign, canEdit, selfTake: false };
}

export async function attribuerDossier(input: Record<string, unknown>, admin?: Admin) {
  const liberer = flag(input.liberer, "Libérer");
  const membre = text(input.membre);
  if (liberer && membre) throw new McpWriteError("Libérer remet le dossier à prendre : n’indiquez pas de membre.");
  if (!liberer && !membre) throw new McpWriteError("Indiquez le membre, ou liberer true pour remettre à prendre.");

  const db = client(admin);
  const booking = await loadBooking(db, input);
  const previousId = (booking as CrmBooking & { owner_staff_id?: string | null }).owner_staff_id ?? null;
  const colleagues = await loadAssignableStaff(db);
  const next = liberer ? null : resolveAssignableMember(membre, colleagues);
  const nextOwnerId = next?.id ?? null;

  const rights = actorRights();
  const selfTake = Boolean(rights.actorId && nextOwnerId === rights.actorId && previousId !== nextOwnerId);
  const allowed = responsableChangeAllowed({
    actorId: rights.actorId || nextOwnerId || "",
    canReassign: rights.canReassign,
    canEdit: rights.canEdit,
    nextOwnerId,
  });
  if (!allowed.ok) throw new McpWriteError(allowed.message);

  const names = await loadStaffNames(db, [previousId, nextOwnerId]);
  const previousName = previousId ? names.get(previousId) || "Collègue" : null;
  const nextName = nextOwnerId ? next?.name || names.get(nextOwnerId) || "Collègue" : null;
  const apercu = {
    dossier_id: booking.id,
    reference: booking.reference,
    avant: previousName,
    apres: nextName,
    en_charge: nextName,
    libere: nextOwnerId == null,
    notifie: false,
  };
  const held = holdUnlessConfirmed(input, apercu);
  if (held) return { ...held, ...apercu };

  const { error } = await db.from("crm_bookings").update({ owner_staff_id: nextOwnerId }).eq("id", booking.id);
  if (error) throw new McpWriteError("Le responsable n’a pas pu être enregistré.");

  await recordAgencyJournal({
    staffId: mcpActingStaff()?.id ?? null,
    action: "update",
    entityType: "dossier",
    entityId: booking.id,
    summary: responsableChangeSummary({ previousName, nextName, selfTake }),
    diff: { en_charge: { avant: previousName || "À prendre", apres: nextName || "À prendre" } },
    path: "/api/mcp",
  });

  return {
    ...apercu,
    ecrit: true,
    apercu: false,
    envoye: false,
  };
}

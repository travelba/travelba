import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { formalityName } from "@/lib/crm/visa-flow";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = /^[0-9a-f]{8,32}$/i;

const COLUMNS = "id, booking_id, country, status, step, traveler_ids, accepted_at, answers";

export type FormalityReadyRow = {
  id: string;
  booking_id: string;
  country: string;
  status: string;
  step: string;
  traveler_ids: string[] | null;
  accepted_at: string | null;
  answers: unknown;
};

export type FormalityReadyPlan =
  | { ok: false; error: string }
  | {
      ok: true;
      write: boolean;
      deja: boolean;
      demande_id: string;
      dossier_id: string;
      pays: VisaCorridor;
      formalite: string;
      etape: "Pièce";
      statut: "piece";
      voyageurs: string[];
      envoie: false;
      message: string;
    };

function corridor(value: string): VisaCorridor | null {
  if (value === "IL" || value === "US" || value === "GB") return value;
  return null;
}

/** Décide le passage en Pièce. Le parcours (réponses, paiement, auteur) n’est pas dans le correctif. */
export function planFormalityReady(input: {
  matches: FormalityReadyRow[];
  partyIds: string[];
  travelerIds: string[] | null;
  confirm: boolean;
}): FormalityReadyPlan {
  if (input.matches.length === 0) return { ok: false, error: "Demande introuvable." };
  if (input.matches.length > 1) return { ok: false, error: "Plusieurs demandes. Précisez l’identifiant." };
  const row = input.matches[0];
  const pays = corridor(row.country);
  if (!pays) return { ok: false, error: "Pays non pris en charge." };
  const party = new Set(input.partyIds);
  const asked = input.travelerIds;
  if (asked && asked.some((id) => !party.has(id))) {
    return { ok: false, error: "Un voyageur n’est pas sur ce dossier." };
  }
  const voyageurs = asked && asked.length ? asked : row.traveler_ids || [];
  const deja = row.status === "piece" && row.step === "piece" && sameIds(row.traveler_ids || [], voyageurs);
  const formalite = formalityName(pays);
  return {
    ok: true,
    write: input.confirm && !deja,
    deja,
    demande_id: row.id,
    dossier_id: row.booking_id,
    pays,
    formalite,
    etape: "Pièce",
    statut: "piece",
    voyageurs,
    envoie: false,
    message: deja
      ? "La demande est déjà prête. Le parcours n’est pas effacé. Aucun message."
      : "La demande passe à Pièce. Les réponses, le paiement et l’auteur restent. Aucun message.",
  };
}

function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const set = new Set(left);
  return right.every((id) => set.has(id));
}

export type FormalityReadyStore = {
  find(query: string): Promise<FormalityReadyRow[]>;
  party(bookingId: string): Promise<string[]>;
  apply(id: string, travelerIds: string[]): Promise<void>;
};

/** Passe une demande déjà lancée à Pièce. N’efface pas le parcours et n’envoie rien. */
export async function marquerFormalitePrete(args: Record<string, unknown>, store?: FormalityReadyStore) {
  const raw = normalizeDemandeId(typeof args.demande_id === "string" ? args.demande_id : "");
  if (!raw) throw new McpWriteError("Indiquez l’identifiant de la demande.");
  const travelerIds = travelerList(args.voyageurs);
  const db = store || supabaseStore();
  const matches = await db.find(raw);
  const partyIds = matches.length === 1 ? await db.party(matches[0].booking_id) : [];
  const plan = planFormalityReady({ matches, partyIds, travelerIds, confirm: args.confirmer === true });
  if (!plan.ok) throw new McpWriteError(plan.error);
  if (!plan.write) {
    return {
      apercu: args.confirmer !== true,
      ecrit: false,
      deja: plan.deja,
      demande_id: plan.demande_id,
      dossier_id: plan.dossier_id,
      pays: plan.pays,
      formalite: plan.formalite,
      etape: plan.etape,
      statut: plan.statut,
      voyageurs: plan.voyageurs,
      envoie: false,
      message: plan.message,
    };
  }
  await db.apply(plan.demande_id, plan.voyageurs);
  const staffId = currentMcpAccess().staff?.id || null;
  await recordAgencyJournal({
    staffId,
    action: "update",
    entityType: "dossier",
    entityId: plan.dossier_id,
    summary: `${plan.formalite} marquée prête.`,
    path: "/api/mcp",
  });
  return {
    apercu: false,
    ecrit: true,
    deja: false,
    demande_id: plan.demande_id,
    dossier_id: plan.dossier_id,
    pays: plan.pays,
    formalite: plan.formalite,
    etape: plan.etape,
    statut: plan.statut,
    voyageurs: plan.voyageurs,
    envoie: false,
    message: plan.message,
  };
}

function normalizeDemandeId(value: string) {
  const raw = value.trim().toLowerCase();
  const hex = raw.replace(/-/g, "");
  if (/^[0-9a-f]{32}$/.test(hex)) {
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  if (UUID.test(raw) || PREFIX.test(raw)) return raw;
  return "";
}

function travelerList(value: unknown) {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new McpWriteError("Voyageurs illisibles.");
  const ids = value.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean);
  if (ids.some((id) => !UUID.test(id))) throw new McpWriteError("Voyageur invalide.");
  return ids;
}

/** Borne inclusive / exclusive d’un préfixe hexadécimal d’identifiant. */
export function formaliteIdRange(prefix: string) {
  const hex = prefix.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{8,31}$/.test(hex)) return null;
  let next = (BigInt(`0x${hex}`) + BigInt(1)).toString(16);
  if (next.length > hex.length) return null;
  next = next.padStart(hex.length, "0");
  const form = (body: string) => {
    const full = body.padEnd(32, "0");
    return `${full.slice(0, 8)}-${full.slice(8, 12)}-${full.slice(12, 16)}-${full.slice(16, 20)}-${full.slice(20, 32)}`;
  };
  return { low: form(hex), high: form(next) };
}

function supabaseStore(): FormalityReadyStore {
  const admin = createServiceClient();
  return {
    async find(query) {
      let request = admin.from("crm_visa_requests").select(COLUMNS).limit(5);
      if (UUID.test(query)) request = request.eq("id", query);
      else {
        const range = formaliteIdRange(query);
        if (!range) throw new McpWriteError("Indiquez l’identifiant de la demande.");
        request = request.gte("id", range.low).lt("id", range.high);
      }
      const { data, error } = await request;
      if (error) throw new McpWriteError("Demande illisible. Précisez l’identifiant complet.");
      return (data || []) as FormalityReadyRow[];
    },
    async party(bookingId) {
      const { data, error } = await admin.from("crm_booking_travelers").select("id").eq("booking_id", bookingId);
      if (error) throw new McpWriteError("Voyageurs illisibles.");
      return ((data || []) as { id: string }[]).map((row) => row.id);
    },
    async apply(id, travelerIds) {
      const { error } = await admin
        .from("crm_visa_requests")
        .update({ step: "piece", status: "piece", traveler_ids: travelerIds })
        .eq("id", id);
      if (error) throw new McpWriteError("La demande n’a pas pu être marquée prête.");
    },
  };
}

/** Écrit Pièce sur les demandes dont chaque voyageur couvert a déjà son fichier. Aucun message. */
export async function fileReadyFormalities(
  supabase: SupabaseClient,
  bookingId: string,
  ids: string[]
) {
  if (!ids.length) return;
  const { error } = await supabase
    .from("crm_visa_requests")
    .update({ step: "piece", status: "piece" })
    .in("id", ids)
    .neq("status", "refuse");
  if (error) throw new Error(error.message);
}

import type { SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { isIsoDate } from "@/lib/crm/admin-schemas";
import { toAuditRow } from "@/lib/crm/audit-events";
import { resolveCountryCode, resolveNationality } from "@/lib/crm/countries";
import { canonicalRelationship, emptyToNull } from "@/lib/crm/identity";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { foldName } from "@/lib/crm/person-match";
import { passportNumberKey } from "@/lib/crm/passport-extract";
import { loyaltyPatchFromBody } from "@/lib/crm/loyalty";
import { storedCompanionPhone } from "@/lib/crm/trip-share";
import { travelKindPatchFromBody } from "@/lib/crm/travel-kind";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { insertTravelDocument } from "@/lib/crm/travel-document-write";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIEN_INCONNU = "Lien inconnu (conjoint, enfant, parent, famille, ami, autre).";

/** Champs d’identité du formulaire Ajouter un accompagnateur. */
export function companionPatch(body: Record<string, unknown>) {
  const sex = emptyToNull(body.sex);
  return {
    first_name: String(body.first_name || "").trim(),
    last_name: String(body.last_name || "").trim(),
    usage_name: emptyToNull(body.usage_name),
    birth_date: emptyToNull(body.birth_date),
    sex: sex === "M" || sex === "F" || sex === "X" ? sex : null,
    nationality: resolveNationality(String(body.nationality || "")),
    relationship: emptyToNull(body.relationship),
  };
}

/** Même assemblage que l’admin : identité, puis téléphone s’il est dans le corps. */
export function companionFields(body: Record<string, unknown>) {
  const patch = companionPatch(body);
  if (!Object.prototype.hasOwnProperty.call(body, "phone")) return patch;
  const stored = storedCompanionPhone(body.phone);
  if (!stored.ok) return null;
  return { ...patch, phone: stored.phone };
}

type CompanionRow = {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  birth_date?: string | null;
};

/**
 * Crée l’accompagnateur comme POST /api/admin/companions.
 * `message` : refus métier. `error` : refus base.
 */
export async function insertCompanion(supabase: SupabaseClient, customerId: string, body: Record<string, unknown>) {
  const patch = companionFields(body);
  if (!patch) return { data: null, error: null, message: "Téléphone invalide" };
  if (!customerId || !patch.first_name || !patch.last_name) {
    return { data: null, error: null, message: "Champs requis" };
  }
  const kind = travelKindPatchFromBody(body);
  if ("error" in kind) return { data: null, error: null, message: kind.error };
  const row: Record<string, unknown> = {
    customer_id: customerId,
    ...patch,
    ...loyaltyPatchFromBody(body),
    ...kind,
  };
  const first = await supabase.from("crm_travel_companions").insert(row).select("*").single();
  if (first.error && missingDbColumn(first.error, "travel_kind") && "travel_kind" in kind) {
    const { travel_kind: _omittedKind, ...withoutKind } = row;
    const retry = await supabase.from("crm_travel_companions").insert(withoutKind).select("*").single();
    return { data: (retry.data as CompanionRow | null) ?? null, error: retry.error, message: null as string | null };
  }
  return { data: (first.data as CompanionRow | null) ?? null, error: first.error, message: null as string | null };
}

/** Mêmes prénoms, même nom, même date de naissance. Les accents ne font pas une autre personne. */
export function sameCompanionIdentity(
  recorded: { first_name?: string | null; last_name?: string | null; birth_date?: string | null },
  query: { first_name: string; last_name: string; birth_date: string }
) {
  const birth = query.birth_date.slice(0, 10);
  const known = String(recorded.birth_date || "").slice(0, 10);
  if (!birth || known !== birth) return false;
  const first = foldName(query.first_name);
  const last = foldName(query.last_name);
  if (!first || !last) return false;
  return foldName(recorded.first_name) === first && foldName(recorded.last_name) === last;
}

function client(admin?: SupabaseClient) {
  if (admin) return admin;
  if (typeof globalThis.WebSocket !== "function") {
    globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
  }
  return createServiceClient();
}

function uuid(value: unknown, label: string) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(id)) throw new McpWriteError(`${label} invalide.`);
  return id;
}

function requiredText(value: unknown, label: string, max: number) {
  if (typeof value !== "string") throw new McpWriteError(`${label} invalide.`);
  const trimmed = value.trim();
  if (!trimmed) throw new McpWriteError(`${label} invalide.`);
  if (trimmed.length > max) throw new McpWriteError(`${label} : ${max} caractères maximum.`);
  return trimmed;
}

function optionalText(value: unknown, label: string, max: number) {
  if (value == null || value === "") return null;
  return requiredText(value, label, max);
}

function day(value: unknown, label: string, required: boolean) {
  if (value == null || value === "") {
    if (required) throw new McpWriteError(`${label} : AAAA-MM-JJ.`);
    return null;
  }
  if (typeof value !== "string" || !isIsoDate(value.trim())) throw new McpWriteError(`${label} : AAAA-MM-JJ.`);
  return value.trim();
}

function sexCode(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new McpWriteError("Sexe invalide (M, F ou X).");
  const key = value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\./g, "");
  if (["m", "h", "homme", "monsieur", "mr"].includes(key)) return "M";
  if (["f", "femme", "madame", "mme"].includes(key)) return "F";
  if (["x", "autre"].includes(key)) return "X";
  throw new McpWriteError("Sexe invalide (M, F ou X).");
}

function passportNumber(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new McpWriteError("Numéro invalide.");
  const compact = passportNumberKey(value);
  if (compact.length < 4 || compact.length > 20) throw new McpWriteError("Numéro invalide.");
  return compact;
}

async function journal(db: SupabaseClient, customerId: string, companionId: string, champs: string[]) {
  const row = toAuditRow({
    actorKind: "auto",
    action: "fiche_accompagnant",
    customerId,
    summary: "Accompagnateur ajouté",
    detail: { champs, compagnon_id: companionId, acteur: currentMcpAccess().actor },
    source: "mcp",
  });
  const first = await db.from("crm_audit_events").insert(row);
  if (!first.error) return;
  const missingSource = first.error.code === "PGRST204" || first.error.code === "42703";
  if (missingSource) {
    const { source: _source, ...rest } = row;
    const second = await db.from("crm_audit_events").insert(rest);
    if (!second.error) return;
  }
  console.error("[mcp] journal", "fiche_accompagnant", first.error.code ?? "?");
}

/**
 * Ajoute un accompagnateur sur la fiche, comme le formulaire admin.
 * Aucun dossier, aucun message, aucune invitation. Le numéro de passeport n’est pas renvoyé.
 */
export async function ajouterAccompagnant(input: Record<string, unknown>, admin?: SupabaseClient) {
  const clientId = uuid(input.client_id, "Client");
  const prenoms = requiredText(input.prenoms, "Prénoms", 120);
  const nom = requiredText(input.nom, "Nom", 80);
  const nomUsage = optionalText(input.nom_usage, "Nom d’usage", 80);
  const birth = day(input.date_naissance, "Date de naissance", true);
  if (!birth) throw new McpWriteError("Date de naissance : AAAA-MM-JJ.");
  const sex = sexCode(input.sexe);
  const lieu = requiredText(input.lieu_naissance, "Lieu de naissance", 120);
  if (typeof input.nationalite !== "string" || !input.nationalite.trim()) throw new McpWriteError("Nationalité invalide.");
  const nationalite = resolveNationality(input.nationalite);
  if (!nationalite) throw new McpWriteError("Nationalité inconnue.");
  const lien = canonicalRelationship(input.lien);
  if (!lien) throw new McpWriteError(LIEN_INCONNU);
  const pays = input.pays_passeport == null || input.pays_passeport === ""
    ? null
    : resolveCountryCode(typeof input.pays_passeport === "string" ? input.pays_passeport : "");
  if ((input.pays_passeport != null && input.pays_passeport !== "") && !pays) {
    throw new McpWriteError("Pays du passeport inconnu.");
  }
  const numero = passportNumber(input.numero);
  const delivrance = day(input.delivrance, "Date de délivrance", false);
  const expiration = day(input.expiration, "Date d’expiration", false);

  const db = client(admin);
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("id")
    .eq("id", clientId)
    .maybeSingle();
  if (customerError || !customer) throw new McpWriteError("Client introuvable.");

  const { data: existing, error: listError } = await db
    .from("crm_travel_companions")
    .select("id, first_name, last_name, birth_date")
    .eq("customer_id", clientId);
  if (listError) throw new McpWriteError("Accompagnateur non ajouté.");
  const duplicate = ((existing || []) as CompanionRow[]).find((row) =>
    sameCompanionIdentity(row, { first_name: prenoms, last_name: nom, birth_date: birth })
  );
  if (duplicate?.id) {
    throw new McpWriteError(`Cet accompagnateur est déjà sur la fiche. compagnon_id : ${duplicate.id}.`);
  }

  const created = await insertCompanion(db, clientId, {
    first_name: prenoms,
    last_name: nom,
    usage_name: nomUsage,
    birth_date: birth,
    sex,
    nationality: nationalite,
    relationship: lien,
  });
  if (created.message) throw new McpWriteError(created.message.endsWith(".") ? created.message : `${created.message}.`);
  if (created.error || !created.data?.id) throw new McpWriteError("Accompagnateur non ajouté.");
  const companionId = String(created.data.id);

  try {
    await insertTravelDocument(db, {
      customerId: clientId,
      companionId,
      docType: "passport",
      number: numero,
      issuingCountry: pays,
      issuedOn: delivrance,
      expiresOn: expiration,
      placeOfBirth: lieu,
      first_name: prenoms,
      last_name: nom,
      usage_name: nomUsage,
      birth_date: birth,
      nationality: nationalite,
      sex,
      formalities: false,
      replacePrevious: false,
    });
  } catch (err) {
    console.error("[mcp] accompagnant", err instanceof Error ? err.name : "error");
    throw new McpWriteError("Passeport non enregistré.");
  }

  const champs = ["prenoms", "nom", "date_naissance", "sexe", "lieu_naissance", "nationalite", "lien"];
  if (nomUsage) champs.push("nom_usage");
  if (pays) champs.push("pays_passeport");
  if (numero) champs.push("numero");
  if (delivrance) champs.push("delivrance");
  if (expiration) champs.push("expiration");
  await journal(db, clientId, companionId, champs);

  return {
    compagnon_id: companionId,
    client_id: clientId,
    prenoms,
    nom,
    nom_usage: nomUsage,
    date_naissance: birth,
    sexe: sex,
    lieu_naissance: lieu,
    nationalite,
    lien,
    passeport: true,
    ...(pays ? { pays_passeport: pays } : {}),
    ...(delivrance ? { delivrance } : {}),
    notifie: false,
  };
}

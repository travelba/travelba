/**
 * Un voyageur, une nationalité : un seul passeport actif.
 * companion_id vide = le titulaire de la fiche.
 * Nationalité absente : on n’archive pas, le groupe est « à vérifier ».
 * On ne lit ni n’écrit le numéro. Aucune suppression.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveNationality } from "./countries";
import { parisTodayIso } from "./dates";
import { missingDbColumn } from "./optional-column";

export type PassportArchiveDoc = {
  id: string;
  customer_id: string;
  companion_id?: string | null;
  booking_id?: string | null;
  traveler_id?: string | null;
  doc_type?: string | null;
  nationality?: string | null;
  expires_on?: string | null;
  issued_on?: string | null;
  created_at?: string | null;
  archived_at?: string | null;
  storage_path?: string | null;
};

export type PassportArchiveDecision = {
  customerId: string;
  companionId: string | null;
  nationality: string | null;
  status: "garde" | "a_verifier";
  keepId: string | null;
  keepExpiry: string | null;
  keepExpired: boolean;
  archiveIds: string[];
  documentIds: string[];
};

export type PassportArchivePlan = {
  decisions: PassportArchiveDecision[];
  archiveIds: string[];
  restoreIds: string[];
};

const DOC_COLUMNS =
  "id, customer_id, companion_id, booking_id, traveler_id, doc_type, nationality, expires_on, issued_on, created_at, archived_at, storage_path";

function isoDay(value: string | null | undefined) {
  const day = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

export function passportNationality(doc: Pick<PassportArchiveDoc, "nationality">) {
  return resolveNationality(doc.nationality);
}

export function isArchivedTravelDocument(doc: { archived_at?: string | null } | null | undefined) {
  return Boolean(doc?.archived_at);
}

export function activeTravelDocuments<T extends { archived_at?: string | null }>(docs: T[]): T[] {
  return docs.filter((doc) => !isArchivedTravelDocument(doc));
}

export function passportHolderKey(doc: Pick<PassportArchiveDoc, "customer_id" | "companion_id">) {
  return `${doc.customer_id}\u0000${doc.companion_id || ""}`;
}

function isVaultPassport(doc: PassportArchiveDoc) {
  return (doc.doc_type || "passport") === "passport" && !doc.booking_id;
}

function isExpired(doc: PassportArchiveDoc, today: string) {
  const expiry = isoDay(doc.expires_on);
  return Boolean(expiry && expiry < today);
}

/** Valide d’abord, puis la date d’expiration la plus lointaine. À égalité, le plus récemment délivré. */
export function comparePassportKeep(a: PassportArchiveDoc, b: PassportArchiveDoc, today: string) {
  const aExpired = isExpired(a, today) ? 1 : 0;
  const bExpired = isExpired(b, today) ? 1 : 0;
  if (aExpired !== bExpired) return aExpired - bExpired;
  const expiry = isoDay(b.expires_on).localeCompare(isoDay(a.expires_on));
  if (expiry) return expiry;
  const issued = isoDay(b.issued_on).localeCompare(isoDay(a.issued_on));
  if (issued) return issued;
  const created = (b.created_at || "").localeCompare(a.created_at || "");
  if (created) return created;
  return a.id.localeCompare(b.id);
}

export function pickPassportToKeep(docs: PassportArchiveDoc[], today: string) {
  if (!docs.length) return null;
  return docs.slice().sort((a, b) => comparePassportKeep(a, b, today))[0] || null;
}

function vaultPassports(docs: PassportArchiveDoc[]) {
  return docs.filter(isVaultPassport);
}

/**
 * Décide, par titulaire ou accompagnateur et par nationalité, quel passeport du coffre reste actif.
 * Les copies de séjour suivent le livret du coffre (même fichier).
 */
export function planPassportArchive(docs: PassportArchiveDoc[], today = parisTodayIso()): PassportArchivePlan {
  const vault = vaultPassports(docs);
  const groups = new Map<string, PassportArchiveDoc[]>();
  const unverified = new Map<string, PassportArchiveDoc[]>();

  for (const doc of vault) {
    const holder = passportHolderKey(doc);
    const nationality = passportNationality(doc);
    if (!nationality) {
      const list = unverified.get(holder) || [];
      list.push(doc);
      unverified.set(holder, list);
      continue;
    }
    const key = `${holder}\u0000${nationality}`;
    const list = groups.get(key) || [];
    list.push(doc);
    groups.set(key, list);
  }

  const decisions: PassportArchiveDecision[] = [];
  const archive = new Set<string>();
  const restore = new Set<string>();

  for (const [holder, rows] of unverified) {
    const [customerId, companionId] = holder.split("\u0000");
    decisions.push({
      customerId: customerId || "",
      companionId: companionId || null,
      nationality: null,
      status: "a_verifier",
      keepId: null,
      keepExpiry: null,
      keepExpired: false,
      archiveIds: [],
      documentIds: rows.map((row) => row.id),
    });
  }

  for (const [key, rows] of groups) {
    const [customerId, companionId, nationality] = key.split("\u0000");
    const keep = pickPassportToKeep(rows, today);
    const archiveIds = rows.filter((row) => row.id !== keep?.id).map((row) => row.id);
    for (const id of archiveIds) archive.add(id);
    if (keep?.archived_at) restore.add(keep.id);
    decisions.push({
      customerId: customerId || "",
      companionId: companionId || null,
      nationality: nationality || null,
      status: "garde",
      keepId: keep?.id || null,
      keepExpiry: keep ? isoDay(keep.expires_on) || null : null,
      keepExpired: keep ? isExpired(keep, today) : false,
      archiveIds,
      documentIds: rows.map((row) => row.id),
    });
  }

  const archivedPaths = new Set(
    vault.filter((doc) => archive.has(doc.id) && doc.storage_path).map((doc) => doc.storage_path as string)
  );
  const keptPaths = new Set(
    vault
      .filter((doc) => doc.storage_path && !archive.has(doc.id) && passportNationality(doc))
      .map((doc) => doc.storage_path as string)
  );

  for (const doc of docs) {
    if ((doc.doc_type || "passport") !== "passport" || !doc.booking_id || !doc.storage_path) continue;
    if (archivedPaths.has(doc.storage_path) && !keptPaths.has(doc.storage_path)) archive.add(doc.id);
    else if (keptPaths.has(doc.storage_path) && doc.archived_at) restore.add(doc.id);
  }

  for (const id of restore) archive.delete(id);

  decisions.sort((a, b) => {
    const holder = `${a.customerId}${a.companionId || ""}`.localeCompare(`${b.customerId}${b.companionId || ""}`);
    if (holder) return holder;
    return (a.nationality || "").localeCompare(b.nationality || "");
  });

  return {
    decisions,
    archiveIds: [...archive].sort(),
    restoreIds: [...restore].sort(),
  };
}

export function formatPassportArchivePlan(
  plan: PassportArchivePlan,
  names: Map<string, string>,
  docs: PassportArchiveDoc[]
) {
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const lines: string[] = [];
  for (const decision of plan.decisions) {
    const holder = names.get(`${decision.customerId}\u0000${decision.companionId || ""}`) || "Voyageur";
    const role = decision.companionId ? "accompagnateur" : "titulaire";
    if (decision.status === "a_verifier") {
      lines.push(
        `à vérifier · ${role} · ${holder} · nationalité absente · ${decision.documentIds.join(", ")}`
      );
      continue;
    }
    if (decision.documentIds.length < 2 && !decision.archiveIds.length) continue;
    const kept = decision.keepExpired ? "expiré" : "actif";
    lines.push(
      `garder · ${role} · ${holder} · ${decision.nationality} · ${decision.keepExpiry || "sans date"} · ${kept} · ${decision.keepId}`
    );
    for (const id of decision.archiveIds) {
      const doc = byId.get(id);
      lines.push(
        `archiver · ${role} · ${holder} · ${decision.nationality} · ${isoDay(doc?.expires_on) || "sans date"} · ${id}`
      );
    }
  }
  return lines;
}

function missingArchiveColumn(error: { code?: string; message?: string } | null) {
  return missingDbColumn(error, "archived_at");
}

async function loadHolderPassports(
  supabase: SupabaseClient,
  customerId: string,
  companionId: string | null
) {
  let query = supabase
    .from("crm_travel_documents")
    .select(DOC_COLUMNS)
    .eq("customer_id", customerId)
    .eq("doc_type", "passport");
  query = companionId ? query.eq("companion_id", companionId) : query.is("companion_id", null);
  const { data, error } = await query;
  if (error && missingArchiveColumn(error)) return { missing: true as const, rows: [] as PassportArchiveDoc[] };
  if (error) throw new Error(error.message);
  return { missing: false as const, rows: (data || []) as PassportArchiveDoc[] };
}

async function stampArchive(
  supabase: SupabaseClient,
  ids: string[],
  archivedAt: string | null
) {
  if (!ids.length) return;
  const { error } = await supabase.from("crm_travel_documents").update({ archived_at: archivedAt }).in("id", ids);
  if (error && missingArchiveColumn(error)) return;
  if (error) throw new Error(error.message);
}

/** Applique la règle pour un voyageur. Sans la colonne, rien n’est écrit et rien n’est supprimé. */
export async function enforcePassportArchive(
  supabase: SupabaseClient,
  customerId: string,
  companionId: string | null,
  today = parisTodayIso()
) {
  const loaded = await loadHolderPassports(supabase, customerId, companionId);
  if (loaded.missing) return { archived: [] as string[], restored: [] as string[], skipped: true };
  const plan = planPassportArchive(loaded.rows, today);
  const archiveIds = plan.archiveIds.filter((id) => {
    const row = loaded.rows.find((doc) => doc.id === id);
    return row && !row.archived_at;
  });
  await stampArchive(supabase, archiveIds, new Date().toISOString());
  await stampArchive(supabase, plan.restoreIds, null);
  return { archived: archiveIds, restored: plan.restoreIds, skipped: false };
}

export async function enforcePassportArchiveForDocument(
  supabase: SupabaseClient,
  document: { customer_id?: string | null; companion_id?: string | null; doc_type?: string | null }
) {
  if ((document.doc_type || "") !== "passport" || !document.customer_id) return;
  await enforcePassportArchive(supabase, document.customer_id, document.companion_id || null);
}

/** Remet un passeport archivé, puis réapplique la règle : un seul actif par nationalité. */
export async function restoreArchivedPassport(supabase: SupabaseClient, documentId: string, customerId: string) {
  const { data, error } = await supabase
    .from("crm_travel_documents")
    .select(DOC_COLUMNS)
    .eq("id", documentId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (error && missingArchiveColumn(error)) throw new Error("L’archive des passeports n’est pas encore en place.");
  if (error) throw new Error(error.message);
  const doc = data as PassportArchiveDoc | null;
  if (!doc || doc.doc_type !== "passport") throw new Error("Passeport introuvable");
  if (!doc.archived_at) return { restored: false, archived: [] as string[] };
  const { error: clearError } = await supabase
    .from("crm_travel_documents")
    .update({ archived_at: null })
    .eq("id", doc.id)
    .eq("customer_id", customerId);
  if (clearError) throw new Error(clearError.message);
  if (doc.storage_path) {
    const copies = await supabase
      .from("crm_travel_documents")
      .update({ archived_at: null })
      .eq("customer_id", customerId)
      .eq("doc_type", "passport")
      .eq("storage_path", doc.storage_path);
    if (copies.error && !missingArchiveColumn(copies.error)) throw new Error(copies.error.message);
  }
  const result = await enforcePassportArchive(supabase, customerId, doc.companion_id || null);
  return { restored: true, archived: result.archived };
}

export async function loadPassportArchiveRows(supabase: SupabaseClient) {
  const rows: PassportArchiveDoc[] = [];
  const page = 500;
  for (let from = 0; from < 20000; from += page) {
    const { data, error } = await supabase
      .from("crm_travel_documents")
      .select(DOC_COLUMNS)
      .eq("doc_type", "passport")
      .order("id")
      .range(from, from + page - 1);
    if (error && missingArchiveColumn(error)) {
      throw new Error("La colonne archived_at n’est pas encore en base. Jouer la migration avant le nettoyage.");
    }
    if (error) throw new Error(error.message);
    const batch = (data || []) as PassportArchiveDoc[];
    rows.push(...batch);
    if (batch.length < page) break;
  }
  return rows;
}

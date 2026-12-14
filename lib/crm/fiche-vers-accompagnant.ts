import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import { canonicalRelationship } from "@/lib/crm/identity";
import { insertableRow } from "@/lib/crm/insertable-row";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { foldName } from "@/lib/crm/person-match";
import { passportNumberKey } from "@/lib/crm/passport-extract";
import { copyCrmFile, removeCrmFiles, safeFileName } from "@/lib/crm/files";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTITY_DOCS = new Set(["passport", "id_card"]);
const LIEN = "Lien inconnu (conjoint, enfant, parent, famille, ami, autre).";

const IDENTITY_FIELDS = [
  ["first_name", "prenoms"],
  ["last_name", "nom"],
  ["usage_name", "nom_usage"],
  ["birth_date", "date_naissance"],
  ["sex", "sexe"],
  ["nationality", "nationalite"],
] as const;

type IdentityKey = (typeof IDENTITY_FIELDS)[number][0];

export type IdentityValues = Partial<Record<IdentityKey | "place_of_birth", string | null>>;

type PersonRow = IdentityValues & {
  id: string;
  first_name: string | null;
  last_name: string | null;
};

type DocRow = IdentityValues & {
  id: string;
  customer_id?: string;
  companion_id: string | null;
  booking_id: string | null;
  traveler_id: string | null;
  doc_type: string | null;
  number: string | null;
  issuing_country: string | null;
  issued_on: string | null;
  expires_on: string | null;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  authority: string | null;
  personal_number: string | null;
};

type TravelerRow = {
  id: string;
  booking_id: string;
  companion_id: string | null;
  is_account_holder: boolean;
  first_name: string | null;
  last_name: string | null;
};

type BookingRef = { id: string; reference: string | null };

type PiecePlan = {
  sourceId: string;
  targetId: string | null;
  action: "copie" | "complete";
  doc_type: string;
  pays: string | null;
  fin: string | null;
  delivrance: string | null;
  expiration: string | null;
  a_un_scan: boolean;
  patch: Record<string, unknown>;
  /** Champs pris sur un doublon plus complet, absents de la pièce gardée. */
  remplissage: Record<string, unknown>;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
};

export type DoublonIgnore = {
  document_id: string;
  type: string;
  pays: string | null;
  fin: string | null;
  expire_le: string | null;
  garde: string;
};

type StayPlan = {
  voyageur_id: string;
  reference: string;
  deja: boolean;
  compagnon_avant: string | null;
};

type Ecart = { champ: string; fiche: string; compagnon: string };

export type FicheVersPlan = {
  sourceId: string;
  titulaireId: string;
  compagnonId: string | null;
  cree: boolean;
  deja: boolean;
  lien: string;
  lienAvant: string | null;
  identityPatch: Record<string, unknown>;
  remplis: string[];
  ecarts: Ecart[];
  pieces: PiecePlan[];
  doublons: DoublonIgnore[];
  autres: number;
  sejours: StayPlan[];
  laisses: { voyageur_id: string; reference: string; compagnon_id: string }[];
  compagnonsSource: number;
};

type DbError = { code?: string; message?: string } | null;

function soft(error: DbError) {
  return error?.code === "42P01" || error?.code === "42703" || error?.code === "PGRST204" || error?.code === "PGRST205";
}

function uuid(value: unknown, label: string) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(id)) throw new McpWriteError(`${label} invalide.`);
  return id;
}

function blank(value: string | null | undefined) {
  return !String(value || "").trim();
}

function sameValue(field: IdentityKey, left: string | null | undefined, right: string | null | undefined) {
  if (field === "first_name" || field === "last_name" || field === "usage_name") {
    return foldName(left) === foldName(right) && !blank(left);
  }
  if (field === "birth_date") return String(left || "").slice(0, 10) === String(right || "").slice(0, 10) && !blank(left);
  return String(left || "").trim().toUpperCase() === String(right || "").trim().toUpperCase() && !blank(left);
}

/** Quatre derniers caractères au plus. Jamais le numéro complet. */
export function pieceFin(number: string | null | undefined) {
  const compact = passportNumberKey(number || "");
  if (compact.length < 4) return null;
  return compact.slice(-4);
}

function text(value: string | null | undefined) {
  const trimmed = String(value || "").trim();
  return trimmed || null;
}

/** Identité de la fiche, complétée par le premier livret qui a le champ. */
export function identityFromHolder(person: IdentityValues, documents: IdentityValues[]): IdentityValues {
  const next: IdentityValues = {};
  for (const [key] of IDENTITY_FIELDS) {
    next[key] = text(person[key] as string | null | undefined);
  }
  next.place_of_birth = text(person.place_of_birth);
  for (const doc of documents) {
    for (const [key] of IDENTITY_FIELDS) {
      if (blank(next[key])) next[key] = text(doc[key] as string | null | undefined);
    }
    if (blank(next.place_of_birth)) next.place_of_birth = text(doc.place_of_birth);
  }
  return next;
}

/**
 * Remplit les champs vides. Une valeur différente est citée et n’est pas écrasée.
 */
export function planIdentityFill(current: IdentityValues, source: IdentityValues) {
  const patch: Record<string, unknown> = {};
  const remplis: string[] = [];
  const ecarts: Ecart[] = [];
  for (const [key, champ] of IDENTITY_FIELDS) {
    const incoming = text(source[key] as string | null | undefined);
    const known = text(current[key] as string | null | undefined);
    if (!incoming) continue;
    if (!known) {
      patch[key] = key === "birth_date" ? incoming.slice(0, 10) : incoming;
      remplis.push(champ);
      continue;
    }
    if (!sameValue(key, known, incoming)) {
      ecarts.push({ champ, fiche: incoming, compagnon: known });
    }
  }
  return { patch, remplis, ecarts };
}

function docPatch(source: DocRow, target: DocRow | null) {
  const patch: Record<string, unknown> = {};
  const fields: (keyof DocRow)[] = [
    "number",
    "issuing_country",
    "issued_on",
    "expires_on",
    "first_name",
    "last_name",
    "usage_name",
    "birth_date",
    "nationality",
    "sex",
    "place_of_birth",
    "authority",
    "personal_number",
    "file_name",
    "mime_type",
  ];
  for (const field of fields) {
    const incoming = text(source[field] as string | null | undefined);
    if (!incoming) continue;
    const known = target ? text(target[field] as string | null | undefined) : null;
    if (!known) patch[field] = field === "birth_date" || field === "issued_on" || field === "expires_on" ? incoming.slice(0, 10) : incoming;
  }
  if (!target?.storage_path && source.storage_path) patch.storage_path = source.storage_path;
  return patch;
}

const FILL_FROM_DUPLICATE: (keyof DocRow)[] = [
  "storage_path",
  "issued_on",
  "place_of_birth",
  "authority",
  "file_name",
  "mime_type",
  "first_name",
  "last_name",
  "usage_name",
  "birth_date",
  "nationality",
  "sex",
  "personal_number",
];

function completeness(doc: DocRow) {
  let score = 0;
  if (doc.storage_path) score += 16;
  if (doc.issued_on) score += 8;
  if (doc.place_of_birth) score += 4;
  if (doc.authority) score += 2;
  if (doc.file_name) score += 2;
  for (const field of ["first_name", "last_name", "birth_date", "nationality", "sex", "personal_number"] as const) {
    if (text(doc[field])) score += 1;
  }
  if (!doc.booking_id) score += 1;
  return score;
}

function absorb(kept: DocRow, other: DocRow) {
  const next = { ...kept };
  for (const field of FILL_FROM_DUPLICATE) {
    if (blank(next[field] as string | null) && !blank(other[field] as string | null)) {
      (next as Record<string, unknown>)[field] = other[field];
    }
  }
  return next;
}

function dayField(field: keyof DocRow, value: string) {
  return field === "birth_date" || field === "issued_on" || field === "expires_on" ? value.slice(0, 10) : value;
}

/** Même type, même pays, même numéro, même expiration : une seule pièce, la plus complète. */
export function dedupeIdentityPieces(documents: DocRow[]) {
  const groups = new Map<string, DocRow[]>();
  const alone: DocRow[] = [];
  for (const doc of documents) {
    const number = passportNumberKey(doc.number || "");
    if (!number) {
      alone.push(doc);
      continue;
    }
    const key = [
      doc.doc_type || "",
      (doc.issuing_country || "").trim().toUpperCase(),
      number,
      (doc.expires_on || "").slice(0, 10),
    ].join("|");
    const list = groups.get(key) || [];
    list.push(doc);
    groups.set(key, list);
  }
  const kept: DocRow[] = [...alone];
  const doublons: DoublonIgnore[] = [];
  for (const list of groups.values()) {
    const ranked = [...list].sort((a, b) => completeness(b) - completeness(a) || a.id.localeCompare(b.id));
    const winner = ranked[0];
    let merged = winner;
    for (const other of ranked.slice(1)) {
      merged = absorb(merged, other);
      doublons.push({
        document_id: other.id,
        type: other.doc_type === "id_card" ? "carte_identite" : "passeport",
        pays: text(other.issuing_country),
        fin: pieceFin(other.number),
        expire_le: text(other.expires_on)?.slice(0, 10) || null,
        garde: winner.id,
      });
    }
    kept.push(merged);
  }
  return { kept, doublons };
}

function remplissageOf(original: DocRow, merged: DocRow) {
  const patch: Record<string, unknown> = {};
  for (const field of FILL_FROM_DUPLICATE) {
    const known = text(original[field] as string | null);
    const incoming = text(merged[field] as string | null);
    if (!known && incoming) patch[field] = dayField(field, incoming);
  }
  return patch;
}

export function planPieces(sourceDocs: DocRow[], targetDocs: DocRow[]) {
  const pieces: PiecePlan[] = [];
  let autres = 0;
  const holderIdentity: DocRow[] = [];
  for (const doc of sourceDocs) {
    if (doc.companion_id) continue;
    if (!IDENTITY_DOCS.has(doc.doc_type || "")) {
      autres += 1;
      continue;
    }
    holderIdentity.push(doc);
  }
  const { kept, doublons } = dedupeIdentityPieces(holderIdentity);
  const byId = new Map(holderIdentity.map((doc) => [doc.id, doc]));
  const used = new Set<string>();
  for (const doc of kept) {
    const original = byId.get(doc.id) || doc;
    const number = passportNumberKey(doc.number || "");
    const target =
      (number
        ? targetDocs.find(
            (row) =>
              !used.has(row.id) &&
              row.doc_type === doc.doc_type &&
              passportNumberKey(row.number || "") === number
          )
        : null) || null;
    if (target) used.add(target.id);
    const patch = docPatch(doc, target);
    pieces.push({
      sourceId: doc.id,
      targetId: target?.id || null,
      action: target ? "complete" : "copie",
      doc_type: doc.doc_type || "passport",
      pays: text(doc.issuing_country),
      fin: pieceFin(doc.number),
      delivrance: text(doc.issued_on)?.slice(0, 10) || null,
      expiration: text(doc.expires_on)?.slice(0, 10) || null,
      a_un_scan: Boolean(doc.storage_path),
      patch,
      remplissage: remplissageOf(original, doc),
      storage_path: doc.storage_path,
      file_name: doc.file_name,
      mime_type: doc.mime_type,
    });
  }
  return { pieces, autres, doublons };
}

function namesMatch(
  left: { first_name: string | null; last_name: string | null },
  right: { first_name: string | null; last_name: string | null }
) {
  const first = foldName(left.first_name);
  const last = foldName(left.last_name);
  if (!first || !last) return false;
  return first === foldName(right.first_name) && last === foldName(right.last_name);
}

function sameCompanion(
  row: { first_name: string | null; last_name: string | null; birth_date?: string | null },
  source: IdentityValues
) {
  if (!namesMatch(row, { first_name: source.first_name || null, last_name: source.last_name || null })) return false;
  const left = text(row.birth_date)?.slice(0, 10) || "";
  const right = text(source.birth_date)?.slice(0, 10) || "";
  if (!left || !right) return true;
  return left === right;
}

async function readRows<T>(query: PromiseLike<{ data: T[] | null; error: DbError }>) {
  const { data, error } = await query;
  if (error) {
    if (soft(error)) return [] as T[];
    throw new McpWriteError("Lecture impossible.");
  }
  return (data || []) as T[];
}

async function readOne<T>(query: PromiseLike<{ data: T | null; error: DbError }>) {
  const { data, error } = await query;
  if (error) {
    if (soft(error)) return null;
    throw new McpWriteError("Lecture impossible.");
  }
  return data;
}

const PERSON =
  "id, first_name, last_name, usage_name, birth_date, sex, nationality";

const DOC =
  "id, customer_id, companion_id, booking_id, traveler_id, doc_type, number, issuing_country, issued_on, expires_on, storage_path, file_name, mime_type, first_name, last_name, usage_name, birth_date, nationality, sex, place_of_birth, authority, personal_number";

function client(admin?: SupabaseClient) {
  return admin || createServiceClient();
}

async function loadBlockers(admin: SupabaseClient, sourceId: string) {
  const [owned, billed, balances, ledger] = await Promise.all([
    readRows<BookingRef>(admin.from("crm_bookings").select("id, reference").eq("customer_id", sourceId)),
    readRows<BookingRef>(admin.from("crm_bookings").select("id, reference").eq("billing_customer_id", sourceId)),
    readRows<{ balance: number | string | null; currency: string | null }>(
      admin.from("crm_customer_balances").select("balance, currency").eq("customer_id", sourceId)
    ),
    readRows<{ id: string }>(
      admin.from("crm_transactions").select("id").eq("customer_id", sourceId).in("status", ["posted", "pending"])
    ),
  ]);
  const seen = new Set<string>();
  const dossiers: string[] = [];
  for (const row of [...owned, ...billed]) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    dossiers.push(row.reference || row.id);
  }
  const encours = balances
    .filter((row) => Number(row.balance) !== 0 && Number.isFinite(Number(row.balance)))
    .map((row) => `${Number(row.balance)} ${row.currency || "EUR"}`);
  return { dossiers, encours, ecritures: ledger.length };
}

function refusal(block: { dossiers: string[]; encours: string[]; ecritures: number }) {
  const parts: string[] = [];
  if (block.dossiers.length) {
    parts.push(`Cette fiche a encore des dossiers : ${block.dossiers.join(", ")}.`);
  }
  if (block.encours.length) parts.push(`L’encours n’est pas nul : ${block.encours.join(", ")}.`);
  if (block.ecritures) {
    parts.push(
      `Le grand livre n’est pas nul : ${block.ecritures} écriture${block.ecritures > 1 ? "s" : ""}.`
    );
  }
  if (!parts.length) return null;
  return `${parts.join(" ")} Rien n’est déplacé.`;
}

async function buildPlan(
  admin: SupabaseClient,
  input: { sourceId: string; titulaireId: string; lien: string; compagnonId: string }
): Promise<FicheVersPlan> {
  const [source, titulaire] = await Promise.all([
    readOne<PersonRow>(admin.from("crm_customers").select(PERSON).eq("id", input.sourceId).maybeSingle()),
    readOne<PersonRow>(admin.from("crm_customers").select(PERSON).eq("id", input.titulaireId).maybeSingle()),
  ]);
  if (!source) throw new McpWriteError("Fiche source introuvable.");
  if (!titulaire) throw new McpWriteError("Fiche d’accueil introuvable.");
  const block = await loadBlockers(admin, input.sourceId);
  const refused = refusal(block);
  if (refused) throw new McpWriteError(refused);

  const [sourceDocs, household, sourceCompanions, stays] = await Promise.all([
    readRows<DocRow>(admin.from("crm_travel_documents").select(DOC).eq("customer_id", input.sourceId)),
    readRows<PersonRow & { relationship?: string | null }>(
      admin.from("crm_travel_companions").select(`${PERSON}, relationship`).eq("customer_id", input.titulaireId)
    ),
    readRows<{ id: string }>(admin.from("crm_travel_companions").select("id").eq("customer_id", input.sourceId)),
    readRows<BookingRef>(admin.from("crm_bookings").select("id, reference").eq("customer_id", input.titulaireId)),
  ]);
  const holderDocs = sourceDocs.filter((row) => !row.companion_id);
  const sourceIdentity = identityFromHolder(source, holderDocs.filter((row) => IDENTITY_DOCS.has(row.doc_type || "")));

  let target: (PersonRow & { relationship?: string | null }) | null = null;
  let cree = false;
  let deja = false;
  if (input.compagnonId) {
    target = household.find((row) => row.id === input.compagnonId) || null;
    if (!target) throw new McpWriteError("Cet accompagnateur n’est pas sur la fiche d’accueil.");
  } else {
    const matches = household.filter((row) => sameCompanion(row, sourceIdentity));
    const homonyms = household.filter(
      (row) =>
        namesMatch(row, { first_name: sourceIdentity.first_name || null, last_name: sourceIdentity.last_name || null }) &&
        !matches.some((match) => match.id === row.id)
    );
    if (matches.length > 1) {
      throw new McpWriteError(
        `Plusieurs accompagnateurs correspondent. Indiquez compagnon_id : ${matches.map((row) => row.id).join(", ")}.`
      );
    }
    if (homonyms.length) {
      throw new McpWriteError(
        `Un accompagnateur porte déjà ce nom avec une autre date. Indiquez compagnon_id : ${homonyms.map((row) => row.id).join(", ")}.`
      );
    }
    if (matches.length === 1) {
      target = matches[0];
      deja = true;
    } else {
      cree = true;
    }
  }

  const filled = target ? planIdentityFill(target, sourceIdentity) : planIdentityFill({}, sourceIdentity);
  const targetDocs = target
    ? await readRows<DocRow>(admin.from("crm_travel_documents").select(DOC).eq("companion_id", target.id))
    : [];
  const { pieces, autres, doublons } = planPieces(holderDocs, targetDocs);
  const stayIds = stays.map((row) => row.id);
  const travelers = stayIds.length
    ? await readRows<TravelerRow>(
        admin
          .from("crm_booking_travelers")
          .select("id, booking_id, companion_id, is_account_holder, first_name, last_name")
          .in("booking_id", stayIds)
      )
    : [];
  const otherCompanionIds = [
    ...new Set(travelers.map((row) => row.companion_id).filter((id): id is string => Boolean(id && id !== target?.id))),
  ];
  const otherDocs = otherCompanionIds.length
    ? await readRows<{ companion_id: string | null; doc_type: string | null }>(
        admin.from("crm_travel_documents").select("companion_id, doc_type").in("companion_id", otherCompanionIds)
      )
    : [];
  const documented = new Set(
    otherDocs.filter((row) => IDENTITY_DOCS.has(row.doc_type || "") && row.companion_id).map((row) => row.companion_id as string)
  );
  const byStay = new Map(stays.map((row) => [row.id, row.reference || row.id]));
  const sejours: StayPlan[] = [];
  const laisses: FicheVersPlan["laisses"] = [];
  for (const traveler of travelers) {
    if (traveler.is_account_holder && namesMatch(traveler, titulaire)) continue;
    if (!namesMatch(traveler, { first_name: sourceIdentity.first_name || null, last_name: sourceIdentity.last_name || null })) {
      continue;
    }
    const reference = byStay.get(traveler.booking_id) || traveler.booking_id;
    if (target && traveler.companion_id === target.id) {
      sejours.push({ voyageur_id: traveler.id, reference, deja: true, compagnon_avant: traveler.companion_id });
      continue;
    }
    if (traveler.companion_id && documented.has(traveler.companion_id)) {
      laisses.push({ voyageur_id: traveler.id, reference, compagnon_id: traveler.companion_id });
      continue;
    }
    sejours.push({
      voyageur_id: traveler.id,
      reference,
      deja: false,
      compagnon_avant: traveler.companion_id,
    });
  }
  const lienAvant = text(target?.relationship);
  return {
    sourceId: input.sourceId,
    titulaireId: input.titulaireId,
    compagnonId: target?.id || null,
    cree,
    deja,
    lien: input.lien,
    lienAvant: lienAvant && lienAvant !== input.lien ? lienAvant : null,
    identityPatch: filled.patch,
    remplis: filled.remplis,
    ecarts: filled.ecarts,
    pieces,
    doublons,
    autres,
    sejours,
    laisses,
    compagnonsSource: sourceCompanions.length,
  };
}

function pieceVue(piece: PiecePlan) {
  return {
    type: piece.doc_type === "id_card" ? "carte_identite" : "passeport",
    pays: piece.pays,
    fin: piece.fin,
    delivrance: piece.delivrance,
    expire_le: piece.expiration,
    a_un_scan: piece.a_un_scan,
    action: piece.action,
  };
}

function preview(plan: FicheVersPlan, ecrit: boolean) {
  return {
    apercu: !ecrit,
    ecrit,
    source_client_id: plan.sourceId,
    titulaire_id: plan.titulaireId,
    compagnon_id: plan.compagnonId,
    cree: plan.cree,
    deja: plan.deja,
    lien: plan.lien,
    ...(plan.lienAvant ? { lien_avant: plan.lienAvant } : {}),
    identite: { remplis: plan.remplis, ecarts: plan.ecarts },
    pieces: plan.pieces.map(pieceVue),
    doublons_ignores: plan.doublons,
    autres_pieces: plan.autres,
    sejours: plan.sejours.map((row) => ({
      reference: row.reference,
      voyageur_id: row.voyageur_id,
      deja: row.deja,
    })),
    laisses: plan.laisses,
    compagnons_source: plan.compagnonsSource,
    fiche_conservee: true,
    notifie: false,
    invite: false,
  };
}

type Undo = () => Promise<void>;

async function snapshotUpdate(
  admin: SupabaseClient,
  table: string,
  id: string,
  patch: Record<string, unknown>,
  undos: Undo[]
) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const current = await readOne<Record<string, unknown>>(admin.from(table).select(keys.join(", ")).eq("id", id).maybeSingle());
  if (!current) throw new McpWriteError("Enregistrement introuvable.");
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = current[key];
  const { error } = await admin.from(table).update(patch).eq("id", id);
  if (error) throw new McpWriteError("La fiche n’a pas pu être versée.");
  undos.push(async () => {
    const { error: undoError } = await admin.from(table).update(previous).eq("id", id);
    if (undoError) throw new McpWriteError("L’annulation n’a pas abouti.");
  });
}

function destinationPath(customerId: string, fileName: string | null) {
  return `customers/${customerId}/documents/${Date.now()}-${safeFileName(fileName || "passeport")}`;
}

async function applyPlan(
  admin: SupabaseClient,
  plan: FicheVersPlan,
  sourceDocs: DocRow[],
  copyFile: (from: string, to: string) => Promise<string>
) {
  const undos: Undo[] = [];
  const copied: string[] = [];
  const bySource = new Map(sourceDocs.map((row) => [row.id, row]));
  try {
    let companionId = plan.compagnonId;
    if (!companionId) {
      const created = await readOne<{ id: string }>(
        admin
          .from("crm_travel_companions")
          .insert({
            customer_id: plan.titulaireId,
            first_name: plan.identityPatch.first_name || "",
            last_name: plan.identityPatch.last_name || "",
            usage_name: plan.identityPatch.usage_name || null,
            birth_date: plan.identityPatch.birth_date || null,
            sex: plan.identityPatch.sex || null,
            nationality: plan.identityPatch.nationality || null,
            relationship: plan.lien,
          })
          .select("id")
          .single()
      );
      if (!created?.id) throw new McpWriteError("L’accompagnateur n’a pas pu être créé.");
      companionId = created.id;
      undos.push(async () => {
        const { error } = await admin.from("crm_travel_companions").delete().eq("id", companionId);
        if (error) throw new McpWriteError("L’annulation n’a pas abouti.");
      });
    } else {
      await snapshotUpdate(
        admin,
        "crm_travel_companions",
        companionId,
        { ...plan.identityPatch, relationship: plan.lien },
        undos
      );
    }
    const sharedPaths = new Map<string, string>();
    for (const piece of plan.pieces) {
      const source = bySource.get(piece.sourceId);
      if (!source) continue;
      let storage = piece.action === "complete" ? (piece.patch.storage_path as string | null) : piece.storage_path;
      const prefix = `customers/${plan.titulaireId}/documents/`;
      if (storage && !storage.startsWith(prefix)) {
        const known = sharedPaths.get(storage);
        if (known) storage = known;
        else {
          const dest = destinationPath(plan.titulaireId, piece.file_name);
          await copyFile(storage, dest);
          copied.push(dest);
          sharedPaths.set(piece.storage_path || storage, dest);
          storage = dest;
        }
      }
      if (piece.action === "complete" && piece.targetId) {
        const patch = { ...piece.patch };
        if (storage && piece.storage_path) patch.storage_path = storage;
        if (!piece.storage_path) delete patch.storage_path;
        await snapshotUpdate(admin, "crm_travel_documents", piece.targetId, patch, undos);
        continue;
      }
      const inserted = await readOne<{ id: string }>(
        admin
          .from("crm_travel_documents")
          .insert(
            insertableRow(source as unknown as Record<string, unknown>, {
              ...piece.remplissage,
              customer_id: plan.titulaireId,
              companion_id: companionId,
              booking_id: null,
              traveler_id: null,
              storage_path: storage,
            })
          )
          .select("id")
          .single()
      );
      if (!inserted?.id) throw new McpWriteError("La pièce n’a pas pu être copiée.");
      undos.push(async () => {
        const { error } = await admin.from("crm_travel_documents").delete().eq("id", inserted.id);
        if (error) throw new McpWriteError("L’annulation n’a pas abouti.");
      });
    }
    for (const stay of plan.sejours) {
      if (stay.deja) continue;
      await snapshotUpdate(
        admin,
        "crm_booking_travelers",
        stay.voyageur_id,
        { companion_id: companionId, is_account_holder: false },
        undos
      );
    }
    plan.compagnonId = companionId;
    const row = toAuditRow({
      actorKind: "auto",
      action: "fiche_accompagnant",
      customerId: plan.titulaireId,
      summary: "Fiche versée en accompagnant",
      detail: {
        source_client_id: plan.sourceId,
        compagnon_id: companionId,
        lien: plan.lien,
        pieces: plan.pieces.length,
        sejours: plan.sejours.length,
        acteur: currentMcpAccess().actor,
      },
      source: "mcp",
    });
    const audit = await admin.from("crm_audit_events").insert(row);
    if (audit.error && !soft(audit.error)) console.error("[mcp] journal", "fiche_vers_accompagnant", audit.error.code ?? "?");
    return companionId;
  } catch (err) {
    for (const undo of [...undos].reverse()) {
      try {
        await undo();
      } catch (undoErr) {
        console.error("[mcp] annulation", undoErr instanceof Error ? undoErr.name : "error");
        throw new McpWriteError("L’écriture a échoué et l’annulation n’a pas abouti. La fiche est à vérifier.");
      }
    }
    if (copied.length) await removeCrmFiles(copied);
    if (err instanceof McpWriteError) throw err;
    throw new McpWriteError("La fiche n’a pas pu être versée.");
  }
}

/**
 * Verse une fiche client en accompagnant d’une autre fiche.
 * dry_run est vrai par défaut. L’écriture exige dry_run false et confirmer true.
 * La fiche source n’est pas supprimée. Aucun message, aucune invitation.
 * Le numéro de passeport n’est pas renvoyé (quatre caractères au plus).
 */
export async function ficheVersAccompagnant(
  input: Record<string, unknown>,
  admin?: SupabaseClient,
  deps?: { copyFile?: (from: string, to: string) => Promise<string> }
) {
  const sourceId = uuid(input.source_client_id, "Fiche source");
  const titulaireId = uuid(input.titulaire_id, "Fiche d’accueil");
  if (sourceId === titulaireId) throw new McpWriteError("Choisissez deux fiches différentes.");
  const lien = canonicalRelationship(input.lien);
  if (!lien) throw new McpWriteError(LIEN);
  const compagnonId = input.compagnon_id == null || input.compagnon_id === "" ? "" : uuid(input.compagnon_id, "Compagnon");
  const dryRun = input.dry_run !== false;
  const confirmer = input.confirmer === true;
  const db = client(admin);
  const plan = await buildPlan(db, { sourceId, titulaireId, lien, compagnonId });
  if (plan.cree && (!text(String(plan.identityPatch.first_name || "")) || !text(String(plan.identityPatch.last_name || "")))) {
    throw new McpWriteError("La fiche source n’a pas de prénom et de nom.");
  }
  if (dryRun || !confirmer) return preview(plan, false);
  const docs = await readRows<DocRow>(db.from("crm_travel_documents").select(DOC).eq("customer_id", sourceId));
  await applyPlan(db, plan, docs, deps?.copyFile || ((from, to) => copyCrmFile(from, to)));
  return preview(plan, true);
}

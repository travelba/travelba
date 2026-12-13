/**
 * /api/files côté agence : un passeport ou une pièce d’identité ne sort qu’avec le droit
 * `passport_reveal`, en téléchargement comme en aperçu, et chaque lecture laisse une trace.
 * Le serveur sert le fichier avec le rôle de service (hors RLS) : la décision se prend ici.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Types de pièces du coffre (`crm_travel_documents.doc_type`) et de dossier (`crm_booking_documents.kind`) qui exigent le droit. */
export const IDENTITY_FILE_KINDS: ReadonlySet<string> = new Set(["passport", "id_card", "identity", "passeport"]);

const VAULT_PATH = /^customers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/documents\//i;

export type StaffReadMode = "download" | "inline" | "thumb" | "redirect";

export function staffReadMode(params: URLSearchParams): StaffReadMode {
  if (params.get("thumb") === "1") return "thumb";
  if (params.get("download") === "1") return "download";
  if (params.get("inline") === "1") return "inline";
  return "redirect";
}

/** `thumbs/<chemin>.webp` est la vignette du fichier d’origine : même règle que lui. */
export function underlyingFilePath(path: string) {
  if (path.startsWith("thumbs/") && path.toLowerCase().endsWith(".webp")) {
    return path.slice("thumbs/".length, -".webp".length);
  }
  return path;
}

export function isVaultFilePath(path: string) {
  return VAULT_PATH.test(underlyingFilePath(path));
}

type DocRow = { doc_type?: unknown; kind?: unknown };

/**
 * `identity` si le fichier est (ou peut être) un passeport ou une pièce d’identité.
 * Par prudence, une erreur de lecture, ou un fichier du coffre sans ligne en base, compte comme `identity`.
 */
export async function classifyStaffFile(path: string, admin: SupabaseClient): Promise<"identity" | "other"> {
  const base = underlyingFilePath(path);
  const paths = base === path ? [path] : [base, path];
  try {
    const [vault, booking] = await Promise.all([
      admin.from("crm_travel_documents").select("doc_type").in("storage_path", paths).limit(20),
      admin.from("crm_booking_documents").select("kind").in("storage_path", paths).limit(20),
    ]);
    if (vault.error || booking.error) return "identity";
    const vaultRows = (vault.data || []) as DocRow[];
    const bookingRows = (booking.data || []) as DocRow[];
    if (vaultRows.some((row) => typeof row.doc_type === "string" && IDENTITY_FILE_KINDS.has(row.doc_type))) {
      return "identity";
    }
    if (bookingRows.some((row) => typeof row.kind === "string" && IDENTITY_FILE_KINDS.has(row.kind))) {
      return "identity";
    }
    if (isVaultFilePath(path) && vaultRows.length === 0) return "identity";
    return "other";
  } catch {
    return "identity";
  }
}

export type StaffFileDeps = {
  classify: (path: string) => Promise<"identity" | "other">;
  /** Droit `passport_reveal` du rôle. */
  mayRevealPassport: () => Promise<boolean>;
  /** Journal d’agence : un geste sensible laisse une ligne, une alerte, jamais le contenu. */
  journal: (entry: { kind: "reveal" | "denied"; mode: StaffReadMode }) => Promise<void>;
  /** Journal des pièces (même trace que le téléchargement). */
  recordRead: () => Promise<void>;
};

export type StaffFileDecision = { ok: true; identity: boolean } | { ok: false; status: 403; message: string };

/**
 * Décide, puis journalise. Les vignettes d’une pièce d’identité exigent aussi le droit,
 * mais ne sont pas journalisées une à une (une page en affiche plusieurs).
 */
export async function authorizeStaffFile(path: string, mode: StaffReadMode, deps: StaffFileDeps): Promise<StaffFileDecision> {
  const kind = await deps.classify(path);
  if (kind === "identity") {
    const allowed = await deps.mayRevealPassport();
    if (!allowed) {
      await deps.journal({ kind: "denied", mode });
      return { ok: false, status: 403, message: "Cette action n’est pas ouverte pour votre rôle." };
    }
    if (mode !== "thumb") {
      await deps.journal({ kind: "reveal", mode });
      await deps.recordRead();
    }
    return { ok: true, identity: true };
  }
  if (mode !== "thumb") await deps.recordRead();
  return { ok: true, identity: false };
}

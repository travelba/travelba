import type { SupabaseClient } from "@supabase/supabase-js";
import { thumbStoragePath } from "@/lib/crm/file-missing";
import { copyCrmFile, removeCrmFiles, safeFileName } from "@/lib/crm/files";
import { exclusiveStoragePaths } from "@/lib/crm/ids";

const STORAGE_TABLES = ["crm_booking_documents", "crm_travel_documents"] as const;
const PATH_CHUNK = 40;

export type PieceFileRow = {
  id: string;
  storage_path?: string | null;
  file_name?: string | null;
};

export type PieceStorageDeps = {
  copyFile?: (from: string, to: string) => Promise<unknown>;
  removeFiles?: (paths: string[]) => Promise<void>;
  now?: () => number;
};

export type PieceMove = { id: string; from: string; to: string };

export function relocatedPiecePath(targetBookingId: string, fileName: string, stamp: number) {
  return `bookings/${targetBookingId}/${stamp}-${safeFileName(fileName || "fichier")}`;
}

function fileLabel(piece: PieceFileRow, from: string) {
  const name = (piece.file_name || "").trim();
  if (name) return name;
  const leaf = from.split("/").pop() || "";
  return leaf || "fichier";
}

/** Copie le fichier et sa vignette vers le dossier cible. N’écrit pas encore le chemin. */
export async function copyPiecesOntoBooking(
  pieces: PieceFileRow[],
  targetBookingId: string,
  deps?: PieceStorageDeps
): Promise<PieceMove[]> {
  const copyFile = deps?.copyFile ?? ((from: string, to: string) => copyCrmFile(from, to));
  const moves: PieceMove[] = [];
  let stamp = deps?.now?.() ?? Date.now();
  const prefix = `bookings/${targetBookingId}/`;
  for (const piece of pieces) {
    const from = (piece.storage_path || "").trim();
    if (!from || !piece.id || from.startsWith(prefix)) continue;
    const to = relocatedPiecePath(targetBookingId, fileLabel(piece, from), stamp);
    stamp += 1;
    try {
      await copyFile(from, to);
    } catch {
      throw new Error("Le fichier de la pièce n’a pas pu être copié.");
    }
    try {
      await copyFile(thumbStoragePath(from), thumbStoragePath(to));
    } catch {
      // Vignette absente ou illisible : le fichier est copié, l’aperçu la refera.
    }
    moves.push({ id: piece.id, from, to });
  }
  return moves;
}

/** Chemins encore cités par une pièce de dossier ou une pièce de fiche, y compris ailleurs. */
export async function storagePathsStillUsed(admin: SupabaseClient, paths: string[]): Promise<Set<string>> {
  const unique = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
  const used = new Set<string>();
  for (let index = 0; index < unique.length; index += PATH_CHUNK) {
    const slice = unique.slice(index, index + PATH_CHUNK);
    for (const table of STORAGE_TABLES) {
      const { data, error } = await admin.from(table).select("storage_path").in("storage_path", slice);
      if (error) throw new Error("Les fichiers encore utilisés n’ont pas pu être relus.");
      for (const row of data || []) {
        const path = (row as { storage_path?: string | null }).storage_path;
        if (path) used.add(path);
      }
    }
  }
  return used;
}

/**
 * Retire les chemins que plus aucune pièce ne cite, et leur vignette si elle n’est pas citée non plus.
 * Un échec de relecture ne supprime rien.
 */
export async function releaseUnreferencedStorage(
  admin: SupabaseClient,
  paths: string[],
  removeFiles: (paths: string[]) => Promise<void> = removeCrmFiles
) {
  const unique = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
  if (!unique.length) return [] as string[];
  const used = await storagePathsStillUsed(admin, unique);
  const files = exclusiveStoragePaths(unique, [...used]);
  const thumbs = files.map((path) => thumbStoragePath(path));
  const usedThumbs = thumbs.length ? await storagePathsStillUsed(admin, thumbs) : new Set<string>();
  const removable = [...files, ...exclusiveStoragePaths(thumbs, [...usedThumbs])];
  if (removable.length) await removeFiles(removable);
  return removable;
}

/**
 * Copie les fichiers vers le dossier cible, enregistre le nouveau chemin,
 * puis retire l’ancien seulement s’il n’est plus référencé.
 */
export async function adoptPieceFiles(
  admin: SupabaseClient,
  pieces: PieceFileRow[],
  targetBookingId: string,
  deps?: PieceStorageDeps
) {
  const moves = await copyPiecesOntoBooking(pieces, targetBookingId, deps);
  if (!moves.length) return moves;
  for (const move of moves) {
    const { error } = await admin.from("crm_booking_documents").update({ storage_path: move.to }).eq("id", move.id);
    if (error) throw new Error("Le chemin du fichier n’a pas été enregistré.");
  }
  await releaseUnreferencedStorage(
    admin,
    moves.map((move) => move.from),
    deps?.removeFiles
  );
  return moves;
}

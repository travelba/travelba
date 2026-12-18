/** Fichier Storage absent (NoSuchKey). Une autre erreur reste une erreur. */
export function isMissingStorageError(error: unknown): boolean {
  if (!error || (typeof error !== "object" && typeof error !== "string")) return false;
  if (typeof error === "string") return /NoSuchKey|Object not found/i.test(error);
  const row = error as {
    message?: unknown;
    code?: unknown;
    statusCode?: unknown;
    status?: unknown;
    originalError?: unknown;
  };
  if (row && typeof row === "object" && (row as { name?: unknown }).name === "StorageApiError") {
    const named = typeof (row as { message?: unknown }).message === "string" ? (row as { message: string }).message : "";
    if (/NoSuchKey|Object not found|not found/i.test(named)) return true;
  }
  const code = typeof row.code === "string" ? row.code : "";
  if (code === "NoSuchKey" || code === "NotFound") return true;
  const statusCode = row.statusCode;
  if (statusCode === "404" || statusCode === 404 || row.status === 404) return true;
  const message = typeof row.message === "string" ? row.message : "";
  if (/NoSuchKey|Object not found/i.test(message)) return true;
  if (row.originalError && row.originalError !== error) return isMissingStorageError(row.originalError);
  return false;
}

/** Vignette dérivée, même formule que l’aperçu `/api/files?thumb=1`. */
export function thumbStoragePath(path: string) {
  return `thumbs/${path}.webp`;
}

export const MISSING_FILE_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0B192C">
<title>Fichier introuvable</title>
</head>
<body style="margin:0;min-height:100vh;background:#0B192C;color:#F3EDE2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<main style="max-width:28rem;margin:0 auto;padding:18vh 1.5rem 3rem">
<p style="margin:0 0 0.8rem;font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#C5A880">Travel Business Agency</p>
<h1 style="margin:0;font-family:Georgia,Palatino,serif;font-size:2rem;font-weight:500">Fichier introuvable</h1>
<p style="margin:0.9rem 0 0;font-size:1rem;line-height:1.5;color:#E4D5BE">Ce fichier n’est plus dans le dossier. Il a peut-être été déplacé ou retiré.</p>
</main>
</body>
</html>`;

/** Page HTML pour le navigateur, JSON pour un appel qui ne demande pas de page. */
export function missingFileContent(accept: string | null): { kind: "html" | "json"; body: string } {
  if ((accept || "").toLowerCase().includes("text/html")) {
    return { kind: "html", body: MISSING_FILE_HTML };
  }
  return { kind: "json", body: JSON.stringify({ error: "Fichier introuvable" }) };
}

export type ThumbDecision =
  | { step: "redirect"; url: string }
  | { step: "raster"; sourceUrl: string }
  | { step: "missing" }
  | { step: "unsupported" };

/**
 * Vignette : l’objet absent (NoSuchKey) n’est pas une erreur.
 * Un PDF sans vignette repart sur le fichier pour la fabriquer.
 * Une image sans fichier est introuvable : l’écran retombe sur l’icône.
 */
export async function decideThumbnail(input: {
  path: string;
  pdf: boolean;
  inlineSafe: boolean;
  thumbReady: Set<string>;
  sign: (path: string) => Promise<string>;
  probe?: (url: string) => Promise<boolean>;
}): Promise<ThumbDecision> {
  const signOrNull = async (filePath: string) => {
    try {
      return await input.sign(filePath);
    } catch (error) {
      if (isMissingStorageError(error)) return null;
      throw error;
    }
  };

  if (!input.pdf) {
    if (!input.inlineSafe) return { step: "unsupported" };
    const url = await signOrNull(input.path);
    if (!url) return { step: "missing" };
    return { step: "redirect", url };
  }

  const stored = thumbStoragePath(input.path);
  if (!input.thumbReady.has(stored)) {
    const thumbUrl = await signOrNull(stored);
    if (thumbUrl) {
      const ok = input.probe ? await input.probe(thumbUrl).catch(() => false) : true;
      if (ok) input.thumbReady.add(stored);
    }
  }
  if (input.thumbReady.has(stored)) {
    const url = await signOrNull(stored);
    if (url) return { step: "redirect", url };
    input.thumbReady.delete(stored);
  }
  const sourceUrl = await signOrNull(input.path);
  if (!sourceUrl) return { step: "missing" };
  return { step: "raster", sourceUrl };
}

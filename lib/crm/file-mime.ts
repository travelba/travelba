import { isInlineSafeFile } from "@/lib/crm/files-access";

/**
 * Type utile quand le fichier est arrivé sans type, ou en binaire générique.
 * L’extension du nom, puis celle du chemin, décident.
 */
const EXTENSION_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  txt: "text/plain",
  eml: "message/rfc822",
};

export function isGenericMime(mime: string | null | undefined) {
  const base = String(mime || "").split(";")[0].trim().toLowerCase();
  return !base || base === "application/octet-stream" || base === "binary/octet-stream";
}

/** Dernier segment, extension en minuscules. Null si l’extension n’est pas dans la table. */
export function mimeFromExtension(nameOrPath: string | null | undefined) {
  const segment = String(nameOrPath || "").split(/[/\\?#]/).pop() || "";
  const dot = segment.lastIndexOf(".");
  if (dot <= 0) return null;
  return EXTENSION_MIME[segment.slice(dot + 1).toLowerCase()] || null;
}

/**
 * Garde un type précis. Vide ou `application/octet-stream` : déduit de l’extension
 * du nom, puis du chemin. Sinon le binaire générique reste.
 */
export function resolveStoredMime(mime: string | null | undefined, ...hints: Array<string | null | undefined>) {
  const base = String(mime || "").split(";")[0].trim().toLowerCase();
  if (!isGenericMime(base)) return base;
  for (const hint of hints) {
    const guessed = mimeFromExtension(hint);
    if (guessed) return guessed;
  }
  return base || "application/octet-stream";
}

/**
 * pdf, image, ou other.
 * Un PDF (extension ou type déduit) n’est jamais une image, même si le type reçu dit image.
 */
export function documentKindFromType(name: string | null | undefined, mime: string | null | undefined) {
  const file = String(name || "").split(/[/\\]/).pop() || "";
  if (/\.pdf$/i.test(file)) return "pdf";
  const resolved = resolveStoredMime(mime, file);
  if (resolved === "application/pdf") return "pdf";
  if ((resolved.startsWith("image/") && resolved !== "image/svg+xml") || /\.(png|jpe?g|gif|webp|heic|heif)$/i.test(file)) {
    return "image";
  }
  return "other";
}

/** Dernier segment du chemin, sans le préfixe horaire `1739700159725-`. */
export function fileNameFromStoragePath(path: string | null | undefined) {
  const segment = String(path || "").split(/[/\\]/).pop()?.trim() || "";
  const stripped = segment.replace(/^\d{10,}-/, "");
  return stripped || "document";
}

function encodeRfc5987(value: string) {
  return encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** `filename` ASCII et `filename*` UTF-8. Les retours ligne et les guillemets ne passent pas. */
export function contentDisposition(kind: "inline" | "attachment", filename: string) {
  const unicode = filename.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").trim().slice(0, 180) || "document";
  const ascii =
    unicode
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, "_")
      .trim() || "document";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(unicode)}`;
}

/**
 * En-têtes d’un fichier CRM. Le type stocké générique est remplacé avant le choix
 * inline / téléchargement, et le nom vient du paramètre ou du chemin.
 */
export function servedFileHeaders(input: {
  path: string;
  storedType?: string | null;
  name?: string | null;
  download?: boolean;
}) {
  const requested = String(input.name || "").trim();
  const filename = requested || fileNameFromStoragePath(input.path);
  const contentType = resolveStoredMime(input.storedType, requested, input.path);
  const disposition: "inline" | "attachment" =
    input.download || !isInlineSafeFile(input.path, contentType) ? "attachment" : "inline";
  return {
    contentType,
    filename,
    disposition,
    contentDisposition: contentDisposition(disposition, filename),
  };
}

import { MAX_UPLOAD_BYTES, UPLOAD_EMPTY_ERROR, UPLOAD_SIZE_ERROR } from "./upload-policy";

/** Type lu sur les octets, pas sur le type annoncé par le navigateur. */
export type SniffedStepFile = {
  mime: string;
  label: "PDF" | "Image" | "E-mail";
};

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heif"]);

function ascii(bytes: Uint8Array, start: number, end: number) {
  let out = "";
  for (let i = start; i < end && i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function heic(bytes: Uint8Array) {
  if (bytes.length < 12 || ascii(bytes, 4, 8) !== "ftyp") return false;
  return HEIC_BRANDS.has(ascii(bytes, 8, 12).toLowerCase());
}

/** Un .eml : en-têtes RFC822 en tête de fichier, pas un binaire déguisé. */
function eml(bytes: Uint8Array) {
  if (bytes.length < 30) return false;
  const head = bytes.subarray(0, Math.min(bytes.length, 4096));
  for (const byte of head) {
    if (byte === 0) return false;
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(head);
  const lines = text.split(/\r?\n/).slice(0, 20);
  const header =
    /^(from:|from |return-path:|received:|mime-version:|date:|subject:|to:|delivered-to:|content-type:|message-id:|dkim-signature:)/i;
  return lines.filter((line) => header.test(line.trim())).length >= 2;
}

export function sniffStepFile(bytes: Uint8Array): SniffedStepFile | null {
  if (bytes.length >= 5 && ascii(bytes, 0, 4) === "%PDF") return { mime: "application/pdf", label: "PDF" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", label: "Image" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", label: "Image" };
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return { mime: "image/webp", label: "Image" };
  }
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")) {
    return { mime: "image/gif", label: "Image" };
  }
  if (heic(bytes)) return { mime: "image/heic", label: "Image" };
  if (eml(bytes)) return { mime: "message/rfc822", label: "E-mail" };
  return null;
}

export function inspectStepUpload(
  bytes: Uint8Array
): { ok: true; file: SniffedStepFile } | { ok: false; reason: string } {
  if (!bytes.length) return { ok: false, reason: UPLOAD_EMPTY_ERROR };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, reason: UPLOAD_SIZE_ERROR };
  const file = sniffStepFile(bytes);
  if (!file) {
    return { ok: false, reason: "Fichier illisible ou format non reconnu. PDF, image ou e-mail .eml." };
  }
  return { ok: true, file };
}

/** Nom affiché à l’agent : pas de chemin, pas de caractère de contrôle. */
export function stepFileLabel(name: string) {
  const base = name.split(/[/\\]/).pop() || "document";
  return base.replace(/[\u0000-\u001f]+/g, "").trim().slice(0, 80) || "document";
}

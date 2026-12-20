import { isVoiceNotePath } from "./whatsapp-inbox";

/** Nom de fichier d’une pièce WhatsApp, sans le chemin ni la requête. */
export function whatsappAttachmentName(path: string | null | undefined) {
  const file = (path || "").split("?")[0] || "";
  const base = file.split("/").filter(Boolean).at(-1) || "";
  return base.trim();
}

export function isWhatsappAttachmentPath(path: string | null | undefined) {
  const value = (path || "").trim();
  if (!value || isVoiceNotePath(value)) return false;
  return true;
}

export function whatsappAttachmentLabel(path: string | null | undefined) {
  const name = whatsappAttachmentName(path);
  if (!name) return "Pièce jointe";
  if (/\.pdf$/i.test(name)) return name;
  return name;
}

export function whatsappAttachmentHref(path: string | null | undefined) {
  const value = (path || "").trim();
  if (!value || value.includes("..") || /^https?:/i.test(value)) return null;
  return `/api/files?path=${encodeURIComponent(value)}`;
}

export function ticketDocumentId(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const id = (payload as { document_id?: unknown }).document_id;
  return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

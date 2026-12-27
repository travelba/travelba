/** Citation WhatsApp (swipe-to-reply) : Twilio envoie OriginalRepliedMessageSid. */

export const QUOTED_CONTEXT_PREFIX = "[Le client répond en citant le message :";

export function originalRepliedSid(params: Record<string, string> | URLSearchParams) {
  const raw =
    params instanceof URLSearchParams
      ? params.get("OriginalRepliedMessageSid")
      : params.OriginalRepliedMessageSid;
  return (raw || "").trim();
}

export function quotedContextLine(quoted: string | null | undefined) {
  const body = (quoted || "").replace(/\s+/g, " ").trim();
  if (!body) return "";
  return `${QUOTED_CONTEXT_PREFIX} "${body.slice(0, 800)}"]`;
}

export function withQuotedContext(message: string, quoted: string | null | undefined) {
  const line = quotedContextLine(quoted);
  if (!line) return message;
  const text = (message || "").trim();
  return text ? `${text}\n${line}` : line;
}

export function quotedBodyFromHistory(
  sid: string,
  rows: { twilio_sid?: string | null; body?: string | null }[]
) {
  const needle = sid.trim();
  if (!needle) return null;
  const hit = rows.find((row) => (row.twilio_sid || "").trim() === needle);
  const body = (hit?.body || "").trim();
  return body || null;
}

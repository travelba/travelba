import { parisMoment } from "../crm/concierge-when";
import { CONCIERGE_CHAT_SIGNATURE } from "../crm/whatsapp";
import { formatWhatsappText, stripChatSignature } from "../crm/concierge-whatsapp-format";

export const CONCIERGE_MAX_BUBBLES = 1;
export const CONCIERGE_MAX_BUBBLE_CHARS = 3500;
export const CONCIERGE_BUBBLE_DELAY_MS = 1200;

export type BubbleLang = "fr" | "en" | "he";

export type BubbleHistory = {
  direction: "inbound" | "outbound";
  at?: string | null;
};

const GREETING = /^(?:bonjour|hello|שלום)\b[^,\n]*,\s*/i;

/** Premier message du jour à Paris : salutation. La signature, elle, ferme chaque réponse. */
export function conciergeOpening(history: BubbleHistory[] | undefined, now: Date) {
  const outbound = (history || []).filter((row) => row.direction === "outbound" && (row.at || row.direction));
  if (!outbound.length) return true;
  const today = parisMoment(now).date;
  const dated = outbound.filter((row) => row.at);
  if (!dated.length) return false;
  return dated.every((row) => {
    const at = new Date(row.at || "");
    if (Number.isNaN(at.getTime())) return false;
    return parisMoment(at).date !== today;
  });
}

function stripSignature(text: string) {
  return stripChatSignature(
    text
      .replace(/\s+$/u, "")
      .split("\n")
      .filter((line) => !/^le concierge(?:\s*-\s*travel ba)?\.?$/i.test(line.trim()))
      .join("\n")
      .trim()
  );
}

function lowerFirst(text: string, lang: BubbleLang) {
  if (lang === "he") return text;
  const lowered = text.replace(/^(\p{Lu})/u, (char) => char.toLocaleLowerCase(lang === "en" ? "en" : "fr"));
  if (lang === "en") return lowered.replace(/^i\b/, "I");
  return lowered;
}

function greet(firstName: string, lang: BubbleLang) {
  const name = firstName.trim();
  if (lang === "en") return name ? `Hello ${name},` : "Hello,";
  if (lang === "he") return name ? `שלום ${name},` : "שלום,";
  return name ? `Bonjour ${name},` : "Bonjour,";
}

function clip(text: string) {
  if (text.length <= CONCIERGE_MAX_BUBBLE_CHARS) return text;
  return `${text.slice(0, CONCIERGE_MAX_BUBBLE_CHARS - 1).trim()}…`;
}

/**
 * Une réponse complète tient dans un seul message WhatsApp.
 * À l’ouverture du jour, le message salue. La signature « Le Concierge - Travel BA » ferme chaque envoi.
 */
export function packBubbles(input: {
  text: string;
  opening: boolean;
  firstName: string;
  lang: BubbleLang;
  block?: boolean;
}) {
  const raw = formatWhatsappText(input.text);
  if (!raw) return [];
  let body = stripSignature(raw).replace(GREETING, "").trim();
  if (!body) return [];
  if (input.opening && !input.block && !/^https?:\/\//i.test(body)) {
    const hello = greet(input.firstName, input.lang);
    const firstLine = body.split("\n")[0] || body;
    if (!/^(bonjour|hello|שלום)\b/i.test(firstLine)) {
      const rest = body.slice(firstLine.length);
      body = `${hello} ${lowerFirst(firstLine, input.lang)}${rest}`;
    }
  }
  const signed = `${clip(body)}\n${CONCIERGE_CHAT_SIGNATURE}`;
  return [signed];
}

import { CONCIERGE_CHAT_SIGNATURE } from "./whatsapp";

const SIGNATURE_TAIL = /(?:^|[\s\n])le concierge(?:\s*-\s*travel ba)?\.?[ \t]*$/i;

const ADVISOR_NAME =
  /\b(?:avec|à|a|chez|with|to)\s+(?:Benjamin|Rapha[eë]l|Raphael)\b/gi;

/** Jamais le prénom d’un conseiller. Le prénom du client, lui, reste. */
export function scrubAdvisorNames(text: string) {
  return text
    .replace(/Je vérifie avec Benjamin\.?/gi, "Je vérifie avec votre conseiller Travel BA.")
    .replace(/Je transmets à Benjamin\.?/gi, "Je transmets à l’équipe Travel BA.")
    .replace(/I’ll check with Benjamin\.?/gi, "I’ll check with your Travel BA advisor.")
    .replace(/I’m passing this to Benjamin\.?/gi, "I’m passing this to the Travel BA team.")
    .replace(ADVISOR_NAME, (match) =>
      /benjamin|rapha/i.test(match) && /avec|with|chez/i.test(match)
        ? match.replace(/Benjamin|Rapha[eë]l|Raphael/i, "votre conseiller Travel BA")
        : match.replace(/Benjamin|Rapha[eë]l|Raphael/i, "l’équipe Travel BA")
    );
}

/** Gras Markdown, titres et liens cassés : WhatsApp ne les lit pas. Les retours à la ligne restent. */
const IMAGE_URL =
  /https:\/\/[^\s]+(?:cloudfront\.net|\.jpe?g|\.png|\.webp)(?:\?[^\s]*)?/gi;

/** Une photo part en média. L’URL brute ne reste pas dans le texte WhatsApp. */
export function stripHotelImageUrls(text: string) {
  return text
    .replace(IMAGE_URL, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function formatWhatsappText(text: string) {
  let out = scrubAdvisorNames(stripHotelImageUrls(text.replace(/\r\n/g, "\n")));
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 $2");
  out = out.replace(/^#{1,6}\s+/gm, "");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "*$1*");
  out = out.replace(/__([^_\n]+)__/g, "*$1*");
  out = out.replace(/\*\*/g, "");
  out = out.replace(/`([^`\n]+)`/g, "$1");
  out = out.replace(/`/g, "");
  out = out
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Toute signature de fin, y compris collée à une URL, est retirée. */
export function stripChatSignature(body: string) {
  let text = body.replace(/\s+$/u, "");
  while (SIGNATURE_TAIL.test(text)) {
    text = text.replace(SIGNATURE_TAIL, "").replace(/\s+$/u, "");
  }
  return text.trim();
}

export function withUniqueChatSignature(body: string) {
  const formatted = formatWhatsappText(stripChatSignature(body));
  if (!formatted) return CONCIERGE_CHAT_SIGNATURE;
  return `${formatted}\n\n${CONCIERGE_CHAT_SIGNATURE}`;
}

export function asksHotelPhotos(message: string) {
  const text = message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  if (!/\b(photo|photos|image|images|visuel|galerie)\b/.test(text)) return false;
  return /\b(chambre|chambres|hotel|palace|suite|suites)\b/.test(text) || /\b(tu as|vous avez|avez-vous|montre|montrer|envoie|envoyer|voir)\b/.test(text);
}

export function isShortAck(message: string) {
  const text = message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const token =
    /^(oui|yes|ok|okay|ouais|d'accord|parfait|tres bien|c'est bon|vas-y|allez-y|ok merci|oui merci|parfait merci|d'accord merci|oui,? transmettre)$/;
  if (token.test(text)) return true;
  const parts = text.split(" ").filter(Boolean);
  return parts.length > 1 && parts.every((part) => token.test(part));
}

export function lastOutboundAskedConfirm(history: { direction: string; body: string }[]) {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const row = history[i];
    if (row?.direction !== "outbound") continue;
    const body = row.body || "";
    if (/quelle option/i.test(body)) return false;
    return /souhaitez-vous que je (?:transmette|prepare|pr[ée]pare|organise)|transmettre cette demande|rien n['’]est (?:r[ée]serv[ée]|command[ée]|envoy[ée])|je peux (?:pr[ée]parer|organiser)|dois-je (?:retenir|transmettre)|je confirme/i.test(
      body
    );
  }
  return false;
}

export function publicHotelPhoto(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (/supabase\.co|token=|X-Amz-|signature=/i.test(parsed.toString())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function uniquePhotoUrls(urls: Array<string | null | undefined>, cap = 4) {
  const out: string[] = [];
  for (const raw of urls) {
    const url = publicHotelPhoto(raw);
    if (!url || out.includes(url)) continue;
    out.push(url);
    if (out.length >= cap) break;
  }
  return out;
}

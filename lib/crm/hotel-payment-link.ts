import { htmlLinkLines, unfoldMail } from "./nested-mail";
import { isAccorPaymentHost, isCmiPaymentHost, isPaymentUrl, redactPaymentUrl, unwrapTrackingUrl } from "./payment-url";

/** Réponse d’hôtel à une demande de lien, sans URL exploitable. */
export const PAYMENT_LINK_MISSING = "Réponse reçue, lien introuvable";

const FACTS_LINE = /^Lien de paiement : .+$/;

export type HotelPaymentFacts = {
  url: string | null;
  amountCents: number | null;
  currency: string | null;
  holder: string | null;
  requestNumber: string | null;
  deadline: string | null;
};

export type PaymentRereadPlan = {
  link: string | null;
  body: string;
  write: boolean;
  statut: "serait enregistré" | "enregistré" | "déjà enregistré" | "lien introuvable" | "inchangé" | "serait remplacé" | "remplacé";
  hote: string | null;
  lienMasque: string | null;
  montant: string | null;
  devise: string | null;
  titulaire: string | null;
  demande: string | null;
  limite: string | null;
};

const EMPTY_FACTS: HotelPaymentFacts = {
  url: null,
  amountCents: null,
  currency: null,
  holder: null,
  requestNumber: null,
  deadline: null,
};

export function isOutlookMsgFile(mime?: string | null, name?: string | null, raw?: string | Uint8Array) {
  const type = (mime || "").toLowerCase();
  const file = (name || "").toLowerCase();
  if (file.endsWith(".msg") || type.includes("ms-outlook") || type.includes("outlook")) return true;
  if (!raw || typeof raw === "string") return false;
  return raw.length >= 4 && raw[0] === 0xd0 && raw[1] === 0xcf && raw[2] === 0x11 && raw[3] === 0xe0;
}

/** Texte lisible d’un .msg simple : chaînes UTF-16 et latin, sans décompresser le RTF. */
export function textOfOutlookMsg(raw: string | Uint8Array) {
  const bytes = typeof raw === "string" ? Buffer.from(raw) : Buffer.from(raw);
  const chunks = [bytes.toString("utf16le"), bytes.toString("latin1")];
  const texts: string[] = [];
  for (const chunk of chunks) {
    const readable = chunk.replace(/[^\t\n\r\x20-\x7E\u00A0-\u024F]/g, " ").replace(/[ ]{2,}/g, " ");
    if (/https?:\/\//i.test(readable) || /amount|montant|request|demande|deadline/i.test(readable)) texts.push(readable);
  }
  return texts.join("\n");
}

/** Corps d’un .eml, ou texte d’un .msg quand il est en clair. */
export function textOfAttachedMail(raw: string | Uint8Array, mime?: string | null, name?: string | null) {
  if (isOutlookMsgFile(mime, name, raw)) return textOfOutlookMsg(raw);
  const unfolded = unfoldMail(raw, { hrefs: true });
  const hrefs = htmlLinkLines(typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8"));
  return [unfolded.texts.join("\n"), hrefs].filter(Boolean).join("\n");
}

function moneyCents(raw: string) {
  const compact = raw.replace(/\s/g, "");
  let normalized = compact;
  if (compact.includes(",") && compact.includes(".")) {
    normalized =
      compact.lastIndexOf(",") > compact.lastIndexOf(".")
        ? compact.replace(/\./g, "").replace(",", ".")
        : compact.replace(/,/g, "");
  } else if (compact.includes(",")) normalized = compact.replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(compact)) normalized = compact.replace(/\./g, "");
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) return null;
  return Math.round(value * 100);
}

function currencyOf(token: string) {
  const clean = token.trim().toUpperCase();
  if (clean === "€" || clean === "EUR") return "EUR";
  if (clean === "$" || clean === "USD") return "USD";
  if (clean === "£" || clean === "GBP") return "GBP";
  if (/^[A-Z]{3}$/.test(clean)) return clean;
  return null;
}

const AMOUNT =
  /(?:(?:montant|amount|total)(?:\s+to\s+be\s+paid|\s+[àa]\s+r[eé]gler|\s+due)?\s*[:.]?\s*)?(?:(EUR|USD|GBP|€|\$|£)\s*)?(\d{1,3}(?:[ \u00a0.,]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{2})?)\s*(EUR|USD|GBP|€|\$|£)?/i;

function readAmount(text: string) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim());
  const preferred = lines.filter((line) => /montant|amount|total|to be paid|[àa] r[eé]gler|\bdue\b/i.test(line));
  for (const line of [...preferred, ...lines]) {
    const match = line.match(AMOUNT);
    if (!match) continue;
    const cents = moneyCents(match[2] || "");
    const currency = currencyOf(match[3] || "") || currencyOf(match[1] || "");
    if (cents == null || !currency) continue;
    return { amountCents: cents, currency };
  }
  return { amountCents: null, currency: null };
}

function readRequestNumber(text: string) {
  const match = text.match(
    /(?:request|demande)\s*n[°ºo.]?(?:\s*n[°ºo.])?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,30})/i
  );
  const value = (match?.[1] || "").replace(/[.,;]+$/, "");
  if (!value || /^\d{1,2}$/.test(value)) return null;
  return value.slice(0, 40);
}

function readHolder(text: string) {
  const labeled = text.match(/(?:cardholder|titulaire|guest(?:\s+name)?|nom)\s*[:]\s*([^\n,]{2,80})/i);
  const dear = text.match(/\bdear\s+(?:mr|mrs|ms|miss|mme|madame|monsieur|m)\.?\s+([^\n,<]{2,80})/i);
  const raw = (labeled?.[1] || dear?.[1] || "").replace(/\s+/g, " ").trim().replace(/[.,;]+$/, "");
  if (!raw || /^(team|équipe|madame,|monsieur,)$/i.test(raw)) return null;
  return raw.slice(0, 80);
}

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  janvier: 1,
  fevrier: 2,
  février: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  aout: 8,
  août: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  decembre: 12,
  décembre: 12,
};

function isoDate(year: number, month: number, day: number) {
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2020 || year > 2100) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function readDeadline(text: string) {
  const window = text.match(
    /(?:deadline|expire[sd]?|valid until|until|avant(?:\s+le)?|date limite|à payer avant|a payer avant)[^.\n]{0,80}/i
  );
  const slice = window?.[0] || "";
  const numeric = slice.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (numeric) return isoDate(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));
  const named = slice.match(/(\d{1,2})\s+([A-Za-zàâéèêëîïôùûüç]+)\s+(\d{4})/);
  if (!named) return null;
  const month = MONTHS[named[2].toLowerCase()];
  if (!month) return null;
  return isoDate(Number(named[3]), month, Number(named[1]));
}

function firstPaymentUrl(text: string) {
  const found = text.match(/https:\/\/[^\s<>"')\]]+/gi) || [];
  const clean = found
    .map((url) => url.replace(/&amp;/gi, "&").replace(/[.,;]+$/, ""))
    .filter((url) => url.length < 2000 && !/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url));
  const opened = clean.map((url) => unwrapTrackingUrl(url));
  return opened.find((url) => isCmiPaymentHost(url)) || opened.find((url) => isPaymentUrl(url)) || null;
}

function looksLikeAccor(text: string, url: string | null) {
  if (url && isAccorPaymentHost(url)) return true;
  return /confirmation of your request|confirmation de votre demande|link\.all\.com/i.test(text);
}

/** Lien, et, pour un mail Accor, montant, devise, titulaire, numéro de demande et date limite. */
export function readHotelPayment(text: string): HotelPaymentFacts {
  const url = firstPaymentUrl(text);
  if (!looksLikeAccor(text, url)) return { ...EMPTY_FACTS, url };
  const amount = readAmount(text);
  return {
    url,
    amountCents: amount.amountCents,
    currency: amount.currency,
    holder: readHolder(text),
    requestNumber: readRequestNumber(text),
    deadline: readDeadline(text),
  };
}

function formatAmount(cents: number, currency: string) {
  const value = (cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value} ${currency}`;
}

function formatDeadline(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day))
  );
}

export function paymentFactsLine(facts: HotelPaymentFacts) {
  if (!facts.url || !isAccorPaymentHost(facts.url)) return null;
  const bits: string[] = [];
  if (facts.amountCents != null && facts.currency) bits.push(formatAmount(facts.amountCents, facts.currency));
  if (facts.requestNumber) bits.push(`demande N° ${facts.requestNumber}`);
  if (facts.holder) bits.push(facts.holder);
  if (facts.deadline) bits.push(`avant le ${formatDeadline(facts.deadline)}`);
  if (!bits.length) return null;
  return `Lien de paiement : ${bits.join(" · ")}`;
}

/** Ajoute ou remplace la ligne de faits. L’URL n’y entre pas. Sans fait nouveau, le texte reste. */
export function mergePaymentFacts(body: string, facts: HotelPaymentFacts) {
  const line = paymentFactsLine(facts);
  const current = body.trim();
  if (!line) return { body: current, changed: false };
  const kept = current
    .split(/\r?\n/)
    .filter((row) => !FACTS_LINE.test(row.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const next = kept ? `${kept}\n\n${line}` : line;
  return { body: next, changed: next !== current };
}

export function paymentReplyLabel(input: { kind: string; replied: boolean; link: string | null }) {
  if (input.kind !== "payment_link" || !input.replied) return null;
  if ((input.link || "").trim()) return null;
  return PAYMENT_LINK_MISSING;
}

function shownFacts(facts: HotelPaymentFacts, link: string | null) {
  const amount =
    facts.amountCents != null && facts.currency ? formatAmount(facts.amountCents, facts.currency).replace(` ${facts.currency}`, "") : null;
  return {
    hote: link ? link.replace(/^https?:\/\//i, "").split("/")[0]?.replace(/\.$/, "").toLowerCase() || null : null,
    lienMasque: link ? redactPaymentUrl(link) : null,
    montant: amount,
    devise: facts.currency,
    titulaire: facts.holder,
    demande: facts.requestNumber,
    limite: facts.deadline,
  };
}

/**
 * Ce que la relecture écrirait. Un lien déjà enregistré n’est pas remplacé.
 * La même lecture une seconde fois ne propose plus d’écriture.
 */
export function planPaymentReread(input: {
  storedLink: string | null;
  storedBody: string;
  source: string;
  apercu: boolean;
  /** Remplace un lien déjà enregistré, par exemple la connexion HERA. */
  remplacer?: boolean;
}): PaymentRereadPlan {
  const facts = readHotelPayment(input.source);
  const stored = (input.storedLink || "").trim();
  const found = (facts.url || "").trim();
  const replace = input.remplacer === true && Boolean(found) && found !== stored;
  const blocked = Boolean(stored) && Boolean(found) && stored !== found && !replace;
  const link = replace ? found : blocked ? stored : stored || found || null;
  const accor = Boolean(link && isAccorPaymentHost(link));
  const merged = mergePaymentFacts(input.storedBody, accor && !blocked && !replace ? { ...facts, url: link } : { ...EMPTY_FACTS });
  const fillLink = Boolean(found) && !stored;
  const fillBody = !blocked && !replace && merged.changed;
  const wouldChange = fillLink || fillBody || replace;
  let statut: PaymentRereadPlan["statut"] = "inchangé";
  if (!link) statut = "lien introuvable";
  else if (replace) statut = input.apercu ? "serait remplacé" : "remplacé";
  else if (!wouldChange || blocked) statut = "déjà enregistré";
  else statut = input.apercu ? "serait enregistré" : "enregistré";
  return {
    link,
    body: wouldChange && !blocked && !replace ? merged.body : input.storedBody.trim(),
    write: !input.apercu && wouldChange && !blocked,
    statut,
    ...shownFacts(accor ? { ...facts, url: link } : facts, link),
  };
}

import { checkoutAmount } from "./hotel-charge-page";
import { parseMoneyToCents } from "./hotel-arrival";

export type ChargeSelectors = {
  numero: string;
  expiration: string;
  cvc: string;
  valider: string;
};

export type CodedCheckout = {
  source: "code" | "ia";
  cents: number;
  currency: string;
  selectors: ChargeSelectors;
};

export type UnknownCheckout = {
  doute?: boolean;
  montant?: string | null;
  devise?: string | null;
  date?: string | null;
  numero?: string | null;
  expiration?: string | null;
  cvc?: string | null;
  valider?: string | null;
};

const CODED: ChargeSelectors = {
  numero: 'input[autocomplete="cc-number"]',
  expiration: 'input[autocomplete="cc-exp"], input[autocomplete="cc-exp-month"]',
  cvc: 'input[autocomplete="cc-csc"]',
  valider: 'button[type="submit"], input[type="submit"]',
};

/** DOM sans scripts, sans valeurs saisies, sans adresses. L’IA ne reçoit que ça. */
export function cleanChargeDom(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/\s(?:value|placeholder)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:src|href|action)\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6000);
}

/** Hôte seul. Le chemin et la query du lien ne partent pas. */
export function chargeHostOnly(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== "https:" && !/^https?:$/.test(parsed.protocol)) return null;
    if (parsed.protocol === "http:" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return null;
    return parsed.host;
  } catch {
    return null;
  }
}

export function safeChargeSelector(value: string | null | undefined) {
  const sel = (value || "").trim();
  if (sel.length < 2 || sel.length > 80) return null;
  if (/[;{}<>\\]|javascript:|url\(/i.test(sel)) return null;
  if (!/^[A-Za-z#.\[][\w\-#.\[\]="' :,\]]+$/.test(sel)) return null;
  return sel;
}

export function codedCheckout(html: string, text: string): CodedCheckout | null {
  const money = checkoutAmount(text);
  if (money.cents == null || !money.currency) return null;
  const autos = [...html.matchAll(/autocomplete\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1].toLowerCase());
  const ready = autos.includes("cc-number") && (autos.includes("cc-exp") || autos.includes("cc-exp-month")) && autos.includes("cc-csc");
  if (!ready) return null;
  return { source: "code", cents: money.cents, currency: money.currency, selectors: CODED };
}

/** Le montant annoncé par l’IA doit être écrit sur la page. Sinon, doute. */
export function acceptUnknownReading(text: string, raw: UnknownCheckout): CodedCheckout | { doute: string } {
  if (raw.doute === true) return { doute: "La page n’est pas assez claire." };
  const hostSelectors = [raw.numero, raw.expiration, raw.cvc, raw.valider].map(safeChargeSelector);
  if (hostSelectors.some((sel) => !sel)) return { doute: "Sélecteurs illisibles." };
  const [numero, expiration, cvc, valider] = hostSelectors as [string, string, string, string];
  const code = (raw.devise || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return { doute: "Devise illisible." };
  const cents = parseMoneyToCents(raw.montant || "");
  if (cents == null) return { doute: "Montant illisible." };
  const digits = String(raw.montant || "").replace(/[^\d]/g, "");
  const pageDigits = text.replace(/[^\d]/g, "");
  if (!digits || !pageDigits.includes(digits)) return { doute: "Le montant lu n’est pas sur la page." };
  if (raw.date && !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return { doute: "Date illisible." };
  return { source: "ia", cents, currency: code, selectors: { numero, expiration, cvc, valider } };
}

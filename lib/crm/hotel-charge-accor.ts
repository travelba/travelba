/**
 * Page de paiement Accor (hera.accor.com).
 * Le montant doit être en euros et égal au séjour. Les champs carte sont dans
 * l’iframe du prestataire. Le numéro ne sort pas de ce module : il n’y est pas.
 */

import { CHARGE_FX_TOLERANCE, convertedChargeCents, parseMoneyToCents } from "./hotel-arrival";
import { checkoutAmount } from "./hotel-charge-page";
import { isHeraAdvisorLoginUrl } from "./payment-url";

export type AccorFrame = {
  url: string;
  name: string;
  title: string;
  html: string;
};

export type AccorField = {
  role: "holder" | "numero" | "expiration" | "cvc";
  target: "main" | "frame";
  frameHint: string;
  selector: string;
};

export function isHeraAccorHost(url: string) {
  try {
    const host = new URL(url).hostname.replace(/\.$/, "").toLowerCase();
    return host === "hera.accor.com" || host.endsWith(".hera.accor.com");
  } catch {
    return false;
  }
}

/** Hera, ou une maquette locale. Jamais un site réel autre que hera.accor.com. */
export function isHeraAccorTarget(url: string) {
  if (isHeraAccorHost(url)) return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:") return false;
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return false;
    return parsed.searchParams.get("simulate") === "hera";
  } catch {
    return false;
  }
}

export function accorNeedsCookie(html: string) {
  return /onetrust-accept-btn-handler|didomi-notice-agree-button|tout accepter|accept all cookies/i.test(html);
}

export function accorFrameRole(frame: AccorFrame): "numero" | "expiration" | "cvc" | null {
  const label = `${frame.url} ${frame.name} ${frame.title}`.toLowerCase();
  if (/security code|security-code|cvc|cvv|csc/.test(label)) return "cvc";
  if (/expir|expiry/.test(label)) return "expiration";
  if (/card number|card-number|cardnumber/.test(label)) return "numero";
  const html = frame.html.toLowerCase();
  if (/autocomplete\s*=\s*["']cc-number["']/.test(html) || /encryptedcardnumber/.test(html)) return "numero";
  if (/autocomplete\s*=\s*["']cc-exp/.test(html) || /encryptedexpiry/.test(html)) return "expiration";
  if (/autocomplete\s*=\s*["']cc-csc["']|autocomplete\s*=\s*["']cc-cvc["']|encryptedsecuritycode/.test(html)) return "cvc";
  return null;
}

function selectorFor(role: "numero" | "expiration" | "cvc", html: string) {
  const lower = html.toLowerCase();
  if (role === "numero" && /cc-number/.test(lower)) return 'input[autocomplete="cc-number"]';
  if (role === "expiration" && /cc-exp/.test(lower)) return 'input[autocomplete="cc-exp"], input[autocomplete="cc-exp-month"]';
  if (role === "cvc" && /cc-csc|cc-cvc/.test(lower)) return 'input[autocomplete="cc-csc"], input[autocomplete="cc-cvc"]';
  return "input";
}

/** Titulaire sur la page, numéro / expiration / CVC dans les iframes du prestataire. */
export function planAccorFields(html: string, frames: AccorFrame[]): AccorField[] {
  const fields: AccorField[] = [];
  if (/autocomplete\s*=\s*["']cc-name["']/i.test(html)) {
    fields.push({ role: "holder", target: "main", frameHint: "", selector: 'input[autocomplete="cc-name"]' });
  }
  for (const frame of frames) {
    const role = accorFrameRole(frame);
    if (!role || fields.some((field) => field.role === role)) continue;
    fields.push({
      role,
      target: "frame",
      frameHint: frame.name || frame.title || frame.url,
      selector: selectorFor(role, frame.html),
    });
  }
  const roles = new Set(fields.map((field) => field.role));
  if (!roles.has("numero") && /autocomplete\s*=\s*["']cc-number["']/i.test(html)) {
    fields.push({ role: "numero", target: "main", frameHint: "", selector: 'input[autocomplete="cc-number"]' });
  }
  if (!roles.has("expiration") && /autocomplete\s*=\s*["']cc-exp/i.test(html)) {
    fields.push({
      role: "expiration",
      target: "main",
      frameHint: "",
      selector: 'input[autocomplete="cc-exp"], input[autocomplete="cc-exp-month"]',
    });
  }
  if (!roles.has("cvc") && /autocomplete\s*=\s*["']cc-csc["']|autocomplete\s*=\s*["']cc-cvc["']/i.test(html)) {
    fields.push({ role: "cvc", target: "main", frameHint: "", selector: 'input[autocomplete="cc-csc"]' });
  }
  return fields;
}

export function accorFieldsReady(fields: AccorField[]) {
  const roles = new Set(fields.map((field) => field.role));
  return roles.has("numero") && roles.has("expiration") && roles.has("cvc");
}

export function readAccorAmount(text: string) {
  return checkoutAmount(text);
}

const AMOUNT_WORD =
  /(\d[\d\s\u00a0\u202f.]*(?:[.,]\d{2})?)\s*(€|eur|mad|dh|dhs|dirhams?)|(€|eur|mad)\s*(\d[\d\s\u00a0\u202f.]*(?:[.,]\d{2})?)/gi;

export type AccorMoney = { cents: number; currency: string };

function moneyCode(token: string) {
  const word = token.toLowerCase();
  if (word === "€" || word === "eur") return "EUR";
  if (word === "mad" || word === "dh" || word === "dhs" || word.startsWith("dirham")) return "MAD";
  return null;
}

/** Tous les montants lisibles, y compris « 663,00 € », l’espace insécable et « DH ». */
export function readAccorMoney(text: string): AccorMoney[] {
  const found: AccorMoney[] = [];
  for (const match of text.matchAll(AMOUNT_WORD)) {
    const raw = match[1] || match[4] || "";
    const code = moneyCode(match[2] || match[3] || "");
    const cents = parseMoneyToCents(raw);
    if (!code || cents == null) continue;
    if (found.some((row) => row.cents === cents && row.currency === code)) continue;
    found.push({ cents, currency: code });
  }
  return found;
}

export type AccorAmountChoice =
  | AccorMoney
  | { empty: true }
  | { refuse: "montant" | "devise" | "plafond"; note: string };

/**
 * EUR égal au séjour et au plafond, même s’il y a d’autres chiffres.
 * MAD seulement si le taux de la réservation le ramène au séjour, sans dépasser le plafond en euros.
 */
export function chooseAccorAmount(
  text: string,
  input: { stayCents: number; ceilingCents: number; unitsPerEur?: number | null }
): AccorAmountChoice {
  const found = readAccorMoney(text);
  if (!found.length) return { empty: true };
  const euros = found.filter((row) => row.currency === "EUR");
  const same = euros.find((row) => row.cents === input.stayCents && row.cents === input.ceilingCents);
  if (same) return same;
  if (euros.length === 1 && euros[0].cents === input.stayCents && input.stayCents === input.ceilingCents) return euros[0];
  const mad = found.filter((row) => row.currency === "MAD");
  if (mad.length === 1 && euros.length === 0) {
    const units = input.unitsPerEur;
    if (units == null || !(units > 0)) {
      return { refuse: "devise", note: "La page est en dirhams et le taux de la réservation manque." };
    }
    const eur = convertedChargeCents(mad[0].cents, units);
    if (eur == null) return { refuse: "montant", note: "Le montant en dirhams n’est pas convertible." };
    if (eur > input.ceilingCents) {
      return { refuse: "plafond", note: "Le montant converti dépasse le plafond de la carte." };
    }
    const gap = Math.abs(eur - input.stayCents) / input.stayCents;
    if (!(input.stayCents > 0) || gap > CHARGE_FX_TOLERANCE) {
      return { refuse: "montant", note: "Le montant en dirhams ne correspond pas au séjour." };
    }
    return mad[0];
  }
  if (euros.length > 1) return { refuse: "montant", note: "Plusieurs montants en euros, aucun n’est celui du séjour." };
  if (found.some((row) => row.currency !== "EUR")) {
    return { refuse: "devise", note: "La page n’est pas en euros et le montant du séjour n’y est pas." };
  }
  return { refuse: "montant", note: "Le montant de la page n’est pas celui du séjour." };
}

export type AccorSurface = "login" | "search" | "checkout";

/** Connexion conseillers, ou recherche de dossier, sans montant affiché. */
export function accorSurface(url: string, text: string, html: string): AccorSurface {
  const portal = /welcome to hera|travel advisor|connexion hera/i.test(text) && /name=["']password["']|type=["']password["']/i.test(html);
  if (isHeraAdvisorLoginUrl(url) || portal) return "login";
  if (!readAccorMoney(text).length && /find (your |a )?booking|booking number \(received|trouver (une |votre )?réservation/i.test(text)) {
    return "search";
  }
  return "checkout";
}

export function accorSurfaceNote(kind: Exclude<AccorSurface, "checkout">) {
  if (kind === "login") return "La page est la connexion HERA des conseillers. Aucun montant n’y est affiché.";
  return "La page Accor demande un numéro de réservation. Aucun montant n’est affiché.";
}

/** Nom saisi dans le titulaire. Pas un numéro. */
export function chargeHolderName(value: string | null | undefined) {
  const name = (value || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name || /\d{6,}/.test(name)) return "";
  return name;
}

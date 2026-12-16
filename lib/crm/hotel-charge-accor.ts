/**
 * Page de paiement Accor (hera.accor.com).
 * Le montant doit être en euros et égal au séjour. Les champs carte sont dans
 * l’iframe du prestataire. Le numéro ne sort pas de ce module : il n’y est pas.
 */

import { checkoutAmount } from "./hotel-charge-page";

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

/** Nom saisi dans le titulaire. Pas un numéro. */
export function chargeHolderName(value: string | null | undefined) {
  const name = (value || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name || /\d{6,}/.test(name)) return "";
  return name;
}

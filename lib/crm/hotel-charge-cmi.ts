/**
 * Lien de paiement CMI (Maroc). Le montant est dans les champs cachés,
 * pas dans le texte. La carte est sur la page hébergée, après l’envoi du formulaire.
 * Aucun numéro n’est lu ici.
 */

import { convertedChargeCents, parseMoneyToCents } from "./hotel-arrival";
import { paymentHost } from "./payment-url";

const CURRENCY: Record<string, string> = { "504": "MAD", "978": "EUR" };

export type CmiForm = {
  amount: string;
  amountCents: number;
  currencyCode: string;
  currency: string;
  storetype: string;
  islemtipi: string;
  oid: string;
};

export function isCmiPaymentUrl(url: string) {
  const host = paymentHost(url);
  return host === "cmi.co.ma" || host.endsWith(".cmi.co.ma");
}

export function isCmiDocument(url: string, html: string) {
  if (isCmiPaymentUrl(url)) return true;
  return /name=["']storetype["'][^>]*value=["']3D_PAY_HOSTING["']/i.test(html) || /est3Dgate/i.test(html);
}

function field(html: string, name: string) {
  const tag = html.match(new RegExp(`<input\\b[^>]*name=["']${name}["'][^>]*>`, "i"));
  if (!tag) return "";
  return (tag[0].match(/\bvalue=["']([^"']*)["']/i) || [])[1] || "";
}

/** Champs cachés du lien CMI. currency 504 = dirham. */
export function readCmiForm(html: string): CmiForm | null {
  const amount = field(html, "amount");
  const currencyCode = field(html, "currency");
  const cents = parseMoneyToCents(amount);
  const currency = CURRENCY[currencyCode] || "";
  if (cents == null || !currency) return null;
  return {
    amount,
    amountCents: cents,
    currencyCode,
    currency,
    storetype: field(html, "storetype"),
    islemtipi: field(html, "islemtipi"),
    oid: field(html, "oid"),
  };
}

export type CmiDecision =
  | { pay: true; eurCents: number }
  | { pay: false; reason: "montant" | "devise" | "plafond"; note: string };

/**
 * Un montant plus bas que le séjour passe. Un montant plus haut, ou un euro au-dessus du plafond, bloque.
 * Le taux est celui déjà stocké sur la réservation.
 */
export function decideCmiAmount(input: {
  form: CmiForm;
  stayCents: number;
  ceilingCents: number;
  /** Montant du séjour dans la devise de la page, en centimes. */
  stayLocalCents?: number | null;
  unitsPerEur?: number | null;
}): CmiDecision {
  const page = input.form.amountCents;
  if (input.form.currency === "EUR") {
    if (page > input.ceilingCents) return { pay: false, reason: "plafond", note: "Le montant dépasse le plafond de la carte." };
    if (page > input.stayCents) return { pay: false, reason: "montant", note: "Le montant dépasse celui du séjour." };
    return { pay: true, eurCents: page };
  }
  if (input.form.currency !== "MAD") {
    return { pay: false, reason: "devise", note: "La devise de la page n’est pas prise en charge." };
  }
  const units = input.unitsPerEur;
  if (units == null || !(units > 0)) {
    return { pay: false, reason: "devise", note: "La page est en dirhams et le taux de la réservation manque." };
  }
  const eur = convertedChargeCents(page, units);
  if (eur == null) return { pay: false, reason: "montant", note: "Le montant en dirhams n’est pas convertible." };
  if (eur > input.ceilingCents) return { pay: false, reason: "plafond", note: "Le montant converti dépasse le plafond de la carte." };
  const local = input.stayLocalCents;
  if (local != null && local > 0 && page > local) {
    return { pay: false, reason: "montant", note: "Le montant en dirhams dépasse celui du séjour." };
  }
  if ((local == null || !(local > 0)) && eur > input.stayCents) {
    return { pay: false, reason: "montant", note: "Le montant converti dépasse celui du séjour." };
  }
  return { pay: true, eurCents: eur };
}

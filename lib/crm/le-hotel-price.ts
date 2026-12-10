import { withCardPriceMode } from "@/lib/crm/card-price";
import { quoteFromBoard, roundMoney, type FxBoard, type LeFxQuote } from "@/lib/crm/eur-fx";
import { parseMoney } from "@/lib/crm/money";

/** Le grand livre suit le recalcul déjà en place. Aucune écriture n’est ajoutée à côté. */
export const LE_LEDGER_NOTE =
  "Le montant du séjour est recalculé. Un dossier Non visible ne débite pas. Un dossier déjà Visible suit le recalcul habituel : la ligne existante est mise à jour, aucune écriture supplémentaire n’est créée.";

const FX_KEYS = ["fx_rate", "fx_date", "fx_source", "fx_method", "fx_peg", "fx_usd"] as const;

export type LePricePlan = {
  amount: number | null;
  writeAmount: boolean;
  details: Record<string, unknown>;
  warning: string | null;
  prixNet: number | null;
  deviseNet: string | null;
  prixNetEur: number | null;
  prixVendu: number | null;
  taux: number | null;
  tauxDate: string | null;
  tauxSource: string | null;
  tauxMethode: string | null;
};

function money(value: unknown) {
  return parseMoney(typeof value === "number" || typeof value === "string" ? value : null);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/**
 * Prix de vente déjà saisi, différent de 0.
 * Le montant en euros de la carte, ou un montant dans une autre devise
 * qui n’est pas la copie du coût net Little Emperors.
 */
export function leSellingIsSet(input: {
  amount?: number | null;
  details?: Record<string, unknown> | null;
}) {
  const amount = money(input.amount);
  if (amount != null && amount > 0) return true;
  const details = input.details || {};
  const document = money(details.document_amount);
  const currency = text(details.document_currency).toUpperCase();
  if (document == null || document <= 0 || !currency || currency === "EUR") return false;
  const net = money(details.supplier_net);
  const netCurrency = text(details.supplier_currency).toUpperCase();
  if (net != null && netCurrency === currency && Math.abs(net - document) < 0.009) return false;
  return true;
}

function clearFx(details: Record<string, unknown>) {
  for (const key of FX_KEYS) delete details[key];
}

function stampFx(details: Record<string, unknown>, quote: LeFxQuote) {
  if (quote.rate != null) details.fx_rate = quote.rate;
  if (quote.rateDate) details.fx_date = quote.rateDate;
  if (quote.source) details.fx_source = quote.source;
  if (quote.method) details.fx_method = quote.method;
  if (quote.peg != null) details.fx_peg = quote.peg;
  else delete details.fx_peg;
  if (quote.usdRate != null) details.fx_usd = quote.usdRate;
  else delete details.fx_usd;
}

/**
 * Coût net et prix de vente au montant Little Emperors, plus l’équivalent en euros.
 * Un prix de vente déjà différent de 0 reste, sauf `forcePrice`.
 * Sans cours, l’euro reste vide : le montant d’origine est gardé, aucun taux n’est inventé.
 */
export function planLeApiHotelPrice(input: {
  net: number | null;
  currency: string | null;
  quote: LeFxQuote | null;
  currentAmount: number | null;
  currentDetails: Record<string, unknown> | null;
  forcePrice: boolean;
}): LePricePlan {
  const currency = (input.currency || "EUR").trim().toUpperCase() || "EUR";
  const details: Record<string, unknown> = { ...(input.currentDetails || {}) };
  const previousNet = money(details.supplier_net);
  const previousCurrency = text(details.supplier_currency).toUpperCase() || "EUR";
  const sameNet =
    input.net != null &&
    previousNet != null &&
    previousCurrency === currency &&
    Math.abs(previousNet - input.net) < 0.009;
  if (input.net == null) {
    return {
      amount: money(input.currentAmount),
      writeAmount: false,
      details,
      warning: null,
      prixNet: previousNet,
      deviseNet: previousNet != null ? previousCurrency : null,
      prixNetEur: money(details.supplier_net_eur),
      prixVendu: money(input.currentAmount),
      taux: money(details.fx_rate),
      tauxDate: text(details.fx_date) || null,
      tauxSource: text(details.fx_source) || null,
      tauxMethode: text(details.fx_method) || null,
    };
  }
  const quote =
    currency === "EUR"
      ? input.quote && input.quote.eur != null
        ? input.quote
        : {
            eur: roundMoney(input.net),
            rate: 1,
            rateDate: input.quote?.rateDate || null,
            method: "eur" as const,
            source: "Montant déjà en euros",
            peg: null,
            usdRate: null,
            warning: null,
          }
      : input.quote;
  details.supplier_net = input.net;
  details.supplier_currency = currency;
  if (quote?.eur != null) {
    details.supplier_net_eur = quote.eur;
    stampFx(details, quote);
  } else if (!sameNet) {
    delete details.supplier_net_eur;
    clearFx(details);
  }
  const locked = !input.forcePrice && leSellingIsSet({ amount: input.currentAmount, details: input.currentDetails });
  let amount = money(input.currentAmount);
  let writeAmount = false;
  if (!locked && quote?.eur != null) {
    amount = quote.eur;
    writeAmount = true;
    Object.assign(details, withCardPriceMode(details, "avec"));
    if (currency === "EUR") {
      delete details.document_amount;
      delete details.document_currency;
    } else {
      details.document_amount = input.net;
      details.document_currency = currency;
    }
  } else if (!locked && currency !== "EUR") {
    details.document_amount = input.net;
    details.document_currency = currency;
  }
  return {
    amount,
    writeAmount,
    details,
    warning: quote?.warning || null,
    prixNet: input.net,
    deviseNet: currency,
    prixNetEur: money(details.supplier_net_eur),
    prixVendu: writeAmount ? amount : money(input.currentAmount),
    taux: money(details.fx_rate),
    tauxDate: text(details.fx_date) || null,
    tauxSource: text(details.fx_source) || null,
    tauxMethode: text(details.fx_method) || null,
  };
}

/** Aide les tests : un tableau BCE fictif, jamais un cours inventé hors de ce tableau. */
export function quoteLeForTest(amount: number, currency: string, day: string, board: FxBoard | null) {
  return quoteFromBoard(amount, currency, day, board);
}

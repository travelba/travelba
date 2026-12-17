import { formatMoney } from "@/lib/crm/money";
import { EXPEDIA_CUSTOMER_TERMS_URL, EXPEDIA_TAX_LEGAL_FR } from "./legal";

export type StayMerchant = "property" | "supplier" | "unknown";

export type StayFacts = {
  total: string;
  currency: string;
  base: string;
  taxes: string;
  salesTax: string | null;
  partner: string;
  due: string;
  payNow: string;
  payLater: string;
  deposit: string;
  taxLegal: string;
  bed: string;
  checkIn: string;
  packaged: boolean;
  merchant: StayMerchant;
  cancellation: string;
};

function money(cents: number | null | undefined, currency: string) {
  if (cents == null || !Number.isFinite(cents)) return "";
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: currency || "EUR" }).format(cents / 100);
}

/** Lignes exigées sur le prix, y compris quand le fournisseur ne sépare pas un montant. */
export function stayFacts(input: {
  total: string;
  currency: string;
  baseCents?: number | null;
  taxesCents?: number | null;
  salesTaxCents?: number | null;
  dueCents?: number | null;
  dueLabel?: string | null;
  payNowCents?: number | null;
  payLaterCents?: number | null;
  bed?: string | null;
  checkIn?: string | null;
  packaged?: boolean;
  merchant?: StayMerchant | null;
  cancellation?: string | null;
}): StayFacts {
  const currency = input.currency || "EUR";
  const packaged = Boolean(input.packaged);
  const taxes = input.taxesCents != null ? money(input.taxesCents, currency) : "";
  const due = input.dueLabel?.trim() || (input.dueCents != null && input.dueCents > 0 ? money(input.dueCents, currency) : "");
  const payNow = input.payNowCents != null ? money(input.payNowCents, currency) : "";
  const payLater = input.payLaterCents != null ? money(input.payLaterCents, currency) : "";
  return {
    total: input.total,
    currency,
    base: packaged ? "Compris dans le prix package." : input.baseCents != null ? money(input.baseCents, currency) : "Compris dans le total.",
    taxes: packaged ? "Comprises dans le prix package." : taxes || "Comprises dans le total.",
    salesTax: input.salesTaxCents != null ? money(input.salesTaxCents, currency) : null,
    partner: due || "Aucun frais partenaire en plus du total.",
    due: due || "Aucun frais à régler sur place.",
    payNow: payNow || (input.merchant === "property" ? "Rien n’est débité maintenant." : ""),
    payLater: payLater || "",
    taxLegal: EXPEDIA_TAX_LEGAL_FR,
    deposit: "Aucun acompte indiqué par le fournisseur.",
    bed: input.bed?.trim() || "Non communiqué. Le type de lit n’est pas garanti.",
    checkIn: input.checkIn?.trim() || "Les instructions d’arrivée sont celles communiquées par l’hôtel.",
    packaged,
    merchant: input.merchant || "unknown",
    cancellation: input.cancellation?.trim() || "",
  };
}

export function chargeSentence(merchant: StayMerchant, refundable = true) {
  if (merchant === "supplier") return "Le montant est prélevé à la confirmation. Le paiement est traité par Expedia.";
  if (!refundable) return "Tarif non remboursable. L’hôtel peut débiter la carte peu après la réservation.";
  return "L’hôtel débite la carte à l’arrivée ou au départ.";
}

export function cardRuleSentence(merchant: StayMerchant, audience: "client" | "agent" = "client") {
  if (audience === "agent") {
    if (merchant === "supplier") return "Le montant est prélevé à la confirmation. Le paiement est traité par le partenaire.";
    return "La réservation est garantie. L’hôtel débitera la carte.";
  }
  if (merchant === "supplier") {
    return "Expedia est le marchand. La carte suit ses règles : authentification 3DS / DSP2 lorsque la banque la demande.";
  }
  return "L’hôtel débite la carte à l’arrivée ou au départ. Pour un tarif non remboursable, le débit peut intervenir peu après la réservation.";
}

export function factRows(facts: StayFacts): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ["Total TTC", Number.isFinite(Number(facts.total)) ? formatMoney(Number(facts.total), facts.currency || "EUR") : `${facts.total} ${facts.currency}`.trim()],
    ["Prix de base", facts.base],
    ["Taxes et frais", facts.taxes],
  ];
  if (facts.salesTax) rows.push(["Taxe de vente", facts.salesTax]);
  if (facts.payNow) rows.push(["Payé maintenant", facts.payNow]);
  if (facts.payLater) rows.push(["Payé plus tard", facts.payLater]);
  rows.push(
    ["Frais partenaire", facts.partner],
    ["À régler sur place", facts.due],
    ["Acompte", facts.deposit],
    ["Type de lit", facts.bed],
    ["Arrivée", facts.checkIn],
    ["Débit", chargeSentence(facts.merchant)],
  );
  if (facts.packaged) rows.splice(1, 0, ["Tarif", "Tarif package"]);
  if (facts.cancellation) rows.push(["Annulation", facts.cancellation]);
  return rows;
}

export function expediaGuestPhone(raw: string, country = "FR"): { country_code: string; number: string } | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  const code = /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : "FR";
  if (digits.startsWith("33") && digits.length > 9) return { country_code: "33", number: digits.slice(2) };
  if (digits.startsWith("0")) return { country_code: code === "FR" ? "33" : code, number: digits.slice(1) };
  return { country_code: code === "FR" ? "33" : code, number: digits };
}

export function confirmationHtml(input: StayFacts & { hotel: string; room: string; checkInDate: string; checkOut: string; itineraryId: string }) {
  const rows = factRows(input)
    .map(([label, value]) => `<tr><td style="padding:4px 12px 4px 0;color:#5c5348">${label}</td><td style="padding:4px 0">${value}</td></tr>`)
    .join("");
  return `<!doctype html><html lang="fr"><body style="font-family:Helvetica,Arial,sans-serif;color:#0B192C">
<p>Votre réservation de test est confirmée.</p>
<p><strong>${input.hotel}</strong><br>${input.room}<br>${input.checkInDate} → ${input.checkOut}</p>
<p>Itinerary ID ${input.itineraryId}</p>
<table>${rows}</table>
<p>${EXPEDIA_TAX_LEGAL_FR}</p>
<p>${cardRuleSentence(input.merchant)}</p>
<p>Pour annuler, répondez à ce message ou écrivez à <a href="mailto:reservations@travelba.fr">reservations@travelba.fr</a>.</p>
<p><a href="${EXPEDIA_CUSTOMER_TERMS_URL}">Conditions du fournisseur</a> · <a href="https://travelba.fr">travelba.fr</a></p>
</body></html>`;
}

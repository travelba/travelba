/**
 * Conditions Rapid pour un voyageur qui réserve depuis la France.
 * Le tableau officiel n’a pas de lien fr_fr (zh_cn, en_us, it_it, pt_br, es_es).
 */
export const EXPEDIA_AGENT_TERMS_URL = "https://developers.expediagroup.com/terms/agent/en_us";

/** Mention exigée sur la ligne unique « Taxes et frais ». */
export const EXPEDIA_TAX_LEGAL_FR =
  "Les taxes sont des frais de récupération fiscale versés aux fournisseurs, par exemple les hôtels. Le détail figure dans les conditions d’utilisation. Les frais de service sont conservés en rémunération du traitement de la réservation et peuvent comprendre des frais facturés par les fournisseurs.";

/** Hôtel encaisseur : la réservation est garantie, l’hôtel prélève. */
export const EXPEDIA_HOTEL_COLLECT_FR =
  "La réservation est garantie. L’hôtel prélèvera le paiement.";

/** Plusieurs configurations de lits : la préférence n’est pas une garantie. */
export const EXPEDIA_BED_NOTE_FR =
  "La préférence de lit est une demande, sous réserve de disponibilité à l’hôtel.";

export const EXPEDIA_AGENT_ACCEPT_FR = "J’accepte les conditions agent Expedia.";

export const EXPEDIA_PACKAGE_ACCEPT_FR =
  "Je confirme que ce tarif package est vendu avec un transport.";

/** Lien publié. Expedia n’a pas de page fr_fr : l’adresse finale peut encore être précisée. */
export function expediaAgentTermsUrl(env: Record<string, string | undefined> = process.env) {
  const raw = (env.EXPEDIA_AGENT_TERMS_URL || "").trim();
  if (/^https:\/\/[^\s]{8,240}$/.test(raw)) return raw;
  return EXPEDIA_AGENT_TERMS_URL;
}

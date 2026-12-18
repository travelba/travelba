/** Libellés des phases et des types de la simulation Concierge. */
const LABELS: Record<string, string> = {
  avant_depart: "Avant départ",
  aeroport: "Aéroport",
  vol: "Vol",
  arrivee: "Arrivée",
  hotel: "Hôtel",
  sejour: "Séjour",
  retour: "Retour",
  ecriture: "Écriture",
  refus: "Refus",
  heure: "Heure",
  terminal: "Terminal",
  checkin: "Enregistrement",
  bagages: "Bagages",
  formalite: "Formalité",
  transfert: "Transfert",
  tot: "Arrivée tôt",
  tard: "Départ tard",
  petit_dejeuner: "Petit-déjeuner",
  restaurant: "Restaurant",
  meteo: "Météo",
  annulation: "Annulation",
  solde: "Solde",
  accompagnant: "Accompagnant",
  devis: "Devis",
  relance: "Relance",
};

/** Slug de simulation → libellé français. Inconnu : capitales, sans tiret bas. */
export function simulationCategoryLabel(slug: string) {
  const key = slug.trim().toLowerCase();
  if (LABELS[key]) return LABELS[key];
  if (!key) return "Autre";
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

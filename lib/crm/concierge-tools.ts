/**
 * Registre des outils du Concierge.
 * `read` et `search` s’exécutent seuls. `propose` ouvre une demande.
 * `human` attend la validation de l’agence.
 * `recherche_vols` et `recherche_hotels` lisent les horaires et les tarifs,
 * sans émission ni réservation.
 */
import {
  searchConciergeFlights,
  type FlightSearchFn,
  type FlightSearchQuery,
  type FlightSearchResult,
} from "./concierge-flight-search";
import {
  searchConciergeHotels,
  type HotelStayQuery,
  type HotelStayResult,
  type HotelStaySearchFn,
} from "./concierge-hotel-search";

export type ConciergeToolAutonomy = "read" | "search" | "write" | "propose" | "human";

export type ConciergeToolSpec = {
  name: string;
  autonomy: ConciergeToolAutonomy;
  description: string;
};

export const CONCIERGE_TOOLS: ConciergeToolSpec[] = [
  { name: "lire_voyageur", autonomy: "read", description: "Profil, société, préférences, accompagnants et séjours." },
  { name: "lire_memoire", autonomy: "read", description: "Mémoire permanente du voyageur, sans expiration." },
  { name: "chercher_historique_whatsapp", autonomy: "search", description: "Recherche dans tout l’historique WhatsApp du client, sans limite de date." },
  { name: "memoriser_preference", autonomy: "write", description: "Enregistre une préférence durable, sans donnée sensible." },
  { name: "lire_sejour", autonomy: "read", description: "Séjours publiés, en cours d’abord." },
  { name: "lire_vols", autonomy: "read", description: "Vols du dossier, escales et segments passés." },
  { name: "lire_pieces", autonomy: "read", description: "Billets, vouchers et confirmations déjà lus, sans pièce sensible." },
  { name: "lire_solde", autonomy: "read", description: "Solde publié du compte." },
  { name: "formalites_pays", autonomy: "read", description: "Règle d’entrée générale pour un passeport français." },
  { name: "regles_aeroport", autonomy: "read", description: "Règle générale d’arrivée à l’aéroport." },
  { name: "statut_checkin", autonomy: "read", description: "Enregistrement du prochain vol." },
  { name: "recherche_web", autonomy: "search", description: "Recherche publique, sans donnée personnelle." },
  { name: "lire_page", autonomy: "search", description: "Lecture d’une page déjà revenue dans la recherche." },
  { name: "ouvrir_demande", autonomy: "propose", description: "Ouvre une demande pour l’agence, sans envoi." },
  { name: "renvoyer_document", autonomy: "propose", description: "Renvoie un billet ou une carte d’embarquement déjà au dossier, jamais un passeport." },
  { name: "recherche_vols", autonomy: "search", description: "Horaires et vols en lecture, sans émission ni tarif inventé." },
  { name: "recherche_hotels", autonomy: "search", description: "Tarifs privilèges Travel BA, descriptions et photos de chambres, sans réservation." },
  { name: "reserver_hotel", autonomy: "propose", description: "Récapitule la chambre choisie, demande le règlement, puis réserve après le choix compte agence ou carte. Une relance reprend la chambre déjà proposée." },
  { name: "envoyer_photos_hotel", autonomy: "search", description: "Photos d’hôtel ou de chambre déjà trouvées, sans envoi autonome hors WhatsApp." },
  { name: "recherche_voitures", autonomy: "search", description: "Réservé : recherche de voitures, sans réservation." },
  { name: "envoyer_hotel", autonomy: "human", description: "E-mail à un hôtel : validation humaine obligatoire." },
  { name: "paiement_pliant", autonomy: "human", description: "Paiement ou carte : validation humaine obligatoire." },
];

export function conciergeTool(name: string) {
  return CONCIERGE_TOOLS.find((row) => row.name === name) || null;
}

export function conciergeToolsByAutonomy(autonomy: ConciergeToolAutonomy) {
  return CONCIERGE_TOOLS.filter((row) => row.autonomy === autonomy);
}

export function conciergeToolNeedsHuman(name: string) {
  return conciergeTool(name)?.autonomy === "human";
}

export async function executeFlightSearchTool(
  query: FlightSearchQuery,
  input: {
    env?: Record<string, string | undefined>;
    search?: FlightSearchFn;
  } = {}
): Promise<FlightSearchResult> {
  return searchConciergeFlights(query, input);
}

export async function executeHotelSearchTool(
  query: HotelStayQuery,
  input: {
    env?: Record<string, string | undefined>;
    search?: HotelStaySearchFn;
  } = {}
): Promise<HotelStayResult> {
  return searchConciergeHotels(query, input);
}

import type { JournalAction, JournalEntity } from "./agency-journal";

const SEND = new Set([
  "publier_carnet",
  "notifier_piece",
  "envoyer_message_libre",
  "notifier_carte_embarquement",
  "envoyer_billet_whatsapp",
  "envoyer_releve",
  "envoyer_facture",
  "remboursement_hotel",
  "inviter_client",
  "renvoyer_acces_whatsapp",
  "annoncer_option_hotel",
  "messages_app",
  "valider_inscription",
  "refuser_inscription",
  "completer_inscription",
  "creer_invitation",
]);

const CREATE = new Set([
  "creer_dossier",
  "creer_client",
  "importer_reservation_little_emperors",
  "ajouter_voyageur",
  "ajouter_accompagnant",
  "fiche_vers_accompagnant",
  "ajouter_vol",
  "ajouter_hotel",
  "ajouter_tarif_recherche_hotel",
  "ajouter_accueil_vip",
  "ajouter_piece",
  "creer_carte_pliant",
  "create_restaurant",
  "dupliquer_dossier",
  "ajouter_carte",
  "ajouter_societe",
  "deposer_piece_dossier",
  "partager_dossier_interne",
  "partager_voyage",
]);

const REMOVE = new Set(["retirer_carte", "retirer_voyageur", "retirer_passager_vol", "supprimer_client", "supprimer_compagnon", "supprimer_piece_client", "archiver_dossier", "supprimer_dossier", "retirer_piece_dossier", "annuler_mouvement", "fusionner_clients"]);

const SETTINGS = new Set(["depenses_types"]);

const FINANCE = new Set([
  "crediter_virement",
  "crediter_revolut",
  "rapprocher_depense_revolut",
  "crediter_stripe",
  "completer_payeurs_stripe",
  "remettre_non_rattache",
  "rattacher_credit",
  "rapprocher_pliant",
  "preparer_facture_mb3m",
  "facture_groupee",
  "facture_societe",
  "reprendre_facture_mb3m",
  "creer_fiche_mb3m",
  "comptabilite_sortie",
  "refuser_encaissement",
]);

const PHRASES: Record<string, string> = {
  crediter_virement: "Virement crédité",
  crediter_revolut: "Virement Revolut crédité",
  rapprocher_depense_revolut: "Dépense Revolut rapprochée",
  crediter_stripe: "Paiement Stripe crédité",
  completer_payeurs_stripe: "Payeurs Stripe complétés",
  remettre_non_rattache: "Crédit remis en non rattaché",
  rattacher_credit: "Crédit rattaché",
  rapprocher_pliant: "Dépense Pliant rapprochée",
  creer_carte_pliant: "Carte Pliant créée",
  bloquer_carte_pliant: "Carte Pliant gelée ou rouverte",
  publier_carnet: "Carnet montré ou caché",
  mettre_a_jour_dossier: "Dossier modifié",
  attribuer_dossier: "Dossier attribué",
  confirmer_service: "Service confirmé",
  traiter_email: "E-mail traité",
  rattacher_message: "Message Gmail rattaché",
  creer_client: "Fiche client créée",
  importer_reservation_little_emperors: "Réservation Little Emperors importée",
  deplacer_etape: "Étape déplacée vers un autre dossier",
  deplacer_reservation: "Réservation déplacée vers un autre dossier",
  mettre_a_jour_client: "Fiche client modifiée",
  modifier_titulaire: "Titulaire modifié",
  mettre_a_jour_accompagnant: "Accompagnateur modifié",
  ajouter_accompagnant: "Accompagnateur ajouté",
  fiche_vers_accompagnant: "Fiche versée en accompagnant",
  definir_role_societe: "Rôle de société modifié",
  inviter_client: "Invitation envoyée",
  renvoyer_acces_whatsapp: "Accès renvoyés par WhatsApp",
  annoncer_option_hotel: "Accès Hôtels annoncé",
  messages_app: "Message application envoyé",
  valider_inscription: "Demande d’inscription validée",
  refuser_inscription: "Demande d’inscription refusée",
  completer_inscription: "Complément d’inscription demandé",
  creer_invitation: "Invitation d’inscription créée",
  ajouter_piece: "Pièce déposée",
  requalifier_piece: "Pièce requalifiée",
  notifier_piece: "Pièce notifiée",
  envoyer_message_libre: "Message libre WhatsApp",
  notifier_carte_embarquement: "Carte d’embarquement envoyée",
  envoyer_billet_whatsapp: "Billet WhatsApp envoyé",
  creer_dossier: "Dossier créé",
  ajouter_voyageur: "Voyageur ajouté",
  modifier_voyageur: "Voyageur modifié",
  retirer_voyageur: "Voyageur retiré",
  fusionner_compagnon: "Compagnon fusionné",
  supprimer_compagnon: "Compagnon supprimé",
  supprimer_piece_client: "Pièce d’identité retirée",
  ajouter_vol: "Vol ajouté",
  modifier_vol: "Vol modifié",
  retirer_passager_vol: "Passager retiré de la carte vol",
  retirer_carte: "Carte retirée",
  retablir_carte: "Carte rétablie",
  definir_visibilite_carte: "Visibilité de carte modifiée",
  preparer_message_carnet: "Message de carnet préparé",
  ajouter_hotel: "Hôtel ajouté",
  ajouter_tarif_recherche_hotel: "Proposition d’hôtel posée sur le dossier",
  corriger_fiche_hotel: "Fiche hôtel corrigée",
  modifier_hotel: "Hôtel modifié",
  poser_photo_hotel: "Photo d’hôtel posée",
  ajouter_accueil_vip: "Accueil ajouté",
  classer_courrier_hotel: "Courrier hôtel classé",
  deplacer_courrier_hotel: "Courrier hôtel déplacé",
  relire_liens_paiement: "Liens de paiement relus",
  enregistrement_en_ligne: "Enregistrement en ligne mis à jour",
  envoyer_releve: "Relevé envoyé",
  preparer_facture_mb3m: "Facture MB3M préparée",
  facture_groupee: "Facture groupée préparée",
  facture_societe: "Facture société préparée",
  envoyer_facture: "Facture envoyée",
  create_restaurant: "Restaurant créé",
  update_restaurant: "Restaurant modifié",
  tables_restaurant: "Table de restaurant mise à jour",
  create_restaurant_whatsapp_templates: "Modèles WhatsApp restaurants déposés",
  deposer_modeles_train_whatsapp: "Modèles WhatsApp train déposés",
  prendre_demande_train: "Demande de train prise",
  deposer_propositions_train: "Propositions de train déposées",
  signaler_train_indisponible: "Train indisponible",
  enregistrer_commande_train: "Commande de train enregistrée",
  annuler_demande_train: "Demande de train annulée",
  deposer_modeles_whatsapp: "Modèles WhatsApp accès et facture déposés",
  deposer_modeles_autorisation_whatsapp: "Modèles WhatsApp d’autorisation déposés",
  deposer_modeles_message_libre_whatsapp: "Modèles WhatsApp de message libre déposés",
  supprimer_client: "Client supprimé",
  annuler_mouvement: "Mouvement annulé",
  fusionner_clients: "Clients fusionnés",
  changer_client_dossier: "Client du dossier changé",
  depenses_types: "Dépenses types enregistrées",
  enregistrer_societes: "Sociétés de facturation enregistrées",
  ajouter_societe: "Société de facturation ajoutée",
  modifier_societe: "Société de facturation modifiée",
  regler_acces_hotels: "Accès hôtels modifié",
  archiver_dossier: "Dossier archivé",
  supprimer_dossier: "Dossier supprimé",
  restaurer_dossier: "Dossier rouvert",
  dupliquer_dossier: "Dossier dupliqué",
  cacher_carnet: "Carnet caché",
  ajouter_carte: "Carte ajoutée",
  modifier_carte: "Carte modifiée",
  valider_lecture: "Lecture douteuse validée",
  reordonner_cartes: "Cartes réordonnées",
  deposer_piece_dossier: "Pièce déposée sur le dossier",
  partager_dossier_interne: "Partage interne créé",
  partager_voyage: "Lien du voyage créé",
  revoquer_partage_interne: "Partage interne révoqué",
  retirer_piece_dossier: "Pièce retirée du dossier",
  rattacher_piece_carte: "Pièce rattachée à une carte",
  changer_visibilite_piece: "Visibilité de pièce modifiée",
  deplacer_piece_dossier: "Pièce déplacée vers un autre dossier",
  reprendre_facture_mb3m: "Facture MB3M reprise",
  creer_fiche_mb3m: "Fiche envoyée à MB3M",
  gerer_societe_partagee: "Société partagée mise à jour",
  comptabilite_sortie: "Sortie fournisseur rapprochée",
  refuser_encaissement: "Encaissement refusé",
  remboursement_hotel: "Demande de remboursement hôtel",
  modifier_plafond_pliant: "Plafond Pliant modifié",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstUuid(args: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && UUID.test(value.trim())) return value.trim();
  }
  return null;
}

export type McpJournalDraft = {
  action: JournalAction;
  entityType: JournalEntity;
  entityId: string | null;
  summary: string;
};

/** Ligne d’historique pour une écriture faite avec une clé nominative. Sans secret. */
export function mcpWriteJournalDraft(tool: string, args: Record<string, unknown>, name: string): McpJournalDraft {
  const dossierId = firstUuid(args, ["dossier_id", "booking_id"]);
  const clientId = firstUuid(args, ["client_id", "customer_id"]);
  let phrase = PHRASES[tool] || "Action MCP";
  let action: JournalAction = "update";
  if (SEND.has(tool)) action = "send";
  else if (CREATE.has(tool)) action = "create";
  else if (REMOVE.has(tool)) action = "delete";
  if (tool === "retirer_piece_dossier" && args.restaurer === true) {
    phrase = "Pièce remise sur le dossier";
    action = "update";
  }
  let entityType: JournalEntity = "dossier";
  let entityId: string | null = dossierId;
  if (tool === "fiche_vers_accompagnant") {
    entityType = "client";
    entityId = firstUuid(args, ["titulaire_id", "source_client_id"]);
  } else if (!dossierId && clientId) {
    entityType = "client";
    entityId = clientId;
  } else if (!dossierId && !clientId && FINANCE.has(tool)) {
    entityType = "finance";
    entityId = null;
  } else if (!dossierId && !clientId && SETTINGS.has(tool)) {
    entityType = "setting";
    entityId = "expense-presets";
  }
  if (
    tool === "valider_inscription" ||
    tool === "refuser_inscription" ||
    tool === "completer_inscription" ||
    tool === "creer_invitation" ||
    tool === "lister_parrainages"
  ) {
    entityType = "client";
    entityId = firstUuid(args, ["demande_id", "client_id", "customer_id"]);
  }
  return {
    action,
    entityType,
    entityId,
    summary: `${phrase} par ${name}.`.slice(0, 500),
  };
}

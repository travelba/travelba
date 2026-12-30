import assert from "node:assert/strict";
import test from "node:test";
import { MCP_TOOL_CAP, MCP_TOOLS, previewMcpTool } from "./mcp-registry";

const EXPECTED = [
  "tableau_de_bord",
  "chercher_clients",
  "fiche_client",
  "chercher_dossiers",
  "fiche_dossier",
  "passeport_voyageur",
  "scan_passeport",
  "formalites",
  "services_a_confirmer",
  "grand_livre",
  "revolut_en_attente",
  "revolut_debits",
  "pliant_debits",
  "comptabilite_voyage",
  "stripe_en_attente",
  "emails_en_attente",
  "lire_email",
  "reservation_little_emperors",
  "little_emperors_en_attente",
  "importer_reservation_little_emperors",
  "deplacer_etape",
  "deplacer_reservation",
  "crediter_virement",
  "crediter_revolut",
  "rapprocher_depense_revolut",
  "crediter_stripe",
  "completer_payeurs_stripe",
  "remettre_non_rattache",
  "rattacher_credit",
  "rapprocher_pliant",
  "creer_carte_pliant",
  "lire_carte_pliant",
  "bloquer_carte_pliant",
  "publier_carnet",
  "mettre_a_jour_dossier",
  "attribuer_dossier",
  "confirmer_service",
  "traiter_email",
  "rattacher_message",
  "creer_client",
  "mettre_a_jour_client",
  "modifier_titulaire",
  "mettre_a_jour_accompagnant",
  "ajouter_accompagnant",
  "fiche_vers_accompagnant",
  "definir_role_societe",
  "inviter_client",
  "renvoyer_acces_whatsapp",
  "annoncer_option_hotel",
  "ajouter_piece",
  "requalifier_piece",
  "notifier_piece",
  "envoyer_message_libre",
  "notifier_carte_embarquement",
  "envoyer_billet_whatsapp",
  "creer_dossier",
  "ajouter_voyageur",
  "modifier_voyageur",
  "infos_voyage_whatsapp",
  "retirer_voyageur",
  "fusionner_compagnon",
  "supprimer_compagnon",
  "ajouter_vol",
  "modifier_vol",
  "retirer_passager_vol",
  "retirer_carte",
  "retablir_carte",
  "definir_visibilite_carte",
  "preparer_message_carnet",
  "ajouter_hotel",
  "fiche_hotel",
  "enrichir_hotel",
  "corriger_fiche_hotel",
  "modifier_hotel",
  "poser_photo_hotel",
  "ajouter_accueil_vip",
  "classer_courrier_hotel",
  "deplacer_courrier_hotel",
  "relire_liens_paiement",
  "enregistrement_en_ligne",
  "envoyer_releve",
  "preparer_facture_mb3m",
  "statut_facture_mb3m",
  "envoyer_facture",
  "sejours_restaurants",
  "list_restaurants",
  "create_restaurant",
  "update_restaurant",
  "tables_restaurant",
  "choix_restaurant",
  "create_restaurant_whatsapp_templates",
  "get_restaurant_whatsapp_templates_status",
  "deposer_modeles_whatsapp",
  "statut_modeles_whatsapp",
  "deposer_modeles_autorisation_whatsapp",
  "statut_modeles_autorisation_whatsapp",
  "deposer_modeles_message_libre_whatsapp",
  "statut_modeles_message_libre_whatsapp",
  "lister_membres",
  "ajouter_membre",
  "changer_role_membre",
  "desactiver_membre",
  "lister_cles_api",
  "creer_cle_api",
  "revoquer_cle_api",
  "supprimer_client",
  "enregistrer_societes",
  "ajouter_societe",
  "modifier_societe",
  "regler_acces_hotels",
  "archiver_dossier",
  "supprimer_dossier",
  "restaurer_dossier",
  "dupliquer_dossier",
  "cacher_carnet",
  "ajouter_carte",
  "modifier_carte",
  "valider_lecture",
  "reordonner_cartes",
  "deposer_piece_dossier",
  "retirer_piece_dossier",
  "lister_pieces_dossier",
  "lire_piece_dossier",
  "rattacher_piece_carte",
  "changer_visibilite_piece",
  "deplacer_piece_dossier",
  "pieces_client",
  "supprimer_piece_client",
  "lire_journal",
  "reactiver_membre",
  "reprendre_facture_mb3m",
  "creer_fiche_mb3m",
  "comptabilite_sortie",
  "refuser_encaissement",
  "statut_formalite",
  "recherches_hotels",
  "lancer_formalite",
  "annuler_mouvement",
  "fusionner_clients",
  "changer_client_dossier",
  "depenses_types",
  "courrier_hotel",
  "relancer_hotel",
  "repondre_hotel",
  "demande_hotel",
  "remboursement_hotel",
  "modifier_plafond_pliant",
  "lister_cartes_pliant",
  "cloturer_carte_pliant",
  "importer_pieces",
  "deposer_billet",
  "detacher_email",
  "societe_depense",
  "partager_sejour",
  "partager_dossier_interne",
  "revoquer_partage_interne",
  "partager_voyage",
  "file_whatsapp",
  "messages_whatsapp",
  "proposition_concierge",
  "envoyer_restaurants",
  "deposer_modeles_train_whatsapp",
  "statut_modeles_train_whatsapp",
  "creer_demande_train",
  "demandes_train",
  "lire_demande_train",
  "prendre_demande_train",
  "deposer_propositions_train",
  "signaler_train_indisponible",
  "enregistrer_commande_train",
  "annuler_demande_train",
  "reproposer_tarif_train",
  "piloter_demande_train",
  "sejour_hotel",
  "reprendre_formalite",
  "marquer_formalite_prete",
  "lire_visa_voyageurs",
  "mettre_a_jour_visa_voyageur",
  "deposer_autorisation_visa",
  "relancer_remplissage_visa",
  "ratehawk",
  "carte_arrivee",
  "facture_groupee",
  "facture_societe",
  "compte_jumeau",
  "messages_app",
  "lister_inscriptions",
  "voir_inscription",
  "valider_inscription",
  "refuser_inscription",
  "completer_inscription",
  "creer_invitation",
  "lister_parrainages",
  "gerer_societe_partagee",
  "creer_societe_partagee",
  "recherche_hotels_unifiee",
  "chambres_hotel_unifiee",
  "ajouter_tarif_recherche_hotel",
  "decider_rapprochement_hotel",
  "anomalies_little_emperors",
  "chaine_hotel_production",
  "chaine_hotel",
  "relancer_chaine_hotel",
];

const WRITE_TOOLS = [
  "importer_reservation_little_emperors",
  "deplacer_etape",
  "deplacer_reservation",
  "crediter_virement",
  "crediter_revolut",
  "rapprocher_depense_revolut",
  "crediter_stripe",
  "completer_payeurs_stripe",
  "remettre_non_rattache",
  "rattacher_credit",
  "rapprocher_pliant",
  "creer_carte_pliant",
  "bloquer_carte_pliant",
  "publier_carnet",
  "mettre_a_jour_dossier",
  "attribuer_dossier",
  "confirmer_service",
  "traiter_email",
  "rattacher_message",
  "creer_client",
  "mettre_a_jour_client",
  "modifier_titulaire",
  "mettre_a_jour_accompagnant",
  "ajouter_accompagnant",
  "fiche_vers_accompagnant",
  "definir_role_societe",
  "inviter_client",
  "renvoyer_acces_whatsapp",
  "annoncer_option_hotel",
  "ajouter_piece",
  "requalifier_piece",
  "notifier_piece",
  "envoyer_message_libre",
  "notifier_carte_embarquement",
  "envoyer_billet_whatsapp",
  "creer_dossier",
  "ajouter_voyageur",
  "modifier_voyageur",
  "infos_voyage_whatsapp",
  "retirer_voyageur",
  "fusionner_compagnon",
  "supprimer_compagnon",
  "ajouter_vol",
  "modifier_vol",
  "retirer_passager_vol",
  "retirer_carte",
  "retablir_carte",
  "definir_visibilite_carte",
  "preparer_message_carnet",
  "ajouter_hotel",
  "enrichir_hotel",
  "corriger_fiche_hotel",
  "modifier_hotel",
  "poser_photo_hotel",
  "ajouter_accueil_vip",
  "classer_courrier_hotel",
  "deplacer_courrier_hotel",
  "relire_liens_paiement",
  "enregistrement_en_ligne",
  "envoyer_releve",
  "preparer_facture_mb3m",
  "envoyer_facture",
  "create_restaurant",
  "update_restaurant",
  "tables_restaurant",
  "create_restaurant_whatsapp_templates",
  "deposer_modeles_whatsapp",
  "deposer_modeles_autorisation_whatsapp",
  "deposer_modeles_message_libre_whatsapp",
  "ajouter_membre",
  "changer_role_membre",
  "desactiver_membre",
  "creer_cle_api",
  "revoquer_cle_api",
  "supprimer_client",
  "enregistrer_societes",
  "ajouter_societe",
  "modifier_societe",
  "regler_acces_hotels",
  "archiver_dossier",
  "supprimer_dossier",
  "restaurer_dossier",
  "dupliquer_dossier",
  "cacher_carnet",
  "ajouter_carte",
  "modifier_carte",
  "valider_lecture",
  "reordonner_cartes",
  "deposer_piece_dossier",
  "retirer_piece_dossier",
  "rattacher_piece_carte",
  "changer_visibilite_piece",
  "deplacer_piece_dossier",
  "supprimer_piece_client",
  "reactiver_membre",
  "reprendre_facture_mb3m",
  "creer_fiche_mb3m",
  "comptabilite_sortie",
  "refuser_encaissement",
  "lancer_formalite",
  "annuler_mouvement",
  "fusionner_clients",
  "changer_client_dossier",
  "depenses_types",
  "courrier_hotel",
  "relancer_hotel",
  "repondre_hotel",
  "demande_hotel",
  "remboursement_hotel",
  "modifier_plafond_pliant",
  "cloturer_carte_pliant",
  "importer_pieces",
  "deposer_billet",
  "detacher_email",
  "societe_depense",
  "partager_sejour",
  "partager_dossier_interne",
  "revoquer_partage_interne",
  "partager_voyage",
  "file_whatsapp",
  "proposition_concierge",
  "envoyer_restaurants",
  "deposer_modeles_train_whatsapp",
  "creer_demande_train",
  "prendre_demande_train",
  "deposer_propositions_train",
  "signaler_train_indisponible",
  "enregistrer_commande_train",
  "annuler_demande_train",
  "reproposer_tarif_train",
  "piloter_demande_train",
  "sejour_hotel",
  "reprendre_formalite",
  "marquer_formalite_prete",
  "mettre_a_jour_visa_voyageur",
  "deposer_autorisation_visa",
  "relancer_remplissage_visa",
  "ratehawk",
  "carte_arrivee",
  "facture_groupee",
  "facture_societe",
  "compte_jumeau",
  "messages_app",
  "valider_inscription",
  "refuser_inscription",
  "completer_inscription",
  "creer_invitation",
  "gerer_societe_partagee",
  "creer_societe_partagee",
  "recherche_hotels_unifiee",
  "ajouter_tarif_recherche_hotel",
  "decider_rapprochement_hotel",
  "anomalies_little_emperors",
  "relancer_chaine_hotel",
];

test("mcp tools stay unique, named, and under the cap", () => {
  const names = MCP_TOOLS.map((tool) => tool.name);
  assert.deepEqual(names, EXPECTED);
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, MCP_TOOL_CAP);
  for (const tool of MCP_TOOLS) {
    assert.ok(tool.description.length > 20);
  }
  assert.deepEqual(
    MCP_TOOLS.filter((tool) => tool.write).map((tool) => tool.name),
    WRITE_TOOLS
  );
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "confirmer_service")?.openWorld, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "grand_livre")?.write, undefined);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "grand_livre")?.description || "", /credits/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "grand_livre")?.description || "", /voyageurs/);
  const unmatch = MCP_TOOLS.find((tool) => tool.name === "remettre_non_rattache");
  assert.equal(unmatch?.write, true);
  assert.match(unmatch?.description || "", /motif/);
  assert.match(unmatch?.description || "", /imprimée/);
  assert.deepEqual(
    MCP_TOOLS.filter((tool) => tool.pieceNumbers).map((tool) => tool.name),
    ["passeport_voyageur"]
  );
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "passeport_voyageur")?.write, undefined);
  assert.deepEqual(
    MCP_TOOLS.filter((tool) => tool.signedUrl).map((tool) => tool.name),
    ["scan_passeport", "lire_piece_dossier"]
  );
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "scan_passeport")?.pieceNumbers, undefined);
  assert.deepEqual(
    MCP_TOOLS.filter((tool) => tool.cardSecrets).map((tool) => tool.name),
    ["lire_carte_pliant"]
  );
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.cardSecrets, undefined);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.write, true);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /transactions/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /plafond total/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /chaque débit/i);
  assert.doesNotMatch(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /ignoré/);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "lire_carte_pliant")?.write, undefined);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "bloquer_carte_pliant")?.write, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "bloquer_carte_pliant")?.openWorld, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "bloquer_carte_pliant")?.cardSecrets, undefined);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "lister_cartes_pliant")?.write, undefined);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "lister_cartes_pliant")?.cardSecrets, undefined);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "lister_cartes_pliant")?.description || "", /hors dossier/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_plafond_pliant")?.description || "", /MONTHLY/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "bloquer_carte_pliant")?.description || "", /debloquer/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_dossier")?.description || "", /carte_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_dossier")?.description || "", /voyageur_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_vol")?.description || "", /voyageur_ids/);
  assert.doesNotMatch(MCP_TOOLS.find((tool) => tool.name === "ajouter_vol")?.description || "", /complétée/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_vol")?.description || "", /ne fusionne pas les vols/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_carte")?.description || "", /Vol et train : pas de fusion automatique/);
  assert.doesNotMatch(MCP_TOOLS.find((tool) => tool.name === "ajouter_carte")?.description || "", /Même référence et même séjour : la carte existante est complétée/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "retirer_passager_vol")?.description || "", /confirmer/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "retirer_passager_vol")?.description || "", /grand livre/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_voyage")?.description || "", /carte_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_voyage")?.description || "", /cout_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_voyage")?.description || "", /sortie_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_voyage")?.description || "", /dossier_titre/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_voyage")?.description || "", /client_nom/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "pliant_debits")?.description || "", /dossier_titre/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "pliant_debits")?.description || "", /client_nom/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "pliant_debits")?.description || "", /refusé/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /card_config/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "", /Ryanair/);
  assert.match(
    MCP_TOOLS.find((tool) => tool.name === "creer_carte_pliant")?.description || "",
    /3DS seulement pour un commerçant qui l’exige/
  );
  assert.match(MCP_TOOLS.find((tool) => tool.name === "comptabilite_sortie")?.description || "", /sortie_id seul/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_vol")?.description || "", /effacer_avertissement/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_hotel")?.description || "", /effacer_avertissement/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_carte")?.description || "", /effacer_avertissement/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_carte")?.description || "", /fusionné/);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "valider_lecture")?.write, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "valider_lecture")?.selfJournal, true);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "valider_lecture")?.description || "", /Tout valider/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "valider_lecture")?.description || "", /Aucun message/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_voyageur")?.description || "", /date de naissance/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_voyageur")?.description || "", /compagnon_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_voyageur")?.description || "", /voyageur_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_voyageur")?.description || "", /passeport/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_voyageur")?.description || "", /rattacher_fiche/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_voyageur")?.description || "", /compagnon/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.description || "", /second pays/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_dossier")?.description || "", /societe_id/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_dossier")?.description || "", /titre/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_dossier")?.description || "", /couverture/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_dossier")?.description || "", /base64/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_dossier")?.description || "", /Image générée par IA/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "creer_dossier")?.description || "", /sans titre/i);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_client")?.description || "", /supprimer_societe_id/);
  const titulaire = MCP_TOOLS.find((tool) => tool.name === "modifier_titulaire");
  assert.equal(titulaire?.write, true);
  assert.equal(titulaire?.openWorld, undefined);
  assert.equal(titulaire?.pieceNumbers, undefined);
  assert.match(titulaire?.description || "", /nom de passeport/);
  assert.match(titulaire?.description || "", /adresse personnelle/);
  assert.match(titulaire?.description || "", /n’est ni lu ni renvoyé/);
  assert.match(titulaire?.description || "", /pays_passeport/);
  assert.match(titulaire?.description || "", /compagnon_id/);
  assert.match(titulaire?.description || "", /expiration/);
  assert.match(titulaire?.description || "", /fidelite/);
  assert.match(titulaire?.description || "", /sans effacer les autres/);
  assert.match(titulaire?.description || "", /lien/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /fidelite/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /espace_client/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /compte_active/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /acces_hotels/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /premiere_connexion/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "chercher_clients")?.description || "", /acces_hotels/);
  const accompagnant = MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_accompagnant");
  assert.equal(accompagnant?.write, true);
  assert.equal(accompagnant?.openWorld, undefined);
  assert.equal(accompagnant?.pieceNumbers, undefined);
  assert.match(accompagnant?.description || "", /nom d’usage/);
  assert.match(accompagnant?.description || "", /n’est ni lu ni renvoyé/);
  const ajout = MCP_TOOLS.find((tool) => tool.name === "ajouter_accompagnant");
  assert.equal(ajout?.write, true);
  assert.equal(ajout?.openWorld, undefined);
  assert.equal(ajout?.pieceNumbers, undefined);
  assert.match(ajout?.description || "", /compagnon_id/);
  assert.match(ajout?.description || "", /doublon exact/);
  assert.match(ajout?.description || "", /n’est pas renvoyé/);
  assert.match(ajout?.description || "", /ajouter_piece/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.description || "", /délivrance/);
  const role = MCP_TOOLS.find((tool) => tool.name === "definir_role_societe");
  assert.equal(role?.write, true);
  assert.equal(role?.openWorld, undefined);
  assert.match(role?.description || "", /admin/);
  assert.match(role?.description || "", /conjoint admin/);
  assert.match(role?.description || "", /membre/);
  assert.match(role?.description || "", /particulier/);
  const invite = MCP_TOOLS.find((tool) => tool.name === "inviter_client");
  assert.equal(invite?.write, true);
  assert.equal(invite?.openWorld, true);
  const acces = MCP_TOOLS.find((tool) => tool.name === "renvoyer_acces_whatsapp");
  assert.equal(acces?.write, true);
  assert.equal(acces?.openWorld, true);
  assert.equal(acces?.selfJournal, true);
  assert.match(acces?.description || "", /confirmer/);
  assert.match(acces?.description || "", /TWILIO_CONTENT_ACCES_CLIENT/);
  assert.match(acces?.description || "", /mot de passe/);
  assert.match(acces?.description || "", /n’est pas renvoyé/);
  assert.equal(invite?.pieceNumbers, undefined);
  assert.equal(invite?.signedUrl, undefined);
  assert.match(invite?.description || "", /même flux/);
  assert.match(invite?.description || "", /n’est pas renvoyé/);
  assert.match(invite?.description || "", /canal/);
  assert.match(invite?.description || "", /WhatsApp seul/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_hotel")?.description || "", /prix de vente/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_hotel")?.description || "", /MAD/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "reservation_little_emperors")?.description || "", /déjà rattachée/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "reservation_little_emperors")?.description || "", /alerte/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "little_emperors_en_attente")?.description || "", /historique/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "emails_en_attente")?.description || "", /remplacée/);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "reservation_little_emperors")?.write, undefined);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.write, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.openWorld, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.pieceNumbers, undefined);
  const requalifier = MCP_TOOLS.find((tool) => tool.name === "requalifier_piece");
  assert.equal(requalifier?.write, true);
  assert.equal(requalifier?.openWorld, undefined);
  assert.equal(requalifier?.pieceNumbers, undefined);
  assert.equal(requalifier?.signedUrl, undefined);
  assert.match(requalifier?.description || "", /document_id/);
  assert.match(requalifier?.description || "", /carte d’embarquement/);
  assert.match(requalifier?.description || "", /n’est pas recopié/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.description || "", /carte_embarquement/);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "notifier_piece")?.write, true);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "notifier_piece")?.openWorld, true);
  const carte = MCP_TOOLS.find((tool) => tool.name === "notifier_carte_embarquement");
  assert.equal(carte?.write, true);
  assert.equal(carte?.openWorld, true);
  assert.equal(carte?.pieceNumbers, undefined);
  assert.equal(carte?.signedUrl, undefined);
  assert.match(carte?.description || "", /document_id/);
  assert.match(carte?.description || "", /ne repart pas/);
  assert.match(carte?.description || "", /approuvé/);
  assert.match(carte?.description || "", /passagers/);
  assert.match(carte?.description || "", /Rien n’est inventé/);
  const visibilite = MCP_TOOLS.find((tool) => tool.name === "definir_visibilite_carte");
  assert.equal(visibilite?.write, true);
  assert.equal(visibilite?.openWorld, undefined);
  assert.equal(visibilite?.pieceNumbers, undefined);
  assert.equal(visibilite?.signedUrl, undefined);
  assert.equal(visibilite?.cardSecrets, undefined);
  assert.match(visibilite?.description || "", /n’envoie rien/);
  assert.match(visibilite?.description || "", /un clic/);
  assert.match(visibilite?.description || "", /WhatsApp/);
  assert.match(visibilite?.description || "", /inclure_transactions/);
  assert.match(visibilite?.description || "", /total exact/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "modifier_vol")?.description || "", /au centime/);
  const message = MCP_TOOLS.find((tool) => tool.name === "preparer_message_carnet");
  assert.equal(message?.write, true);
  assert.equal(message?.openWorld, undefined);
  assert.equal(message?.pieceNumbers, undefined);
  assert.equal(message?.signedUrl, undefined);
  assert.equal(message?.cardSecrets, undefined);
  assert.match(message?.description || "", /Rien n’est envoyé/);
  assert.match(message?.description || "", /un clic/);
  assert.match(message?.description || "", /fournisseur/);
  for (const name of ["creer_dossier", "ajouter_voyageur", "modifier_voyageur", "retirer_voyageur", "fusionner_compagnon", "ajouter_vol", "modifier_vol", "retirer_passager_vol", "retirer_carte", "retablir_carte", "definir_visibilite_carte", "preparer_message_carnet", "ajouter_hotel", "modifier_hotel", "ajouter_accueil_vip", "enregistrement_en_ligne"]) {
    const tool = MCP_TOOLS.find((item) => item.name === name);
    assert.equal(tool?.write, true);
    assert.equal(tool?.openWorld, undefined);
    assert.equal(tool?.pieceNumbers, undefined);
    assert.equal(tool?.signedUrl, undefined);
    assert.equal(tool?.cardSecrets, undefined);
  }
  const retablir = MCP_TOOLS.find((tool) => tool.name === "retablir_carte");
  assert.match(retablir?.description || "", /confirmer/);
  assert.match(retablir?.description || "", /cachée/);
  assert.match(retablir?.description || "", /superseded/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_dossier")?.description || "", /superseded/);
  const checkinTool = MCP_TOOLS.find((tool) => tool.name === "enregistrement_en_ligne");
  assert.match(checkinTool?.description || "", /Pas de passeport, pas de MRZ/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_dossier")?.description || "", /enregistrement/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_dossier")?.description || "", /modifier_voyageur/);
  const releve = MCP_TOOLS.find((tool) => tool.name === "envoyer_releve");
  assert.equal(releve?.write, true);
  assert.equal(releve?.openWorld, true);
  assert.equal(releve?.pieceNumbers, undefined);
  assert.equal(releve?.signedUrl, undefined);
  assert.equal(releve?.cardSecrets, undefined);
  assert.match(releve?.description || "", /TWILIO_CONTENT_RELEVE/);
  assert.match(releve?.description || "", /cinq minutes/);
  assert.match(releve?.description || "", /force/);
  assert.match(releve?.description || "", /twilio_sid/);
  assert.match(releve?.description || "", /e-mail n’est pas ouvert/);
  const facture = MCP_TOOLS.find((tool) => tool.name === "envoyer_facture");
  assert.equal(facture?.write, true);
  assert.equal(facture?.openWorld, true);
  assert.equal(facture?.selfJournal, true);
  assert.match(facture?.description || "", /confirmer/);
  assert.match(facture?.description || "", /TWILIO_CONTENT_FACTURE/);
  assert.match(facture?.description || "", /Rien n’est envoyé|rien n’est envoyé/);
  const lecture = MCP_TOOLS.find((tool) => tool.name === "lire_email");
  assert.equal(lecture?.write, undefined);
  assert.equal(lecture?.pieceNumbers, undefined);
  assert.equal(lecture?.signedUrl, undefined);
  assert.equal(lecture?.cardSecrets, undefined);
  assert.match(lecture?.description || "", /PDF/);
  assert.match(lecture?.description || "", /passeport/);
  assert.match(lecture?.description || "", /PNR/);
  const mail = MCP_TOOLS.find((tool) => tool.name === "traiter_email");
  assert.match(mail?.description || "", /creer_dossier/);
  assert.match(mail?.description || "", /cartes false ne dépose que les fichiers/);
  assert.match(mail?.description || "", /cartes true/);
  assert.match(mail?.description || "", /voiture/);
  assert.match(mail?.description || "", /mettre_a_jour/);
  assert.match(mail?.description || "", /confirmer true/);
  assert.match(mail?.description || "", /prix de vente/);
  assert.match(mail?.description || "", /sans e-mail/);
  assert.match(mail?.description || "", /Aucune invitation/);
  const lancer = MCP_TOOLS.find((tool) => tool.name === "lancer_formalite");
  assert.equal(lancer?.write, true);
  assert.equal(lancer?.selfJournal, true);
  assert.equal(lancer?.openWorld, undefined);
  assert.match(lancer?.description || "", /confirmer/);
  assert.match(lancer?.description || "", /remplissage du portail/);
  assert.match(lancer?.description || "", /quelle que soit l’étape/);
  assert.match(lancer?.description || "", /relancer_remplissage_visa/);
  const relance = MCP_TOOLS.find((tool) => tool.name === "relancer_remplissage_visa");
  assert.equal(relance?.write, true);
  assert.match(relance?.description || "", /confirmer/);
  assert.match(relance?.description || "", /Rien n’est envoyé/);
  assert.equal(MCP_TOOLS.find((tool) => tool.name === "statut_formalite")?.write, undefined);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "statut_formalite")?.description || "", /qui a lancé/);
});

test("passport tools name the travelba-passeports namespace and stay off the general token", () => {
  for (const name of ["passeport_voyageur", "scan_passeport"]) {
    const description = MCP_TOOLS.find((tool) => tool.name === name)?.description || "";
    assert.match(description, /travelba-passeports/);
    assert.match(description, /jeton général/);
    assert.match(description, /voulu/);
  }
  const piece = MCP_TOOLS.find((tool) => tool.name === "ajouter_piece")?.description || "";
  assert.match(piece, /accompagnateur déjà lié/);
  assert.match(piece, /délivrance est aussi posée/);
  assert.match(piece, /Autorité, noms, naissance/);
  assert.match(piece, /n’envoie rien/);
});

test("only passeport_voyageur keeps a piece number in the payload", () => {
  const payload = { numero: "FAC-1", numero_piece: "X12345678", number: "12AB34567" };
  const passport = JSON.parse(previewMcpTool("passeport_voyageur", payload).content[0].text) as Record<string, unknown>;
  const fiche = JSON.parse(previewMcpTool("fiche_client", payload).content[0].text) as Record<string, unknown>;
  assert.equal(passport.numero_piece, "X12345678");
  assert.equal(passport.numero, "FAC-1");
  assert.equal("number" in passport, false);
  assert.equal("numero_piece" in fiche, false);
  assert.equal("number" in fiche, false);
  assert.equal(fiche.numero, "FAC-1");
});

test("only scan_passeport keeps the signed file url", () => {
  const url = "https://example.supabase.co/storage/v1/object/sign/crm-files/a.jpg?token=abc";
  const payload = {
    url_signee: url,
    autre: url,
    numero_piece: "X12345678",
    storage_path: "customers/11111111-1111-4111-8111-111111111111/documents/a.jpg",
  };
  const scan = JSON.parse(previewMcpTool("scan_passeport", payload).content[0].text) as Record<string, unknown>;
  const piece = JSON.parse(previewMcpTool("lire_piece_dossier", payload).content[0].text) as Record<string, unknown>;
  const passport = JSON.parse(previewMcpTool("passeport_voyageur", payload).content[0].text) as Record<string, unknown>;
  const fiche = JSON.parse(previewMcpTool("fiche_client", payload).content[0].text) as Record<string, unknown>;
  assert.equal(scan.url_signee, url);
  assert.equal(piece.url_signee, url);
  assert.equal(piece.autre, "retiré");
  assert.equal(scan.autre, "retiré");
  assert.equal("numero_piece" in scan, false);
  assert.equal("storage_path" in scan, false);
  assert.equal(passport.url_signee, "retiré");
  assert.equal(passport.numero_piece, "X12345678");
  assert.equal("storage_path" in passport, false);
  assert.equal(fiche.url_signee, "retiré");
  assert.equal("numero_piece" in fiche, false);
});

test("only lire_carte_pliant keeps the card number", () => {
  const payload = {
    pan: "4242424242424242",
    cvv: "482",
    expiration: "06/28",
    titulaire: "Camille Martin",
    pliant_card_id: "card-1",
    numero_piece: "X12345678",
    note: "4242424242424242",
  };
  const card = JSON.parse(previewMcpTool("lire_carte_pliant", payload).content[0].text) as Record<string, unknown>;
  const created = JSON.parse(previewMcpTool("creer_carte_pliant", payload).content[0].text) as Record<string, unknown>;
  const fiche = JSON.parse(previewMcpTool("fiche_client", payload).content[0].text) as Record<string, unknown>;
  assert.equal(card.pan, "4242424242424242");
  assert.equal(card.cvv, "482");
  assert.equal(card.expiration, "06/28");
  assert.equal(card.titulaire, "Camille Martin");
  assert.equal("pliant_card_id" in card, false);
  assert.equal("numero_piece" in card, false);
  assert.equal("pan" in created, false);
  assert.equal("cvv" in created, false);
  assert.equal("expiration" in created, false);
  assert.equal(created.note, "•••");
  assert.equal("pan" in fiche, false);
  assert.equal(fiche.note, "•••");
  assert.equal(fiche.titulaire, "Camille Martin");
});

test("une table de restaurant ne renvoie pas un numéro de carte", () => {
  const row = JSON.parse(
    previewMcpTool("tables_restaurant", {
      garantie: "4242",
      pan: "4242424242424242",
      note: "4242424242424242",
    }).content[0].text
  ) as Record<string, unknown>;
  assert.equal(row.garantie, "4242");
  assert.equal("pan" in row, false);
  assert.equal(row.note, "•••");
  assert.match(MCP_TOOLS.find((tool) => tool.name === "tables_restaurant")?.description || "", /quatre derniers chiffres/i);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "choix_restaurant")?.description || "", /16 h/);
});

test("courrier_hotel documente la carte en garantie, décochée par défaut", () => {
  const tool = MCP_TOOLS.find((row) => row.name === "courrier_hotel");
  assert.match(tool?.description || "", /carte_garantie/);
  assert.match(tool?.description || "", /false par défaut/);
  assert.match(tool?.description || "", /carte_incluse/);
  assert.match(tool?.description || "", /3 ouvertures/);
  const input = tool && "input" in tool ? tool.input : undefined;
  assert.equal(Boolean(input && "carte_garantie" in input && input.carte_garantie), true);
});

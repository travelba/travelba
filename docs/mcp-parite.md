# Parité admin ↔ MCP

URL : `https://travelba.fr/api/mcp`. Chaque outil suit le rôle de la clé nominative (`crm_mcp_api_keys`). Le jeton général n’est pas filtré par rôle. Les écritures d’une clé sont au journal, au nom du membre. Les actions qui retirent des données exigent `confirmer`. Les numéros de pièce et de carte ne sortent pas, sauf les jetons dédiés.

Légende : **couvert** = le geste admin a déjà un outil. **ajouté** = outil de cette série. **hors API** = volontairement absent, raison en bas.

## Clients, sociétés, accès

| Action admin | Outil MCP |
| --- | --- |
| Créer la fiche | `creer_client` — couvert |
| Modifier la fiche (identité, e-mail, téléphone, commission) | `mettre_a_jour_client`, `modifier_titulaire` — couvert |
| Passeport d’un accompagnateur (numéro, délivrance, expiration, nationalité, naissance, lieu, sexe) | `modifier_titulaire` avec `compagnon_id` — couvert. Le numéro n’est ni renvoyé ni journalisé |
| Renommer un accompagnateur (prénoms, nom, nom d’usage, naissance, sexe) | `mettre_a_jour_accompagnant` — ajouté. Le passeport et les séjours suivent. Le numéro, la délivrance et l’expiration restent |
| Ajouter un accompagnateur sur la fiche, sans dossier | `ajouter_accompagnant` — ajouté. Mêmes champs que le formulaire admin. `compagnon_id`. Doublon exact refusé avec l’id déjà là. Aucun message. Le numéro n’est pas renvoyé. Le scan : `ajouter_piece` avec `voyageur_id`, sans dossier |
| Verser une fiche client en accompagnant | `fiche_vers_accompagnant` — ajouté. `source_client_id`, `titulaire_id`, `lien`. `compagnon_id` complète un accompagnant déjà là. `dry_run` true par défaut. `dry_run` false et `confirmer` true écrivent. Pièces d’identité et scan copiés, fichier non recopié s’il est déjà chez le titulaire. Un champ différent n’est pas écrasé, il est cité. Lignes voyageur du même nom rattachées. La fiche source reste (suppression : `supprimer_client`). Refus si dossier, encours ou grand livre non nul. Aucun message. Quatre caractères du numéro au plus. Des pièces identiques (même type, même pays, même numéro, même expiration) ne sont copiées qu’une fois : la plus complète. Les autres sont dans `doublons_ignores` |
| Rôle société | `definir_role_societe` — couvert |
| Une société, ou retirer une société vide | `mettre_a_jour_client` — couvert. Avec plusieurs sociétés, un champ sans SIRET ni identifiant d’entreprise est refusé |
| Ajouter une société sans modifier les autres | `ajouter_societe` — ajouté. Les dossiers déjà facturés gardent leur société. Hors France : identifiant d’entreprise, pays ISO, code postal facultatif |
| Modifier une société par identifiant | `modifier_societe` — ajouté. Seuls les champs indiqués changent. `identifiant_entreprise` et `pays` ISO |
| Lire toutes les sociétés | `fiche_client` (`societes`, identifiant, champs, `principale`) — ajouté |
| Remplacer toute la liste | `enregistrer_societes` (`confirmer` true) — ajouté |
| Lire les pièces d’identité de la fiche et des accompagnants | `pieces_client` — ajouté. Lecture seule. `document_id` pour `supprimer_piece_client`. Type, pays, quatre derniers caractères, expiration, délivrance, scan. Jamais le numéro complet |
| Supprimer la fiche | `supprimer_client` (`confirmer` = nom complet) — ajouté |
| Inviter / renvoyer l’invitation | `inviter_client` — couvert. `canal` : whatsapp, email ou les_deux. Sans e-mail, WhatsApp seul. Sans `confirmer`, aperçu des canaux, rien ne part |
| File d’inscription | `lister_inscriptions`, `voir_inscription`, `valider_inscription`, `refuser_inscription`, `completer_inscription` — ajouté. Sans `confirmer`, rien n’est écrit et rien ne part. `envoyer` true sur le refus pour écrire au demandeur |
| Invitation d’inscription | `creer_invitation` — ajouté. Sans `confirmer`, aperçu. `envoyer` true tente WhatsApp Business. Sinon le lien se partage à la main |
| Parrainages | `lister_parrainages` — ajouté. Compteurs et note. Aucun mouvement d’argent |
| Montrer le carnet, relevé, pièce visa/ETA, carte d’embarquement | `publier_carnet`, `envoyer_releve`, `ajouter_piece`, `notifier_piece`, `notifier_carte_embarquement` — sans `confirmer`, aperçu, rien n’est écrit et rien ne part |
| Renvoyer ses accès par WhatsApp | `renvoyer_acces_whatsapp` (`confirmer: true`) — ajouté. Un bouton, Ouvrir mon espace : lien personnel 30 jours (empreinte seulement), aucun mot de passe, le lien n’est pas renvoyé |
| Annoncer l’accès Hôtels | `annoncer_option_hotel` (`confirmer: true`) — ajouté. Même lien, vers la rubrique Hôtels. Réservé aux administrateurs. L’option doit déjà être activée |
| Accès Hôtels, mode réel, réservation directe par l’API, accepter ou refuser une demande | `regler_acces_hotels` — ajouté |
| Lire l’activation de l’espace client et l’état de l’accès Hôtels | `fiche_client` (`espace_client`, `acces_hotels`) et `chercher_clients` (`acces_hotels`, sans les dates) — ajouté. Lecture seule. Null si la date n’est pas en base |
| Relevé WhatsApp | `envoyer_releve` — couvert |
| Créer la fiche dans MB3M | `creer_fiche_mb3m` — ajouté. Un bouton par société : `societe_id` n’envoie que celle-là. Une adresse sans raison sociale n’est pas une société : seule la fiche personne part. Sans code postal, la société nommée est citée et rien n’est envoyé |
| Ouvrir l’espace à la place du client | hors API |
| Lien d’accès magique 24 h (mot de passe déjà posé) | hors API — le bouton « Envoyer un lien d’accès » reste à l’écran |
| Fidélité et lien sur la fiche, sans dossier | `modifier_titulaire` — `fidelite` (`programme` + `numero`, un objet ou une liste) ajoute ou remplace un programme du titulaire, ou de l’accompagnateur si `compagnon_id`. Les autres programmes restent. `lien` (compagnon seulement) : conjoint, enfant, parent, famille, ami, autre. Colonnes `crm_customers.loyalty` et `flying_blue`, `crm_travel_companions.loyalty` et `relationship`. Aucun message. `fiche_client` renvoie `fidelite`, et `lien` + `fidelite` sur chaque compagnon |
| Compte en veille, IBAN, téléphone secondaire | partiel : pas de champ dédié sur `mettre_a_jour_client` |
| Retirer un accompagnateur de la fiche | `supprimer_compagnon` (`confirmer` = nom complet) — ajouté. Réservé aux administrateurs. Pièces d’identité et fichiers compris. S’il est voyageur, refus en listant les dossiers, sauf `retirer_des_dossiers` true (lignes voyageur seulement). Réservations, paiements, factures et grand livre inchangés |
| Compte jumeau | `compte_jumeau` — ajouté. Sans `confirmer`, aperçu. `confirmer` true lie ou délie. Aucun message. `fiche_client` et `chercher_clients` exposent `jumeaux` |
| Société partagée | `creer_societe_partagee` — ajouté. Crée le compte, avec ou sans SIRET. `dry_run` true par défaut. `gerer_societe_partagee` gère ensuite les membres. Aucun crédit, `visible_to_client` inchangé. `fiche_client` et `grand_livre` montrent la société, le mandat et quatre caractères du RIB au plus |
| Zéro frais | `mettre_a_jour_client` `zero_frais` — ajouté. Retire les frais automatiques des dossiers non facturés de la fiche propriétaire |

## Dossiers et cartes

| Action admin | Outil MCP |
| --- | --- |
| Créer un séjour caché | `creer_dossier` — couvert |
| Titre, dates, notes, société, couverture, statut | `mettre_a_jour_dossier` — couvert. `statut` : non_visible, visible, annule (anciens mots acceptés) |
| Annuler un débit manuel | `annuler_mouvement` — couvert |
| Fusionner deux fiches | `fusionner_clients` — couvert |
| Montrer au client | `publier_carnet` — couvert |
| Cacher le carnet | `cacher_carnet` — ajouté |
| Archiver / rouvrir / dupliquer | `archiver_dossier`, `restaurer_dossier`, `dupliquer_dossier` — ajouté |
| Supprimer un dossier créé par erreur | `supprimer_dossier` — ajouté. `dossier_id` ou `reference`, `confirmer` true. Retire le relevé, `crm_hotel_direct_stays` et `crm_le_bookings`. Refus si la carte Pliant n’est pas gelée. |
| Voyageurs du dossier | `ajouter_voyageur`, `modifier_voyageur`, `retirer_voyageur`, `fusionner_compagnon` — couvert. `modifier_voyageur` corrige aussi un voyageur sans compagnon (prénoms, nom, naissance, lieu, sexe, nationalité, passeport). Les cartes hôtel et vol suivent. `rattacher_fiche` l’ajoute à la fiche : un homonyme est cité, pas fusionné. `detacher_titulaire` true et `compagnon_id` détachent la ligne du titulaire : sa fiche et son passeport ne changent pas |
| Changer le client du dossier | `changer_client_dossier` — ajouté. Sans `confirmer`, aperçu. Crée la fiche si besoin, sans invitation. Voyageurs qui sont l’ancien client, grand livre, paiements et payeur de ce dossier suivent. `garder_ancien_titulaire` true et `lien` : ce voyageur n’est pas renommé, il devient accompagnant. L’écriture est tout ou rien. Aucun message. |
| Vol, hôtel, accueil VIP | `ajouter_vol`, `modifier_vol`, `ajouter_hotel`, `modifier_hotel`, `ajouter_accueil_vip` — couvert. Un vol porte `bagages` et, si la franchise diffère, `bagages_passagers` |
| Retirer un nom de passager d’une carte vol | `retirer_passager_vol` — ajouté. `carte_id`, `nom` (ou `prenom` et `nom`). Sans `confirmer`, aperçu. Un nom ambigu, absent ou trop court est refusé. Les autres passagers, leurs billets, le prix, le PNR et le grand livre restent. Un nom qui n’est pas un voyageur du dossier peut être retiré. |
| Rechercher les infos d’une carte hôtel | `enrichir_hotel` (`carte_id`) — ajouté. Fiche réutilisable, seulement les champs vides. À vérifier. La visibilité ne change pas. Aucun message. `fiche_hotel` lit cette fiche. `corriger_fiche_hotel` corrige l’e-mail et le téléphone par rôle et, avec `valider` true, passe la fiche en Vérifiée comme le bouton Valider. `poser_photo_hotel` pose une URL https qui répond 200 avec une image, sur la carte ou la fiche. Une photo déjà présente n’est pas recopiée. La visibilité ne change pas. Aucun message |
| Déposer un mail Gmail hors file | `rattacher_message` (`message_id`, dossier) — ajouté. Boîtes benjamin@travelba.fr et contact@travelba.fr, même sans label reservations-tba. Sans `confirmer`, aperçu. `confirmer` true réutilise l’ingest : pièce masquée, `visible_to_client` inchangé, aucun envoi |
| Classer un courrier hôtel sans écrire | `classer_courrier_hotel` — ajouté. `rouvrir` true rouvre. Aucun e-mail. Un message entrant plus récent rouvre le fil |
| Relire un lien de paiement déjà reçu | `relire_liens_paiement` — ajouté. `demande_id`, `dossier_id` ou `reference`. Sans cible : les réponses sans lien. `apercu` true par défaut. `apercu` false enregistre le lien manquant, sans doublon. `remplacer` true et `message_id` remplacent le lien déjà là (EdgePilot déballé) et remettent le paiement en file. Un lien Accor (`link.all.com`) dans un `.eml` ou un `.msg` joint compte. L’URL complète ne sort pas. Sans lien : « lien introuvable » |
| Déplacer un courrier hôtel vers une autre carte du même dossier | `deplacer_courrier_hotel` — ajouté. Sans `confirmer`, aperçu. Aucun e-mail. `visible_to_client` inchangé. Le bouton Déplacer du fil hôtel fait le même geste. |
| Train, transfert, activité, frais, dépense, autres types | `ajouter_carte`, `modifier_carte` — ajouté |
| Marquer une carte vérifiée (lecture douteuse) | `valider_lecture`, et `effacer_avertissement` sur `modifier_vol`, `modifier_hotel`, `modifier_carte` — ajouté. Ne change pas la visibilité, n’envoie rien. |
| Visibilité d’une carte, inclusion au grand livre | `definir_visibilite_carte` — couvert |
| Retirer une carte | `retirer_carte` — couvert |
| Rétablir une carte Remplacée | `retablir_carte` — ajouté. `dossier_id` ou `reference`, `carte_id`. Sans `confirmer`, aperçu. `confirmer` true remet `lifecycle` à `active` et `superseded_by` à vide. `visible_to_client` inchangé. Aucun message. Pas de débit tant que la carte est cachée. |
| Réordonner les étapes | `reordonner_cartes` — ajouté |
| Confirmer chauffeur, VIP, enregistrement | `confirmer_service` — couvert |
| Statut d’enregistrement des vols | `enregistrement_en_ligne` — couvert |
| Brouillon WhatsApp d’un ajout | `preparer_message_carnet` — couvert, n’envoie pas |
| Demander ou annuler une option (extras), devis chauffeur | hors API |
| Responsable du dossier | `attribuer_dossier` — ajouté. `dossier_id` ou `reference`, `membre` (staff_id, e-mail ou nom), `liberer` true pour remettre à prendre. Sans `confirmer`, aperçu avant/après. `confirmer` true écrit `owner_staff_id`. Un agent peut se mettre en charge ; attribuer à un collègue suit le droit Attribuer un dossier. Ambiguïté : erreur avec les candidats. Aucun message. |
| Partage WhatsApp à un accompagnateur | `partager_sejour` — ajouté. Sans `confirmer`, aperçu (prénom, titre, destinataire masqué, « lien personnel »). `confirmer` true envoie. Le lien n’est pas renvoyé |
| Partage interne, dossier encore Non visible | `partager_dossier_interne` — ajouté. Lien en lecture seule, empreinte seulement, 7 jours, `avec_couts` false par défaut. `revoquer_partage_interne` le révoque. Aucun message. Visibilité, grand livre et transactions inchangés |
| Partager le voyage (lien public, vue client) | `partager_voyage` — ajouté. `action` creer, regenerer ou desactiver. Empreinte seulement. Lecture seule, prix et cartes montrés. Le journal ne contient pas le jeton |
| Import PDF / photos (lire, créer ou compléter) | `importer_pieces` — ajouté. Sans `confirmer`, aperçu (titre, dates, voyageurs, cartes). `confirmer` true crée un dossier caché (`client_id`) ou complète le séjour (`dossier_id`). Une annulation ne crée pas de dossier |
| Services proposés (`offer_*`), destination, devise, titulaire facturé | partiel dans `mettre_a_jour_dossier` |

## Fichiers

| Action admin | Outil MCP |
| --- | --- |
| Pièce du coffre client (visa, ETA, passeport, assurance) | `ajouter_piece`, `requalifier_piece`, `notifier_piece` — couvert. Un passeport écrit la délivrance quand elle est fournie ou lue sur le fichier |
| Carte d’embarquement déjà déposée | `notifier_carte_embarquement` — couvert |
| Billet de train ou d’avion déjà déposé | `envoyer_billet_whatsapp` — ajouté. Modèle vouvoyé `billet_voyage` s’il est approuvé, sinon repli `train_billet` (`HX2d51dda7bff2a15f86787c1defbf59f0`). Jamais un message libre. Sans `confirmer`, aperçu. `voyageur_id` pour n’importe quel voyageur du dossier, sinon tous les numéros joignables |
| Fichier sur le dossier ou sur une carte | `deposer_piece_dossier` — ajouté |
| Liste des pièces d’un dossier | `lister_pieces_dossier` — ajouté. id, nom, type, taille, date, source, carte, visibilité, mail. Pas de contenu, pas d’URL |
| Lire une pièce | `lire_piece_dossier` — ajouté. Texte extrait, ou URL signée dix minutes s’il n’y a pas de texte |
| Rattacher une pièce à une carte | `rattacher_piece_carte` — ajouté. Même dossier. `detacher` true retire le lien. Aucun message |
| Montrer ou masquer une pièce | `changer_visibilite_piece` — ajouté. Ne publie pas le séjour. Aucun message |
| Retirer cette pièce | `retirer_piece_dossier` — le geste MCP archive sans effacer le fichier (`restaurer` true remet la pièce). Le bouton admin supprime encore le fichier. |
| Déplacer une pièce vers un autre dossier | `deplacer_piece_dossier` — ajouté. Sans `confirmer`, aperçu. Le fichier et sa vignette sont copiés vers le dossier cible ; l’ancien fichier reste s’il est encore référencé. Visibilité conservée. Client différent : `accepter_client`. Aucun message. Le bouton admin « Déplacer vers un autre dossier » fait le même geste, dossiers du même client. |
| Retirer une pièce d’identité de la fiche (titulaire ou compagnon) | `supprimer_piece_client` (`confirmer` true) — ajouté. Réservé aux administrateurs. Le fichier part avec la ligne. Jamais le numéro, au plus les trois derniers caractères (`fin`) |
| Lecture du numéro ou du scan de passeport | `passeport_voyageur`, `scan_passeport` — jeton passeport seulement. `scan_passeport` accepte un dossier, ou `client_id` avec `voyageur_id` ou `compagnon_id` sans dossier. URL signée dix minutes. Lecture seule, aucun message |
| OCR « Mal lu » sur la fiche | hors API |

## Finances, factures, fournisseurs

| Action admin | Outil MCP |
| --- | --- |
| Grand livre, encours, comptabilité voyage | `grand_livre`, `comptabilite_voyage` — couvert. `dossier_id` ou `reference` limite les mouvements et les crédits au dossier. Chaque coût (`lignes.couts` et `couts_sans_vente`) porte `cout_id` et `sortie_id` |
| Créditer Revolut, Stripe, virement | `crediter_revolut` (aussi une ligne de versement Stripe, brut ; frais non crédités), `crediter_stripe`, `crediter_virement` — couvert |
| Compléter le nom et l’e-mail Stripe | `completer_payeurs_stripe` — ajouté. Sans `confirmer`, aperçu. Écrit seulement le nom et l’e-mail, sans crédit. Réservé aux administrateurs |
| Rapprocher une sortie Revolut ou un débit Pliant (geste simple) | `rapprocher_depense_revolut`, `rapprocher_pliant` — couvert |
| Remettre un crédit non rattaché | `remettre_non_rattache` — couvert |
| Rattacher un crédit déjà encaissé | `rattacher_credit` — ajouté. Dossier et payeur. Sans `confirmer`, aperçu. Aucun nouveau paiement, le montant ne change pas |
| Préparer / lire la facture MB3M | `preparer_facture_mb3m`, `statut_facture_mb3m` — couvert. `preparer_facture_mb3m` : sans `confirmer`, aperçu, aucune pièce |
| Facture groupée (plusieurs dossiers, même payeur) | `facture_groupee` — ajouté. Sans `confirmer`, aperçu, aucun appel MB3M en écriture. PDF pro forma masqué sur chaque dossier, et une pièce pro forma MB3M au nom du payeur. `action` `mb3m` pousse une facture déjà générée sans refaire le PDF. Aucun envoi, aucune impression |
| Facture société (page Sociétés, tous les membres) | `facture_societe` — ajouté. `societe_id`. Sans `confirmer`, aperçu. Une pro forma au nom de la société, crédits société déduits une fois. Tous les dossiers cochés : le reste égale l’encours. Aucun envoi, aucune impression |
| Envoyer la facture et demander le paiement | `envoyer_facture` — ajouté. Sans `confirmer`, aperçu seulement |
| Avoir et nouvelle facture (marge périmée) | `reprendre_facture_mb3m` — seulement si `MB3M_ALLOW_CREDIT_NOTE` vaut `true` (non définie en production). Sinon refus. Avec le drapeau : sans `confirmer`, aperçu, aucun avoir |
| Créditer un virement, Revolut ou Stripe | `crediter_virement`, `crediter_revolut`, `crediter_stripe` — sans `confirmer`, aperçu, rien n’est écrit |
| Créer une carte Pliant | `creer_carte_pliant` — sans `confirmer`, aperçu, la carte n’est pas créée |
| Créer la fiche client dans MB3M | `creer_fiche_mb3m` — ajouté. `societe_id` crée une seule société. Une adresse sans raison sociale n’est pas une société |
| Refuser un encaissement Revolut ou Stripe | `refuser_encaissement` — ajouté |
| Détacher, déplacer, refuser, hors voyage, nouvelle dépense, changer de ligne | `comptabilite_sortie` — ajouté. `detacher` accepte `cout_id`, ou `sortie_id` seul (et `dossier_id`) quand un seul coût est lié |
| Compte de facturation sur un crédit | partiel |
| Société de facturation d’une dépense | `societe_depense` — ajouté. Sans `confirmer`, aperçu. `confirmer` true pose la société sur la ligne, ou `suivre_voyage` pour reprendre celle du voyage. Le grand livre suit. Moins de deux sociétés : refus. La société du séjour entier reste `mettre_a_jour_dossier` |
| Raccourcis du bloc Dépenses | `depenses_types` — ajouté. Réservé aux administrateurs. Sans `enregistrer`, lecture. `enregistrer` true remplace la liste. Un raccourci posé sur un dossier est une dépense libre. `billeterie` refuse le doublon avec les frais automatiques, qui restent en place |
| Sync Revolut / Pliant, OAuth Revolut | hors API |

## Mails, journal, équipe

| Action admin | Outil MCP |
| --- | --- |
| File fournisseurs, lire un mail | `emails_en_attente`, `lire_email` — couvert |
| Déposer les pièces, refuser, créer un dossier | `traiter_email` — couvert. `rattacher` dépose les pièces et ne touche pas aux étapes |
| Mettre à jour les étapes depuis un mail | `traiter_email` `mettre_a_jour` — ajouté. Sans `confirmer`, aperçu. `confirmer` true écrit. Une étape vide est remplie. Le prix de vente ne vient pas du mail |
| Courrier type à l’hôtel, relance, réponse, Pas besoin / Remettre | `courrier_hotel`, `relancer_hotel`, `repondre_hotel`, `demande_hotel` — ajouté. Sans `confirmer`, aperçu (destinataires, objet, corps, `carte_incluse`). `confirmer` true envoie, ou enregistre Pas besoin / Remettre sans e-mail. Pré-check-in : `carte_garantie` false par défaut (passeports seulement, aucun lien, le corps ne cite pas la carte). true joint le lien sécurisé, 3 ouvertures, jusqu’à 3 jours après le départ |
| Détacher un mail du mauvais séjour | `detacher_email` — ajouté. Sans `confirmer`, aperçu (cartes, pièces, voyageurs, dossier retiré). `confirmer` true retire et remet le mail en file. Un mail bloqué n’est pas retiré |
| Billet déposé transformé en carte vol | `deposer_billet` — ajouté. Sans `confirmer`, aperçu (PNR, prix, création ou mise à jour). `confirmer` true écrit la carte et dépose le fichier. Sans PNR et sans carte, refus |
| Classer (ignorer), doublon, remettre un mail | hors API |
| Journal (fiche ou agence) | `lire_journal` — ajouté. Pas d’export CSV |
| Recherches Hôtels de l’espace client | `recherches_hotels` — ajouté. Client et dates. Résumé, heure, lien fiche. Pas de prix net ni de marge |
| Recherche hôtels unifiée (agence) | `recherche_hotels_unifiee` — ajouté. Destination ou hôtel, dates, occupation. Un hôtel une fois, prix net, commission. Aucun prix de vente, aucune réservation. Coupé si `UNIFIED_HOTEL_SEARCH_ENABLED` est fermé. Sans `confirmer`, le lien n’est pas consigné |
| Chambres d’une fiche hôtel (agence) | `chambres_hotel_unifiee` — ajouté. Identifiants RateHawk de la fiche, dates, occupation. Tous les tarifs, prix net, commission. Aucun prix de vente, aucune réservation. Expedia Rapid n’est pas appelé |
| Ajouter un tarif de recherche au dossier | `ajouter_tarif_recherche_hotel` — ajouté. Dossier existant, carte hôtel cachée, sans prix de vente. Aucune réservation, aucun paiement. Sans `confirmer`, aperçu |
| Valider un rapprochement douteux | `decider_rapprochement_hotel` — ajouté. Sans `confirmer`, les deux fiches. `confirmer` true pose confirmé ou rejeté |
| Membres et clés | `lister_membres`, `ajouter_membre`, `changer_role_membre`, `desactiver_membre`, `lister_cles_api`, `creer_cle_api`, `revoquer_cle_api` — couvert |
| Rouvrir un accès coupé | `reactiver_membre` — ajouté |
| Départ (réattribuer les dossiers), sessions, matrice des droits | hors API |
| Restaurants du catalogue et tables du soir | `list_restaurants`, `create_restaurant`, `update_restaurant`, `tables_restaurant`, `choix_restaurant`, `sejours_restaurants` — couvert |
| Envoyer le WhatsApp restaurants | `envoyer_restaurants` — ajouté. Sans `confirmer`, aperçu des messages. `confirmer` true envoie. Le cron de 16 h ne change pas. Les modèles restent `create_restaurant_whatsapp_templates` |
| Billets de train | `demandes_train`, `lire_demande_train`, `deposer_propositions_train`, `enregistrer_commande_train`, `deposer_modeles_train_whatsapp` — ajouté. Recette `docs/recette-billets-train.md`. Rien n’est acheté avant l’accord. |
| Déposer espace_client_lien, option_hotel_activee, facture_paiement | `deposer_modeles_whatsapp`, `statut_modeles_whatsapp` — ajouté. Administrateurs. Le SID est dans `crm_whatsapp_content_sids`, repli sur la variable |
| Déposer autorisation_validee_document_v2 et autorisation_validee_image_v2 | `deposer_modeles_autorisation_whatsapp`, `statut_modeles_autorisation_whatsapp` — ajouté. Administrateurs. La v2 nomme l’autorisation. L’envoi l’utilise dès approbation, sinon la v1. Même réglage, repli `TWILIO_CONTENT_AUTORISATION_VALIDEE_*` et `_V2`. Un envoi v1 ou v2 compte. Aucun message |
| Message WhatsApp libre, avec PDF déjà déposé | `envoyer_message_libre`, `deposer_modeles_message_libre_whatsapp`, `statut_modeles_message_libre_whatsapp` — ajouté. Sans `confirmer`, aperçu. `confirmer` true envoie. Fenêtre de 24 h : texte tel quel. Hors fenêtre : `message_libre_texte`, `message_libre_document` ou `message_libre_image`. SID dans `crm_whatsapp_content_sids`. Pas le modèle d’autorisation. Un passeport ne part pas. Une pièce du dossier peut partir vers le titulaire, le conjoint jumelé (`client_id`) ou un accompagnant (`voyageur_id` / `compagnon_id`) |
| File WhatsApp | `file_whatsapp` — ajouté. Répondre, reprendre, rendre au Concierge, traiter, noter, créer une fiche sans invitation. Sans `confirmer`, aperçu. Seule `repondre` envoie, et rien ne part sans `confirmer` true |
| Lire les messages WhatsApp | `messages_whatsapp` — ajouté. Sans filtre, la file (à traiter d’abord, puis les plus récents). Avec client, dossier, référence ou téléphone, le fil complet, du plus ancien au plus récent. `depuis`, `page` et `limite`. N’envoie rien, ne marque rien comme lu, ne change pas qui tient le fil. Téléphone masqué. Aucun numéro de passeport ni de carte |
| Messages de l’application | `messages_app` — ajouté. Sans `client_id` ni `fil`, la file. `confirmer` true envoie la réponse et la notification. Sans `confirmer`, aperçu, le fil n’est pas marqué lu. Pas WhatsApp |
| Proposition du Concierge, relance | `proposition_concierge` — ajouté. Approuver, refuser, modifier, relancer. Sans `confirmer`, aperçu du texte et si un message partirait. `confirmer` true enregistre. Refuser n’envoie rien |
| Écart mail / carte Little Emperors | `anomalies_little_emperors` — ajouté. Sans `decision`, la liste (référence, champ, valeur API, valeur du mail). `decision` `api`, `mail` ou `ignorer`. Sans `confirmer`, aperçu. `confirmer` true écrit. Aussi sur `tableau_de_bord`. Rien n’est montré au client |
| Little Emperors | `reservation_little_emperors`, `little_emperors_en_attente` — couvert. `importer_reservation_little_emperors` crée ou rattache le dossier (`client_id`, `reference` ou `regroupement`, `dossier_id` ou `dossier_reference`, `voyageurs`, `forcer`, `forcer_prix`). Le coût net et le prix de vente prennent le montant de l’API, converti en euros (BCE, ou cours croisé sur la parité officielle du dollar). Un prix de vente déjà différent de 0 est conservé, sauf `forcer_prix`. Le dossier créé reste Non visible, aucun message. Un dossier Visible suit le recalcul habituel du grand livre, sans écriture supplémentaire. Un dossier déjà Visible n’est pas recaché. Montrer au client ou `publier_carnet` le passe en Visible et prévient le client. Annulée ou en échec : refus, sauf `forcer`. Déjà liée ailleurs : refus, avec le dossier. `deplacer_etape` déplace une étape. `deplacer_reservation` déplace une réservation fournisseur. `recherche` liste les dossiers par nom, sans écrire. Dossier cible : identifiant ou référence `TB-AAAA-NNNN`. Sans `confirmer`, aperçu. `confirmer` true écrit. La même référence sur deux dossiers est déplacée. Un préfixe au même hôtel et aux dates proches relie la réservation à la carte déjà là. Client incohérent : `accepter_client`. Pièces, courriers et coûts suivent. Aucun message, aucun débit, les cartes Pliant restent |
| Cartes Pliant du dossier | `creer_carte_pliant`, `bloquer_carte_pliant` et `lire_carte_pliant` : jeton général, jeton carte, ou clé `tbk_` avec le droit Créer une carte Pliant. Sans ce droit, la clé ne lit pas le numéro. La création ne renvoie pas le numéro ni le CVV. La lecture est journalisée sans l’enregistrer |
| Plafond et clôture d’une carte Pliant | `modifier_plafond_pliant`, `cloturer_carte_pliant` — ajouté. Sans `confirmer`, aperçu. `confirmer` true change le plafond ou clôture. Ce n’est pas un gel. Sans dossier, `modifier_plafond_pliant` vise une carte générale (`carte_id`, `pliant_card_id` ou `last4` unique) et conserve la période lue chez Pliant |
| Cartes Pliant en direct, hors dossier compris | `lister_cartes_pliant` — ajouté. Lecture seule. Filtres `last4`, `label`, `carte_id` / `pliant_card_id`, `statut`. Plafond, consommé, disponible et période lus chez Pliant. Aucun numéro complet |
| Formalités (lecture) | `formalites` — couvert |
| Lancer une formalité (ESTA, ETA, visa) | `lancer_formalite` — couvert. `statut_formalite` lit le parcours. `lire_visa_voyageurs` lit le statut de chaque voyageur. `mettre_a_jour_visa_voyageur` écrit l’envoi, les 4 derniers caractères, le paiement sans nouveau Pliant, la décision et le refus. `deposer_autorisation_visa` rattache le PDF, masqué. `reprendre_formalite` recommence (US, GB, IL) : sans `confirmer`, aperçu. `marquer_formalite_prete` passe une demande déjà lancée à Pièce (`demande_id`, voyageurs, `confirmer`) sans effacer le parcours et sans message. `lancer_formalite` ajoute, avec `voyageurs`, les personnes qu’une demande déjà lancée ne couvre pas : le forfait et le remplissage ne concernent qu’eux, quelle que soit l’étape. `relancer_remplissage_visa` relance le remplissage d’un voyageur déjà ajouté. Rien n’est envoyé ni payé. Le paiement Pliant reste à l’écran |
| Séjour hôtel réservé par le client | `sejour_hotel` — ajouté. Répondre, marquer payé, lien expiré, envoyer la carte, valider le prix, annuler, rembourser. Sans `confirmer`, aperçu des effets. `confirmer` true écrit. Réservé aux administrateurs |
| Réservations autonomes sur l’accueil | `tableau_de_bord` `reservations_autonomes` — ajouté. Client, hôtel, dates, état du paiement hôtel, à payer à la main. Le bouton Vu reste à l’écran |
| Carte d’arrivée du pré-check-in | `carte_arrivee` — ajouté. Sans `confirmer`, aperçu. `confirmer` true crée la carte. Quatre derniers chiffres et titulaire, jamais le numéro complet. Aucun message |
| Réserver ou annuler chez Ratehawk | `ratehawk` — ajouté. `rechercher` lit les disponibilités (destination ou `region_id`, ou `hid` ; `fiche` true pour tous les tarifs et le hash), sans écrire et sans `confirmer`. `statut` lit. `prereserver`, `reserver` et `annuler` : sans `confirmer`, aperçu. `confirmer` true exécute. `prereserver` confirmé renvoie `devis` (jeton signé), `prix` (prix final), `prix_depart`, `prix_augmente`, `ecart`, `ecart_pourcent` et `devise` : ce `devis` est l’argument `devis` de `reserver`. Si `prix_augmente` est vrai, `reserver` attend `prix_accepte` true. Un téléphone absent ou hors 5 à 35 caractères est refusé dès l’aperçu de `reserver`. Deposit, sans numéro de carte, aucun message au client |
| Réglages Gmail, WhatsApp, mot de passe staff, connexion | hors API |

## Hors API, et pourquoi

- **OAuth, sync bancaire, diagnostics, mot de passe, connexion.** Ce sont des réglages d’infrastructure, pas des gestes dossier.
- **Numéro de passeport et PAN.** Le passeport reste sur `TRAVELBA_MCP_PASSPORT_TOKENS`. Le numéro de carte se lit avec `lire_carte_pliant` : jeton général, `TRAVELBA_MCP_CARD_TOKENS`, ou clé nominative qui a le droit Créer une carte Pliant. Sans ce droit, la clé ne lit pas le numéro. La lecture est journalisée sans l’enregistrer. Le jeton général crée, gèle et lit.
- **Messages libres.** Le WhatsApp rédigé par l’agence, avec une pièce déjà déposée, est `envoyer_message_libre`. Le partage à un accompagnateur est `partager_sejour`, la file est `file_whatsapp`, la lecture des messages est `messages_whatsapp`, la proposition du Concierge est `proposition_concierge`, l’envoi restaurants est `envoyer_restaurants`. Sans `confirmer`, rien ne part. `messages_whatsapp` n’envoie rien.
- **Remplissage de portail visa et paiement de la formalité.** Le lancement est `lancer_formalite`, la reprise est `reprendre_formalite`. Le remplissage du portail et le paiement restent à l’écran. Ratehawk est `ratehawk`. La carte d’arrivée est `carte_arrivee`. Le séjour réservé par le client est `sejour_hotel`. L’import PDF ou photo est `importer_pieces`.
- **Ouvrir l’espace client à la place du client.** Cela crée une session sur le poste de l’agence. Ce n’est pas un outil. Le renvoi des accès au client, lui, est `renvoyer_acces_whatsapp`.
- **Export CSV du journal.** Le droit d’export et le volume de données restent sur l’écran.

`renvoyer_acces_whatsapp` ajoute `crm_access_resend_tokens` : empreinte du jeton seulement, 30 jours, plusieurs ouvertures. Un nouvel envoi laisse les jetons encore valables. `annoncer_option_hotel` ouvre la rubrique Hôtels avec le même jeton.

## Facture pro forma

`envoyer_facture` est le bouton **Envoyer la facture et demander le paiement**.

- Sans `confirmer`, l’outil renvoie l’aperçu : numéro, reste à payer, échéance, RIB présent ou manquant, lien Stripe s’il existe, message, canaux prêts. Rien ne part.
- `confirmer: true` envoie. `email` et `whatsapp` valent vrai par défaut ; `false` retire le canal.
- Le PDF est joint. Le message porte le reste dû, le RIB et le lien de paiement.
- Hors fenêtre de 24 h, WhatsApp exige le modèle Utility `facture_paiement` (`TWILIO_CONTENT_FACTURE`, en-tête Document). Tant qu’il n’est pas approuvé, le canal est refusé et la réponse décrit le modèle à soumettre à Meta. `scripts/arm-whatsapp-concierge.ts` le dépose avec les autres modèles.
- L’envoi est écrit dans le journal d’agence, avec l’auteur (le jeton, ou le membre de la clé nominative).
- Un second envoi réussi dans les cinq minutes est refusé, sauf `force`.
- `lien_stripe` enregistre un lien déjà émis. L’outil n’en crée pas.

Le même envoi est `POST /api/admin/bookings/{id}/facture` avec `confirmer: true`, après l’aperçu.

La facture client ajoute les tables `crm_invoice_settings` (RIB de repli, délai) et `crm_booking_pay_links` (lien Stripe déjà émis).

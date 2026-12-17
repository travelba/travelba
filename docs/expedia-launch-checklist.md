# Checklist certification Expedia SA-PKG-HC

Source : brief Clara Ortega du 30 novembre 2026 et le PDF Launch Requirements SA-PKG-HC FR. Staging seulement. Rien n’est mergé dans `main`. Aucune migration n’est appliquée sur la production.

La barre unique de l’agence est **Hôtels** (`/admin/hotels`). Le client utilise la même idée dans `/mon-compte/hotels`. Les trois fournisseurs passent par `foldProviderRates`. RateHawk ne part que si `RATEHAWK_SEARCH_ENABLED=1` et que les clés sont posées. L’entrée « Certification RateHawk » reste le bac à sable Emerging Travel. L’onglet Boîte › Courrier hôtels reste le courrier.

Captures : `staging-admin-hotels-bar.png` (barre, case package, 3DS, conditions agents, support) et `staging-admin-hotels-confirmation.png` (Itinerary ID, même barre). Les deux tarifs Paris déjà montrés : `staging-admin-paris-both.png`, `staging-client-paris-both.png`.

## Profils

| Id | Code | Paiement | En attente |
|---|---|---|---|
| 616818 | B2B_HC_SA_MOD_CORP | virtual_card | — |
| 616819 | B2B_HC_SA_MOD_LEISURE | virtual_card | — |
| 616820 | B2B_VCC_SA_PKG_MOD_CORP | virtual_card | Confirmé le 1er décembre : leisure ou business, hotel_only ou hotel_package |
| 616821 | B2C_HC_SA_MOD_MOB_CORP | customer_card | — |
| 616822 | B2C_HC_SA_MOD_MOB_LEISURE | customer_card | Confirmé le 1er décembre : POS `B2C_HC_SA_MOD_MOB_LEISURE` |

Fichier : `lib/crm/expedia/profiles.ts`. La recherche agence envoie 616819. Le bouton **Réserver** sur une offre Expedia de `/admin/hotels` fait le price-check puis le book `virtual_card` sur `test.ean.com`, avec la carte de test de la doc. L’e-mail de confirmation ne part que vers une adresse `@travelba.fr`. Le client envoie 616822 (`mobile_web` si l’écran est mobile). Le PUT `complete_payment_session` part sans en-tête Test et sans corps : la doc Rapid dit que cette requête n’ajoute aucun champ SCA. Le journal de certification note le statut et les noms de champs refusés.

## Grand, 15–17 janvier 2027, 2 adultes

Le moins cher TTC, sans en-tête Test. Drapeaux `sale_scenario` du tarif retenu.

| Profil | Canal | Environnement | Total | Membre | Mobile | Package |
|---|---|---|---|---|---|---|
| 616818 | agent_tool | hotel_only | 606,20 EUR | oui | non | non |
| 616819 | agent_tool | hotel_only | 606,20 EUR | oui | non | non |
| 616820 | agent_tool | hotel_package | 476,96 EUR | non | non | oui |
| 616820 | agent_tool | hotel_only | 549,94 EUR | oui | non | non |
| 616821 | website, mobile_web, mobile_app | hotel_only | 606,20 EUR | oui | non | non |
| 616822 | website, mobile_web, mobile_app | hotel_only | 606,20 EUR | oui | non | non |

Le package est moins cher que l’hôtel seul sur 616820. Le drapeau mobile ne s’allume sur aucun canal, y compris `mobile_app`. Le drapeau membre est vrai sur les tarifs hôtel collect.

## Cycle de test

Journaux : `docs/expedia-cert-logs/`. Hôtel de test, en-tête Rapid Test, hôte `test.ean.com`.

| Profil | Shop | Price check | Book | Lecture | Annulation |
|---|---|---|---|---|---|
| 616818 | 200 | 200 | 201 `standard` | 200 | 204 |
| 616819 | 200 | 200 | 201 `standard` | 200 | 204 |
| 616820 | 200 | 200 | 201 `standard` | 200 | 204 |
| 616821 | 200 | 200 | 201 `complete_payment_session` | 200 après PUT vide | 204 |
| 616822 | 200 | 200 | 201 `complete_payment_session` | lien absent | lien absent |

Les trois profils carte virtuelle sont lus puis annulés. Les deux profils carte voyageur renvoient l’Itinerary ID et le lien `complete_payment_session`. Le premier PUT, avec un corps et l’en-tête Test, répondait 400 `invalid_input`. La réponse de création ne contient pas de lien de lecture.

Rejoué le 1er décembre 2026. 616822 et 616821 : book 201, PUT sans corps ni en-tête Test 200, lecture 200, annulation 204. Journaux : `book-616822-session.json`, `book-616821-session.json`.

L’itinéraire de test La Maison Favart `7314313641531` a été relu puis annulé (DELETE 204). Journal : `cancel-7314313641531.json`.

Deux chambres, profil 616819, The Grand, 15–17 janvier 2027 : itinéraire `7271739331722`, deux liens d’annulation, aucun acompte. Le premier DELETE laisse un lien, le second répond 204. Journal : `book-two-rooms.json`.

Côté voyageur, `/mon-compte/hotels`, compte `revue-hotels@travelba.fr`, profil 616822 : La Maison Favart, 15–17 janvier, Itinerary ID `7491349338396`, 728,13 EUR, puis Annuler. Journal : `book-client-616822.json`.

La confirmation part sur le Preview seulement si `RESEND_PREVIEW_API_KEY` est posée (jamais la clé Resend de production). Elle va à l’adresse saisie pour le voyageur. Le journal dit `[expedia] confirmation envoyée` ou `non envoyée`.

Les dossiers sont dans `crm_expedia_itineraries` sur la branche Supabase `lnygnjbvuzgarseqfjlm`. La production n’a pas cette table.

La carte du book test est l’exemple public de la doc Rapid (Visa de test, 12/2028, code 123). Ce n’est pas une carte Pliant.

## Exigences

| Id | Où | État | Capture |
|---|---|---|---|
| GR1 | Client : le tarif Expedia porte le nom Expedia | Fait | — |
| GR2 | Lien conditions du fournisseur dans les mentions et sur l’écran de réservation | Fait. Voyageur : `fr_fr` (tableau Expedia, ligne France). Agent : `en_us` | `/legal` |
| GR3 | Lien conditions agents sur Hôtels | Fait. `en_us`. Benoît confirmera le lien définitif | `staging-admin-hotels-bar.png` |
| GR6 | `reservations@travelba.fr` sur la page et la confirmation | Fait à l’écran, à confirmer par Expedia | les deux captures agence |
| GR10 | Recherche derrière login | Fait | captures agence et client |
| SP1 | Âges des enfants dans l’occupancy | Partiel | — |
| AP1 | Type de lit « non garanti » | Fait, phrase sur Hôtels | `staging-admin-hotels-bar.png` |
| AP2 | Badge non remboursable | Fait | cartes de résultat |
| AP3 | Instructions d’arrivée | Fait quand le contenu les envoie, phrase sur la barre | — |
| AP4 | Marque package au niveau chambre | Partiel, le shop 616820 voit le drapeau | — |
| BP4 | Frais à l’hôtel séparés | Fait | cartes de résultat |
| BP5 | Total = réponse API | Fait | — |
| BP6 | Prix package opaque | Fait, phrase sur la barre | `staging-admin-hotels-bar.png` |
| BP9 | 3DS / DSP2 | PUT 616821 et 616822 en 200, sans corps. Le bouton client enchaîne cette session. L’iframe du navigateur n’est pas à l’écran | `book-616821-session.json` |
| BP11 | Case transport avant un package | Fait sur `/admin/hotels` | `staging-admin-hotels-bar.png` |
| CP1 | Taxes et frais, et taxe de vente seulement si `sales_tax` est renvoyé | Fait | cartes de résultat |
| ER1 | Itinerary ID sur la confirmation | Fait | `staging-admin-hotels-confirmation.png` |
| ER2 | `reservations@travelba.fr` sur la confirmation | Fait | même capture |
| TR1 | `affiliate_reference_id` | Fait, préfixe `tb` | journaux |
| TR6 | Multi-chambres | Fait sur test.ean.com : deux chambres, un DELETE par lien. Pas d’acompte dans cette réponse | `book-two-rooms.json` |

## Revue des exigences, 2 décembre 2026

Statut lu dans le code et sur le staging. Rien n’est inventé. Les journaux de création déjà déposés restent ceux de `docs/expedia-cert-logs/` (616818–616822, y compris le PUT vide et les deux chambres). Un nouveau cycle complet n’a pas été rejoué dans cette passe.

| Code | Statut | Où | Capture |
|---|---|---|---|
| GR2 | Fait. Voyageur : https://developers.expediagroup.com/terms/fr_fr. Le tableau Expedia a bien une ligne France | `/legal`, carte voyageur, e-mail | — |
| GR3 | Fait. Lien agent `en_us` (pas de page française). Benoît confirmera le lien définitif. La confirmation reste éteinte tant que la case n’est pas cochée | formulaire Réserver et `/admin/hotels` | `GR3-b2b` |
| GR4 | Fait. Phrase marchand hôtel ou Expedia, et 3DS / DSP2 | carte Expedia | `GR4-b2b` |
| GR5 | En cours. L’AOC PCI DSS est exigée pour le B2C. Aucune pièce n’est dans le dépôt. La carte d’exemple Rapid n’est pas enregistrée ; les cartes client restent des références Stripe | cette note | — |
| GR6 | Fait sur le test. Annuler sur la confirmation, sinon `reservations@travelba.fr`. Les cinq cycles et les deux chambres sont annulés | confirmation et journaux | journaux `book-6168*` |
| GR10 | Fait. `rate_option=member`, après connexion | profils | journaux |
| AP1 | Fait. Type de lit du tarif, plus « non garanti » si le fournisseur ne le donne pas | carte | `AP1-b2b` |
| AP3 | Fait quand le contenu l’envoie. Sinon la phrase de repli, sans heure inventée | carte | `AP3-b2b` |
| AP4 | Fait. L’étiquette « Tarif package » n’apparaît que si `sale_scenario.package` est vrai. Ce séjour hôtel collect ne l’affiche pas | carte | `BP5-b2b` |
| BP1 | Fait | staging HTTPS | — |
| BP2 | Fait. Même texte d’arrivée que AP3 | carte et e-mail | `AP3-b2b` |
| BP3 | Fait. Badge et phrase d’annulation | carte | `BP5-b2b` |
| BP4 | Fait. « À régler sur place » avec le montant, ou la phrase s’il n’y en a pas | carte | `BP4-b2b` |
| BP5 | Fait. Total, base, taxes et frais (tax_and_service_fee + property_fee), frais partenaire, acompte. La taxe de vente n’est une ligne que si `sales_tax` est renvoyé. Package : le détail hôtel est remplacé par « compris dans le prix package » | carte | `BP5-b2b` |
| BP7 | Fait. L’âge est demandé et répété au récapitulatif (`data-hotel-child-age`). Un enfant n’ouvre qu’une chambre | récapitulatif | — |
| BP8 | Fait. « Le paiement sera pris par l’hôtel… » ou « prélevé à la confirmation » si Expedia encaisse | carte | `BP8-b2b` |
| BP9 | Fait pour le test. PUT vide, 200, pas d’iframe : la session de test n’a pas de défi à afficher | journaux 616821 et 616822 | `book-616821-benjamin.json` |
| BP10 | Fait. Hôtel collect : traité par l’hôtel. 616820 : traité par Expedia | carte et e-mail | `BP10-b2b` |
| BP11 | Fait. La case package bloque la confirmation d’un tarif package | barre et formulaire | `BP11-b2b` |
| CP1 | Fait. Mêmes lignes que BP5. CP1C / ER6c : « Taxe de vente » seulement si `sales_tax` est dans le nightly. Le libellé Rapid « Taxes » est rendu « Taxe de vente ». Le staging France ne le renvoie en général pas : la preuve est le test unitaire | confirmation et e-mail | `BP5-b2b` |
| ER1–ER8 | Fait. L’e-mail reprend l’itinéraire, le support, les conditions, le lit, l’arrivée, les frais, le total, les taxes, l’acompte et qui encaisse | `confirmationHtml` | journaux, e-mail `benjamin@travelba.fr` |
| TR1 | Fait | journaux | — |
| TR2 | Fait. Pays ISO du payeur, défaut FR, sur l’adresse de facturation | formulaire | `TR5-b2b` |
| TR3 | Fait. Nom du voyageur, pays, code postal. L’adresse postale reste celle de l’agence | book | journaux |
| TR4 | Fait | `benjamin@travelba.fr` | journaux |
| TR5 | Fait. Téléphone obligatoire | formulaire | `TR5-b2b` |
| TR6 | Fait. Deux chambres, deux DELETE 204. Itinerary `7848865559676` | `book-two-rooms-replay.json` | — |
| TR7 | Fait. Le message Rapid s’affiche, rien n’est confirmé, le PAN n’est pas journalisé | formulaire et journaux | — |
| AH | Fait le 10 décembre 2026 pour l’hôtel collect. `additional_handling` part seulement sur 616818 et 616819 (`total_booking_amount`, société Travel Business Agency, fenêtre jusqu’à J+7, sans dépenses accessoires). 616820 et 616822 ne l’envoient pas. `total_plus_incidentals` sans liste est refusé avant l’appel. Cycles annulés : 616818 `7841756852248`, 616819 `7475695931573` (DELETE 204) | `lib/crm/expedia/additional-handling.ts` | `book-616818-ah.json`, `book-616819-ah.json` |

Cycles rejoués le 2 décembre, e-mail `benjamin@travelba.fr`, puis annulés : 616818 `7587313335307`, 616819 `7456587939643`, 616820 `7165914209338` (477,46 EUR, package), 616821 `7369108704790`, 616822 `7616211731935`.

Le 10 décembre 2026, sur test.ean.com seulement, puis annulés (DELETE 204) : 616818 `7841756852248` et 616819 `7475695931573` avec `additional_handling`, 616820 `7290232781443` et 616822 `7726388936365` sans cet objet. Le staging France ne renvoie pas `sales_tax` : la ligne « Taxe de vente » est prouvée par le test unitaire.

Le 17 décembre 2026 : l’agence choisit affaires ou loisirs, et paiement à l’hôtel ou prépayé (616818, 616819, 616820). Les profils 616821 et 616822 sont refusés côté serveur. L’acceptation package et les conditions agents sont sur la réservation, pas sur la recherche. Le lit se choisit par le lien de contrôle de prix du groupe. L’historique est dans Dossiers. Le libellé agent est « Partenaire ». Le cycle deux chambres TR6 (616818, itinerary `7766273360395`) annule chaque chambre par son DELETE, deux fois 204. Journal `tr6-two-rooms-616818.json`.

## Étape chambre, 2 décembre 2026

Benoît ouvrait un hôtel par son nom (`37 lodge la defense courbevoie|paris paris city centre`), pas par un numéro Little Emperors. La fiche ne chargeait alors pas Expedia. Le tarif de la carte (« Séjour ») était coché alors qu’il n’avait ni identifiant ni jeton : radio et « Suivant » restaient gris. Le bandeau téléphone n’y est pour rien. Une page déjà ouverte avant ce correctif garde l’ancien JavaScript jusqu’au rechargement.

Désormais, un hôtel sans numéro charge le tarif Expedia de test par son nom. Seule une offre réservable est cochée. S’il n’y en a pas, la chambre dit « Aucune offre ne se réserve d’ici pour ces dates » et « Suivant » reste éteint, sans pastille cochée. Un compte démo propose d’abord le jeton Expedia. Les autres offres sont nommées, elles ne sont pas un radio gris. La page hôtels et la fiche portent `no-store`.

Vérifié sur le staging, compte voyageur, Paris, 3–4 décembre 2026 : La Maison Favart (`hotel=15208`), tarif Expedia coché, 555,45 €, « Suivant » actif, mention « D’autres offres de cet hôtel ne se réservent pas d’ici. » Capture : `b2c-room-step`. 37 Lodge n’est pas dans les 116 hôtels de cette recherche, ni dans celle du 8–9 janvier, et la fiche par nom à La Défense ne renvoie pas de tarif. Le même correctif s’applique dès que la recherche le renvoie.

L’agent n’a pas cette étape chambre : il réserve depuis la carte, et « Réserver » n’apparaît qu’avec un jeton.

## Questions pour Expedia

Clara a répondu le 1er décembre 2026 (ticket 2267726) :

1. Le POS de 616822 est `B2C_HC_SA_MOD_MOB_LEISURE`. Canaux `website`, `mobile_web` et `mobile_app`. `payment_terms=B2C_CC`, `rate_option=member`, `sales_environment=hotel_only`, `travel_purpose=leisure`, `filter=property_collect`. Le book envoie `payments.type=customer_card`.
2. 616820 sert au loisir et au corporate. `travel_purpose=leisure` hors dossier société, `business` si le client est une société. `payment_terms=PREPAY_VCC`, `sales_channel=agent_tool`, `rate_option=member`, `sales_environment=hotel_only` ou `hotel_package`, `filter=expedia_collect`. Le book envoie `payments.type=virtual_card`.

Les journaux `docs/expedia-cert-logs/` ont été pris avant cette confirmation. Le shop 616822 y envoie encore le POS `…_CORP`. Le shop 616820 y envoie `travel_purpose=leisure`.

Reste ouvert au 10 décembre 2026 :

3. `reservations@travelba.fr` est-il le contact surveillé à enregistrer ?
4. Le drapeau `mobile_promotion` reste faux sur `mobile_web` et `mobile_app` pour cet hôtel. Est-ce attendu sur l’inventaire de test ?
5. La revue du site peut-elle se faire sur l’alias Vercel, sans DNS `staging.travelba.fr` ?
6. Sur un séjour à deux chambres (hôtel collect, 616819), la lecture ne contient pas d’acompte. Après l’annulation d’une chambre, il reste deux chambres et un seul lien. Est-ce la forme attendue ?
7. Le lien définitif des conditions agents : aujourd’hui `en_us`, Benoît confirmera.
8. L’AOC PCI DSS du B2C est en cours. Aucune pièce n’est déposée ici.

Tranché le 10 décembre : le voyageur utilise `fr_fr`. La taxe de vente n’est une ligne que si `sales_tax` est renvoyé. La société qui autorise la carte virtuelle est Travel Business Agency (`EXPEDIA_VCC_AUTHORIZING_COMPANY` si elle est posée). `additional_handling` ne part pas sur 616820, 616821 ni 616822.

Le PUT `complete_payment_session` est tranché : corps vide, sans en-tête Test. Rapid répond 200 et donne le lien de lecture. L’en-tête Test et `encoded_challenge_result` restent sur le POST de création, pas sur le PUT.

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
| GR2 | Lien conditions du fournisseur dans les mentions et sur l’écran de réservation | Fait. Le tableau Rapid n’a pas de lien fr_fr : le lien posé est en_us | `/legal` |
| GR3 | Lien conditions agents sur Hôtels | Fait | `staging-admin-hotels-bar.png` |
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
| CP1 | Texte « Taxes et frais » | Fait | cartes de résultat |
| ER1 | Itinerary ID sur la confirmation | Fait | `staging-admin-hotels-confirmation.png` |
| ER2 | `reservations@travelba.fr` sur la confirmation | Fait | même capture |
| TR1 | `affiliate_reference_id` | Fait, préfixe `tb` | journaux |
| TR6 | Multi-chambres | Fait sur test.ean.com : deux chambres, un DELETE par lien. Pas d’acompte dans cette réponse | `book-two-rooms.json` |

## Questions pour Expedia

Clara a répondu le 1er décembre 2026 (ticket 2267726) :

1. Le POS de 616822 est `B2C_HC_SA_MOD_MOB_LEISURE`. Canaux `website`, `mobile_web` et `mobile_app`. `payment_terms=B2C_CC`, `rate_option=member`, `sales_environment=hotel_only`, `travel_purpose=leisure`, `filter=property_collect`. Le book envoie `payments.type=customer_card`.
2. 616820 sert au loisir et au corporate. `travel_purpose=leisure` hors dossier société, `business` si le client est une société. `payment_terms=PREPAY_VCC`, `sales_channel=agent_tool`, `rate_option=member`, `sales_environment=hotel_only` ou `hotel_package`, `filter=expedia_collect`. Le book envoie `payments.type=virtual_card`.

Les journaux `docs/expedia-cert-logs/` ont été pris avant cette confirmation. Le shop 616822 y envoie encore le POS `…_CORP`. Le shop 616820 y envoie `travel_purpose=leisure`.

Reste ouvert :

3. Qui émet la VCC réelle (Pliant, Conferma, autre) ? Quels champs `additional_handling` sont obligatoires ? L’exemple Visa de la doc suffit-il pour le test ?
4. `reservations@travelba.fr` est-il le contact surveillé à enregistrer ?
5. Le drapeau `mobile_promotion` reste faux sur `mobile_web` et `mobile_app` pour cet hôtel. Est-ce attendu sur l’inventaire de test ?
6. La revue du site peut-elle se faire sur l’alias Vercel protégé, sans DNS `staging.travelba.fr` ?
7. Le tableau des conditions Rapid n’a pas de lien `fr_fr`. Le site pointe `en_us`. Quel lien pour un voyageur qui réserve depuis la France ?
8. Sur un séjour à deux chambres (hôtel collect, 616819), la lecture ne contient pas d’acompte. Après l’annulation d’une chambre, il reste deux chambres et un seul lien. Est-ce la forme attendue, et un acompte doit-il apparaître sur un autre tarif ?

Le PUT `complete_payment_session` est tranché : corps vide, sans en-tête Test. Rapid répond 200 et donne le lien de lecture. L’en-tête Test et `encoded_challenge_result` restent sur le POST de création, pas sur le PUT.

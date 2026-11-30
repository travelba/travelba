# Checklist certification Expedia SA-PKG-HC

Source : brief Clara Ortega du 30 novembre 2026 et le PDF Launch Requirements SA-PKG-HC FR. Staging seulement. Rien n’est mergé dans `main`.

La barre unique est l’onglet **Hôtels** (`/mon-compte/hotels` pour le client, **Recherche hôtels** pour l’agence). Les trois fournisseurs passent par `foldProviderRates`. RateHawk ne part que si `RATEHAWK_SEARCH_ENABLED=1` et que les clés sont posées. L’onglet Boîte › Hôtels reste le courrier, pas la recherche.

## Profils

| Id | Code | Paiement | En attente |
|---|---|---|---|
| 616818 | B2B_HC_SA_MOD_CORP | virtual_card | — |
| 616819 | B2B_HC_SA_MOD_LEISURE | virtual_card | — |
| 616820 | B2B_VCC_SA_PKG_MOD_CORP | virtual_card | Nommé CORP, `travel_purpose=leisure` dans le mail |
| 616821 | B2C_HC_SA_MOD_MOB_CORP | customer_card | — |
| 616822 | B2C_HC_SA_MOD_MOB_LEISURE | customer_card | POS recopié `…_CORP` |

Fichier : `lib/crm/expedia/profiles.ts`. La recherche agence envoie 616819. Le client envoie 616822 (mobile_web si l’écran est mobile).

## Exigences

| Id | Où | État |
|---|---|---|
| GR1 | Client : « Autre tarif », pas le mot Expedia (`aggregate.ts`) | Fait |
| GR2 | Lien CG Expedia dans les CGV | Reste |
| GR3 | Case conditions agents avant book B2B | Reste |
| GR6 | Contact surveillé `reservations@travelba.fr` | À confirmer par l’agence |
| GR10 | Recherche derrière login | Fait (espace client et agence) |
| SP1 | Âges des enfants dans la recherche | Partiel (occupancy envoyée) |
| AP1 | Type de lit « non garanti » | Reste |
| AP2 | Badge non remboursable | Fait (`ProviderRates`) |
| AP3 | Instructions d’arrivée | Reste (contenu) |
| AP4 | Marque package au niveau chambre | Reste (profil 616820) |
| BP4 | Frais à l’hôtel séparés | Fait |
| BP5 | Total = réponse API | Fait (centimes, pas de majoration) |
| BP6 | Prix package opaque, case transport BP11 sur la barre Hôtels | Fait (case, libellé opaque) |
| BP9 | Mention 3DS / DSP2 sur la barre, en-tête `complete_payment_session` au book B2C | Partiel |
| BP11 | Case transport sur `/admin/hotels` | Fait |
| CP1 | Texte « Taxes et frais » | Fait (`legal.ts`) |
| ER1 | Itinerary ID écrit dans `crm_expedia_itineraries` (staging) | Fait si le book test renvoie un id |
| ER2 | reservations@travelba.fr sur la page Hôtels et la confirmation | Fait sur la page |
| GR3 | Lien conditions agents sur la page Hôtels | Fait |
| TR1 | affiliate_reference_id | Prévu au book |
| TR6 | Multi-chambres | Occupancy répétée, annulation par chambre non faite |

Les captures de la barre (agence et client, deux tarifs) sont les artifacts `staging-admin-paris-both.png` et `staging-client-paris-both.png`.

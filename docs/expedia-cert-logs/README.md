# Journaux de certification Expedia — test.ean.com

Séjour : The Grand at Trafalgar Square, propriété `1585328`, 15–17 janvier 2027, 2 adultes, EUR.

Chaque fichier `book-*.json` est un cycle : shop, price check, création, lecture, annulation. Les en-têtes `Test` sont `standard` (carte virtuelle) ou `complete_payment_session` (carte voyageur). Les clés, signatures, jetons et numéros de carte sont retirés. L’Itinerary ID de test est conservé.

`prices.json` est le même hôtel, chaque profil et chaque canal autorisé, sans en-tête Test, pour lire les drapeaux membre, mobile et package.

Rien ici n’a été joué sur `api.ean.com`. Les dossiers sont dans `crm_expedia_itineraries` sur la branche Supabase `staging` seulement.

Compléments du 1er décembre 2026 : `book-616821-session.json` et `book-616822-session.json` (PUT vide, 200, puis annulation), `cancel-7314313641531.json` (La Maison Favart), `book-two-rooms.json` (deux chambres, un DELETE par lien, pas d’acompte), `book-client-616822.json` (clic voyageur, puis annulation).

Le 17 décembre 2026, TR6, hôtel collect 616818, deux chambres : `tr6-two-rooms-616818.json`. Itinerary `7766273360395`. La lecture voit 2 chambres et 2 liens d’annulation. Chaque chambre est annulée par son propre DELETE (204, puis 204).

Le 10 décembre 2026, ticket 2267726, le même hôtel et les mêmes dates. `additional_handling` (`total_booking_amount`, Travel Business Agency, du 15 au 24 janvier, sans liste de dépenses accessoires) est dans le book de `book-616818-ah.json` (itinerary `7841756852248`) et `book-616819-ah.json` (`7475695931573`). Les non-régressions `book-616820-noreg.json` (`7290232781443`) et `book-616822-noreg.json` (`7726388936365`) n’ont pas cet objet. Les quatre créations ont été annulées, DELETE 204. Le numéro de carte est `***`. Le téléphone du contact carte est masqué en `****1315`.

Clara a confirmé le 1er décembre 2026 (ticket 2267726) deux profils. Le code suit cette confirmation. Ces fichiers, eux, gardent la requête réellement envoyée avant :

- 616822 : le shop a encore `partner_point_of_sale=B2C_HC_SA_MOD_MOB_CORP`. Le POS confirmé est `B2C_HC_SA_MOD_MOB_LEISURE`. Le reste (B2C_CC, hotel_only, leisure, property_collect, customer_card) était déjà celui du mail.
- 616820 : le shop a `travel_purpose=leisure`, `sales_environment=hotel_package`. Les deux motifs et les deux environnements sont admis. Hors dossier société, le motif reste leisure. Un client société envoie business. Le paiement book est `virtual_card`.

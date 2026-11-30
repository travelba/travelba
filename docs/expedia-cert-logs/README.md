# Journaux de certification Expedia — test.ean.com

Séjour : The Grand at Trafalgar Square, propriété `1585328`, 15–17 janvier 2027, 2 adultes, EUR.

Chaque fichier `book-*.json` est un cycle : shop, price check, création, lecture, annulation. Les en-têtes `Test` sont `standard` (carte virtuelle) ou `complete_payment_session` (carte voyageur). Les clés, signatures, jetons et numéros de carte sont retirés. L’Itinerary ID de test est conservé.

`prices.json` est le même hôtel, chaque profil et chaque canal autorisé, sans en-tête Test, pour lire les drapeaux membre, mobile et package.

Rien ici n’a été joué sur `api.ean.com`. Les dossiers sont dans `crm_expedia_itineraries` sur la branche Supabase `staging` seulement.

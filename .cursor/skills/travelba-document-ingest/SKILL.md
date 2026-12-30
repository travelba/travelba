---
name: travelba-document-ingest
description: >-
  Pièce centrale Travelba : qualité et fiabilité de l’import PDF/photos vers
  les cartes carnet (e-tickets Amadeus, Little Emperors, Nantipa, The Leela,
  SIXT, TAAP/Talixo, devis). Use when the user sends PDFs or images, trains
  extraction, tunes ingest-parse / PROMPT / merge, BookingIngest, or PAN
  redaction. Identity scans (passeport MRZ) use travelba-identity instead.
  Gmail labels / crm_email_ingest (suggestions, création auto, rattachement manuel) use travelba-email-ingest.
---

# Travelba — import (qualité)

Cœur produit **avec** le carnet. Une carte fausse publiée = un client mal informé.
L’agent (humain) relit, **Enregistre**, puis **Publie** (skill `travelba-carnet`).
L’IA ne publie jamais.

Agence **seule**. `app/api/client/bookings/**/ingest` = 404.
Identité / MRZ : skill `travelba-identity` — **pas** ce dropzone.
Gmail labels → `crm_email_ingest` → suggestions, clic agence : skill `travelba-email-ingest`
(ce n’est **pas** ce dropzone : ici relecture humaine puis Enregistrer).

## Contrat (non négociable)

1. **Ne jamais inventer.** Absent = `null`. Pas de 15:00 / 12:00, pas de petit-déj, pas de franchise.
2. **Prix extraits** : montant PDF/photo → `details.document_amount` (un par fichier). `item.amount` reste **null** tant que l’agent ne saisit pas le prix vendu de la carte. `total_amount` = **somme de ces prix vendus** (vol = unitaire × billets, ou le total déjà saisi si `amount_is_total`), jamais la somme des PDF. Enregistrer une confirmation écrit ce total **et** le débit ledger (`syncBookingLedger`). Pas une ligne « NET » fournisseur seule. Un total `5,920.33` (virgule = milliers) vaut 5920.33, pas 920.33. `£` = GBP.
3. **Pas de PAN / CVC / fidélité / paiement.** `redactIngestText` avant le modèle.
4. **Un séjour par dépôt.** Fichiers hétérogènes : le plus complet + `notes_internal`. L’import n’écrit jamais `notes_client`.
5. **Relecture humaine** puis Enregistrer (`visible_to_client=false`).
6. **Ne pas persister** les PDF d’entraînement en prod. **Ne pas committer** PDF / RAW / PII.

Toute erreur réelle (retour fantôme, 10 cartes pour 10 passagers, EUR sur un $, hôtel fantôme) se corrige dans **trois** endroits : parseur déterministe + test anonymisé + une ligne ici **et** dans `PROMPT`.

## Pipeline

```
PDF/image
  → PUT signed crm-files ingest-tmp (contourne la limite Vercel ~4,5 Mo)
  → unpdf texte intégral (parseur, pas de coupe 24k)
  → classifyIngestFamily + parsedItemsFromText
  → si famille connue et champs complets : pas de LLM sur ce PDF
  → sinon gpt-4o (texte ; vision si calque < 800 ou image)
  → calque vide : raster unpdf.renderPageAsImage (max 5 pages) ou Gemini PDF natif
  → fusion mergeFileExtracts (devis+confirmé, identité mélangée)
  → 1 passage reconcile compact (ne pas inventer)
  → UI relecture (progression NDJSON, retry, Enregistrer brouillon)
```

Parseur **d’abord**, LLM **ensuite**. Si le PDF a un calque, le déterministe doit déjà produire les bonnes cartes. Le modèle complète noms / libellés FR / doutes (`needs_review`). 10 e-tickets du même vol ne déclenchent pas 10 appels LLM.

Limites : **30 fichiers**, **25 Mo**, PDF + images. Envoi par URL signée courte, jamais une signed URL longue dans le HTML.

## Quand un PDF / une photo arrive

C’est **ce** skill. Boucle courte :

1. Extraire le texte (`unpdf`) vers `/tmp` — jamais git.
2. Classifier la famille (table ci-dessous). Ne pas echo PII (noms, e-mail, tel, n° carte, n° fidélité).
3. Fixture **anonymisée** dans `lib/crm/ingest-parse.test.ts` (Pax / Guest Test, PNR fictif).
4. Étendre le parseur dans `lib/crm/ingest-parse.ts` (aéroport, date, kind).
5. Une ligne dans `PROMPT` (`ingest-booking.ts`) **et** dans la section famille ici.
6. `npx tsx --test lib/crm/ingest-parse.test.ts lib/crm/item-match.test.ts lib/crm/ingest-pipeline.test.ts`
7. Ne **pas** `persistNewBookingFromExtract` sur un vrai client pour « voir ».

Pièces iOS parfois absentes du VM : le dire, demander le trombone desktop, ou lire la boîte agence **RAW** sans committer.

## Familles → parseur

| Famille | Indices | Sortie |
|---------|---------|--------|
| E-ticket Amadeus | « Reçu de Billet Electronique », PNR 6 car. | `parseAmadeusFlights` — **1 item / segment** |
| Little Emperors booking | Reservation Details + Booking Reference | `parseLittleEmperorsHotel` — **1 hôtel**, `rooms[]`, `included` = **tout** le bloc Benefits |
| Little Emperors quote | IATA 96020293, « none are on hold » | `document_status=quote`, invisible |
| Nantipa | NANTIPA + Reservation Number, dates `08/02/2026` | `parseNantipaConfirmation` — MM/JJ, date only |
| The Leela / lettre EN | `14-SEP-26`, RESERVATION CONFIRMATION | `parseHotelConfirmationLetter` — date only, TENTATIVE → `needs_review` |
| TAAP / Talixo | TRANSFER CONFIRMATION, DROPOFF, Itinéraire | `parseTransferConfirmation` |
| SIXT | Pickup on / Return on / catégorie | `parseSixtCar` — `kind=car` |
| Expedia TAAP voiture | « Location de voiture », « Prise en charge et restitution » | `parseExpediaTaapCar` — `kind=car`, pas un hôtel. Prix payé = coût, prix de vente null |
| Passion Collection | Devis, NET, options | quote — **pas** de NET |
| Toucan Discovery | étapes du cadre + excursions | `activity` — les étapes **ne sont pas** des hôtels |
| Maeva / Pierre & Vacances | maeva.com + N° DE DOSSIER / VOS OPTIONS | `parseMaevaStay` — **1 hôtel** + forfaits / matériel / cours (`activity`) + assurance. Réf. dossier **sur l’hôtel seulement**. Dates only. Pas de frais de dossier, PAN, totaux à 0 |
| Transavia | transavia.com, N° de réservation, Passagers | `parseTransaviaConfirmation` — **1 vol / segment**, passagers imprimés → `travelers` (une fois). Orly `ORY`, Tel Aviv `TLV`. Heure de départ / arrivée seulement. Total « services additionnels » ≠ prix des billets |
| Vueling | vueling + code de réservation + Vol VY | `parseVuelingConfirmation` — **1 vol / trajet**. Chaque ligne passager donne `passengers[].baggage` (soute, cabine, sous le siège, poids, dimensions). Rien d’imprimé = rien |
| E-billet SNCF / TGV / Lyria | « VOTRE E-BILLET », « VOITURE 13 - PLACE 325 », TRAIN N° | `railCardsFromTicketText` — **1 carte par trajet**. Aller et retour du même PDF = deux cartes. `passengers[].voiture` et `passengers[].seat` par voyageur, rapprochés par nom. Place absente = vide. Cartes importées masquées |
| Passeport | MRZ `P<FRA` | **identité**, pas une résa |

IATA **8 chiffres** (20287864, 20255270, 96020293, 20289905) = code agence, **jamais** un PNR.

## Vol

- Aller + retour **imprimés** (même PDF) = **deux** cartes. Correspondance = deux. Pas de retour fantôme.
- 10 e-tickets passagers du **même n° + jour + même PNR** = **une** carte. Deux PNR différents sur le même vol restent deux cartes : les passagers ne se mélangent pas. Noms → `travelers`. `details.ticket_count` = nombre de **vrais numéros de billet** (13 chiffres). Prix vendu = **prix du billet pour l’aller-retour** (aller simple : le prix de ce vol).
- « bagage à main » / « hand baggage » sans dimensions cabine ni « cabine » / « compartiment supérieur » / carry-on / trolley n’est **pas** un bagage cabine. `40×30×20` = sac sous le siège. Doute = rien afficher.
- « Référence du dossier compagnie AF/ZLFJIN, LY/ZLFJIN » n’est pas un passager. Un code à 2 caractères / PNR à 6 caractères est ignoré. Un prénom ou un nom égal au PNR, ou un nom qui est le code compagnie du reçu, n’est pas un voyageur. Une civilité sans prénom réel (« Madame Benillouche ») et un tarif (« Saver End », Basic, Flex) ne sont pas des passagers et ne gonflent pas `ticket_count`.
- Chaque PDF de ces passagers reste **un fichier**. `details.source_files` retient tous les noms fusionnés sur le segment. L’affichage le montre sur **chaque** vol du même PNR (et sur les segments lus), sans seconde copie. Une carte d’embarquement ne suit pas l’autre segment. Skill `travelba-carnet`.
- `confirmation_ref` = PNR GDS. `details.pnr` = réf. compagnie (`AF/AB12CD`).
- `details.airline` = **opérant**. `supplier` = émetteur (Hahn Air ≠ Air Panama).
- `details.from` / `to` = IATA (souvent absent du PDF) ; `city_from` / `city_to` = villes.
- Horaires ISO locaux. « 03 August 09:45 » + année de « Lundi 03 août 2026 ».
- Terminal / siège si imprimés. « Heure limite d’enregistrement » ≠ horaire du vol.
- « Scan for check-in » ≠ hôtel. Carte fidélité : masquer, ne pas extraire.
- Email agence ≠ `customer_email`.

Aéroports déjà mappés (`inferAirportIata`) : Gelabert/Albrook `PAC`, Isla Colón `BOC`, Enrique Malek `DAV`, Tocumen `PTY`, Charles-de-Gaulle `CDG`, Orly `ORY`, Tel Aviv `TLV`, Genève `GVA`, Heathrow `LHR`, Marseille Provence `MRS`, Seychelles/Mahé `SEZ`, Dubaï `DXB`, Al Maktoum/World Central `DWC`, Changi Singapour `SIN`. **Nouveau nom d’aéroport sans IATA → une entrée + un test**, pas un guess LLM. Dans la même réservation, l’arrivée d’un segment remplit le départ du suivant. Les deux codes connus retirent l’avertissement « codes IATA non imprimés ». Le calcul tarifaire (`SIN SQ PAR`) remplit un code manquant. Le titre du vol reste « ville → ville », jamais « → Paris ». Un bébé `(INF)` avec statut `Ns` a son numéro de billet. Franchise `25K` / `10K` / `1PC` par passager et sur `details.baggage`. Durée `14h05` sur `details.duration`. Taxes `YR` en EUR : la devise reste EUR. `Cancellation Check Fare Rule` et `Dte Change Reroute` ne sont pas des passagers.

## Hôtel

**Une carte par confirmation exacte.** Deux numéros distincts, même hôtel et mêmes dates, restent deux cartes. Le numéro Little Emperors et la confirmation hôtel de la même chambre, dans le même document, restent une carte. Deux numéros `…SH…` ne se rejoignent jamais : les chiffres avant `SH` sont le code hôtel.

- `details.rooms = [{ room, guests, confirmation_ref }, …]` — une ligne par chambre distincte, sans doublon. L’agent peut retirer une chambre en trop à la relecture.
- `confirmation_ref` = `97620170;97620172` — `findMatchingItem` par **recouvrement** de réf.
- `details.hotel_name` + `title` = nom de l’établissement (**pas** la ville). `details.city` = ville (sous-titre itinéraire).
- Contacts nominatifs : **pas** le PDF. Le bloc sous le téléphone (correspondant agence) n’est pas un contact d’hôtel. Ils viennent du catalogue à l’affichage (`loadHotelContacts`, Milano = Milan). Skill `travelba-carnet`. Une graphie de ville nouvelle = `CITY_ALIASES` + un test, pas un hôtel en dur.
- Little Emperors : `included` = **toutes** les lignes du bloc « Little Emperors Benefits » / « LE Benefits », en français (surclassement, petit-déjeuner, crédit, early check-in, late check-out). Pas seulement le petit-déjeuner. « Fourth Night Free » imprimé juste avant le bloc = nuit offerte. L’astérisque se rattache au bénéfice étoilé. Pas l’annulation ni le dépôt.
- Dates header → `start_at` / `end_at` **sans heure** si seule la date est une date de séjour.
- Politique 15:00 / 14:00 / 12:00 / Pick Up 00:00 → **ignorer** (pas l’horloge de la carte, pas un transfert).
- Nantipa `08/02/2026` = 2 août (US), pas 8 février.
- Devis : `quoted`, `rooms` = options, **pas** un item par tarif. Invisible tant que non publié. La réserve (« Devis — tarifs non bloqués, à confirmer. », plusieurs options tarifaires) va dans `notes_internal`, jamais dans `notes_client`.

## Transfert / voiture / reste

- Transfert : `pickup` / `dropoff` (pas `from`/`to`). « 2 h 30 avant le vol » → `pickup_note`, pas d’heure inventée. Vol sur le bon → `flight` seulement s’il y a un e-ticket.
- SIXT : `kind=car`, n° résa, prise/restitution (`18 Septembre 2026 at 16:00`), `vehicle` = catégorie. **Pas** CHF TTC, caution, protection, plein.
- Train / bateau : horaires **écrits**. Croisière = une carte, pas un jour par port.
- Maeva / Pierre & Vacances : **1 hôtel** (nom d’établissement, ville = station) + cartes `activity` (forfaits, matériel, cours) et `insurance`. `included` = lignes d’option imprimées. Dates **sans heure**. Réf. dossier **uniquement** sur l’hôtel. Pas de frais de dossier, totaux à 0, PAN.
- Transavia : passagers `MR` / `MRS` / `CHD` → voyageurs du dossier, casse normale, dédupliqués aller/retour. On les enregistre même s’ils ne sont pas encore dans le foyer. « Début de l’enregistrement » ≠ horaire. Bagage soute payant ≠ inclus. `document_amount` null si seul le total des services additionnels est imprimé.
- `YANIK` / `YANNICK` = même personne.

## Fusion (`item-match.ts`)

| Kind | Clé |
|------|-----|
| flight | `flight_number` + jour + PNR si les deux cartes en ont un. Deux PNR différents = deux cartes |
| hotel | confirmation exacte. Deux numéros distincts = deux cartes. `…SH…` + confirmation hôtel de la même chambre, mêmes dates, même document = une carte |
| rail | n° de train + jour, sinon réf. + jour, sinon titre + jour. Un autre jour = une carte nouvelle. Deux billets du même train le même jour = une carte |
| car / transfer / activity / insurance | réf. sinon titre + jour |

Réimport même clé = **remplace** la carte. Dans un même extract, 10 duplicatas → 1 item (`mergeExtractItems`). Aller et retour (n° ou jours différents) → 2 items. Un code train partagé (`FEFZ75`) sur deux jours = **deux** cartes : ne pas fusionner sur la réf. seule.

## Voyageurs / titre

- Noms imprimés, casse normale. « 2 adults » sans noms → Adulte 1 / Adulte 2.
- Ces passagers restent proposés dans **Ajouter → Dans les documents**, même s’ils ne sont pas dans le foyer. Les retirer de la liste ne les efface pas du document.
- Pas d’enfant sans nom.
- `title` séjour / `destination` : villes séparées par ` · `. **Ville d’arrivée** (Avoriaz, Marrakech), pas Paris / CDG même si le PDF commence par le départ. Title d’une **carte hôtel** = nom d’établissement. Couverture = cette arrivée — skill `travelba-carnet`.

## UI persist

- Dropzone : progression par fichier, Annuler, retry des erreurs, succès partiel. Filtre cartes par `source_file_name`.
- Sous-fiche par `kind`. Bandeau devis. Bandeau **À vérifier** (`needs_review`) : on **enregistre**, on ne refuse pas tout le lot. Le bandeau se déplie : raison, champs, source, action (`review_findings`). Sans ce détail, la phrase `review_reason`, le fichier option ou le nom égal à la ville. Rien n’est inventé.
- **Montant du séjour** = somme des prix vendus des cartes, affiché en lecture seule. `parseExtractPayload` ne copie pas le PDF dans `item.amount`.
- **Prix d’achat** : montant imprimé, devise du PDF, sur chaque carte. Hôtel, vol, transfert sans ce montant : l’enregistrement du dossier est refusé tant qu’il n’est pas saisi. On n’invente pas un prix absent. Formalité sans prix, passeport et pièce d’identité : pas d’exigence de prix d’achat.
- Hôtel : `normalizeHotelExtractItem` force `title = hotel_name`.
- Confirmation → dossier **confirmé** (inédit client) + `total_amount` + transactions. Devis → `quoted` sans débit.
- Cartes manuelles OK. Drag `sort_order` après persist.
- Fichiers : upload signé `ingest-tmp/` puis copie `bookings/{id}/`. Lecture via `/api/files` (pas d’URL signed longue). La couverture vient du catalogue du lieu, ou d’un import agence — pas d’une génération à l’enregistrement.
- Identity extract → ne pas `persistNewBookingFromExtract`.

## Fichiers

| Rôle | Path |
|------|------|
| Orchestration persist | `lib/crm/ingest-booking.ts` |
| LLM / vision / raster par fichier | `lib/crm/ingest-file.ts` |
| Parseurs + `classifyIngestFamily` | `lib/crm/ingest-parse.ts` |
| Fusion lot (quote / identity) | `lib/crm/ingest-merge.ts` |
| Chemins `ingest-tmp` | `lib/crm/ingest-storage.ts` |
| PAN | `lib/crm/ingest-redact.ts` |
| Schéma + prix null + événements NDJSON | `lib/crm/ingest-types.ts` |
| Fusion clés | `lib/crm/item-match.ts` |
| Tests | `lib/crm/ingest-parse.test.ts`, `ingest-pipeline.test.ts`, `item-match.test.ts` |
| UI | `components/crm/BookingIngest.tsx`, `IngestItemCard.tsx` |
| API agence | `app/api/admin/bookings/ingest` (NDJSON, `maxDuration` 300) |
| Upload signé | `app/api/admin/bookings/ingest/sign` |

Fallback modèle : gpt-4o (`OPENAI_API_KEY` `sk-`) puis Gateway `google/gemini-2.5-flash` sur 401/403/429/5xx/timeout. Pas de migration Gateway tant que la clé OpenAI est là.

## Vérifier

```bash
npx tsx --test lib/crm/ingest-parse.test.ts lib/crm/item-match.test.ts lib/crm/ingest-pipeline.test.ts lib/crm/carnet.test.ts
npx tsc --noEmit
```

Un parseur sans test sur la famille du PDF **n’est pas** livré. Fixtures git = texte anonymisé, pas le PDF.

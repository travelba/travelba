---
name: travelba-email-ingest
description: >-
  Travelba Gmail labels (little-emperors, expedia-taap, billet-avion, booking-cancellation, crm, reservations-tba, cdsgroupe.com) → crm_email_ingest →
  parse → suggestions. La file garde tous ces mails. La notification ne part que pour une réponse à un envoi du CRM.
  Déposer les pièces et Mettre à jour, sur un dossier déjà ouvert, copient les
  fichiers sur la carte qui correspond (PNR, puis compagnie et trajet, puis
  fournisseur) ou sur le dossier. Le parse, lui, constitue le séjour : fiche
  s’il le faut (sans invitation), un seul dossier pour le même voyage, et les
  cartes. Un .eml imbriqué ou un objet vide est lu. Use when touching Gmail webhook, cron
  gmail-ingest / gmail-watch-renew, email-match, cancellation mail, or a booking
  confirmation. Dropzone PDF/photos (relecture humaine) : travelba-document-ingest.
  Identity / MRZ : travelba-identity.
---

# Travelba — e-mails fournisseur (Gmail)

Push Gmail (labels **little-emperors**, **expedia-taap**, **billet-avion**, **booking-cancellation**,
**crm**, **reservations-tba**, **cdsgroupe.com**) → ligne `crm_email_ingest` → parse extract → suggestions (client / voyage).
La file « e-mails à relire » garde ces mails. La notification (« Un e-mail est arrivé dans la file », y compris l’alerte du navigateur) ne part que si le mail répond à un envoi du CRM (In-Reply-To, fil, ou `Re:` sur un objet envoyé). Un autre mail reste dans la file, sans alerte.
**Déposer les pièces** (bouton, raccourci A) copie les pièces et crée ou complète
les cartes lues : vol (une par trajet ; le même vol, le même jour et le même PNR
ajoute le voyageur), et aussi voiture, hôtel, transfert, train, activité. Même type,
mêmes dates, même confirmation ou le même fournisseur : on complète, on ne duplique pas.
La pièce est sur la carte créée ou complétée. Le prix fournisseur va en coût, le prix
de vente reste 0 s’il n’est pas déjà saisi. Une dépense Pliant du même montant est
proposée, pas rattachée. `cartes` false ne dépose que les fichiers. Le PNR reste sur chaque carte.
Un e-ticket déjà sur un seul de ces vols s’affiche aussi sur les autres vols du même PNR (ou du même numéro de billet), sans recopier le fichier. Une carte d’embarquement reste sur son segment. Aucun message.
voyageurs ajoutés, carte nouvelle cachée, prix de vente 0, coût seulement s’il est
imprimé. Un message nouveau d’un fil déjà vu est ingéré : on dédoublonne par identifiant de message, pas par fil ni par objet. Le cron reprend les messages manquants de ces fils. Une confirmation du même vol qui liste moins de passagers, ou qui nomme un passager retiré, retire ces voyageurs de la carte, sans la supprimer, sans changer le prix de vente, et le signale sur la carte. Un remboursement imprimé est noté, ou le coût imprimé est mis à jour. Aucun débit n’est créé. Plus aucun passager : le mail reste une annulation, la carte n’est pas retirée toute seule. **Déposer seulement** laisse les cartes. `traiter_email` `rattacher` dépose les pièces et, par défaut, crée ou complète les cartes du mail (vol compris). `cartes` false ne dépose que les fichiers. Sans fichier joint (ou seulement une image de signature), le texte
du mail est déposé comme fichier sur la carte qui correspond, ou sur le dossier.
Un mail sans texte est classé et rien n’est ajouté. Le résultat du clic est
affiché sur la carte. La même empreinte n’est pas déposée deux fois.
Le mail reste lié au dossier (`attached`).
Un mail déjà traité se dépose à nouveau sur un autre dossier seulement avec l’option explicite `repartir` (bouton « Déposer aussi sur un autre dossier », ou `traiter_email` `repartir` true) : les pièces sont copiées, le premier dossier les garde, aucun message. Un reçu qui n’a fait que déposer des pièces, ou `forcer` true (bouton « Rejouer le billet »), se rejoue sur le même dossier : les pièces déjà là ne sont pas recopiées. Un reçu Amadeus ou compagnie complète par défaut les cartes du même vol, du même jour et des mêmes passagers (PNR, numéro de billet à 13 chiffres, place du segment, PDF sur l’aller et le retour). `cartes` false ne dépose que les fichiers. Si la carte a déjà un autre PNR, on ne l’écrase pas et une alerte « Possible doublon de billets » apparaît au tableau de bord. Le nom du passeport n’est pas raccourci. Les cartes nouvelles restent cachées.

**Déposer les pièces** (`apply_cards`, `replace_booking`, `attach_booking`) dépose les fichiers et crée ou complète les cartes lues (vol et hors vol). `cartes` false ne dépose que les fichiers.
**Mettre à jour les étapes** (bouton, MCP `mettre_a_jour`) montre d’abord l’aperçu (étapes à créer ou à compléter, confirmation, dates, vols, prix fournisseur, voyageurs, écarts sur un champ déjà rempli). L’écriture n’a lieu qu’après confirmation (`confirmer` true). Une étape vide du même type, aux dates qui se croisent ou vers la même destination, est remplie. Chaque trajet est une carte, même s’il partage le PNR. Le même vol, le même jour et le même PNR complète la carte et y ajoute le voyageur. Deux PNR différents sur le même vol restent deux cartes : les passagers ne se mélangent pas. Le prix de vente n’est pas pris dans le mail. Une annulation ne met pas les étapes à jour. **Créer un dossier** reste le clic manuel (brouillon caché, sans invitation). Le parse le fait aussi, tout seul, pour une confirmation lisible : fiche trouvée ou créée (sans e-mail si le billet n’en a pas), dossier caché, cartes du document (vol, hôtel, transfert, train, voiture). Chaque trajet est une carte, même s’il partage le PNR. Le même vol, le même jour et le même PNR complète la carte et y ajoute le voyageur. Le même voyage (mêmes voyageurs, dates qui se chevauchent ou se suivent, y compris deux hôtels Hô Chi Minh puis Con Dao) rejoint le dossier déjà ouvert. Deux dossiers du même voyage sont réunis. Un dossier supprimé volontairement n’est pas recréé. Une annulation, un devis ou une pièce d’identité ne crée pas de dossier : la file le dit en français. Un billet illisible aussi. Aucun message, aucun prix de vente inventé. `traiter_email` `creer_dossier` reste le même clic. `rattacher` crée ou complète les cartes du mail. `cartes` false ne dépose que les fichiers. Un billet dont le PNR ou le voyageur désigne un seul dossier est déposé à l’ingestion, séjour Visible compris, sans message ; le journal `auto_attach` permet de l’annuler. Le rattachement automatique n’ajoute pas de voyageur si la lecture est à vérifier, si le passager n’a pas de numéro de billet alors que le reçu en a un, ou si le nom est un PNR ou un code compagnie : le cas reste visible pour l’agence. Un motif `AF/ZLFJIN` n’est pas un voyageur, et `ticket_count` suit les vrais numéros de billet. Un client déjà connu, sans dossier du même voyage, ouvre un séjour caché (vol ou hôtel, prix de vente 0, frais de billeterie habituels, journal `auto_create`). Le rattachement automatique ne recrée pas une carte que l’agence a retirée de ce dossier, et n’ajoute pas en carte active une réservation déjà annulée ailleurs ou marquée annulée. Il ne modifie pas `visible_to_client` : les cartes importées restent masquées. Un client inconnu ou incertain ouvre aussi le séjour : fiche au nom du titulaire (réservation hôtel, sinon passager principal), mention « Client à vérifier », fiche approchante (score 80–91) suggérée et jamais choisie. Même PNR, même confirmation, même séjour : un seul dossier, tous les voyageurs. Le cron ne relit plus en boucle un mail qui ne peut pas ouvrir de séjour. `lire_email` donne le corps,
le texte des PDF et le billet déjà lu, sans numéro de passeport ni de carte.

Deux séjours vers la même ville, deux cartes du même type, une annulation sans
référence, un devis ou une pièce d’identité restent dans la Boîte de réception
(`/admin/boite?onglet=fournisseurs`, `components/admin/boite/FournisseursPanel.tsx`) tant
que l’agence n’a pas cliqué.

L’IA **ne publie jamais** le carnet. Un mail lié à un dossier existant
n’ajoute pas de carte et n’en modifie pas. Elle **n’invite pas**.

Un mail **remplit** une carte vol ou hôtel, puis vit avec les **pièces**. Il n’est jamais une étape glissable du voyage (ni l’original, ni le `Fw:`). Les doublons évidents (même passager + date de billet, même confirmation d’hôtel, Milano = Milan) se regroupent. Deux e-tickets du même PNR pour deux passagers restent deux mails, puis se déposent chacun sur le dossier. Sur chaque fiche, la liste est **repliée** : fermée, elle dit qu’il y en a et combien ; ouverte, chaque copie grisée a **Écarter**. Écarter marque la ligne, ne la supprime pas, et ne retire pas la carte. Le fichier reste dans le dossier. Ne pas lancer soi-même un nettoyage des lignes prod. Little Emperors : ces doublons ne s’affichent pas. Le mail rattache ses pièces à la carte API, masquées. Un écart (dates, chambre, annulation, montant) est une anomalie interne, pas une étape.

## Ce n’est pas le dropzone

| | `travelba-document-ingest` | **`travelba-email-ingest`** |
|--|---------------------------|----------------------------|
| Entrée | Dropzone PDF/photos **admin** | Push Gmail **labels** → `crm_email_ingest` |
| Suite | Relecture humaine, puis **Enregistrer** | Parse → suggestions. Clic agence pour rattacher |
| Persist | Clic agent | Clic agence : pièces seules, ou cartes / nouveau dossier à part |

Identité / MRZ : skill `travelba-identity`.

## Quand charger ce skill

- Confirmation / **annulation** / devis fournisseur, labels Gmail, webhook, cron, watch
- Table `crm_email_ingest`, matching client/voyage, rematch
- « pourquoi ce mail n’est pas sur le dossier », Albilla / Albilila

## Pipeline (contrat)

```
Gmail label (little-emperors | expedia-taap | billet-avion | booking-cancellation | crm | reservations-tba | cdsgroupe.com)
  → webhook / cron capture → crm_email_ingest status=received
  → extract (pièces + corps ; mêmes parseurs / LLM que l’import)
  → decideMailImport (un seul moteur, après la coupure Vague 1)
  → applyMailDecision (le diff complet, puis le journal)
  → Boîte de réception › Fournisseurs
```

`matchAndStoreExtract` enregistre l’extract et les suggestions. Pour un mail
arrivé après la coupure (`crm_email_sync`, provider `gmail-wave1`), le parse
et le rematch appellent **le même** `decideMailImport` puis `applyMailDecision`
(`lib/crm/email-decision.ts`, `lib/crm/email-decision-run.ts`). Avant la
coupure, ce moteur ne réécrit ni le mail ni les cartes.

La décision est un journal : règle, dossiers candidats (motif et score), cible
ou motif d’attente, étapes déposées, retenues, ignorées ou en conflit. Il est
dans `warnings` (`decision` / `decision-journal`) et dans `crm_audit_events`
(`decision_import`). Boîte › Fournisseurs l’affiche pour ces mails.

## Architecture — vagues 1, 2 et 3

La coupure est le curseur `crm_email_sync` (`provider = gmail-wave1`). Seuls les messages arrivés après comptent. Rien n’est relu, reclassé ou réécrit avant. Pas de backfill. Aucune migration SQL : le journal et l’inverse tiennent dans `warnings` et `crm_audit_events`.

| Vague | Rôle |
|-------|------|
| 1 | Borne forward-only, marque `{ file: vague1, message: prochain }`, bac hors réservation, annulation proposée et jamais appliquée seule |
| 2 | Un moteur (`decideMailImport`, `applyMailDecision`) : extraire, décider, écrire. Séjour caché, cartes masquées, prix de vente non écrasé, aucune invitation |
| 3 | Événement `creation`, `modification` ou `cancellation`, y compris Little Emperors et Virtuoso. Train, voiture, transfert et activité ont les gardes du vol. Chaque geste a un inverse. Quatre coupes dans Boîte › Fournisseurs |

**Événement.** `creation` dépose une carte nouvelle, cachée, prix de vente 0. `modification` met à jour la carte dont la référence (ou le train et le jour, ou le PNR et le segment) est unique : pas de seconde carte, le prix de vente ne change pas, le diff avant / après est dans le journal (`diff`) et dans `crm_audit_events`. Sans carte unique, la file attend (`modification-ambigue`) : aucun dossier, aucune annulation silencieuse. `cancellation` reste en attente. Le clic **Barrer / annuler cette carte** appelle `applyCancellationToBooking`. Deux cartes, ou aucune : l’agence choisit, ou rien ne part. Un mail Little Emperors ou Virtuoso dont le titre est une annulation suit le même événement.

**Autres transports.** `guardServiceParty` (`email-service-deposit.ts`), appelé par `email-card-deposit-run.ts` seulement après la coupure : carte cachée, prix de vente 0, noms complets du foyer, faux passagers tarifaires écartés. `applyServiceGuard` dédoublonne par référence fournisseur ou par train et jour, dans le dossier et entre les dossiers du client. Deux références `…SH…` restent deux cartes.

**Inverse.** `create_item`, `merge_item`, `attach_document` et `cancel_item` d’après la coupure sont un payload `warnings` (`file: inverses`) et une ligne d’audit. Bouton **Revenir en arrière** (`action: revenir`). Pas de limite de 24 h. Si l’agence a modifié la carte ensuite, le champ est nommé et rien n’est écrasé. Les lignes d’avant la coupure n’ont pas d’inverse.

**Vues** (`email-inbox-lenses.ts`). On ne mute pas les lignes d’avant la coupure. **À décider** : homonyme, conflit de PNR ou de référence, annulation à confirmer, modification ambiguë. **Écrit en partie** : des cartes déposées ou mises à jour, d’autres écartées. **Hors réservation** : newsletter, enregistrement, retard, wifi, bruit opérationnel. **Erreur** : statut `error`, ou six reprises atteintes. À traiter, Déposés (24 h) et Classés restent pour l’historique. Un dépôt d’après la coupure qui a un inverse reste annulable dans Déposés, même après 24 h.

Un mail mixte (vol et hôtel, transfert ou service) dépose **toutes** les étapes.
Le même PNR et le même segment, déjà sur un dossier actif du même client, ne
créent pas une seconde carte : le mail rejoint ce dossier, ou le journal dit
le conflit. Deux numéros `…SH…` restent deux cartes. Un homonyme n’est pas
choisi. Un dossier supprimé n’est pas recréé. Le séjour créé reste caché,
sans invitation, cartes masquées, prix de vente non écrasé.

`organizeInboundMail` ne décide plus à part : après la coupure il délègue à
ce moteur. `decideEmailIngestAction` n’est plus le chemin de production.

`received` et `error` restent dans la file, pas seulement `parsed` /
`matched`.

Le clic **Déposer les pièces** sur une annulation ne fait qu’attacher les fichiers. Il n’appelle pas `applyCancellationToBooking`. **Mettre à jour les étapes** refuse une annulation.
**Créer
un dossier** est refusé si le mail est une annulation.

## Billets d'avion

Label Gmail **`billet-avion`** (`label:billet-avion`). « Billet avion » compte
aussi : la clé ignore la casse et remplace espaces / underscores par des tirets.
`GMAIL_LABELS` est fusionné avec les défauts : le label est toujours suivi,
même si l'env prod ne liste que Little Emperors et Expedia TAAP.

L'historique Gmail ne voit pas les mails déjà labellisés. Le cron
`gmail-ingest` appelle `backfillBilletAvionMessages` (curseur dans
`crm_email_sync`, provider `gmail-billet-avion`). Ensuite le parse existant
(e-ticket / Amadeus, corps + pièces) remplit l’extract. Pas de parseur dédié.
Le billet arrive dans la file, comme les autres mails.
Le watch Pub/Sub se met à jour au cron `gmail-watch-renew`.

## Annulations fournisseur

Label Gmail **`booking-cancellation`** (`label:booking-cancellation`). « Booking
cancellation » compte aussi. Il est toujours suivi, même si `GMAIL_LABELS` ne le
cite pas. Le cron `gmail-ingest` appelle `backfillBookingCancellationMessages`
(curseur `gmail-booking-cancellation`). Un mail sous ce label est une annulation
(`document_status=cancelled`), même si l’objet ressemble à une confirmation. Il
ne crée ni fiche ni dossier.

## Label crm

Label Gmail **`crm`** (`label:crm`). « CRM » compte aussi. Il est toujours suivi,
même si `GMAIL_LABELS` ne le cite pas. Le cron `gmail-ingest` appelle
`backfillCrmMessages` (curseur `gmail-crm`). L’adresse `crm@travelba.fr` n’est
jamais l’e-mail d’une fiche. Il entre dans la file comme les autres labels.
Une copie partie de `@travelba.fr` est notée (objet, fil, identifiant) et reste
dans la file. Elle ne déclenche pas la notification.

## Label reservations-tba

Label Gmail **`reservations-tba`** (`label:reservations-tba`). « Reservations TBA »
compte aussi. Il est toujours suivi, même si `GMAIL_LABELS` ne le cite pas. Le
cron `gmail-ingest` appelle `backfillReservationsTbaMessages` (curseur
`gmail-reservations-tba`). Il est enregistré, y compris une newsletter.
La notification ne part que si c’est une réponse à un envoi du CRM. Ce n’est pas
une annulation. Les mails déjà en base restent dans À traiter. À partir de la
coupure Vague 1, une newsletter ou un message opérationnel sans carte va dans
le bac Hors réservation, pas dans À traiter. Une confirmation avec carte reste.

## Label cdsgroupe.com

Label Gmail **`cdsgroupe.com`** (`label:cdsgroupe.com`). « CDSGroupe.com » compte
aussi. Il est toujours suivi, même si `GMAIL_LABELS` ne le cite pas. Le cron
`gmail-ingest` appelle `backfillCdsgroupeMessages` (curseur
`gmail-cdsgroupe.com`). C’est une confirmation : le parse et la création
automatique sont les mêmes que pour `reservations-tba`. Ce n’est pas une
annulation.

## Match voyage

Les suggestions servent la relecture. Elles ne rattachent jamais.
Deux dossiers au même score → les deux restent candidats. Réfs fournisseur / dossier **en priorité**.

| Priorité | Signal | Où |
|----------|--------|----|
| 1 | Réf. dossier ou `confirmation_ref` item / chambres | `suggestBookingByReference` |
| 2 | Nom titulaire / voyageur **+** destination **+** dates (exactes ou chevauchement) | `suggestBookingByTripSignals` |

Nom : égalité, distance d’édition ≤ 1, radical commun (`Albilla` / `Albilila`), ou prénom et nom inversés (`Benamara Yannick` = `Yannick Benamara`).
Prénom aligné (`Simon` = `Simon, Iony`). Destination : ville / pays, casse,
accents, inclusion (`Dan Tel Aviv Hotel` ⊃ `Tel Aviv`). `cancelled` exclus.
Document `identity` : pas de proposition de voyage. Prix d’achat manquant : pas de blocage du rattachement manuel. On n’invente pas le montant.

Nombre de billets **facultatif** (saisie manuelle et import). Vide : le montant est le total du billet. On ne calcule pas de prix unitaire, on ne l’affiche pas, l’import n’avertit pas. Le grand livre prend ce total (`itemSellingAmount`). Un nombre saisi reste unitaire × billets. Un total marqué `amount_is_total` (saisie `prix_total`) reste le total du groupe, au centime.

## Avant le modèle

Images de signature (moins d’environ 20 Ko, `image001`, App Store, logo) : pas d’appel. Publicité, code à 6 chiffres, guide API, newsletter : statut `ignored`, sans modèle. Un label de confirmation (Little Emperors, Expedia, billet, annulation, reservations-tba, cdsgroupe) n’est pas écarté pour un pied de page. La notification ne suit pas cette règle : elle ne part que pour une réponse à un envoi du CRM.

Un fil Gmail, ou la même confirmation (y compris `64570` et `64570SH046795`), fait **une** carte dans la file. Les autres messages du fil se ferment au traitement ou au clic (rattacher, refuser, créer). Rien n’est effacé.

Ordre de rapprochement : référence (confirmation, PNR, itinéraire Expedia, Little Emperors), puis e-mail client et dates qui se croisent (« Ajouter au dossier », sans création), puis nom + hôtel + dates, sinon un humain. Un client qui a déjà un dossier sur ces dates ne reçoit pas un second dossier automatique.

Frais de billeterie : dans le prix et les pièces, pas une étape. Enregistrement, pré-enregistrement et visa : onglet À faire (`crm_booking_tasks`). Le mail remplit une carte puis vit avec les pièces.

Après l’import, le titre ne garde que les villes de séjour (pas le départ, pas l’escale, pas le nom d’hôtel), trois au plus. Au-delà : « Titre à vérifier » dans les notes internes. `notes_client` reste vide. Un prénom seul relie le titulaire ou le compagnon de ce prénom ; deux homonymes restent libres.

Chaque décision (auto ou humain) va dans `crm_audit_events` : qui, quand, quoi. MRZ, passeport (trois derniers caractères) et cartes sont masqués. Pas d’extract dans le journal.

## Confiance et proposition

Chaque champ lu porte une confiance et, quand la ligne est dans le mail, la citation. `crm_import_proposals` garde l’avant / après (ajouter, remplacer, annuler, joindre le mail). On n’applique seul que si la référence de confirmation est unique, la confiance est au moins 0,9 et il n’y a pas de conflit. Sans confiance notée, le rapprochement unique d’avant reste. Boîte de réception › **Fournisseurs** (`lib/crm/boite-tabs.ts`) garde **À traiter**, **Déposés (24 h)** (`?vue=rattaches`), **Classés** (`?vue=classes`) et la pilule **Little Emperors**. Après la coupure, quatre coupes en plus : **À décider** (`?vue=decider`), **Écrit en partie** (`?vue=partiel`), **Hors réservation** (`?vue=hors`), **Erreur** (`?vue=erreur`). Un mail d’avant la coupure n’y entre pas. **Revenir en arrière** annule le dernier geste d’import, sans limite de 24 h. Dans À traiter, les réservations Little Emperors sans dossier sont des cartes de la même file, sous les e-mails (`LittleEmperorsInbox compact`). Une carte mail a quatre gestes : **Déposer les pièces**, **Créer un dossier**, **Choisir / Changer** le client, **Classer** ; **Écarter le doublon** reste pour un doublon. Reproposer a disparu de l’écran (l’API `rematch` reste). Raccourcis A, I, E sur la première carte. Les anciennes pages `/admin/emails`, `/admin/whatsapp`, `/admin/hotels-demandes` redirigent (`LEGACY_BOITE_ROUTES`) ; `/admin/little-emperors` reste la page des partenaires MyLER et redirige l’agence. L’onglet **Hôtels** (`HotelsPanel`) est une seule liste par dossier et hôtel : paiement à faire et réponses non payées en haut, puis la section visible « Séjours à venir et en cours » (arrivée, badge de paiement, y compris payé ou sans réponse, sans relance si c’est payé). Seuls les séjours terminés (lendemain du départ) sont repliés : payés, et la ligne des paiements jamais réglés. Un fil classé et payé reste visible tant que le séjour n’est pas terminé. **Demandes hôtels** reste une pastille à part. L’onglet **WhatsApp** (`WhatsappPanel`) est l’ancienne page, avec `?filtre=non-lus|a-approuver` (brouillons du Concierge en attente) et `?fil=`. Les champs peu sûrs sont en orange, citation au survol.

## Pas de voyage

Confirmation avec une carte (vol, hôtel, transfert…) et une date, sans candidat
de voyage fort : le clic **Créer un dossier** crée le dossier et le laisse en **brouillon**
(`status=draft`, même si le mail est une confirmation, `visible_to_client=false`,
note `IMPORT_AUTO_NOTE`). Une réserve de devis (« Plusieurs options tarifaires »,
« Devis — tarifs non bloqués, à confirmer. ») reste dans `notes_internal`.
L’import n’écrit pas `notes_client`. Client déjà reconnu →
dossier sur cette fiche. Sinon fiche nouvelle. L'e-mail voyageur utilisable
est enregistré. S'il manque, ou s'il est celui du fournisseur ou de l'agence,
la fiche est créée avec le nom seul : pas d'invitation. Devis, extrait mince,
identité : pas de création. Une correspondance aérienne (moins de 24 h, sans hôtel)
n’est pas la destination : le titre ne garde que la ville du séjour, pas le domicile.

Le clic **Créer un dossier** reste disponible (`persistNewBookingFromExtract`).

Le parse constitue le séjour après `matchAndStoreExtract`. Le rematch reprend cette décision, y compris une fiche « Client à vérifier » quand le client n’est pas sûr. E-mail
extract seulement s’il n’est **pas** une boîte agence (`contact@travelba.fr`,
`crm@travelba.fr`, `agence@`, `hello@`, `info@`, `CONTACT_FROM_EMAIL`), **pas** l’expéditeur du
mail, **pas** un domaine fournisseur (Little Emperors, Expedia, Amadeus).
Jamais d’invitation dans ce geste.

Réutiliser `applyExtractToBooking` / `persistNewBookingFromExtract` sur ce clic.
Ne **pas** recopier l’upsert des cartes.

## Annulations

Même contrat de **match** qu’une confirmation (réfs d’abord ; sinon dates +
destination + nom flou). **Une annulation ne crée jamais un voyage**
(ni un client). Ambigu ou aucun hit → `matched` / revue humaine.

Signal extract : `document_status=cancelled` (LLM + parseur). Détecté aussi
sur l’objet / le corps (« Cancellation confirmation », « has been cancelled »,
« a été annulée ») — **pas** une politique « free cancellation ».

Une annulation ne lève une alerte, ni un statut annulé, que si son numéro de
confirmation est celui d’une carte active. Une confirmation plus récente pour
le même hôtel, le même client ou voyageur et des dates qui se croisent est
`suivi` « remplacée » (`alerte` false). Une annulation antérieure à la
confirmation active est « historique » et s’ignore. `emails_en_attente`,
`lire_email`, `little_emperors_en_attente` et `reservation_little_emperors`
exposent `suivi`, `alerte` et `remplacee_par` pour que la routine filtre.

Le parse ne l’applique pas. Le clic sur un dossier déjà ouvert non plus : il
attache les fichiers, il n’annule pas la carte. L’annulation d’une carte reste
un geste à part (`applyCancellationToBooking`, hors de ce clic) :
- cartes reconnues par leur référence : `lifecycle=cancelled`, hors carnet, hors total. Sur la fiche agence la carte est barrée, pastille **Annulée**, sans prix. Dans la file, la carte du mail et celle du séjour portent **Serait annulée**.
- une carte déjà remplacée ne fait pas annuler le dossier s’il reste une carte active ;
- sans référence, et s’il reste des cartes actives : la file demande laquelle. Elle n’annule pas tout le séjour ;
- plus aucune carte active → `crm_bookings.status=cancelled` ;
- `syncBookingLedger` (un dossier `cancelled` purge les débits ; les encaissements restent un avoir) ;
- fichiers en `visible_to_client=false`. L’IA ne publie pas le carnet.

## Remplacement

Un mail de confirmation ne crée pas un deuxième dossier si le client a déjà un
séjour compatible : même référence ou même PNR, ou des dates qui se croisent
ou sont proches. La même ville à d’autres dates ouvre un séjour caché.
Milano = Milan. Deux séjours vers la même ville restent tous les deux proposés
quand les dates ne se croisent pas.

Le parse ne l’applique pas. Le clic sur un dossier déjà ouvert non plus : il
attache les fichiers à la carte qui correspond et n’en crée pas. Le
remplacement ci-dessous n’est plus ce clic (`applyReplacementToBooking` reste
pour un autre geste) :
- même référence : la carte est mise à jour, le prix vendu ne change pas, et
  une carte déjà montrée le reste ;
- même hôtel, nuits qui se croisent, carte sans référence (ou un seul côté
  a un numéro) : mettre à jour cette carte et y écrire la référence manquante.
  « Mondrian Bordeaux » et « Mondrian Bordeaux Les Carmes » sont le même hôtel.
  On n’ouvre pas une seconde carte, ni une seconde carte bancaire : la CB déjà
  ouverte sur ce séjour est reprise. Deux cartes au même nom : l’agence choisit ;
- train : même code, autre jour = une carte nouvelle. On ne réécrit pas le trajet déjà là. Deux billets du même train le même jour restent une carte ;
- réservation Little Emperors : deux numéros `…SH…` distincts sont deux cartes, même hôtel et mêmes dates. Le préfixe avant `SH` est le code hôtel, pas la réservation. Un numéro court ne complète une carte que s’il n’y a qu’un seul candidat aux mêmes dates. Le numéro Little Emperors et la confirmation hôtel de la même chambre, dans le même mail, restent une carte. Un hôtel dans une autre ville ouvre un dossier à part, titre = la destination, Non visible ;
- autre référence, même hôtel ou mêmes nuits : l’ancienne carte passe
  `lifecycle=superseded` seulement si la nouvelle carte existe (`superseded_by`).
  La nouvelle reprend ce prix vendu et reste cachée. Retirer cette nouvelle
  carte rend l’ancienne active : une carte n’est jamais Remplacée sans remplaçante.
  Le jour de départ ne compte pas : un Crowne Plaza jusqu’au 19 et un Fairmont
  à partir du 19 s’ajoutent. Le choix d’une carte n’apparaît que pour **une**
  carte d’hôtel nouvelle face à plusieurs hôtels du même séjour. Un vol ou un
  train qui ne correspond à aucune carte s’ajoute, même s’il y a déjà d’autres
  trajets : le rattachement n’attend pas un choix et n’affiche pas « Choisissez
  la carte à remplacer ». Plusieurs cartes nouvelles rejoignent le séjour
  (bouton **Mettre à jour le séjour**) ;
- une carte hôtel sans numéro et sans date d’arrivée ne remplace rien et
  n’ouvre pas une seconde carte. Dans le même mail, elle se replie sur l’hôtel
  du même nom qui a déjà des dates : les avantages s’ajoutent, les dates et le
  numéro restent ;
- les dates du dossier suivent les cartes actives, sauf le ski (cours, forfait, matériel) qui ne les déplace pas ;
- le clic Mettre à jour les cartes sort le mail de la file (`attached`) ;
- la nouvelle carte d’un remplacement reste cachée jusqu’au clic Montrer ;
- un dossier annulé redevient actif, sans être montré : pas de débit tant que le séjour n’est pas Visible ;
- le montant lu dans le mail n’est jamais écrit comme prix vendu.

« Créer un dossier » reste un clic, pour un vrai second voyage.

## Réponse et relance à l’hôtel

Une réponse ou une relance reprend les personnes apparues dans le fil, pas seulement le destinataire d’origine. Celui qui a répondu est À (réponse) ou en copie (relance). Une copie du fil reste en copie. L’adresse nouvelle est enregistrée sur l’hôtel (`crm_hotel_contacts`, source `thread`), dédoublonnée par e-mail, y compris pour le prochain séjour. Le client, l’agence, Little Emperors et Expedia n’y entrent pas. Rien ne part sans le clic. `npx tsx scripts/list-thread-hotel-contacts.ts` liste les adresses qui seraient ajoutées. Il n’écrit pas.

Une réponse à une demande de lien de paiement est lue dans le corps, dans le HTML, et dans les mails joints (`.eml`, `message/rfc822`, et un `.msg` dont le texte est en clair). Un lien Accor sur `link.all.com` est un lien de paiement. Le montant, la devise, le titulaire, le numéro de demande et la date limite sont relevés quand le mail Accor les porte. L’URL complète n’est pas journalisée : le jeton est masqué. Si aucun lien n’est trouvé, le courrier dit « Réponse reçue, lien introuvable ». `relire_liens_paiement` relit une réponse déjà reçue (`apercu` true par défaut) et remplit le lien manquant, sans doublon. `remplacer` true avec `message_id` lit ce mail (contact@ puis benjamin@), déballe EdgePilot, remplace le lien déjà là (y compris HERA) et remet le paiement en file. `apercu` false est exigé pour écrire. L’URL complète n’est pas renvoyée.

Une réponse dans un nouveau fil (autre objet, autre adresse du même hôtel) se rattache si l’objet ou le corps cite le numéro de confirmation, ou si le domaine de l’hôtel et le nom du client ou la référence désignent une seule demande. Deux demandes possibles : rien n’est rattaché. La recherche Gmail part du numéro et du domaine, pas seulement de l’objet. Un second clic dans la minute n’envoie pas la demande une deuxième fois. Le tableau de bord relit le fil Gmail du courrier (`refreshStaleHotelThreads`, boîte déjà impersonnée) à l’ouverture, dans un budget court, et le cron `gmail-ingest` reprend les fils les plus anciens. Le dernier message décide : l’agence (`@travelba.fr`, y compris une réponse partie de Gmail) a écrit en dernier, le courrier sort de la liste ; l’hôtel a écrit en dernier, la pastille est « Réponse à traiter ». Un paiement Pliant, un lien payé, une confirmation, un dossier annulé, ou un fil muet sur un séjour passé sortent aussi. Un lien de paiement déjà réglé sur Pliant sort également, sauf si l’hôtel a écrit après ce paiement pour poser une question. Un classement manuel (bouton **Classer** sur la fiche hôtel du dossier, outil `classer_courrier_hotel`) retire le fil sans e-mail, avec date, auteur et note facultative, jusqu’au prochain message entrant de l’hôtel. `rouvrir` true retire ce classement. `tableau_de_bord` expose `courriers_hotel` avec ce statut.

## Relancer une ligne déjà parsée

Sans re-télécharger Gmail (ne pas remettre `received`). Le cron `gmail-ingest` (toutes les 5 minutes) reprend 8 mails `parsed` / `matched` reçus depuis 30 jours : d’abord les jamais tentés, du plus ancien au plus récent, sinon ceux tentés il y a le plus longtemps. Une tentative de moins d’une heure n’est pas reprise. Chaque passage note `rematch_attempted_at` et `rematch_attempts` (migration `20261117160000_email_rematch_attempt.sql`, à jouer à la main). Sans ces colonnes, la file avance quand même par `updated_at`. La décision est la même qu’à l’ingestion. Un seul dossier du client connu, titulaire ou accompagnant, aux dates compatibles, reçoit le mail. Sinon un séjour caché est ouvert, prix de vente 0, sans invitation. Client inconnu ou incertain : fiche « Client à vérifier », sans rattacher la fiche approchante. Même PNR ou même confirmation : le même dossier. Une annulation, un devis ou une pièce d’identité ne crée rien. Un mail sans référence ni réservation n’est plus relu en boucle. Un mail qui cite un PNR ou une confirmation n’est pas écarté : il rejoint le dossier déjà ouvert, ou il attend que ce dossier existe. Un extract antérieur au correctif billet est relu sur les pièces déjà stockées, puis le même rattachement : une référence entière (au moins un chiffre, ou un PNR de 5 à 8 lettres, jamais un mot ni un nom), ou un seul dossier dont les voyageurs couvrent les passagers et dont les dates tiennent dans 60 jours. Cartes cachées, prix de vente 0, aucun message, journal `auto_attach` ou `auto_create`. Un vol antérieur au mail, un PNR d’exemple, ou plusieurs dossiers restent en file. Un voyageur, une carte ou un mail déposé relance le même lot après la réponse, sans attendre l’affichage. Le geste est idempotent.

- Cron : `rematchStoredEmailIngest`
- Staff : `POST /api/admin/email-ingest/[id]` `{ "action": "rematch" }`

## Fichiers

| Rôle | Path |
|------|------|
| Moteur unique (décider, journal, après la coupure) | `lib/crm/email-decision.ts`, `lib/crm/email-decision-run.ts` |
| Orchestration (parse + suggestions, puis le moteur) | `lib/crm/email-ingest.ts` |
| Dépôt des pièces (empreinte, sans carte) | `lib/crm/email-attach-files.ts`, `lib/crm/email-attach-run.ts` |
| Ancien geste automatique, plus appelé par le parse | `lib/crm/email-ingest-create.ts`, `email-ingest-create-run.ts` |
| Match + décision apply/create/review | `lib/crm/email-match.ts` |
| Client Gmail (labels, history, watch) | `lib/crm/gmail.ts` |
| Parse message / pièces | `lib/crm/gmail-parse.ts` |
| Persist (`applyExtractToBooking` / `applyReplacementToBooking` / `applyCancellationToBooking` / `persistNewBookingFromExtract`) | `lib/crm/ingest-booking.ts` |
| Cycle de vie des cartes (`active` / `superseded` / `cancelled`) | `lib/crm/item-lifecycle.ts` |
| Push labels | `app/api/webhooks/gmail/route.ts` |
| Cron capture + parse + rematch | `app/api/cron/gmail-ingest/route.ts` |
| Renouvellement watch | `app/api/cron/gmail-watch-renew/route.ts` |
| Tests règles | `lib/crm/email-match.test.ts` |
| Inbox relecture | `components/admin/EmailIngestInbox.tsx` |
| Lecture et création MCP | `lib/crm/mcp-email.ts` (`lire_email`, `traiter_email` `creer_dossier`) |

## Vérifier

```bash
npx tsx --test lib/crm/email-decision.test.ts lib/crm/email-wave3.test.ts lib/crm/email-ingest-policy.test.ts lib/crm/amadeus-sq.test.ts lib/crm/email-match.test.ts lib/crm/gmail-parse.test.ts lib/crm/item-lifecycle.test.ts lib/crm/item-match.test.ts
npx tsc --noEmit
```

Couvrir : réf. exacte, dates+dest+nom flou, deux voyages égaux, *Albilla* / *Albilila*,
mail mixte, PNR déjà présent, coupure forward-only.
`lib/crm/email-decision.test.ts` et `lib/crm/email-ingest-policy.test.ts` suivent
extract → décision → effets. Le parse n’appelle plus `autoCreateBookingFromIngestId`.
Ne pas rejouer un vrai mail prod. Echo PII interdit dans PR / logs.

## Hôtel Little Emperors

L’API est la source des cartes hôtel (dates, chambre, prix, statut). Un mail Little Emperors, ou un mail d’hôtel sur une réservation déjà connue (même référence, ou même hôtel et nuits qui se croisent dans le dossier), ne crée pas d’étape et n’apparaît pas comme doublon à écarter. Il rattache le PDF à la carte, masqué, sans recopier le fichier. S’il contredit l’API, une seule anomalie par champ est enregistrée sur la carte (`anomalies_little_emperors` : lire, puis `api`, `mail` ou `ignorer`). Sans carte API, le mail garde le comportement actuel. Quand l’API arrive ensuite, elle reprend cette carte au lieu d’en créer une seconde. Deux numéros `…SH…` distincts restent deux cartes.

`included` = **toutes** les lignes imprimées sous « LE Benefits » ou « Little Emperors Benefits », en français. Pas seulement le petit-déjeuner. « Fourth Night Free » juste avant le bloc = nuit offerte. L’astérisque se rattache au bénéfice étoilé. Pas l’annulation, pas le dépôt. Même parseur que le PDF (`parseLittleEmperorsIncluded`).

Contacts de l’hôtel : catalogue Little Emperors à l’affichage, pas l’adresse du mail ni le correspondant imprimé. Milano = Milan (`CITY_ALIASES`). Skill `travelba-carnet`.

Plusieurs références sur une carte : elle reste active dès qu’une est réservée. Le sync (cron, webhook) n’annule pas la carte parce qu’une référence est annulée, ne change pas la visibilité d’une carte réservée, et n’écrit ni le grand livre ni les coûts hôtel. L’état entrant remplace la ligne stockée du même identifiant Little Emperors : une ligne encore `booked` ne compte pas comme une réservation active face à l’annulation qui arrive. Le cron rattrape les cartes hôtel encore actives dont la réservation est déjà `cancelled`, sans second message et sans appel DELETE. `kept` et `unmatched_card` écrivent `le_annulation_non_reportee` et une alerte `pliant` du journal, une seule fois, sans prévenir le client. Chaque statut ou visibilité qu’il change va dans `crm_audit_events` (source, avant, après). Une confirmation annulée ne s’ajoute pas à une carte qui a déjà une autre référence. Le geste agence qui annule vraiment la réservation chez Little Emperors retire le débit seulement si aucune référence de la carte n’est réservée. Les webhooks reçus sont tracés dans `crm_le_webhook_events` (date, événement, identifiant, résultat), sans corps.

L’API (cron toutes les 30 minutes et webhook) crée le dossier, ou l’ajoute au séjour déjà ouvert du même voyage (dates qui se suivent, même client), quand le nom du voyageur désigne une seule fiche (`suggestCustomerFromExtract`, score ≥ 85). La ville du nom d’hôtel prime sur une ville Little Emperors trop large (Con Dao, pas Vung Tau). Une réservation annulée ou en échec n’est pas importée sans forcer. Un dossier supprimé (`crm_booking_suppressions`) n’est pas recréé. Le dossier créé reste Non visible, même si la réservation est réservée ou confirmée, sans invitation, carte avec `le_hotel_id` et les photos du catalogue. Le montant net n’est pas copié. Aucune fiche, homonymes, ex æquo, ligne ignorée ou réservation annulée : la file `/admin/little-emperors` attend, et aucune fiche n’est créée. Le clic Déposer les pièces dépose le PDF sur le dossier reconnu par la confirmation (`64570` = `64570SH046795`), sans toucher la carte. L’API, dans l’autre sens, relie le dossier né du mail et y pose `le_hotel_id`. Avant de créer, l’API rapproche aussi par l’hôtel (ou `le_hotel_id`), les dates exactes et le nom du voyageur, même si le numéro du mail n’est pas celui de l’API : les deux numéros restent sur la carte au clic Mettre à jour les cartes. Deux séjours possibles : rien n’est créé, la file attend. Un second passage ne recrée pas le dossier. Chaque étape du séjour, et chaque réservation fournisseur déjà importée, change de dossier avec **Déplacer vers un autre dossier** (menu de la carte, et fiche Little Emperors). La recherche propose le client, la référence, le titre et les dates. `deplacer_etape` et `deplacer_reservation` font le même geste. Le dossier cible se trouve par identifiant ou par référence `TB-AAAA-NNNN`. Sans confirmer, aperçu. Confirmer écrit. La même référence sur deux dossiers est déplacée, pas bloquée. Une carte du dossier cible au même hôtel, aux dates proches, avec seulement le préfixe du numéro, reçoit la réservation : aucune carte n’est ajoutée. Si le client du dossier cible ne correspond pas aux voyageurs, il faut le dire explicitement (`accepter_client`). Sinon pièces, courriers et coûts déjà posés suivent. Aucun message, aucun débit, les cartes Pliant restent.

## Vague 1 — prochains mails seulement

La coupure est l’horodatage écrit une fois dans `crm_email_sync` (`gmail-wave1`). Un mail dont `received_at` est avant ne change pas : pas de reclassement, pas de rematch, pas de nettoyage des cartes déjà là.

À partir de cette coupure :

- Un 429 Gmail n’empêche pas `processReceivedEmailIngest` (le parse n’est pas dans le coupe-circuit du cron).
- Une mention tarifaire (« Penalty No Show », « Fare Rules », « Non Refundable », « Saver End », Basic, Flex) n’est pas un passager. Une civilité sans prénom réel (« Madame Benillouche ») non plus. « Yuki Endo » le reste.
- Le rematch s’arrête à 6 tentatives. Si l’agence a retiré la carte, le mail est classé « Carte retirée par l’agence » et ne réécrit plus `suggest`.
- Newsletter, enregistrement, retard, wifi d’hôtel et message opérationnel sans carte vont dans Boîte › Fournisseurs › **Hors réservation**, hors de À traiter. Une annulation ou une confirmation avec carte n’y entre pas. Un billet SNCF ou un titre de transport qui cite le wifi à bord (`SNCF_WIFI_INOUI`, `wifi.sncf`) n’est pas un mail wifi. Une carte `rail` compte comme une réservation.
- Une annulation montre **Barrer / annuler cette carte** (`applyCancellationToBooking`, `visibleToClient: false`). Plusieurs cartes : l’agence choisit. Rien n’est annulé tout seul. Aucun dossier n’est créé.
- `benjamin@` est capté à partir du curseur Gmail courant (premier passage : `captured: 0`). L’identité est `(boîte, gmail_message_id)`. contact@ garde l’identifiant nu. Une réponse d’annulation sans label, arrivée après la coupure, entre aussi.
- Sur un aller-retour, un segment déjà parti ne bloque pas le segment encore à venir.

Les 26 invariants (séjour caché, pas d’invitation, prix de vente conservé, deux `…SH…`, homonyme non choisi, dossier supprimé non recréé, cartes masquées, etc.) restent.

## Interdits

- Rattachement, remplacement ou annulation **ambigu** sans clic agence (deux séjours, deux cartes, annulation sans référence)
- Créer un dossier (ou un client) depuis un mail d’annulation, un devis, ou sans carte ni date
- Créer un deuxième dossier quand un séjour compatible existe déjà (référence, PNR, ou dates qui se croisent ou sont proches)
- Écrire le montant du mail comme prix vendu sur une carte déjà tarifée
- Inviter le client, ou publier le carnet, dans la création automatique
- Publier le carnet / `visible_to_client=true`
- Retirer `received` ou `error` de la file Boîte de réception › Fournisseurs
- Inventer horaires, inclus, nets, e-mail client agence
- Réduire un bloc Benefits au seul petit-déjeuner
- Traiter ce flux comme le dropzone (pas de « Enregistrer » obligatoire)
- Dupliquer l’upsert des cartes
- **Ne pas merger** sans go-ahead explicite de Benjamin

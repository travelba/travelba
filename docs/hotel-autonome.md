# Réservation hôtel autonome

Le client réserve dans l’application. Deux cartes Pliant restent distinctes.

1. La première carte, au montant exact, sert à passer la réservation chez le fournisseur (Little Emperors).
2. L’hôtel est payé plus tard, par le lien qu’il envoie, avec la seconde carte du parcours d’arrivée. On ne fusionne pas les cartes. Le lien `/k/` n’est pas le moyen de paiement.

Les interrupteurs naissent éteints. Rien ne part vers un hôtel, et aucun paiement n’est lancé, tant qu’ils le restent.

## Avis à l’agence

À la confirmation, à l’échec et à l’annulation, un e-mail part vers `contact@travelba.fr` (ou `HOTEL_DIRECT_TEST_TO` s’il est défini). Il nomme le client, l’hôtel, les dates, la chambre et le tarif, le montant, le mode de paiement, le fournisseur et la confirmation, l’annulation, les quatre derniers chiffres de la carte fournisseur, et le lien du dossier.

La file `crm_hotel_notice_outbox` dédoublonne par séjour et par événement. Cinq essais, puis une alerte `hotel_booking` si l’envoi échoue pour de bon. La même alerte ouvre le toast et la notification du navigateur déjà en place.

## Demande de lien

`auto_hotel_pay_request` rouvre le mail automatique seulement pour un séjour réservé par le client (`direct_stay_id` ou `autonomous`). Les autres séjours, le mail VIP et Expedia restent en pause.

Le courrier demande le lien (`paymentLinkAsk`). Il ne joint pas de carte et n’invite pas l’hôtel à débiter un lien `/k/`. Les gardes déjà en place restent : un envoi dans la minute ne repart pas, une relance attend quatre heures puis le jour ouvré suivant, le silence après deux relances revient à l’agence.

Hors `HOTEL_AUTO_PAY_LIVE=1`, le message ne peut aller qu’à `HOTEL_DIRECT_TEST_TO`. Sans cette boîte, rien n’est envoyé. `crm_hotel_arrivals.requested_at` et le statut `link_requested` ne sont posés qu’après un envoi accepté.

## Canal

Une réservation passée par l’API Little Emperors garde le canal `little_emperors`. Ce n’est pas une erreur : le fournisseur est Little Emperors, et le paiement de l’hôtel reste le second parcours.

Le bug corrigé est ailleurs. Une demande envoyée par e-mail à l’hôtel, même si le tarif vient du catalogue Little Emperors, était enregistrée `little_emperors` à cause de `source_family`. Elle est maintenant `direct` (`arrival_channel`), et ce champ l’emporte sur le catalogue.

## Paiement automatique

`auto_hotel_charge_enabled` met le lien reçu (`payment_url`) en file `crm_hotel_charge_jobs`. Un seul paiement par séjour.

Le paiement tourne dans la fonction Vercel `/api/cron/hotel-charge` (Node, 300 s, Chromium empaqueté, le même que les formalités). Un seul séjour à la fois. `HOTEL_CHARGE_WORKER=1` est le drapeau : sans lui, le cron ne lit aucune carte. Le script local appelle le même passage. La file dit « Le cron Vercel ouvre la page ». Un job `queued` dont l’heure est due est repris à ce passage.

Le numéro est lu chez Pliant au moment du paiement (`readPliantCardSecrets`). Il n’est pas écrit, pas journalisé, pas mis dans l’e-mail. Seuls les quatre derniers chiffres sont en base. Avant de saisir, le cron regarde si le débit est déjà là. Une page déjà payée ne reçoit pas la carte. Un passage interrompu reprend. Une page illisible reprend avec un délai, jusqu’à huit fois, puis une alerte, et la reprise continue. Seuls un écart de montant ou de devise, un plafond dépassé, ou une page 3DS passent à « Payer à la main ».

Une carte d’arrivée encore au plafond +30 % est ramenée au montant exact du séjour juste avant le paiement.

La page, le montant du séjour et le plafond de la seconde carte doivent être le même montant, en euros. Sinon le worker s’arrête. Au-dessus de `auto_hotel_charge_max_cents` (2 000 € par défaut), validation humaine. Une page Accor `hera.accor.com` est lue dans les iframes du prestataire. La connexion `/login` des conseillers n’est pas un paiement : le cron ouvre le lien `link.all.com` du mail. Le montant en euros doit être celui du séjour. Un montant en dirhams n’est payé que s’il se convertit, au taux de la réservation, au même euro, sans dépasser le plafond de la carte. Après l’envoi, une 3DS laisse la page ouverte (paiement `3ds_pending`) le temps de la validation dans l’application bancaire, puis `succeeded` avec la capture, ou `failed` si elle expire ou si la banque refuse. Pas de second envoi. Une page inconnue reprend. L’écart de montant reste « Payer à la main ».

Quand l’interrupteur est ouvert, la seconde carte d’un séjour autonome est émise au montant exact, pas à +30 %. Une carte déjà émise à un autre plafond n’est pas modifiée : le paiement s’arrête.

La capture d’écran n’est prise qu’après avoir vidé les champs de carte, et seulement si la confirmation ne montre pas de numéro. Après `pliant-sync`, un débit du même montant sur cette carte passe le séjour en payé et gèle la carte (`lock`, pas une suppression).

## Réglages

Écran Réglages › Accès Hôtels, administrateurs.

| Réglage | Défaut |
| --- | --- |
| `auto_hotel_pay_request` | éteint |
| `auto_hotel_charge_enabled` | éteint |
| `auto_hotel_charge_max_cents` | 200000 (2 000 €) |

`HOTEL_DIRECT_TEST_TO` reçoit les essais. `HOTEL_AUTO_PAY_LIVE=1` est le seul drapeau qui autorise l’adresse de l’hôtel. Les deux interrupteurs doivent en plus être ouverts.

La migration `20261124120000_hotel_auto.sql` se joue à la main. Elle n’est pas appliquée par cet envoi.

## Journal

Chaque avis, chaque demande de lien, chaque mise en file et chaque rapprochement écrit une ligne dans `crm_agency_journal`. Le résumé ne contient pas de numéro de carte.

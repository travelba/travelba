---
name: travelba-go-live
description: >-
  Perfect Travelba production launch on travelba.fr: Vercel env, domain,
  Resend, Supabase Auth allowlist, Stripe webhook, Revolut production + cron,
  OpenAI ingest, never seed prod, keep staff. Use when deploying, going live,
  configuring production, DNS, webhooks, cron, or "c'est en ligne".
---

# Travelba — lancement production

Cible : **https://travelba.fr** (www → apex, déjà dans `next.config.ts`).
Vercel : projet `prj_NAEfKYyndp7T68G2wKOguSCgtPUr`, team `team_bTvGnpMBL2dVrz8vXQ6vb3eZ`.
Supabase : `fsmfozxgujskluxakeoq`. Ne pas créer un second projet « pour tester la prod ».

Ship = merge `main` → déploiement Vercel Production. Ne pas merger sans demande.

## Ordre (ne pas inverser)

1. Schema + bucket + Auth dashboard (skill `travelba-supabase` + `travelba-auth`)
2. Variables Vercel **Production** (et Preview si les previews doivent envoyer des mails)
3. Domaine + Resend
4. Stripe live + webhook
5. Revolut **production** (pas sandbox) + OAuth + cron
6. `OPENAI_API_KEY` (ingest + couvertures)
7. Smoke **sans** seed, **sans** publier un vrai carnet de client
8. Garder les logins `crm_staff` existants

## Variables (Vercel Production)

Reprendre `.env.example`. Toutes **sauf** `NEXT_PUBLIC_*` sont server-only.

| Variable | Prod |
|----------|------|
| `NEXT_PUBLIC_SITE_URL` | `https://travelba.fr` (sans slash) |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Jeton public `pk.` de la carte Hôtels, restreint à `https://travelba.fr`, `https://www.travelba.fr` et `http://localhost:3000`. Jamais un `sk.`. Lu en littéral `process.env.NEXT_PUBLIC_MAPBOX_TOKEN` (figé au build : redéployer après l’ajout). Les tuiles passent par `/api/mapbox`, qui pose ce Referer : l’écran d’accueil iPhone ne l’envoie pas. Sans jeton, ou si WebGL échoue, la carte revient aux tuiles OpenStreetMap. Pas de changement dans le tableau Mapbox |
| `NEXT_PUBLIC_MAPBOX_STYLE` | Facultatif. Défaut `mapbox://styles/mapbox/light-v11`. Sinon `mapbox://styles/<compte>/<style>` |
| `NEXT_PUBLIC_SUPABASE_URL` | URL projet `fsmfozxgujskluxakeoq` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable |
| `SUPABASE_SERVICE_ROLE_KEY` | service role — jamais `NEXT_PUBLIC_` |
| `RESEND_API_KEY` | domaine `travelba.fr` vérifié |
| `CONTACT_FROM_EMAIL` | `contact@travelba.fr` (expéditeur vérifié) |
| `CONTACT_TO_EMAIL` | boîte qui reçoit le formulaire vitrine |
| `OPENAI_API_KEY` | `sk-…` — ingest PDF. Sans elle, import cassé en local *et* en prod |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | clé **live** `pk_live_…` |
| `STRIPE_SECRET_KEY` | `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` de l’endpoint prod |
| `REVOLUT_CLIENT_ID` / `REVOLUT_ISS` | app Business prod |
| `REVOLUT_PRIVATE_KEY` | PEM une ligne, `\n` échappés |
| `REVOLUT_API_URL` | `https://b2b.revolut.com` |
| `REVOLUT_SANDBOX` | `0` |
| `REVOLUT_WEBHOOK_SECRET` | si webhook Revolut activé |
| `CRON_SECRET` | aléatoire long ; Vercel Cron envoie `Authorization: Bearer …` |
| `LITTLE_EMPERORS_API_KEY` | clé de production émise le 15/10/2026. Preview et local gardent la clé de test. Lecture seule |
| `LITTLE_EMPERORS_API_BASE` | vide en Production : `https://api.littleemperors.com`. Sinon un hôte `littleemperors.com` seulement. Ne pas y mettre le staging |

`LITTLE_EMPERORS_API_KEY` n’est pas un `productionOnlySecret` : Preview garde la clé de test, Production la clé de production, même nom de variable. L’hôte suit `VERCEL_ENV`. Actualiser ne fait qu’un `GET /v2/hotels/bookings`.
| `MB3M_PROD_API_USER` / `MB3M_PROD_API_PASSWORD` | login de la base agence. Vides tant que MB3M n’a pas ouvert l’accès. Jamais le user `@partner` |
| `MB3M_PROD_ACTIVITY_ID` | inutilisé. Chaque dépense du dossier prend l’activité du fichier agence |
| `MB3M_ALLOW_CREDIT_NOTE` | non définie en production. Seule la valeur `true` autorise l’avoir. Sans elle, le CRM refuse |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_WHATSAPP_FROM` | compte WhatsApp déjà en Production |
| `TWILIO_CONTENT_CONNEXION` | SID du modèle Utility `connexion_espace`. Hors git. Sans elle, l’invitation reste e-mail seul. `npx tsx scripts/arm-whatsapp-connexion.ts`, puis approbation Meta |
| `TWILIO_CONTENT_ACCES_CLIENT` | SID du modèle Utility `espace_client_lien` (renvoi du lien vers l’espace). Hors git. `acces_client` a été refusé et ne se réutilise pas. Un bouton, « Ouvrir mon espace ». Sans SID approuvé, le bouton et `renvoyer_acces_whatsapp` n’envoient rien |
| `TWILIO_CONTENT_OPTION_HOTEL` | SID du modèle Utility `option_hotel_activee`. Hors git. Un bouton, « Ouvrir mon espace », vers la rubrique Hôtels. Sans elle, « Annoncer par WhatsApp » et `annoncer_option_hotel` n’envoient rien, sauf si le SID est dans `crm_whatsapp_content_sids` |
| `crm_whatsapp_content_sids` | Réglage des SID `espace_client_lien` (`TWILIO_CONTENT_ACCES_CLIENT`), `option_hotel_activee`, `facture_paiement`, `autorisation_validee_document` (`TWILIO_CONTENT_AUTORISATION_VALIDEE_DOCUMENT`), `autorisation_validee_image` (`TWILIO_CONTENT_AUTORISATION_VALIDEE_IMAGE`), les v2 `autorisation_validee_document_v2` / `autorisation_validee_image_v2` (`TWILIO_CONTENT_AUTORISATION_VALIDEE_DOCUMENT_V2`, `_IMAGE_V2`), et `message_libre_texte` / `message_libre_document` / `message_libre_image` (`TWILIO_CONTENT_MESSAGE_LIBRE_TEXTE`, `_DOCUMENT`, `_IMAGE`). Écrit par `deposer_modeles_whatsapp`, `deposer_modeles_autorisation_whatsapp` et `deposer_modeles_message_libre_whatsapp`. L’envoi le lit avant la variable du même nom. La v2 d’autorisation part dès qu’elle est approuvée. Pas de redéploiement |
| `TWILIO_CONTENT_FORMALITE_PRETE_VOYAGEUR` | SID Utility `formalite_prete_voyageur`, texte seul, sans bouton. Voyageur qui a un numéro et pas de fiche opt-in. Hors git. `npx tsx scripts/arm-whatsapp-formalite-voyageur.ts`, puis approbation Meta, coller le SID en Production et redéployer. Sans elle, la raison est « Modèle WhatsApp voyageur pas encore approuvé. » |
| `TWILIO_CONTENT_SEJOUR` et la série Concierge | SIDs Utility séjour / pièces / passeport / formalité, plus les cartes `TWILIO_CONTENT_PIECE_HOTEL`, `PIECE_VOL`, `PIECE_TRANSFERT`, `PIECES_REGROUPEES`, `PASSEPORT_CARTE`, `PASSEPORTS_CARTE`, `FORMALITE_PRETE_CARTE`, `FORMALITE_MANQUANTE_CARTE`, `CONNEXION_CARTE`, `ENCOURS`, `CHAUFFEUR`, `RAPPEL_DEPART`, `DOCUMENT`. Hors git. Photo du lieu pour le séjour publié, image du sujet pour les autres (`/whatsapp/billet.jpg`, visa, hôtel…). Les variables `*_PHOTO` (`TWILIO_CONTENT_PIECE_HOTEL_PHOTO`, et la même série pour vol, transfert, pièces, passeport, formalité, document) portent cette image. ESTA et ETA Royaume-Uni : `TWILIO_CONTENT_ESTA_MANQUANT_CARTE`, `ESTA_EXPIRE_CARTE`, `ESTA_ANCIEN_PASSEPORT_CARTE`, `ESTA_APPROUVE_CARTE`, `ETA_UK_MANQUANT_CARTE`, `ETA_UK_EXPIRE_CARTE`, `ETA_UK_ANCIEN_PASSEPORT_CARTE`, `ETA_UK_APPROUVE_CARTE`, chacune avec `_PHOTO`. Sans elles, le texte déjà approuvé part. `npx tsx scripts/arm-whatsapp-concierge.ts`, puis approbation Meta. Cron `GET /api/cron/concierge` toutes les 15 min |
| `TWILIO_CONTENT_AUTORISATION_VALIDEE_DOCUMENT` / `TWILIO_CONTENT_AUTORISATION_VALIDEE_IMAGE` | Repli des SID Utility v1 du visa, de l’ESTA et de l’ETA validés. Le premier a un en-tête Document (PDF), le second un en-tête Image (JPEG ou PNG). L’envoi les utilise tant que la v2 n’est pas approuvée. | 
| `TWILIO_CONTENT_AUTORISATION_VALIDEE_DOCUMENT_V2` / `TWILIO_CONTENT_AUTORISATION_VALIDEE_IMAGE_V2` | Repli des SID v2. Le texte nomme l’autorisation (`{{3}}`, exemple ESTA). L’envoi lit d’abord `crm_whatsapp_content_sids`. `deposer_modeles_autorisation_whatsapp` (administrateurs) dépose les v2 et suit les v1, exemples `https://travelba.fr/api/whatsapp/autorisations/exemple/esta-exemple.pdf` et `esta-exemple.jpg`, et écrit les SID. `statut_modeles_autorisation_whatsapp` lit nom, content_sid, statut et pret. pret vrai quand les deux v2 sont approuvées. Sans aucun SID approuvé, le bouton « Envoyer au client » et `ajouter_piece` / `notifier_piece` refusent : le message ne part pas sans le fichier. |
| `TWILIO_CONTENT_MESSAGE_LIBRE_TEXTE` / `TWILIO_CONTENT_MESSAGE_LIBRE_DOCUMENT` / `TWILIO_CONTENT_MESSAGE_LIBRE_IMAGE` | Repli des SID du message libre. Le texte est rédigé par l’agence. Le PDF et l’image ont un en-tête média. Les exemples sont les mêmes fichiers que l’autorisation (`esta-exemple.pdf`, `esta-exemple.jpg`). `deposer_modeles_message_libre_whatsapp` (administrateurs) les dépose et écrit les SID dans `crm_whatsapp_content_sids`. `envoyer_message_libre` envoie seulement avec `confirmer` true. Hors fenêtre de 24 h, sans SID approuvé, rien ne part. Ce n’est pas le texte « Bonne nouvelle ! Votre autorisation a été validée ». |
| `TWILIO_CONTENT_CARTE_EMBARQUEMENT` / `TWILIO_CONTENT_CARTES_EMBARQUEMENT` / `TWILIO_CONTENT_ENREGISTREMENT_AEROPORT` | SIDs Utility des cartes d’embarquement. Les deux premiers ont un en-tête Document (PDF). Le troisième est un texte, sans PDF. Hors git. `npx tsx scripts/arm-whatsapp-concierge.ts` une fois `https://travelba.fr/api/whatsapp/cartes/exemple/carte-embarquement-exemple.pdf` en `application/pdf`, puis approbation Meta, coller les SID en Production et redéployer. Sans eux, le bouton du dossier dit que le modèle n’est pas encore approuvé. `notifier_carte_embarquement` refuse de la même façon et décrit le modèle `carte_embarquement` à soumettre. Rien ne part sans confirmation, et un envoi déjà parti ne repart pas. |
| `TWILIO_CONTENT_BILLET_TRAIN` | SID Utility optionnel `billet_train` (en-tête Document). Cron `GET /api/cron/rail-tickets` toutes les 10 minutes : PDF de train seulement, séjour Visible, 24 h avant l’heure civile du départ, chaque voyageur joignable. Les reçus de billet d’avion ne partent pas : après le check-in, ce sont les cartes d’embarquement. Les SID se lisent d’abord dans `crm_whatsapp_content_sids`. Sans ce SID, repli `message_libre_document`, puis message de session si la fenêtre de 24 h est ouverte. Un abandon est journalisé. `npx tsx scripts/arm-whatsapp-concierge.ts` dépose le modèle. |

Preview : `NEXT_PUBLIC_SITE_URL` d’une preview **ne doit pas** rester `https://travelba.fr` si on envoie des invitations depuis la preview (liens cassés). Les secrets de production sont **Production seulement** : `SUPABASE_SERVICE_ROLE_KEY`, Revolut (`REVOLUT_CLIENT_ID`, `REVOLUT_PRIVATE_KEY`, `REVOLUT_API_URL`, `REVOLUT_SANDBOX`, `REVOLUT_ISS`, `REVOLUT_WEBHOOK_SECRET`), Gmail (`GOOGLE_SA_JSON`, `GMAIL_PUSH_TOKEN`, `GMAIL_IMPERSONATE`, `GMAIL_PUBSUB_TOPIC`, `GMAIL_LABELS`), Pliant (`PLIANT_CLIENT_ID`, `PLIANT_CLIENT_SECRET`), `RESEND_API_KEY`, `OPENAI_API_KEY`, `CRON_SECRET`, MCP (`TRAVELBA_MCP_TOKEN`, `TRAVELBA_MCP_PASSPORT_TOKENS`, `TRAVELBA_MCP_CARD_TOKENS`). Le code les ignore si `VERCEL_ENV=preview` (`productionOnlySecret`). Resend reste coupé sur Preview. `MB3M_API_USER`, `MB3M_API_PASSWORD` et `MB3M_ACTIVITY_ID` sont ceux de la base partners partagée : le code les ignore si `VERCEL_ENV=production`. Ne pas les poser en Production. L’agence a son propre login, sur la même adresse `https://api.mb3m.com` : `MB3M_PROD_API_USER`, `MB3M_PROD_API_PASSWORD`, env **Production** seulement. Vides tant que MB3M n’a pas ouvert l’accès. Une preview et le poste local les ignorent. L’activité `3` est celle du test, pas l’assurance de l’agence. En production chaque dépense du dossier prend l’activité du fichier agence. Rien ne part vers MB3M sans un clic. Le bouton de la fiche crée ou met à jour le client. Le bouton du dossier prépare une facture pro forma et le dossier l’ouvre sans l’imprimer. Elle se valide en l’imprimant dans MB3M. Les lignes portent la marge (`MarginUnit`) des coûts Pliant / Revolut pointés ; après impression, une marge changée passe par **Avoir et nouvelle facture** (skill `travelba-money`). Une preview qui appellerait Auth0 Pliant brûlerait le quota du jour de la production.

OIDC Vercel : `aiGatewayConfigured()` peut être vrai sur Vercel sans `sk-`. L’ingest PDF exige quand même un `OPENAI_API_KEY` `sk-` (`openaiApiKey()`). Ne pas « migrer l’ingest sur le Gateway » tant que la clé OpenAI est là.

## Domaine

- Apex `travelba.fr` + `www.travelba.fr` sur le projet Vercel.
- HTTPS. Redirect www → apex (code + DNS).
- Previews Vercel souvent protégées SSO : un agent utilise l’outil Vercel `get_access_to_vercel_url`, pas un screenshot anonyme.

## Resend

- Domaine `travelba.fr` authentifié (SPF/DKIM).
- From : `TBA <contact@travelba.fr>` (`lib/crm/invite.ts`, `/api/auth/otp`, `/api/contact`).
- Sans `RESEND_API_KEY`, l’invitation **génère quand même un lien** (à copier). En prod la clé est obligatoire.
- Copy e-mail : « Ce lien expire sous 30 jours » — le TTL réel = réglage Supabase Auth (invite). Ne pas inventer un second TTL applicatif.

## Supabase Auth (dashboard prod)

- Site URL : `https://travelba.fr`
- Redirect allowlist : `https://travelba.fr/auth/callback`, `https://travelba.fr/admin/auth/callback`, `http://localhost:3000/auth/callback`, `http://localhost:3000/admin/auth/callback`. Ajouter `https://<preview>.vercel.app/auth/callback` et `https://<preview>.vercel.app/admin/auth/callback` seulement si les previews auth sont utilisées. Sans `/admin/auth/callback`, le retour Google agence retombe sur le Site URL.
- Inscriptions publiques **OFF**. Clients = `generateLink` (invite / recovery / magiclink) côté service role.
- Sessions : time-box **et** inactivity timeout **OFF** (session jusqu’à déconnexion ; cookies 400 j).
- Confirm e-mail : géré par nos liens `token_hash`, pas un SMTP Supabase parallèle si Resend envoie déjà.

`proxy.ts` forward `?code=` / `?token_hash=` hors des callbacks (`/auth/callback`, `/admin/auth/callback`) vers le handler — au cas où l’allowlist renvoie sur le Site URL. `staff=google` revient sur `/admin/auth/callback`.

## Stripe

- Mode **live**. Carte, Apple Pay et prélèvement SEPA (société) passent par PaymentIntent dans **Transactions**. La part particulier a la carte et Apple Pay, sans prélèvement. Pas de PAN. Le virement, ouvert pour les deux parts en euros, est l’IBAN du compte Revolut Business, pas un virement Stripe.
- Endpoint : `https://travelba.fr/api/webhooks/stripe`
- Events : `setup_intent.succeeded`, `payment_method.detached`, `payment_intent.succeeded`
- Pas de page cartes (`/paiement` → facturation). Le règlement est dans Transactions, pas sur la réservation.
- Sans `sk_live` / `pk_live` / `whsec` en Production, le webhook répond **503** et les boutons carte, Apple Pay et prélèvement disent que le moyen n’est pas ouvert. Le virement dépend de Revolut, pas de ces clés. Ne pas inventer les clés. Le grand livre manuel fonctionne.
- Ne jamais logger le PaymentMethod brut au-delà de `brand` / `last4` / exp.

## Revolut

- **Pas** `REVOLUT_SANDBOX=1` en prod.
- Relier l’app via Argent › Comptes (`/admin/argent?onglet=comptes`, OAuth, tokens dans `crm_integrations`, service_role only).
- Cron Vercel : `vercel.json` → `GET /api/cron/revolut-sync` tous les quarts d’heure (minute 2). Header `Authorization: Bearer $CRON_SECRET`. Les 15 crons sont décalés : `lib/crm/cron-cadence.ts`.
- Pliant : `GET /api/cron/pliant-sync` toutes les 30 minutes (minute 12) ne redemande pas de jeton. Auth0 est limité à une poignée par jour. Le jeton vit dans `crm_integrations` (provider `pliant`) et le verrou `crm_claim_integration_refresh`. Skill `travelba-visa`.
- Inbox `crm_revolut_transactions` status `unmatched` → auto-crédit si match unique certain (`revolut-match`) ; sinon l’agent rapproche ou ignore (inbox + fiche client).
- L’espace client affiche l’IBAN SEPA du compte euros actif nommé Main (`GET /api/1.0/accounts` puis bank-details). Une poche n’est pas proposée. Le client indique son nom en référence. Ne pas journaliser l’IBAN.
- Webhook `/api/webhooks/revolut` si l’app Revolut le pointe ; le cron reste la source de rattrapage.

## Fichiers / OpenAI

- Bucket `crm-files` **privé**.
- Ingest : `unpdf` + `gpt-4o`. Plafond 30 fichiers / 25 Mo.
- Couverture : photo de la ville. Sans photo propre, image générée de cette ville (`npm run covers:generate`, fichier `public/covers`). Jamais Paris/CDG comme destination. Import agence : `bookings/{id}/cover.webp`. Skill `travelba-carnet`.

## Interdits prod

- `npm run seed:demo`
- Appliquer ou ré-appliquer `supabase/migrations/20260915154500_crm_demo_client_aura.sql` comme « reset »
- DELETE sur `crm_staff` / `auth.users` staff
- Recréer Marie Dupont / TBA-DEMO
- Pointer `REVOLUT_API_URL` sandbox
- Clés Stripe `sk_test` / `pk_test` sur l’env Production
- Déployer sans `CRON_SECRET` (le cron refuse toute requête sans Bearer). Ne pas retomber sur `x-vercel-cron-schedule` (spoofable).
- Imprimer PII dans les logs Vercel (passeport, MRZ, e-mail client en clair dans un `console.info` d’invite : déjà le lien en local seulement)

## Smoke prod (après deploy)

1. `https://travelba.fr/admin/login` → staff existant entre.
2. `/admin/clients` liste les vrais clients (pas un seed).
3. `/connexion` mot de passe + magique (Regarder Resend, pas les logs pour le lien).
4. Un carnet **déjà publié** s’affiche ; un brouillon reste invisible. **S’il n’y a aucun séjour publié, ne pas en inventer** — skip ce check. L’agent importe un vrai dossier, Enregistrer, puis Publier. `/admin` affiche alors « Mise en service ».
5. Argent › Comptes : **Connecter Revolut** (SCA Business) si `crm_integrations` est vide. Ensuite le cron remplit À encaisser tous les quarts d’heure ; aucun crédit ne part sans le clic Créditer. À encaisser vide tant que l’OAuth n’est pas fait = normal.
6. Contact vitrine → e-mail `CONTACT_TO_EMAIL`.
7. WhatsApp header client → `wa.me/33756841315`.

Smoke **loggé** staff → ingest → publier, et client → téléphone → carnet : à faire par l’agence sur un vrai dossier. Pas de mot de passe staff dans un agent.

Si un check échoue : skill `travelba-verify`, logs Vercel runtime, **pas** un seed.

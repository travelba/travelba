---
name: travelba-auth
description: >-
  Travelba auth: staff vs client, Créer ≠ Inviter, magic link + password,
  must_set_password in app_metadata, 400-day cookies, phone wall, holder-only
  login. Use when touching /connexion, invite, otp, crm_staff, sessions,
  or portal access.
---

# Travelba — auth

Deux mondes, un Supabase Auth.

| | Staff | Client (titulaire) |
|--|-------|---------------------|
| Entrée | `/admin/login` | `/connexion` |
| Preuve | ligne `crm_staff` | ligne `crm_customers.auth_user_id` |
| Rôle JWT | `app_metadata.crm_role` = `admin` \| `agent` | `crm_role=client` |
| Après login | `/admin` | mot de passe à définir → bienvenue (une fois) → profil si pas de téléphone, sinon `/mon-compte` |

Compagnons = **fiche seulement**, pas de compte Auth. Pas d’auto-signup : `ensureCustomerForUser` **lie** un user à un customer existant par email, ne crée pas de fiche. `/inscription` sans jeton n’ouvre aucun formulaire. Une demande ne part que depuis `/inscription/i/{jeton}` (invitation agence ou parrainage) et reste en file (`/admin/inscriptions`) jusqu’au clic Valider, qui réutilise `inviteCustomer`.

## Créer ≠ Inviter

- `POST /api/admin/clients` **sans** `invite` → insert `crm_customers` uniquement (`NewCustomerForm` bouton **Créer la fiche**).
- Invitation : `InviteCustomerPanel` (bouton **Inviter**, puis **Renvoyer l’invitation**) → `POST /api/admin/clients/[id]/invite` → `inviteCustomer()`. Le MCP `inviter_client` appelle ce même flux. `canal` : `whatsapp`, `email` ou `les_deux`. Sans canal, une fiche avec e-mail part par e-mail et par WhatsApp si le téléphone est valide. Sans e-mail, le téléphone suffit : WhatsApp seul, compte Auth dont l’adresse n’est pas sur la fiche et n’est pas montrée. Le lien `/e/c/CODE` ou `/acces/JETON` ouvre la session. `renvoyer_acces_whatsapp` et `annoncer_option_hotel` suivent dès que le compte existe. Rien ne part sans cet appel. Un accès déjà invité ou prêt n’est pas renvoyé.
- Copier le lien toujours disponible après génération (Resend down / local).

`generateLink({ type: "invite" })` ; si déjà inscrit → `type: "recovery"`. URL courte `/e/CODE` (jeton en `crm_entry_links`), puis mot de passe.

Copy « 30 jours » = `expires_at` du lien court (le jeton Supabase, plus court, est régénéré jusque-là, cinq ouvertures au plus). Ne pas stocker le lien en base.

WhatsApp Le Concierge : même lien, en plus de l’e-mail. Modèle Utility `TWILIO_CONTENT_CONNEXION` (`connexion_espace`) : {{1}} prénom, bouton « Ouvrir mon espace » = `https://travelba.fr/e/{{2}}`. {{2}} vaut `c/` + le code, donc l’adresse prévisualisée est `https://travelba.fr/e/c/CODE` (autre carte que `/e/CODE`). Le GET sans query : le robot reçoit l’aperçu riche (titre, description, favicon, photo seulement si le lien est « Votre séjour »). Un humain reçoit une porte immédiate, sans lecture du dossier ni photo, avec le même script. Le script remplace l’adresse par la même avec `?ouvrir=1` : le navigateur intégré de WhatsApp bloque l’envoi automatique d’un formulaire, pas cette navigation. Un appui (`Sec-Fetch-User`) ouvre aussi au GET. Le robot `WhatsApp/…` ne l’exécute pas et n’est jamais redirigé, donc il ne consomme pas le jeton. Ce GET, comme le POST du bouton, vérifie le jeton, pose la session et ouvre `next`. Le lien court expire (`crm_entry_links.expires_at` : 30 j s’il part par WhatsApp, 24 h pour un lien magique par e-mail, 30 j invitation / réinitialisation) et peut être révoqué (`revoked_at`) : au-delà, la page dit « Ce lien ne s’ouvre plus », avec le bouton « Recevoir un nouveau lien » (e-mail, le même envoi que `/connexion`) et « Se connecter ». Un robot d’aperçu ne poste pas ce bouton. Un navigateur qui a déjà une session passe sans consommer le jeton (sauf lien révoqué). Sinon, dans le délai du lien, le jeton Supabase consommé (aperçu, scanner d’e-mail) est régénéré pour l’e-mail enregistré, cinq ouvertures au plus (`open_count`, `MAX_ENTRY_OPENS`, décision pure `entryReopenDecision`) ; la première pose `used_at`, chacune est journalisée (`crm_customer_logins`, `entry`). `channel` (`email` | `whatsapp`) dit par où le lien est parti : ouvrir un lien WhatsApp pose `whatsapp_opt_in_at` si vide (preuve que le client a reçu le message) — l’opt-in ne vient jamais d’une requête anonyme. La photo de l’aperçu est `/api/covers/sejour/REF?e=CODE` (le code du lien lui-même, vérifié vivant et « Votre séjour ») : jamais le code de partage `/v/`, qu’un GET anonyme ne crée pas. Un lien transféré ou copié ne reste donc pas un mot de passe à vie. Un lien valable ne renvoie jamais vers `/connexion`. Sans ce SID, l’e-mail part quand même. Ne pas réutiliser `TWILIO_WHATSAPP_CONTENT_SID`. Création : `npx tsx scripts/arm-whatsapp-connexion.ts` — le SID reste hors git. Meta doit approuver avant le premier envoi. Les messages de séjour, pièces et formalité sont une autre série (`scripts/arm-whatsapp-concierge.ts`) : sans leur SID, rien n’est envoyé. L’image suit le sujet (hôtel, billet, visa, passeport). Seul `sejour_publie` porte la photo du lieu. Le modèle `*_photo` part s’il est approuvé ; sinon le texte déjà approuvé part.

Après succès mot de passe (`/api/client/password`) : `app_metadata.must_set_password=false` + `refreshSession`. Un collègue (`crm_staff`) va sur **`/admin`**, sans bienvenue. Pour un client, si `client_onboarding_done` n’est pas déjà vrai, poser `client_onboarding_pending` (app_metadata seulement) et ouvrir **`/mon-compte/bienvenue`**. Passer ou terminer (`POST /api/client/onboarding`) pose `client_onboarding_done` et retire le pending. Ensuite : **`/mon-compte/profil`** seulement si `crm_customers.phone` est vide, sinon **`/mon-compte`**. Une seule fois, y compris après un mot de passe oublié. Le mur téléphone reste le filet si l’accueil est ouvert sans numéro. La bienvenue ne montre pas les brouillons ni les cartes. Le WhatsApp d’accès part dans le même geste, sans bloquer l’enregistrement. S’il existe déjà un `connexion` envoyé depuis moins de 24 h, ce geste ne renvoie pas le même texte. Le bouton de renvoi sur la fiche, lui, envoie quand même.

Le bouton « Renvoyer ses accès par WhatsApp » est un autre geste : confirmation, puis le modèle `espace_client_lien` (`TWILIO_CONTENT_ACCES_CLIENT`). Un seul bouton, « Ouvrir mon espace », porte le jeton CRM de 30 jours. L’empreinte seule est dans `crm_access_resend_tokens`. Cinq ouvertures au plus dans les 30 jours (`open_count`, migration à appliquer ; sans la colonne le lien reste réutilisable sans plafond). `used_at` est la première ouverture, pas une fermeture. Une session du même compte passe avant ce refus. Un jeton révoqué reste refusé. Un nouvel envoi laisse les jetons encore valables. La page morte propose « Recevoir un nouveau lien ». `/acces/JETON` vérifie l’empreinte, puis `generateLink` et `verifyOtp` ouvrent la session, ou la page du mot de passe si `must_set_password`. Le jeton et le lien ne sont ni journalisés ni stockés. L’outil `renvoyer_acces_whatsapp` exige `confirmer: true`. L’annonce Hôtels (`option_hotel_activee`, `TWILIO_CONTENT_OPTION_HOTEL`) est le bouton « Annoncer par WhatsApp » : même jeton, `next_path` `/mon-compte/hotels`, seulement si l’accès est déjà activé. `annoncer_option_hotel` exige `confirmer: true` et un administrateur.

Client seulement (pas le collègue) : ce même geste envoie WhatsApp Le Concierge, lien magique vers l’espace (`magiclink`, pas `recovery`), sauf doublon des dernières 24 h. Le lien ne contient pas le mot de passe et n’ouvre pas la création de mot de passe. L’invitation, elle, continue d’ouvrir la création et d’envoyer le premier message.

## Flag mot de passe

`must_set_password` **uniquement** dans `app_metadata` (jamais `user_metadata`, éditable par le user). Helper `mustSetPassword()` dans `lib/crm/session.ts`.

`proxy.ts` : user client avec le flag → `/connexion/mot-de-passe`. Staff sur `/connexion` → `/admin`.

## Login client

`/connexion` : mot de passe **et** lien magique (`POST /api/auth/otp` → `generateLink` magiclink + Resend). Mot de passe oublié = `resetPasswordForEmail` → callback → définir mot de passe.

OTP : si l’e-mail n’est pas un client déjà invité (`crm_customers.auth_user_id`), répondre `{ ok: true }` sans `generateLink` (pas d’énumération, pas de création Auth).

Mot de passe oublié : `POST /api/auth/reset` (même garde titulaire, `generateLink` recovery + `must_set_password`, Resend). Pas `resetPasswordForEmail` client (PKCE sans `type=recovery`).

Le formulaire mot de passe n’accepte que le mot de passe du client (`signInWithPassword` côté navigateur). **Aucun code maître** : `ADMIN_CLIENT_CODE` et `/api/auth/login` ont été supprimés (B-06) — ne pas les recréer.

Chaque connexion reste dans `crm_customer_logins`. Ce que le titulaire fait ensuite est dans `crm_customer_activity` (fiche › Activité) : page ouverte, fiche, pièce, voyageur, règlement, carte, formalité, service, partage, calendrier, téléchargement d’un document ou d’une pièce, déconnexion. Le libellé est en français et ne contient ni mot de passe, ni numéro de pièce, ni PAN, ni nom de fichier. Quand le geste concerne un séjour, il porte son nom (titre choisi, sinon destination) et sa référence. La même page revue, ou le même fichier retéléchargé, dans les 90 secondes ne s’écrit qu’une fois. Une ouverture par l’agence (`tb_desk`) n’écrit pas dans ce journal. Le tableau de bord agence reprend les connexions des sept derniers jours (heure de Paris), hors ouverture desk et hors compte staff ou partenaire.

## Ouvrir l’espace d’un client (agence)

Fiche client et menu **…** du dossier › « Ouvrir l’espace client » (`components/admin/OpenClientSpace.tsx`) → `POST /api/admin/clients/[id]/ouvrir` (`requireStaff`, 30 par heure et par agent via `crm_rate_limit_hit`). `lib/crm/desk-open.ts` :
- jamais pour un compte de l’agence (`crm_staff` ou rôle Auth staff), ni à la création ni à l’ouverture ;
- fiche sans compte : compte Auth confirmé, sans mot de passe ni message (`linkCustomerAuth`) ; un e-mail déjà pris par un agent ne se rattache jamais ;
- lien court `channel = 'desk'`, `created_by_staff_id`, **10 minutes, une ouverture, jamais régénéré** (`DESK_LINK_TTL_MS`, `deskOpenDecision`). Pas de repli sans colonnes : un lien desk sans date deviendrait un lien de 30 jours.

À l’ouverture (`openDeskEntry` dans `entry-open.ts`) : une autre session déjà ouverte dans ce navigateur (souvent l’agent) n’est **jamais écrasée** — page « Une session est déjà ouverte ici », lien intact pour une fenêtre privée ou le téléphone du client. Sinon session client, cookie `tb_desk` 4 h (saute mot de passe à définir et mur téléphone, clé HMAC dérivée de la clé de service), ligne `crm_customer_logins` `desk` avec `staff_id`, jamais fusionnée par l’anti-doublon de 90 s. Bandeau « Espace ouvert par l’agence » + « Fermer l’espace » dans `AccountChrome` : la session Supabase dure 400 jours, la fermer sur un poste partagé.

## Sessions

- Agence : `AUTH_COOKIE_OPTIONS` inchangé (`maxAge` 400 jours, `sameSite=lax`, `path=/`, lisible par le navigateur, rafraîchissement du client Supabase). Ne pas le passer en HttpOnly.
- Client (`crm_role=client`) : cookie **HttpOnly**, **Secure** en production, `sameSite=lax`, `maxAge` 400 jours. Le proxy le réécrit à chaque visite (pas au préchargement) et renouvelle le jeton, sauf dans les 15 dernières minutes du jeton. Le navigateur de l’espace client ne rafraîchit pas tout seul : Safari iOS jette un cookie sans date `Expires` en quittant l’app. Le mot de passe passe par `POST /api/auth/login` (Set-Cookie). Déconnexion agence et client : formulaire `POST /api/auth/sign-out` (`local` sur le bouton, `global` pour tous les appareils). La réponse 303 efface les cookies `sb-*-auth-token` et `tb_desk` puis ouvre `/admin/login` ou `/connexion`. Pas de `fetch` puis `location.replace` : la webview iOS repart parfois avec l’ancien cookie et le proxy renvoie dans le compte. Pas de `signOut()` navigateur, pas de `router.push`. Le pont natif a une seconde au plus. Face ID passe à off, sinon le prochain lancement rouvre la session. « Utiliser le mot de passe » garde le trousseau.
- Dashboard Auth : time-box + inactivity **désactivés** (sinon le renouvellement ne suffit pas). `auth.sessions.not_after` vide = time-box non appliqué.
- Déconnexion explicite seulement. Pas de « rester connecté » checkbox (c’est déjà le cas).

## Mur téléphone

`AccountChrome` : si `!customer.phone` et path **hors** `/mon-compte/profil*`, on n’affiche pas le carnet — CTA profil. Le titulaire peut éditer le téléphone sur Vous.

## Staff

- `requireStaff` / `requireStaffPage`. Premier user si table vide → admin.
- Ajouter un agent = Auth user + insert `crm_staff`. Ne pas recycler un client.
- `ensureStaff` d’un client déjà en `crm_customers` ne doit **pas** le promouvoir.
- Rôles : `admin`, `manager`, `agent`, `comptable`, `lecture`, `partner`. Tous les rôles de l’agence voient **tous** les dossiers, marges comprises ; aucun périmètre « ses dossiers », aucun plafond, aucune validation. Les alertes (`crm_agency_alerts`) informent seulement. Grille : `lib/crm/agency-access.ts`, garde `lib/crm/agency-gate.ts`.
- Connexion Google (`/admin/login`, bouton « Continuer avec Google travelba.fr ») : `signInWithOAuth` avec `hd=travelba.fr`, puis `/admin/auth/callback?staff=google` vérifie côté serveur l’adresse `@travelba.fr` **et** une ligne `crm_staff` active (`lib/crm/google-staff.ts`). Refus → `/admin/login?error=google-…`, compte Auth orphelin supprimé. Mot de passe et code e-mail restent. Pas de MFA. Ce chemin est hors `/auth/*`, donc hors des liens universels TBA-iOS (le filtre AASA `?staff=google` ne suffit pas : cache Apple, redirection depuis supabase.co). `/auth/callback?staff=google` reste accepté pour un retour déjà parti. L’association Apple exclut encore `/auth/callback` quand `staff=google` (avant `/auth/*`, les liens magiques client restent). Si l’application ouvre quand même le retour, le proxy comme le callback redirigent tout de suite vers `/connexion?error=application`, sans lecture, échange ni fermeture de session. Allowlist Supabase : ajouter `https://travelba.fr/admin/auth/callback` (et localhost).
- Départ d’un collègue : `/admin/equipe/[id]` → « Couper l’accès » (ban + `sessions_revoked_at` + `crm_staff_sessions.revoked_at`) et réattribution de ses dossiers en charge (`lib/crm/staff-departure.ts`). Un dossier sans responsable reste « À prendre ».
- Suppression client (`deleteCustomerById`) : ne **pas** `auth.admin.deleteUser` si le même `auth_user_id` est staff.

## Suppression du compte client

Mon compte › « Supprimer mon compte » (`POST /api/client/account/deletion`, `deleteClientAccount`). Le dialogue `ConfirmDialog` (z-[80], au-dessus de la barre) dit ce qui part tout de suite et ce que la loi garde. Confirmation : « Supprimer définitivement mon compte ».

Effacé tout de suite : utilisateur Auth (connexion impossible), jetons d’appareil, Face ID, préférences, profil (nom, e-mail, téléphone, adresse, naissance), passeports et fichiers du coffre `customers/{id}/`. La fiche reste, anonymisée (`account_deleted_at`, e-mail `supprime+<id>@compte.invalid`), pour les dossiers, factures et règlements. Un second appel ne renvoie pas l’e-mail. Un compte `crm_staff` ou un rôle d’agence est refusé, et son utilisateur Auth n’est pas retiré. L’ouverture desk non plus. Après succès : écran « Votre compte a été supprimé », puis déconnexion vers `/compte-supprime`.

L’agence peut toujours supprimer une fiche entière (`deleteCustomerById`) : dossiers, txs, fichiers, user Auth si non staff. Ce n’est pas le geste du client.

## Fichiers

`lib/crm/invite.ts`, `lib/crm/whatsapp.ts`, `lib/crm/auth.ts`, `lib/crm/session.ts`, `lib/crm/auth-callback.ts`, `lib/crm/staff-google-callback.ts`, `lib/supabase/middleware.ts`, `app/auth/callback/route.ts`, `app/admin/auth/callback/route.ts`, `app/api/auth/otp/route.ts`, `app/api/client/password/route.ts`, `proxy.ts`.

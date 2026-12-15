# Application iOS 1.6 : fonctions natives

Branche `feat/ios-native-1.6`. Brouillon de pull request, non fusionné. Pas de tag `ios-*`, pas d’envoi TestFlight. Le build 9 (1.5) est préparé à part.

## 1. Audit (état au 15 décembre 2026, avant 1.6)

| Domaine | Déjà là (1.1 à 1.5) | Où |
| --- | --- | --- |
| Push APNs | Jeton enregistré après connexion, préférences par catégorie, envoi HTTP/2 signé (JWT .p8), charge `{ aps: { alert, sound }, url }` | `lib/crm/apns*.ts`, `lib/crm/push-notices.ts`, `lib/native/push-client.ts`, `/api/client/devices` |
| Expéditeurs | Suivi de vol (horaire, annulé, retard, dérouté, envol, arrivée), cron rappels (enregistrement J-1, veille, porte, retard, solde), carte d’embarquement, règlement reçu, message du conseiller, inscription | `flight-watch-run.ts`, `travel-notices-run.ts`, `boarding-pass-send.ts`, `pay-notice.ts`, `app/api/admin/messages`, `mcp-app-messages.ts` |
| Widgets / Live Activity | Extension `fr.travelba.client.Widgets` (iOS 16.2) : « Prochain séjour », « Prochain vol », « Météo », activité en direct du vol + Dynamic Island, push-to-start (iOS 17.2), groupe `group.fr.travelba.client` | `mobile/ios/App/Widgets`, `WidgetBridge.swift`, `/api/client/widgets`, `/api/client/live-activity` |
| Face ID | Jeton `tu_` dans le trousseau (biométrie), écran de verrouillage | `PortalPlugin.swift`, `lib/native/boot.ts`, `device-lock.ts` |
| Hors ligne | Pièces des séjours chiffrées (AES-GCM, clé au trousseau) | `lib/native/offline-docs.ts`, `/api/client/offline-pack` |
| Calendrier | EventKit, écriture seule (iOS 17) | `CalendarBridge.swift`, `lib/native/calendar.ts` |
| Partage | `navigator.share` remplacé par la feuille iOS (fichiers compris) | `lib/native/boot.ts` (`installShare`) |
| Passeport | Photo (Capacitor Camera) puis lecture serveur (MRZ + IA) | `components/crm/IdentityScan.tsx`, `lib/crm/mrz-parse.ts` |
| Données par séjour | `crm_booking_items` : `kind` (flight, hotel, transfer, chauffeur, rail…), `start_at`/`end_at`, `details` (vol, porte, terminal, `flight_watch` AeroAPI, adresse hôtel), `supplier`, `title` ; non lus : `crm_app_threads.customer_unread` ; photo : `bookingCoverUrl` (catalogue public `/api/covers/…`) | |

Les groupes 2, 3 et une partie du 5 (calendrier, partage) étaient donc déjà livrés. La 1.6 complète le reste.

## 2. Choix techniques

- **Pas de nouveau plugin npm.** Tout passe par le plugin maison `Portal` (Swift) : pas de changement de `Package.swift`, de lockfile ni de dépendance web. Haptique, pastille, scanner, raccourcis : quelques lignes UIKit.
- **Détection.** `Portal.capabilities()` renvoie la version et la liste des fonctions du binaire. Le site ne les appelle que si elles existent : un binaire 1.5 (méthode absente) ne voit aucune différence, Safari non plus (`isIosNativeApp()` faux).
- **Rappels locaux** : calculés côté serveur (fonction pure `buildTripReminders`, testée), livrés dans le résumé widgets (`reminders`), programmés par l’app (`UNCalendarNotificationTrigger`, préfixe `tba.reminder.`, 16 au plus, 30 jours). Chaque synchronisation remplace les anciens ; la déconnexion les efface.
- **Une seule extension nouvelle** : `NotificationService` (`fr.travelba.client.NotificationService`, iOS 15). Pas d’App Group, pas d’entitlement, donc pas de capacité à cocher. Elle télécharge l’image (hôtes : travelba.fr, images.unsplash.com), la réécrit en JPEG (le catalogue sert du WebP) et l’attache.

## 3. Ce qui est fait, par groupe

### 1. Notifications — fait (sauf l’entitlement time-sensitive)

- Charge APNs (`lib/crm/push-payload.ts`) : `mutable-content`, `image`, `category`, `badge`, `interruption-level`, `relevance-score`, `thread-id` (un fil par séjour), `ticketUrl`.
- Image : photo catalogue du séjour, déduite de `bookingId` (jamais une pièce importée ni un lien signé).
- Catégories (déclarées dans `AppDelegate` / `NativeNotifications.swift`) :
  - `TBA_TRIP` : « Voir mon billet », « Mon voyage »
  - `TBA_MESSAGE` : « Répondre au conseiller »
  - `TBA_PAYMENT` : « Voir le règlement »
  Les boutons ouvrent l’app au bon écran (`lib/crm/push-actions.ts`, même table dans `shell.js` pour le démarrage à froid).
- Urgent (`time-sensitive`) : vol annulé, horaire, retard, dérouté ; porte et retard du cron.
- Pastille = messages non lus du conseiller. Le serveur la met dans la charge, l’app la recalcule à l’ouverture et à chaque écran (`/api/client/messages?compte=1` → `Portal.setBadge`), et la remet à zéro à la déconnexion. Elle n’est envoyée qu’aux appareils 1.6+ (colonne `app_version`, migration ci-dessous) : un binaire 1.5 ne saurait pas l’effacer.
- Rappels locaux : vol (3 h avant : « Départ dans 3 heures »), train (1 h 30), chauffeur / transfert (1 h), hôtel (2 h avant l’heure d’arrivée posée). Rien sans heure réelle, rien d’annulé, rien de caché. L’enregistrement en ligne et la veille restent envoyés par le serveur : pas de doublon.

### 2. Live Activity / Dynamic Island / widget — déjà livré (1.2)

Activité du vol (compte à rebours, porte, terminal, statut, retard), widget « Prochain séjour ». Pas de changement en 1.6, sinon le champ `reminders` du résumé. Le widget s’appelle « Prochain séjour » (et non « Prochain voyage ») : à renommer si Benjamin préfère.

### 3. Face ID + hors ligne — déjà livré (1.3)

Rien à refaire.

### 4. Effets — fait

- Haptique : pression légère sur boutons et onglets, succès à la confirmation (`lib/native/effects.ts`).
- Transitions : le contenu glisse (240 ms) à chaque changement d’écran ; respecte « Réduire les animations ».
- Glisser depuis le bord pour revenir (`allowsBackForwardNavigationGestures`).
- Tirer pour actualiser (`UIRefreshControl`, or TBA).
- Confettis or / ivoire / marine à la confirmation (`[data-stay-confirmed]`), une fois par écran.
- Écran de lancement animé dans l’écran local (`mobile/www`) : monogramme, filet or, « Travel Business Agency ». Le storyboard reste statique (iOS ne l’anime pas).

### 5. Calendrier, Plans, raccourcis, partage — fait

- Calendrier : déjà là (1.4).
- Plans : « Itinéraire dans Plans » dans la fiche hôtel (app seulement) ; `maps.apple.com` est confié à iOS, qui ouvre Plans.
- Raccourcis (appui long sur l’icône) : « Mon prochain voyage » (séjour du widget), « Contacter mon conseiller » (Messages). À froid, le chemin attend `Portal.consumeLaunchPath`.
- Partage : déjà là (feuille iOS, `TripSharePanel`).

### 6. Scan du passeport — fait (scanner), MRZ inchangée

`captureDocumentPhoto()` ouvre le scanner VisionKit (`VNDocumentCameraViewController`) : cadrage et redressement automatiques. La première page part en JPEG à la lecture existante (MRZ + IA). Sans scanner (simulateur, binaire 1.5) : la photo classique.
Non fait : lecture MRZ sur l’appareil (Vision OCR). La lecture serveur reste la référence ; l’OCR local n’apporterait qu’une seconde de gain.

## 4. Cibles, entitlements, profils

| Cible | Identifiant | iOS | Entitlements | Profil |
| --- | --- | --- | --- | --- |
| App | `fr.travelba.client` | 15.0 | push, associated domains, App Group (inchangé) | existant |
| Widgets | `fr.travelba.client.Widgets` | 16.2 | App Group (inchangé) | existant |
| NotificationService | `fr.travelba.client.NotificationService` | 15.0 | aucun | créé par `fetch-signing-files --create` au premier build |

Version marketing : 1.6 (les trois cibles). Le numéro de build reste `github.run_number`.

Time Sensitive : la charge envoie `interruption-level: time-sensitive`, mais l’entitlement `com.apple.developer.usernotifications.time-sensitive` n’est **pas** ajouté. Sans lui, iOS livre la notification en niveau normal : rien ne casse. Pour l’activer : cocher **Time Sensitive Notifications** sur l’identifiant `fr.travelba.client` dans le portail, puis ajouter la clé à `App.entitlements` (sinon la signature échoue).

## 5. Serveur et base

- Code : `push-payload.ts`, `push-actions.ts`, `push-notices.ts` (image, catégorie, pastille, urgence), `widget-snapshot.ts` (rappels), `/api/client/devices` (`appVersion`).
- Migration additive, **non appliquée** : `supabase/migrations/20261215213000_ios_device_app_version.sql` (`crm_espace_devices.app_version`). Sans elle : pas de pastille, tout le reste fonctionne.
- Aucune variable d’environnement nouvelle. Live Activity : jetons déjà gérés (`crm_live_activities`).

## 6. Vérifications

- Web : `npm run typecheck`, `eslint` (fichiers touchés, zéro avertissement), `npm run test` (3 909 tests), `check-migrations`.
- iOS : workflow `.github/workflows/ios-build-check.yml` (simulateur, `CODE_SIGNING_ALLOWED=NO`, aucun secret) sur la pull request ; il vérifie que `Widgets.appex` et `NotificationService.appex` sont embarqués.
- À faire sur un iPhone (TestFlight) : image dans une notification (charge avec `image`), boutons, pastille, rappel local, raccourcis, scanner, tirer pour actualiser.

## 7. Ce que seul Benjamin peut faire

1. Accepter la fusion de la pull request (le site part en production ; sans danger pour 1.5).
2. Jouer la migration `20261215213000_ios_device_app_version.sql` dans le SQL Editor (pour la pastille).
3. Optionnel : cocher **Time Sensitive Notifications** sur `fr.travelba.client` (portail développeur), puis on ajoute l’entitlement.
4. Feu vert pour le build TestFlight 1.6 (tag `ios-N`) une fois la 1.5 validée par Apple, puis tester sur iPhone.
5. Textes App Store Connect de la 1.6 (« Nouveautés »), à valider.

## 8. Risques App Review

- **4.2 (fonctionnalité minimale)** : la 1.6 renforce le dossier (widgets, activité en direct, notifications riches, scanner, raccourcis, rappels hors ligne). À mettre en avant dans la note de revue.
- **4.5.4 (push)** : aucune publicité ni marketing dans les notifications ; seulement le séjour, les messages et les règlements, catégories désactivables dans Mon compte.
- **Time Sensitive** : réservé aux changements de vol ; ne pas l’élargir (Apple peut refuser un usage promotionnel).
- **5.1.1 (permissions)** : textes `Info.plist` en français, précis. Appareil photo : « TBA utilise l’appareil photo pour scanner ou photographier un passeport ou une pièce de voyage, puis l’ajouter à votre espace. » Aucune nouvelle permission (les rappels utilisent l’autorisation de notification déjà demandée).
- **Apple Pay / Wallet** : non réintroduits. Pas de PassKit.
- **Inscription** : aucune inscription ouverte ajoutée.
- **Confidentialité** : le résumé widgets et les rappels ne contiennent ni prix ni pièce ; l’extension de notification ne télécharge que des photos catalogue publiques. `PrivacyInfo.xcprivacy` ajouté à l’extension (aucune API sensible).

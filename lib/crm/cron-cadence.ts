/**
 * Cadence des crons Vercel. L’heure est UTC.
 * Les minutes sont décalées : plus rien ne part ensemble à :00, :15, :30 et :45.
 * Le détail de chaque choix est `reason`. Le test compare `schedule` à vercel.json.
 */

export type CronCadence = {
  path: string;
  schedule: string;
  reason: string;
};

export const CRON_CADENCE: CronCadence[] = [
  {
    path: "/api/cron/revolut-sync",
    schedule: "2,17,32,47 * * * *",
    reason:
      "Les virements restent visibles dans le quart d’heure. Le webhook est la voie rapide, le cron rattrape. Décalé à la minute 2 pour ne pas partir avec les autres lectures.",
  },
  {
    path: "/api/cron/stripe-sync",
    schedule: "7,22,37,52 * * * *",
    reason:
      "Même quart d’heure pour les encaissements, décalé à la minute 7. Le webhook payment_intent.succeeded crédite déjà ; le cron rattrape un prélèvement dont le webhook a manqué.",
  },
  {
    path: "/api/cron/sepa-tranches",
    schedule: "27 5,16 * * *",
    reason:
      "Les tranches de prélèvement déjà planifiées partent deux fois par jour, à 5 h 27 et 16 h 27 UTC. Une tranche due le matin est rattrapée le soir. La minute 27 ne croise aucun autre cron.",
  },
  {
    path: "/api/cron/pliant-sync",
    schedule: "12,42 * * * *",
    reason:
      "Une dépense carte n’est pas un encaissement client. Toutes les 30 minutes suffit avant le pointage, et le jeton Auth0 n’est pas redemandé.",
  },
  {
    path: "/api/cron/gmail-ingest",
    schedule: "1,6,11,16,21,26,31,36,41,46,51,56 * * * *",
    reason:
      "Les billets et les annulations restent lus toutes les 5 minutes. Le même passage reprend un lot de mails déjà en file. Décalé d’une minute pour éviter la minute pile, où plusieurs crons se rejoignaient.",
  },
  {
    path: "/api/cron/gmail-watch-renew",
    schedule: "17 5 * * *",
    reason: "Le watch Gmail dure plusieurs jours. Un renouvellement par jour à 5 h 17 UTC, à l’écart des autres tâches du matin.",
  },
  {
    path: "/api/cron/visa-desk",
    schedule: "23 6,8,10 * * *",
    reason:
      "Trois passages le matin (6 h 23, 8 h 23 et 10 h 23 UTC) pour relancer une formalité du jour, au lieu de trois heures pile d’affilée.",
  },
  {
    path: "/api/cron/eta-il-fill",
    schedule: "38,53 * * * *",
    reason:
      "Un remplissage ETA-IL figé depuis dix minutes passe en bloqué, et une ligne encore à lancer est reprise. Deux fois par heure, minutes 38 et 53, à l’écart des autres lectures.",
  },
  {
    path: "/api/cron/little-emperors-sync",
    schedule: "14,44 * * * *",
    reason:
      "Le séjour Little Emperors reste relu toutes les 30 minutes. Décalé à :14 et :44 pour ne plus tomber en même temps que les autres.",
  },
  {
    path: "/api/cron/concierge",
    schedule: "4,19,34,49 * * * *",
    reason: "La file WhatsApp (séjour, pièces, rappels) part encore tous les quarts d’heure. Décalée à la minute 4 : on ne ralentit pas l’envoi.",
  },
  {
    path: "/api/cron/whatsapp-handoff",
    schedule: "*/2 * * * *",
    reason:
      "Un fil tenu par l’agence revient au Concierge après 5 minutes sans activité. Un passage toutes les 2 minutes le rend en moins de 7 minutes. Les messages WhatsApp arrivent par le webhook, pas par ce cron.",
  },
  {
    path: "/api/cron/hotel-arrival",
    schedule: "11,41 * * * *",
    reason:
      "L’arrivée à l’hôtel et le ménage des cartes peuvent attendre 30 minutes. Les fils d’hôtel sont déjà relus par l’ingestion Gmail, toutes les 5 minutes.",
  },
  {
    path: "/api/cron/hotel-refund",
    schedule: "20,50 * * * *",
    reason:
      "Une annulation d’hôtel déjà payé est relue toutes les 30 minutes. La demande et les relances (J+3 ouvrés, puis chaque semaine) partent seulement si l’interrupteur est ouvert. Décalé à :20 et :50.",
  },
  {
    path: "/api/cron/hotel-charge",
    schedule: "9,24,39,54 * * * *",
    reason:
      "Un seul lien hôtel par passage, avec Chromium. Toutes les 15 minutes, à la minute 9, à l’écart des autres lectures.",
  },
  {
    path: "/api/cron/flight-status",
    schedule: "5,15,25,35,45,55 * * * *",
    reason:
      "Le cron passe toutes les 10 minutes pour les départs proches. pollDue laisse les vols lointains à 12 h puis 4 h, et coupe la relecture rapprochée après le décollage. Décalé à la minute 5 pour ne pas tomber avec les autres.",
  },
  {
    path: "/api/cron/train-billets",
    schedule: "13,28,43,58 * * * *",
    reason:
      "Le PDF acheté part le matin du départ, à 8h locale, ou deux heures avant si le train est plus tôt. Toutes les 15 minutes, une fenêtre de 50 minutes ne rate pas le créneau.",
  },
  {
    path: "/api/cron/rail-tickets",
    schedule: "9,19,29,39,49,59 * * * *",
    reason:
      "Le billet de train part dans les 24 h avant l’heure civile du départ. Les reçus de billet d’avion ne partent pas : après le check-in, ce sont les cartes d’embarquement. Toutes les 10 minutes, un passage raté est rattrapé avant le départ. Décalé à la minute 9 pour ne pas partir avec le statut des vols.",
  },
  {
    path: "/api/cron/travel-notices",
    schedule: "8 * * * *",
    reason:
      "Rappels d’enregistrement, de porte, de départ et de solde. Une fois par heure suffit : la clé empêche un second envoi, et les heures calmes de Paris sont décidées dans le plan, pas dans la cadence.",
  },
  {
    path: "/api/cron/esta",
    schedule: "18 * * * *",
    reason: "Le statut ESTA ne bouge pas au quart d’heure. Une fois par heure, à la minute 18, suffit pour préparer le message.",
  },
  {
    path: "/api/cron/uk-eta",
    schedule: "33 * * * *",
    reason: "Même cadence que l’ESTA, à la minute 33, pour ne pas lire les dossiers en même temps.",
  },
  {
    path: "/api/cron/restaurants",
    schedule: "3,18,33,48 * * * *",
    reason:
      "L’envoi de 16 h et la clôture de 18 h suivent le fuseau de chaque séjour, donc le cron tourne toute la journée. Tous les quarts d’heure, décalé de 3 minutes, pour ne pas rater la fenêtre de plus d’un quart d’heure.",
  },
  {
    path: "/api/cron/ratehawk-content",
    schedule: "10 * * * *",
    reason:
      "Le catalogue Ratehawk reprend le curseur chaque heure, à la minute 10, jusqu’à 500 fiches, par lots de 25 avec une pause. Une fiche inchangée n’est pas réécrite. Après un timeout, le passage suivant ne part pas. Le même passage ne relit les coordonnées que s’il lui reste du temps.",
  },
  {
    path: "/api/cron/le-hotel-coords",
    schedule: "46 * * * *",
    reason:
      "55 fiches Little Emperors sans point, une fois par heure à la minute 46, une seconde entre chaque lecture. Un 429 arrête le passage. Plus aucun hôtel sans point : le passage ne fait rien.",
  },
  {
    path: "/api/cron/lot2-concierge",
    schedule: "6,21,36,51 * * * *",
    reason:
      "Carnet prêt à 10 h locales, arrivée consolidée la veille à 18 h, et reprise de la file WhatsApp hors fenêtre. Toutes les 15 minutes.",
  },
  {
    path: "/api/cron/hotel-fiche-photos",
    schedule: "20 6 * * *",
    reason:
      "Une fois par jour, à 6 h 20 UTC. Lecture seule des fiches hôtel vérifiées qui n’ont aucune photo dans le bucket. Rien n’est écrit et aucun message n’est envoyé.",
  },
  {
    path: "/api/cron/club-new-year",
    schedule: "30 23 31 12 *",
    reason:
      "Une fois par an : 31 décembre 23 h 30 UTC, soit le 1er janvier à 0 h 30, heure de Paris. Tant que la prolongation n’est pas ouverte, le passage ne fait que lister.",
  },
];

/**
 * Mots français et anglais de 5 à 8 lettres.
 * Un PNR Amadeus n’en est pas un : la liste sert après le repli des accents.
 * « sécurisé », « Sécurisé » et « SECURISE » deviennent « securise ».
 */

const ORDINARY_WORDS = new Set(
  `
  about above accept accepter accueil acheter across activite
  address after again against agence agency aimer ainsi
  aller almost alors already always amount ancien ancienne
  annex annexe annule annulee annuler another answer anyone
  anything appel appeler apres argent arrival arrive arrivee
  arriver attached attendre aucune aussi autour autre autres
  avant avion avoir avril azerty banque based basse
  because become before being believe belle below between
  billet billets bonjour bonne bonsoir booked booking bought
  bureau business cancel canceled carte cartes certain cette
  chacun chacune chambre chambres change changed changer chaque
  chaud check checkin checkout cheers cheque child children
  choisir chose choses cijoint cijointe claim clair classe
  click client clients cliquer cliquez close closed codes
  coming commande commun company compte compter confirm confirme
  contact continue could country couter create credit creer
  croire current customer dates decembre demain demande demander
  depart depuis dernier derniere devenir devis devoir dimanche
  direct document donne donner dossier double droit dubai
  durant during ecrire email emettre emission encore endroit
  enfant enfants enfin enough ensuite entendre entier entree
  entrer envoye envoyee envoyer equipe erreur espace euros
  evening every everyone example exemple facile facture famille
  fausse femme femmes fermee fevrier fichier finir first
  flight flights folder follow forme forms forward found
  france friend friends froid futur future garder gauche
  general grace grand grande gratuit great group groupe
  guest guests guide happy haute having hello heure
  heures histoire history homme hommes hotel hotels house
  however humain human image impact impacted imprimer include
  inside invoice issue jamais janvier jeudi jeune joindre
  jointe jointes journal juillet kindly laisser langue large
  learn leave lettre lettres level ligne lignes local
  location london longer lundi madame madrid maison major
  mardi matin mauvais member membre memes merci mercredi
  message mettre mieux might milan milieu million minute
  minutes mobile moins moment monde monsieur montant month
  months morning mourir moyen moyenne national never night
  nights normal nothing notre nouveau nouvelle novembre nuits
  number numero objet octobre offer office other ouvert
  ouvrir pages paiement parfois paris parler partie passager
  payer payment pending penser people person personne petit
  petite petites piece pieces place places please point
  porte porter possible pourquoi pouvoir premier premiere prendre
  present prete price prime private prive problem probleme
  process product program public quand quelle quelles quelque
  quelques quels question queue quick qwerty raison rapide
  ready really reason receipt recevoir recue refuser regards
  reply repondre reponse report reserve reserved reservee reserver
  rester result retour return revenir right rooms samedi
  schedule secure secured securise securite security sejour sejours
  semaine semble sembler sense service servir should signer
  simple since sinon small social soirs solde sombre
  someone sortir souvent special start state still story
  street strong study subject suite suivant suivre support
  system table taken taking temps tenir thank thanks
  their there these thing think those though through
  ticket tickets times title today tokyo tomorrow total
  totale toujours train travail travaux travel travels under
  unique until update updated urgent urgente using valider
  value vendre vendredi venir verified version vieux ville
  villes virement voiture votre voyage voyages voyageur vraie
  waiting wanted water welcome where which while whole
  whose within without woman women world would write
  written young
  `
    .split(/\s+/)
    .filter((word) => word.length >= 5 && word.length <= 8)
);

/** Mot courant, accents et casse ignorés. Un code avec un chiffre n’est pas un mot. */
export function isOrdinaryWord(value: string | null | undefined) {
  const code = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return code.length >= 5 && code.length <= 8 && ORDINARY_WORDS.has(code);
}

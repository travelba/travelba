import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseBookingState, type BookingStateFilter } from "@/lib/crm/admin-list";
import {
  readChercherClients,
  readChercherDossiers,
  readComptabiliteVoyage,
  readEmailsEnAttente,
  readFicheClient,
  readFicheDossier,
  readFormalites,
  readGrandLivre,
  readLittleEmperorsEnAttente,
  readPliantDebits,
  readRevolutDebits,
  readRevolutEnAttente,
  readStripeEnAttente,
  readServicesAConfirmer,
  readTableauDeBord,
} from "@/lib/crm/mcp-read";
import {
  confirmService,
  createClient,
  creditManualTransfer,
  creditRevolutTransfer,
  creditStripePayment,
  matchRevolutExpense,
  McpWriteError,
  publishCarnet,
  readHotelsACompleter,
  reconcilePliantDebit,
  settleEmail,
  updateBooking,
  updateBookingExpense,
  updateClient,
} from "@/lib/crm/mcp-write";
import { chambresHotelUnifiee, deciderRapprochementHotel, rechercheHotelsUnifiee } from "@/lib/crm/hotel-providers/desk-mcp";
import { notifyBoardingPass } from "@/lib/crm/mcp-boarding-pass";
import { envoyerBilletWhatsapp } from "@/lib/crm/mcp-ticket-whatsapp";
import { addTravelPiece, notifyTravelPiece, requalifyPiece } from "@/lib/crm/mcp-piece";
import {
  addAccueilVip,
  addHotel,
  addVol,
  addVoyageur,
  createDossier,
  mergeCompagnon,
  removeCarte,
  retablirCarte,
  removeVoyageur,
  retirerPassagerVol,
  setCarteVisibilite,
  prepareCarnetMessage,
  updateHotel,
  updateVol,
  validerLecture,
} from "@/lib/crm/mcp-trip";
import { attribuerDossier } from "@/lib/crm/mcp-assign";
import { corrigerFicheHotel, lireFicheHotel, poserPhotoHotel } from "@/lib/crm/hotel-enrich";
import { enrichirHotel } from "@/lib/crm/hotel-web-run";
import { ajouterAccompagnant } from "@/lib/crm/companion-write";
import { ficheVersAccompagnant } from "@/lib/crm/fiche-vers-accompagnant";
import { lirePiecesClient } from "@/lib/crm/pieces-client";
import { inviteClientAccess, setCompanyRole, updateCompanionIdentity, updateHolderProfile } from "@/lib/crm/mcp-account";
import { creerSocietePartagee, gererSocietePartagee } from "@/lib/crm/shared-company-mcp";
import { updateVoyageur } from "@/lib/crm/traveler-update";
import { setSpouseTravelWhatsapp } from "@/lib/crm/travel-whatsapp-toggle";
import { listLeAnomalies, resolveLeAnomaly } from "@/lib/crm/le-anomalies";
import { readReservationLittleEmperors } from "@/lib/crm/mcp-le";
import { importLittleEmperorsFromMcp } from "@/lib/crm/le-import";
import { moveReservationFromMcp, moveStepFromMcp } from "@/lib/crm/le-reattach";
import { McpReadError, readPasseportVoyageur, readScanPasseport } from "@/lib/crm/mcp-passport";
import { enregistrementEnLigne } from "@/lib/crm/mcp-checkin";
import { blockPliantCard, createPliantCard, readPliantCard } from "@/lib/crm/mcp-pliant-card";
import { envoyerReleve } from "@/lib/crm/mcp-statement";
import { renvoyerAccesWhatsapp } from "@/lib/crm/mcp-access-resend";
import { annoncerOptionHotel } from "@/lib/crm/mcp-hotel-option";
import { readLireEmail } from "@/lib/crm/mcp-email";
import {
  choixRestaurant,
  createRestaurantTool,
  listRestaurantsTool,
  sejoursRestaurants,
  tablesRestaurant,
  updateRestaurantTool,
} from "@/lib/crm/mcp-restaurants";
import { createRestaurantWhatsappTemplates, getRestaurantWhatsappTemplatesStatus } from "@/lib/crm/mcp-restaurant-templates";
import {
  deposerModelesAutorisationWhatsapp,
  deposerModelesMessageLibreWhatsapp,
  deposerModelesWhatsapp,
  statutModelesAutorisationWhatsapp,
  statutModelesMessageLibreWhatsapp,
  statutModelesWhatsapp,
} from "@/lib/crm/mcp-agency-templates";
import { envoyerMessageLibre } from "@/lib/crm/mcp-free-message";
import { redactMcp } from "@/lib/crm/mcp-redact";
import { releaseMatchedCredit } from "@/lib/crm/unmatch-credit";
import { preparerFactureMb3m, statutFactureMb3m } from "@/lib/crm/mcp-mb3m-invoice";
import { factureGroupee, factureSociete } from "@/lib/crm/grouped-invoice-run";
import { envoyerFacture } from "@/lib/crm/mcp-invoice";
import {
  comptabiliteSortie,
  creerFicheMb3m,
  refuserEncaissement,
  reprendreFactureMb3m,
} from "@/lib/crm/mcp-finance-ops";
import {
  ajouterMembre,
  changerRoleMembre,
  creerCleApi,
  desactiverMembre,
  listerClesApi,
  listerMembres,
  reactiverMembre,
  revoquerCleApi,
} from "@/lib/crm/mcp-agency";
import {
  ajouterCarte,
  archiverDossier,
  supprimerDossier,
  cacherCarnet,
  deposerPieceDossier,
  ajouterSociete,
  dupliquerDossier,
  enregistrerSocietes,
  lireJournal,
  modifierSociete,
  modifierCarte,
  reglerAccesHotels,
  reordonnerCartes,
  restaurerDossier,
  supprimerClient,
} from "@/lib/crm/mcp-desk";
import {
  changerVisibilitePiece,
  deplacerPieceDossier,
  lirePieceDossier,
  listerPiecesDossier,
  rattacherPieceCarte,
  retirerPieceDossier,
} from "@/lib/crm/mcp-dossier-pieces";
import { supprimerCompagnon, supprimerPieceClient } from "@/lib/crm/remove-companion";
import { setCustomerTwin, TwinLinkError } from "@/lib/crm/customer-twins";
import { messagesApp } from "@/lib/crm/mcp-app-messages";
import {
  completerInscription,
  creerInvitationInscription,
  listerInscriptions,
  listerParrainages,
  refuserInscription,
  validerInscription,
  voirInscription,
} from "@/lib/crm/mcp-signup";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { runWithMcpTool } from "@/lib/crm/mcp-tool";
import { mcpWriteJournalDraft } from "@/lib/crm/mcp-journal";
import { mcpStaffDenial } from "@/lib/crm/mcp-role";
import { lireRecherchesHotels } from "@/lib/crm/hotel-activity-run";
import { lancerFormalite, statutFormalite } from "@/lib/crm/visa-launch";
import { deposerAutorisationVisa, lireVisaVoyageurs, mettreAJourVisaVoyageur, relancerRemplissageVisa } from "@/lib/crm/visa-traveler-mcp";
import { marquerFormalitePrete } from "@/lib/crm/formality-ready";
import { setHotelCourrierClass } from "@/lib/crm/hotel-courrier-classify";
import { moveHotelCourrier } from "@/lib/crm/hotel-courrier-move";
import { runHotelMail } from "@/lib/crm/mcp-hotel-mail";
import { deposerBillet, detacherEmail, importerPieces } from "@/lib/crm/mcp-pieces-mail";
import { envoyerRestaurants, fileWhatsapp, partagerSejour, propositionConcierge } from "@/lib/crm/mcp-messages";
import { partagerDossierInterne, revoquerPartageInterne } from "@/lib/crm/mcp-internal-share";
import { partagerVoyage } from "@/lib/crm/mcp-voyage-share";
import { messagesWhatsapp } from "@/lib/crm/mcp-whatsapp-messages";
import { deposerModelesTrainWhatsapp, statutModelesTrainWhatsapp } from "@/lib/crm/mcp-train-templates";
import {
  annulerDemandeTrain,
  creerDemandeTrain,
  reproposerTarifTrain,
  piloterDemandeTrain,
  demandesTrain,
  deposerPropositionsTrain,
  enregistrerCommandeTrain,
  lireDemandeTrain,
  prendreDemandeTrain,
  signalerTrainIndisponible,
} from "@/lib/crm/mcp-trains";
import { carteArrivee, ratehawk, reprendreFormalite, sejourHotel } from "@/lib/crm/mcp-stays";
import { holdUnlessConfirmed, runIfConfirmed } from "@/lib/crm/mcp-preview";
import { cloturerCartePliant, modifierPlafondPliant } from "@/lib/crm/mcp-pliant-ops";
import { listerCartesPliant } from "@/lib/crm/mcp-pliant-live";
import { societeDepense } from "@/lib/crm/mcp-expense-company";
import { attachPostedCredit, payerKindFromInput } from "@/lib/crm/attach-credit";
import { redactPaymentUrlsInText } from "@/lib/crm/payment-url";

/** Plafond = nombre d’outils. Le relever dans le même changement qu’un outil nouveau. */
export const MCP_TOOL_CAP = 203;

async function attachCreditFromRegistry(args: Record<string, unknown>) {
  const id = [args.id, args.mouvement_id].find((value) => typeof value === "string" && value.trim());
  const bookingId = typeof args.dossier_id === "string" ? args.dossier_id.trim() : "";
  const payer = payerKindFromInput(args.payeur);
  const companyId = typeof args.societe_id === "string" ? args.societe_id.trim() : "";
  if (typeof id !== "string" || !id.trim()) throw new McpWriteError("Indiquez le crédit.");
  if (!bookingId) throw new McpWriteError("Indiquez le dossier.");
  if (!payer) throw new McpWriteError("Indiquez le payeur : particulier ou société.");
  if (payer === "company" && !companyId) throw new McpWriteError("Indiquez la société.");
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const result = await attachPostedCredit(createServiceClient(), {
    id: id.trim(),
    bookingId,
    payerKind: payer,
    companyId: payer === "company" ? companyId : null,
  });
  if (!result.ok) throw new McpWriteError(result.error);
  if (!result.deja) {
    const staff = currentMcpAccess().staff;
    const money = `${result.montant} ${result.devise}`;
    const payeur = result.payeur === "company" ? "société" : "particulier";
    await recordAgencyJournal({
      staffId: staff?.id ?? null,
      action: "update",
      entityType: "finance",
      entityId: result.mouvement_id,
      summary: `Crédit rattaché · ${money} · ${result.reference} · ${payeur}`.slice(0, 500),
      path: "/api/mcp",
    });
  }
  return {
    rattache: true,
    deja: result.deja,
    mouvement_id: result.mouvement_id,
    client_id: result.client_id,
    dossier_id: result.dossier_id,
    reference: result.reference,
    payeur: result.payeur === "company" ? "societe" : "particulier",
    societe_id: result.societe_id,
    montant: result.montant,
    devise: result.devise,
  };
}

const COMPANY_FIELDS = {
  raison_sociale: z.string().trim().max(300).optional().describe("Raison sociale"),
  siret: z.string().trim().max(40).optional().describe("SIRET, 14 chiffres. Société française. Même SIRET : la société existante est mise à jour"),
  identifiant_entreprise: z
    .string()
    .trim()
    .max(40)
    .optional()
    .describe("Identifiant d’entreprise hors SIRET (numéro de registre, NUI). Société hors France"),
  tva: z.string().trim().max(40).optional().describe("Numéro de TVA ou numéro fiscal. Hors France : aucune forme imposée"),
  adresse: z.string().trim().max(300).optional().describe("Adresse de facturation"),
  code_postal: z.string().trim().max(20).optional().describe("Code postal de facturation. Facultatif hors France"),
  ville: z.string().trim().max(80).optional().describe("Ville de facturation"),
  pays: z.string().trim().max(80).optional().describe("Pays, code ISO (XK) ou nom (Kosovo, Kosova)"),
};

/** Champs d’une fiche restaurant, partagés par create_restaurant et update_restaurant. */
const RESTAURANT_FIELDS = {
  adresse: z.string().trim().max(300).optional().describe("Adresse"),
  lat: z.union([z.number(), z.string()]).optional(),
  lng: z.union([z.number(), z.string()]).optional(),
  telephone: z.string().trim().max(40).optional(),
  site: z.string().trim().max(300).optional().describe("Site officiel, https"),
  page: z.string().trim().max(500).optional().describe("Page Google ou site, https : lien « Découvrir l’adresse »"),
  categories: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("Séparées par des virgules, la première est la principale : pizzeria, japonais, francais, incontournable, italien, festif, enfants, terrasse…"),
  cuisine: z.string().trim().max(80).optional().describe("Cuisine, texte libre : italienne du sud, omakase"),
  style: z.string().trim().max(80).optional().describe("Style : bistrot, terrasse les pieds dans l’eau"),
  description: z.string().trim().max(400).optional().describe("Description courte, ton concierge (concierge_pitch)"),
  fourchette: z.string().trim().max(80).optional().describe("Prix par personne, par exemple 90 à 140 € (price_band)"),
  estimation: z.union([z.boolean(), z.string()]).optional().describe("La fourchette est une estimation, pas la carte"),
  horaires: z.string().trim().max(400).optional().describe("Horaires d’ouverture, texte libre"),
  fermeture_jours: z.string().trim().max(80).optional().describe("Jours fermés : lundi, mardi…"),
  fermetures: z.string().trim().max(400).optional().describe("Fermetures annuelles mois-jour/mois-jour, une par ligne"),
  plateforme: z.string().trim().max(40).optional().describe("resy, opentable, sevenrooms, thefork, zenchef, telephone, whatsapp, formulaire"),
  lien: z.string().trim().max(400).optional().describe("Lien de réservation (booking_url)"),
  bot: z.string().trim().max(20).optional().describe("Réservable par le bot : oui, partiel ou non"),
  empreinte_carte: z.union([z.boolean(), z.string()]).optional().describe("Empreinte de carte demandée à la réservation. Oui ou non, jamais un numéro"),
  annulation_en_ligne: z.union([z.boolean(), z.string()]).optional().describe("Annulation possible en ligne : oui ou non"),
  annulation_heures: z.union([z.number(), z.string()]).optional().describe("Délai d’annulation en heures"),
  annulation_frais: z.union([z.number(), z.string()]).optional().describe("Frais d’annulation en euros"),
  photos: z.string().trim().max(4000).optional().describe("Photos https, une par ligne. La première est la salle (photo_urls)"),
  photo_plat: z.string().trim().max(500).optional().describe("Photo https du plat signature (signature_photo_url)"),
  photo_carte: z.string().trim().max(500).optional().describe("Photo https de la carte, facultative (menu_photo_url)"),
  disponibilites: z.string().trim().max(1000).optional().describe("Disponibilités et conseils de réservation (availability_notes)"),
  statut: z.string().trim().max(20).optional().describe("actif, a_valider ou exclu"),
  motif: z.string().trim().max(40).optional().describe("ferme, gastronomique ou prepaiement"),
  etoile: z.union([z.boolean(), z.string()]).optional().describe("Étoilé : exclu"),
  prepaiement: z.union([z.boolean(), z.string()]).optional().describe("Prépaiement obligatoire : exclu"),
  note: z.string().trim().max(2000).optional().describe("Note interne"),
};

const PRIX_BILLET = "Prix d’un billet (unitaire). Zéro est accepté. Le séjour le multiplie par le nombre de billets.";
const PRIX_GROUPE =
  "Total du groupe pour cette carte, gardé au centime. Il n’est pas divisé par le nombre de billets. Zéro est accepté. Le nombre de billets n’est pas obligatoire. Un aller-retour au même prix n’est compté qu’une fois ; deux prix différents comptent tous les deux.";

const text = (value: unknown, keepPieceNumber = false, keepSignedUrl = false, keepCardSecrets = false) => ({
  content: [
    {
      type: "text" as const,
      text: JSON.stringify(redactMcp(value, 0, keepPieceNumber, keepSignedUrl, keepCardSecrets)),
    },
  ],
});

function failed(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

async function guard(
  name: string,
  write: boolean,
  keepPieceNumber: boolean,
  keepSignedUrl: boolean,
  keepCardSecrets: boolean,
  selfJournal: boolean,
  args: ToolArgs,
  run: () => Promise<unknown>
) {
  const denial = mcpStaffDenial(name, currentMcpAccess().staff);
  if (denial) return failed(denial);
  try {
    const value = await runWithMcpTool(name, run);
    if (write && !selfJournal) await journalPersonalWrite(name, args);
    return text(value, keepPieceNumber, keepSignedUrl, keepCardSecrets);
  } catch (err) {
    console.error("[mcp]", name, redactPaymentUrlsInText(err instanceof Error ? err.message : "error"));
    if (err instanceof McpWriteError || err instanceof McpReadError) return failed(err.message);
    return failed(write ? "Écriture impossible." : "Lecture impossible.");
  }
}

async function journalPersonalWrite(name: string, args: ToolArgs) {
  const staff = currentMcpAccess().staff;
  if (!staff) return;
  const draft = mcpWriteJournalDraft(name, args, staff.name);
  await recordAgencyJournal({
    staffId: staff.id,
    action: draft.action,
    entityType: draft.entityType,
    entityId: draft.entityId,
    summary: draft.summary,
    path: "/api/mcp",
  });
}

const q = z.string().trim().max(80).optional().describe("Nom, société, e-mail, téléphone ou référence");
const id = z.string().trim().max(80).optional().describe("Identifiant du client ou du dossier");
const listPage = z.number().int().min(1).optional().describe("Page, à partir de 1. page_suivante donne la suivante. Aucun plafond sur le total.");
const confirmOpt = z.boolean().optional().describe("true pour exécuter. Sans true : aperçu, rien n’est écrit");
const listLimit = z.number().int().min(1).max(100).optional().describe("Taille de page, 100 au plus. Défaut selon l’outil.");

type ToolArgs = Record<string, unknown>;

type ToolDef = {
  name: string;
  description: string;
  input?: Record<string, z.ZodType>;
  /** Écriture : le modèle doit nommer la cible. Pas de lecture seule. */
  write?: boolean;
  /** Appel hors Travelba (réservation chauffeur). */
  openWorld?: boolean;
  /** Garde le numéro de pièce dans la réponse. Tous les autres outils le retirent. */
  pieceNumbers?: boolean;
  /** Garde `url_signee`. Tous les autres outils retirent les URL signées. */
  signedUrl?: boolean;
  /** Garde `pan`, `cvv` et `expiration`. Tous les autres outils les retirent. */
  cardSecrets?: boolean;
  /** L’outil écrit déjà sa ligne de journal. */
  selfJournal?: boolean;
  /** Suppression, archivage, ou remplacement qui retire des données. */
  destructive?: boolean;
  run: (args: ToolArgs) => Promise<unknown>;
};

function keepPieceNumber(tool: ToolDef) {
  return tool.pieceNumbers === true;
}

function keepSignedUrl(tool: ToolDef) {
  return tool.signedUrl === true;
}

function keepCardSecrets(tool: ToolDef) {
  return tool.cardSecrets === true;
}

/** Même masquage que la réponse de l’outil. Le numéro de carte ne sort que pour lire_carte_pliant. */
export function previewMcpTool(name: string, value: unknown) {
  const tool = MCP_TOOLS.find((item) => item.name === name);
  if (!tool) throw new Error("Outil inconnu.");
  return text(value, keepPieceNumber(tool), keepSignedUrl(tool), keepCardSecrets(tool));
}

function pageOf(args: ToolArgs) {
  const page = args.page;
  const limite = args.limite;
  return {
    page: typeof page === "number" ? page : undefined,
    limite: typeof limite === "number" ? limite : undefined,
  };
}

function str(args: ToolArgs, key: string) {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function flag(args: ToolArgs, key: string) {
  return args[key] === true;
}

/**
 * Liste unique des outils Grok. Une option admin nouvelle s’ajoute ici,
 * dans le même changement, en réutilisant `lib/crm`.
 */
export const MCP_TOOLS: ToolDef[] = [
  {
    name: "tableau_de_bord",
    description:
      "À faire aujourd’hui : liens de paiement hôtel, visas, enregistrements, demandes WhatsApp et réponses d’hôtel. Les e-mails, Little Emperors, encaissements, coûts et pièces à échéance n’y sont pas : ils restent dans la Boîte, Argent et Clients. Soldes Revolut, Stripe et Pliant. courriers_hotel : fils d’hôtel encore à traiter, statut synchronisé avec Gmail (Réponse à traiter, En attente de réponse, Sans réponse), qui a écrit en dernier. Un fil où l’agence a répondu en dernier, un paiement fait, une confirmation, un dossier annulé, un séjour passé sans nouveau message, ou un classement manuel encore valable n’y figurent pas. Un lien de paiement déjà réglé sur Pliant n’y figure plus, sauf si l’hôtel a écrit après ce paiement pour poser une question. reservations_autonomes : séjours réservés par le client, état du paiement hôtel, à payer à la main. doublons_billets : un reçu dont le PNR n’est pas celui déjà sur la carte (même vol, même jour, mêmes passagers), sans écraser. anomalies_little_emperors : un mail qui contredit la carte API (dates, chambre, annulation, montant), avec la référence et les deux valeurs. Lecture seule.",
    run: () => readTableauDeBord(),
  },
  {
    name: "chercher_clients",
    description:
      "Cherche un client par nom, société, e-mail ou téléphone. echeance vrai : pièces qui expirent dans 90 jours, sans numéro. jumeaux : fiches liées, chacune garde son accès. zero_frais : aucun frais automatique sur les dossiers de cette fiche. dossiers compte les séjours dont il est titulaire, ceux partagés avec le conjoint lié (même règle que l’espace client, TB-2026-0033 exclu) et ceux où il voyage, sans doublon. Ces dossiers ne changent pas l’encours. acces_hotels : actif, mode (reel ou demonstration), reservation_api, demande_en_attente. Les dates et l’espace client sont sur fiche_client.",
    input: {
      q,
      echeance: z.boolean().optional().describe("Pièces à échéance, sans numéro de pièce"),
      page: listPage,
      limite: listLimit,
    },
    run: (args: ToolArgs) =>
      readChercherClients({ q: str(args, "q"), echeance: flag(args, "echeance"), ...pageOf(args) }),
  },
  {
    name: "fiche_client",
    description:
      "Fiche d’un client : coordonnées, ville_domicile (la ville de la fiche, vide si elle n’est pas connue), toutes les sociétés de facturation (societes : identifiant, raison sociale, SIRET, identifiant d’entreprise, TVA ou numéro fiscal, e-mail, adresse, code postal, ville, pays en code ISO, principale ; pas de téléphone sur la société), societe_partagee (raison sociale, rôle, mandat, quatre caractères du RIB au plus, membres et dépenses, sans carnet), encours (signe brut), pièces à échéance (type et date, jamais le numéro), fidelite (programme et numéro du titulaire), compagnons (lien et fidelite), masquer_prix (vrai si l’espace client ne reçoit plus les montants), zero_frais (vrai si cette fiche ne reçoit plus de frais automatiques), jumeaux (id et nom, accès séparés). dossiers : id, reference, titre, lien (titulaire, conjoint ou voyageur) et titulaire (prénom du client du dossier, pour « Voyage de … » ; vide s’il est le titulaire). Même ensemble que le compteur de chercher_clients, sans doublon, TB-2026-0033 exclu du conjoint. Aucun montant : l’encours reste celui de la fiche. espace_client : invitation_envoyee, invitation_le (première invitation connue), invitation_canal (email ou whatsapp), compte_active, active_le, activation (mot_de_passe : password_set_at ou l’activité « A enregistré son mot de passe », le plus ancien des deux ; premiere_connexion : première connexion password ou lien magique). derniere_connexion : dernière connexion du client. Une ouverture par l’agence ne compte ni comme activation ni comme connexion. confirmed_at n’est pas une activation. acces_hotels : actif, mode (reel ou demonstration ; un compte de démonstration reste en demonstration), reservation_api (fermée sans le mode réel), demande_en_attente, demande_le, active_le (dernier passage à actif), annonce_le (dernier WhatsApp option_hotel_activee parti). Null si la donnée n’est pas en base. id ou q.",
    input: { id, q },
    run: (args: ToolArgs) => readFicheClient({ id: str(args, "id"), q: str(args, "q") }),
  },
  {
    name: "chercher_dossiers",
    description:
      "Dossiers. q retrouve la référence, le titre, la destination, le prénom, le nom, la société du client, la société facturée et les voyageurs, sans accent et dans n’importe quel ordre. etat : a-venir, non_visible (ou preparation), visible (ou montre), annule, archive. Sans filtre : les prochains départs. statut : non_visible, visible ou annule. statut_libelle : Non visible, Visible ou Annulé. Un dossier archivé garde etat Archivée et archivee true. À côté du contact : societe et paye_par (société ou particulier). en_charge : nom du collègue, null si le dossier est à prendre.",
    input: {
      q,
      etat: z
        .enum(["a-venir", "preparation", "montre", "archive", "non_visible", "visible", "annule"])
        .optional()
        .describe("a-venir, non_visible, visible, annule ou archive"),
      page: listPage,
      limite: listLimit,
    },
    run: (args: ToolArgs) =>
      readChercherDossiers({
        q: str(args, "q"),
        etat: parseBookingState(str(args, "etat")) as BookingStateFilter | null,
        ...pageOf(args),
      }),
  },
  {
    name: "fiche_dossier",
    description:
      "Un dossier : cartes (carte_id, villes puis code aéroport), voyageurs (voyageur_id et nom), ville_domicile du client, statut non_visible, visible ou annule (statut_libelle : Non visible, Visible, Annulé). Un dossier archivé a etat Archivée. Les cartes remplacées sont listées, avec lifecycle (active ou superseded), statut (Active ou Remplacée) et prix. Société facturée (societe, paye_par), commission d’agence (commission_agence, commission_source, commission_appliquee), remises (id, libellé, type, quantité, prix ou pourcentage, montant en euros). qui s’en occupe (en_charge, null = à prendre ; cree_par ; intervenants). Chaque vol porte numero, terminal_depart, terminal_arrivee, porte et enregistrement (statut, ouverture, par, alerte). Chaque carte hôtel porte adresse, pays, telephone, site, chambre, regime, petit_dejeuner, photo et completude (complet, champs : nom, adresse, ville, pays, dates, photo). Un code postal répété dans l’adresse est signalé. carte_id sert à modifier_vol, à modifier_hotel et à enregistrement_en_ligne. voyageur_id sert à modifier_voyageur, modifier_vol, ajouter_voyageur et retirer_voyageur. id ou reference. Pas les contacts d’hôtel. Pas de passeport ni de MRZ.",
    input: {
      id,
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
    },
    run: (args: ToolArgs) => readFicheDossier({ id: str(args, "id"), reference: str(args, "reference") }),
  },
  {
    name: "passeport_voyageur",
    pieceNumbers: true,
    description:
      "Passeports pour émettre un billet (APIS). Espace travelba-passeports seulement : jeton nommé dans TRAVELBA_MCP_PASSPORT_TOKENS. L’espace travelba (jeton général) refuse, c’est voulu, aucun numéro. client_id (fiche), dossier_id ou reference (voyageurs du séjour). Chaque pièce : nom, prénoms, naissance, lieu_naissance, sexe, nationalité, type, numero_piece, pays, délivrance, expiration, a_un_scan. Pas de champ biométrique. Le fichier est scan_passeport, même espace. Lecture seule.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
    },
    run: (args: ToolArgs) =>
      readPasseportVoyageur({
        client_id: str(args, "client_id"),
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
      }),
  },
  {
    name: "scan_passeport",
    signedUrl: true,
    description:
      "Scan du passeport. Même espace travelba-passeports que passeport_voyageur (jeton TRAVELBA_MCP_PASSPORT_TOKENS). L’espace travelba, jeton général, refuse : c’est voulu. dossier_id ou reference, et voyageur_id s’il y a plusieurs voyageurs. Sans dossier : client_id et voyageur_id (celui de passeport_voyageur, le titulaire ou l’accompagnateur), ou client_id et compagnon_id. URL signée dix minutes, nom du fichier, type mime. Un PDF est signalé : ce n’est pas une photo png, jpg ou jpeg. Lieu de naissance si le coffre l’a. Pas de champ biométrique. Lecture seule, aucun message.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client. Sans dossier, avec voyageur_id ou compagnon_id"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      voyageur_id: z.string().trim().max(80).optional().describe("Voyageur du dossier, ou personne de la fiche (passeport_voyageur)"),
      compagnon_id: z.string().trim().max(80).optional().describe("Accompagnateur de la fiche, sans dossier"),
    },
    run: (args: ToolArgs) =>
      readScanPasseport({
        client_id: str(args, "client_id"),
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        voyageur_id: str(args, "voyageur_id"),
        compagnon_id: str(args, "compagnon_id"),
      }),
  },
  {
    name: "formalites",
    description: "Formalités ouvertes : ETA-IL, ESTA, Royaume-Uni, et tâches du bureau. reference ou dossier_id limite au séjour. Lecture seule.",
    input: {
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      page: listPage,
      limite: listLimit,
    },
    run: (args: ToolArgs) =>
      readFormalites({
        reference: str(args, "reference"),
        dossier_id: str(args, "dossier_id"),
        ...pageOf(args),
      }),
  },
  {
    name: "services_a_confirmer",
    description:
      "Chauffeur, accueil VIP et enregistrement encore à confirmer. dossier_id et carte_id servent à confirmer_service. page et limite parcourent tous les séjours.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readServicesAConfirmer(pageOf(args)),
  },
  {
    name: "grand_livre",
    description:
      "Encours et derniers mouvements d’un client. Positif = avoir, négatif = reste à payer. prelevements_sepa liste un prélèvement déjà à la banque : le solde affiché est réduit de ce montant, ce n’est pas un encaissement. societe_partagee donne l’encours de la société, le mandat et quatre caractères du RIB au plus, avec les dépenses par membre, sans le carnet. Un débit de séjour porte voyageurs : les noms cochés sur la carte, sinon les voyageurs du dossier. credits liste les crédits Revolut, Stripe et virements saisis encore rattachés (id, montant, paiement_id) pour remettre_non_rattache. dossier_id ou reference ne garde que les mouvements et les crédits de ce dossier. id ou q, ou le dossier seul. Lecture seule.",
    input: {
      id,
      q,
      dossier_id: z.string().trim().max(80).optional().describe("Dossier : identifiant ou référence TB-…"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, si dossier_id est absent"),
      page: listPage,
      limite: listLimit,
    },
    run: (args: ToolArgs) =>
      readGrandLivre({
        id: str(args, "id"),
        q: str(args, "q"),
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        ...pageOf(args),
      }),
  },
  {
    name: "revolut_en_attente",
    description:
      "Virements Revolut à encaisser. categorie : client, stripe_paiement, frais, remboursement. Un versement Stripe est découpé : une ligne par paiement (brut, frais, net, nom, e-mail, dossier, proposition) et une ligne de frais d’agence non créditable. La proposition ne crédite pas. crediter est faux pour les frais, les intérêts et un paiement déjà encaissé via Stripe. L’identifiant sert à crediter_revolut ou refuser_encaissement. page et limite parcourent la file.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readRevolutEnAttente(pageOf(args)),
  },
  {
    name: "revolut_debits",
    description:
      "Sorties du compte Revolut. Celles à rapprocher ont un id pour rapprocher_depense_revolut. Ne crédite pas un client. page et limite parcourent toute la file.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readRevolutDebits(pageOf(args)),
  },
  {
    name: "pliant_debits",
    description:
      "Dépenses carte Pliant. id, date d’autorisation (createdAt, pas le débit), quatre derniers chiffres, commerçant, montant, devise, état, proposition du moment (dossier_titre, client_nom, confiance, raisons, voyageurs). La proposition ne rattache pas. Un paiement refusé a etat « refusé » et un motif en français : il n’est jamais proposé au rattachement. dossier_id ou reference, avec carte_id, liste les refus de cette carte. page et limite parcourent la file. L’id sert à comptabilite_sortie.",
    input: {
      page: listPage,
      limite: listLimit,
      dossier_id: z.string().trim().max(80).optional().describe("Dossier, avec carte_id, pour lister les refus"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, si dossier_id est absent"),
      carte_id: z.string().trim().max(80).optional().describe("Carte du dossier dont on liste les refus"),
    },
    run: (args) =>
      readPliantDebits({
        ...pageOf(args),
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        carte_id: str(args, "carte_id"),
      }),
  },
  {
    name: "comptabilite_voyage",
    description:
      "Comptabilité d’un voyage : ventes, coûts Pliant et Revolut rattachés, marge par ligne, facture MB3M, sorties proposées, commission d’agence (taux et source). Chaque ligne a carte_id quand la vente est rattachée à une carte. Chaque coût, dans lignes.couts et dans couts_sans_vente, porte cout_id et sortie_id (le mouvement Pliant ou Revolut). Chaque proposition porte dossier_titre et client_nom (titulaire et société), pas seulement la référence. id ou reference. Lecture seule, jamais montré au client.",
    input: {
      id,
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
    },
    run: (args: ToolArgs) => readComptabiliteVoyage({ id: str(args, "id"), reference: str(args, "reference") }),
  },
  {
    name: "stripe_en_attente",
    description:
      "Paiements Stripe reçus, pas encore rapprochés. Chaque ligne donne le nom, l’e-mail et la proposition (client, raison). La proposition ne crédite pas. L’identifiant sert à crediter_stripe, avec le client désigné. page et limite parcourent toute la file.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readStripeEnAttente(pageOf(args)),
  },
  {
    name: "emails_en_attente",
    description:
      "Mails fournisseurs en attente. L’identifiant sert à lire_email, puis à traiter_email : refuser, rattacher (pièces seulement), mettre_a_jour (étapes, aperçu puis confirmer) ou creer_dossier. Une annulation a alerte true seulement si son numéro est celui d’une carte active. suivi « remplacée » ou « historique » : pas d’alerte. page et limite parcourent toute la file.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readEmailsEnAttente(pageOf(args)),
  },
  {
    name: "lire_email",
    description:
      "Lit un e-mail (id de emails_en_attente). Renvoie le corps, les pièces (nom, type, texte extrait des PDF) et le billet déjà lu (cartes, voyageurs, références). Un aller-retour au même PNR est signalé, et chaque trajet reste une carte. Une annulation porte suivi et alerte : alerte n’est true que si le numéro correspond à une carte active ; « remplacée » et « historique » se filtrent. Les numéros de passeport et de carte sont masqués. Pas de chemin de fichier, pas d’URL. Lecture seule.",
    input: {
      id: z.string().trim().describe("Identifiant de l’e-mail"),
    },
    run: (args) => readLireEmail({ id: str(args, "id") }),
  },
  {
    name: "reservation_little_emperors",
    description:
      "Lit une réservation Little Emperors, y compris déjà rattachée à un dossier. Par référence, ou par nom du client et hôtel (dates facultatives). Renvoie référence, statut, hôtel, dates, reservee_le (date de réservation : création Little Emperors, sinon e-mail de confirmation, sinon l’enregistrement), chambres, régime, voyageurs, prix net, prix public, avantages, conditions d’annulation, confirmations hôtel et le dossier lié. Plusieurs résultats sont cités du plus récent au plus ancien. Une annulation n’est Annulée, avec alerte true, que si le numéro est celui d’une carte active. Sinon statut Remplacée ou Historique, alerte false. Lecture seule. N’invente aucun prix.",
    input: {
      confirmation: z.string().trim().max(80).optional().describe("Référence Little Emperors ou confirmation hôtel"),
      nom: z.string().trim().max(120).optional().describe("Nom du client, avec l’hôtel"),
      hotel: z.string().trim().max(160).optional().describe("Hôtel, avec le nom du client"),
      arrivee: z.string().trim().max(10).optional().describe("Arrivée, AAAA-MM-JJ"),
      depart: z.string().trim().max(10).optional().describe("Départ, AAAA-MM-JJ"),
    },
    run: (args) => readReservationLittleEmperors(args),
  },
  {
    name: "little_emperors_en_attente",
    description:
      "Séjours Little Emperors sans dossier, date de réservation la plus récente d’abord (création Little Emperors, sinon e-mail de confirmation, sinon l’enregistrement). Chaque ligne porte reservee_le. Une annulation n’a alerte true que si son numéro est celui d’une carte active. suivi « remplacée » ou « historique », alerte false : la routine ne la signale pas. Ne crée rien. page et limite parcourent toute la file.",
    input: { page: listPage, limite: listLimit },
    run: (args) => readLittleEmperorsEnAttente(undefined, pageOf(args)),
  },
  {
    name: "importer_reservation_little_emperors",
    write: true,
    description:
      "Importe une réservation Little Emperors sans dossier. reference : référence Little Emperors ou confirmation hôtel. client_id obligatoire. dossier_id ou dossier_reference rattache à un dossier déjà ouvert ; sans dossier, un dossier est créé. regroupement : plusieurs références dans le même dossier. voyageurs : prénom et nom, ajoutés comme voyageurs ou compagnons. La carte hôtel reprend l’hôtel, la ville, les dates, les chambres, le régime, les voyageurs, les conditions d’annulation et les confirmations. Le coût net et le prix de vente sont tous les deux le montant de l’API, dans sa devise, et leur équivalent en euros : cours BCE du jour de la réservation, sinon du jour de l’import. Pour l’AED, le SAR, le QAR et les autres parités fixes sur le dollar, le cours BCE EUR/USD est multiplié par la parité officielle de la banque centrale. Le taux, sa date, sa méthode et sa source sont enregistrés sur la carte. Si le cours est indisponible, l’équivalent en euros reste vide, un avertissement est journalisé et renvoyé : aucun taux n’est inventé. Un prix de vente déjà saisi et différent de 0 n’est pas écrasé, sauf forcer_prix true. Le montant du séjour est recalculé. Un dossier Non visible ne débite pas. Un dossier déjà Visible suit le recalcul habituel du grand livre : la ligne existante est mise à jour, aucune écriture supplémentaire n’est créée. Le dossier créé reste Non visible : le client ne le voit pas, aucun message. Un dossier déjà Visible n’est pas recaché. Montrer au client, ou publier_carnet, le passe en Visible et prévient le client. Annulée ou en échec : refus, sauf forcer true. Déjà liée à un autre dossier : refus, en nommant ce dossier. Aucune invitation.",
    input: {
      reference: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Référence Little Emperors ou confirmation hôtel"),
      regroupement: z
        .union([z.string().trim().max(500), z.array(z.string().trim().max(80)).max(12)])
        .optional()
        .describe("Plusieurs références Little Emperors dans le même dossier"),
      client_id: z.string().trim().describe("Identifiant du client"),
      dossier_id: z.string().trim().max(80).optional().describe("Dossier déjà ouvert. Sinon un dossier est créé"),
      dossier_reference: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Référence du dossier déjà ouvert, si dossier_id est absent"),
      voyageurs: z
        .union([z.string().trim().max(500), z.array(z.string().trim().max(120)).max(12)])
        .optional()
        .describe("Prénom et nom, séparés par des virgules ou une liste. Voyageurs ou compagnons"),
      forcer: z.boolean().optional().describe("true pour importer une réservation annulée ou en échec"),
      forcer_prix: z
        .boolean()
        .optional()
        .describe("true pour remplacer un prix de vente déjà saisi et différent de 0 par le montant Little Emperors"),
    },
    run: (args) => importLittleEmperorsFromMcp(args),
  },
  {
    name: "deplacer_etape",
    write: true,
    selfJournal: true,
    description:
      "Déplace une étape du séjour (hôtel, vol, transfert, activité…) vers un autre dossier. carte_id est l’étape. recherche : nom du client, d’un voyageur ou destination, renvoie les dossiers (client, référence, titre, dates) sans écrire. dossier_id ou dossier_reference choisit la cible. Sans confirmer, aperçu. confirmer true écrit. dossier_id accepte l’identifiant ou la référence TB-AAAA-NNNN. Si le client du dossier cible ne correspond pas aux voyageurs, accepter_client est exigé. Les pièces, courriers et coûts déjà posés suivent. Aucun message. Aucun débit. Les cartes Pliant restent.",
    input: {
      carte_id: z.string().trim().max(80).optional().describe("Étape à déplacer"),
      recherche: z.string().trim().max(80).optional().describe("Nom du client, voyageur ou destination. Sans dossier : liste seulement"),
      dossier_exclu: z.string().trim().max(80).optional().describe("Dossier actuel, retiré de la recherche"),
      dossier_id: z.string().trim().max(80).optional().describe("Dossier cible"),
      dossier_reference: z.string().trim().max(80).optional().describe("Référence du dossier cible"),
      accepter_client: z.boolean().optional().describe("true si le client du dossier cible ne correspond pas aux voyageurs"),
      confirmer: confirmOpt,
    },
    run: (args) => moveStepFromMcp(args),
  },
  {
    name: "deplacer_reservation",
    write: true,
    selfJournal: true,
    description:
      "Déplace une réservation fournisseur déjà importée (Little Emperors ou une autre confirmation) vers un autre dossier. reference obligatoire. fournisseur facultatif (Little Emperors, ou le nom du fournisseur sur la carte). recherche liste les dossiers par nom de client, voyageur ou destination, sans écrire. dossier_id ou dossier_reference choisit la cible. Sans confirmer, aperçu. confirmer true écrit. dossier_id accepte l’identifiant ou la référence TB-AAAA-NNNN. La même référence déjà sur deux dossiers est déplacée, elle n’est pas bloquée. Un préfixe sur le dossier cible (même hôtel, dates proches) relie la réservation à cette carte, sans en ajouter une. Si le client du dossier cible ne correspond pas aux voyageurs, accepter_client est exigé. Sinon la carte, les pièces, les courriers et les coûts déjà posés suivent. Aucun message. Aucun débit. Les cartes Pliant restent.",
    input: {
      reference: z.string().trim().max(80).optional().describe("Référence Little Emperors ou confirmation"),
      fournisseur: z.string().trim().max(80).optional().describe("Little Emperors, ou le fournisseur de la carte"),
      recherche: z.string().trim().max(80).optional().describe("Nom du client, voyageur ou destination. Sans dossier : liste seulement"),
      dossier_exclu: z.string().trim().max(80).optional().describe("Dossier actuel, retiré de la recherche"),
      dossier_id: z.string().trim().max(80).optional().describe("Dossier cible"),
      dossier_reference: z.string().trim().max(80).optional().describe("Référence du dossier cible"),
      accepter_client: z.boolean().optional().describe("true si le client du dossier cible ne correspond pas aux voyageurs"),
      confirmer: confirmOpt,
    },
    run: (args) => moveReservationFromMcp(args),
  },
  {
    name: "crediter_virement",
    write: true,
    description:
      "Crédite un virement au grand livre d’un client, comme la saisie agence. client_id obligatoire. Crédit seulement, jamais un débit. Sans confirmer, aperçu seulement : rien n’est écrit.",
    input: {
      client_id: z.string().trim().describe("Identifiant du client"),
      montant: z.union([z.number(), z.string()]).describe("Montant du crédit, supérieur à zéro"),
      devise: z.string().trim().max(8).optional().describe("Devise, 3 lettres. Défaut EUR"),
      date: z.string().trim().max(40).optional().describe("Date du virement, AAAA-MM-JJ"),
      libelle: z.string().trim().max(200).optional().describe("Libellé du mouvement"),
      dossier_id: z.string().trim().optional().describe("Dossier lié, s’il y en a un"),
      sens: z.string().trim().optional().describe("Doit rester un crédit"),
      type: z.string().trim().optional().describe("Doit rester un virement"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "credit_virement", client_id: args.client_id, montant: args.montant, devise: args.devise, dossier_id: args.dossier_id }, () =>
        creditManualTransfer(args)
      ),
  },
  {
    name: "crediter_revolut",
    write: true,
    description:
      "Crédite un virement Revolut, ou une ligne d’un versement Stripe, au client désigné. Le montant crédité est le brut payé. Les frais Stripe restent à l’agence. Intérêts, virement interne, remboursement et frais ne se créditent pas. Un paiement déjà au grand livre via Stripe n’est pas crédité une seconde fois. Les deux identifiants sont obligatoires. Ne choisit pas un client à la place de l’agence. Sans confirmer, aperçu seulement : rien n’est écrit.",
    input: {
      virement_id: z.string().trim().describe("Identifiant du virement Revolut en attente"),
      client_id: z.string().trim().describe("Identifiant du client à créditer"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "credit_revolut", virement_id: args.virement_id, client_id: args.client_id }, () => creditRevolutTransfer(args)),
  },
  {
    name: "rapprocher_depense_revolut",
    write: true,
    description:
      "Rattache une sortie Revolut au client et au dossier désignés. Les trois identifiants sont obligatoires. Ne crédite pas le client et n’écrit pas le montant dans son encours. Ne choisit pas à la place de l’agence.",
    input: {
      depense_id: z.string().trim().describe("Identifiant de la sortie Revolut"),
      client_id: z.string().trim().describe("Identifiant du client"),
      dossier_id: z.string().trim().describe("Identifiant de la réservation de ce client"),
    },
    run: (args) => matchRevolutExpense(args),
  },
  {
    name: "crediter_stripe",
    write: true,
    description:
      "Crédite un paiement Stripe en attente au client désigné. Les deux identifiants sont obligatoires. Ne choisit pas un client à la place de l’agence. Sans confirmer, aperçu seulement : rien n’est écrit.",
    input: {
      paiement_id: z.string().trim().describe("Identifiant du paiement Stripe en attente"),
      client_id: z.string().trim().describe("Identifiant du client à créditer"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "credit_stripe", paiement_id: args.paiement_id, client_id: args.client_id }, () => creditStripePayment(args)),
  },
  {
    name: "completer_payeurs_stripe",
    write: true,
    selfJournal: true,
    description:
      "Relit Stripe pour les paiements encore ouverts sans nom ou sans e-mail. Réservé aux administrateurs. Sans confirmer, aperçu seulement : ce qui serait écrit (nom, e-mail), rien n’est modifié. confirmer true écrit payer_name et payer_email, sans changer le statut, le montant, ni créditer.",
    input: {
      confirmer: z.boolean().optional().describe("true pour écrire. Sans cela, aperçu seulement"),
    },
    run: async (args) => {
      const { getStripe } = await import("@/lib/crm/stripe");
      const stripe = getStripe();
      if (!stripe) throw new McpWriteError("Stripe n’est pas ouvert.");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { backfillStripePayers } = await import("@/lib/crm/stripe-backfill");
      const result = await backfillStripePayers(createServiceClient(), stripe, args.confirmer === true);
      if (args.confirmer === true) {
        const staff = currentMcpAccess().staff;
        if (staff) {
          await recordAgencyJournal({
            staffId: staff.id,
            action: "update",
            entityType: "finance",
            entityId: null,
            summary: `Payeurs Stripe complétés (${result.ecrit}) par ${staff.name}.`.slice(0, 500),
            path: "/api/mcp",
          });
        }
      }
      return result;
    },
  },
  {
    name: "remettre_non_rattache",
    write: true,
    selfJournal: true,
    description:
      "Annule un crédit Revolut, Stripe ou virement saisi et remet le paiement dans la file (revolut_en_attente ou stripe_en_attente). id : écriture du grand livre, ou identifiant du paiement. motif facultatif. Le crédit passe en annulé et reste en trace. Refus si la facture MB3M qui le contient est imprimée ou en cours de préparation. Un virement saisi n’a pas de file : il est seulement annulé.",
    input: {
      id: z.string().trim().max(80).optional().describe("Crédit du grand livre, ou paiement Revolut / Stripe"),
      mouvement_id: z.string().trim().max(80).optional().describe("Même identifiant que id"),
      virement_id: z.string().trim().max(80).optional().describe("Virement Revolut, si c’est lui que l’on détache"),
      paiement_id: z.string().trim().max(80).optional().describe("Paiement Stripe, si c’est lui que l’on détache"),
      motif: z.string().trim().max(300).optional().describe("Motif, facultatif"),
    },
    run: async (args) => {
      const result = await releaseMatchedCredit(args);
      if (!result.ok) throw new McpWriteError(result.error);
      return {
        remis: true,
        mouvement_id: result.mouvement_id,
        client_id: result.client_id,
        client: result.client,
        montant: result.montant,
        devise: result.devise,
        source: result.source,
        paiement_id: result.paiement_id,
        file: result.file,
        motif: result.motif,
        deja: result.deja,
      };
    },
  },
  {
    name: "rattacher_credit",
    write: true,
    selfJournal: true,
    description:
      "Rattache un crédit déjà encaissé à un dossier et à un payeur. id du grand livre. dossier_id du séjour. payeur : particulier ou societe. societe_id si le payeur est une société. Ne crée aucun paiement et ne change pas le montant. Sans confirmer, aperçu seulement : rien n’est écrit.",
    input: {
      id: z.string().trim().max(80).optional().describe("Crédit du grand livre"),
      mouvement_id: z.string().trim().max(80).optional().describe("Même identifiant que id"),
      dossier_id: z.string().trim().max(80).describe("Dossier qui reçoit le crédit"),
      payeur: z.string().trim().max(40).describe("particulier ou societe"),
      societe_id: z.string().trim().max(80).optional().describe("Société de facturation, si le payeur est une société"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(
        args,
        {
          action: "rattacher_credit",
          id: args.id || args.mouvement_id,
          dossier_id: args.dossier_id,
          payeur: args.payeur,
          societe_id: args.societe_id,
        },
        () => attachCreditFromRegistry(args)
      ),
  },
  {
    name: "rapprocher_pliant",
    write: true,
    description:
      "Rapproche un débit Pliant sur la réservation désignée. Les deux identifiants sont obligatoires. mode : cout_carte (avec carte_id), cout_sejour (défaut) ou extra. Un coût n’ouvre pas de vente. extra crée une dépense « à valider », cachée au client jusqu’à mettre_a_jour_dossier.depense.valider. Si une carte du dossier a un montant proche ou le même fournisseur, extra exige confirmer_doublon true. Ne choisit pas la réservation à la place de l’agence.",
    input: {
      mouvement_id: z.string().trim().describe("Identifiant de la dépense Pliant"),
      dossier_id: z.string().trim().describe("Identifiant de la réservation"),
      mode: z.enum(["cout_carte", "cout_sejour", "extra"]).optional().describe("cout_carte, cout_sejour (défaut) ou extra"),
      carte_id: z.string().trim().max(80).optional().describe("Carte prestation, si mode vaut cout_carte"),
      confirmer_doublon: z.boolean().optional().describe("true pour créer un extra malgré une carte proche"),
    },
    run: (args) => reconcilePliantDebit(args),
  },
  {
    name: "creer_carte_pliant",
    write: true,
    openWorld: true,
    description:
      "Crée une carte Pliant sur le dossier (dossier_id ou reference), au nom indiqué (ex. Hôtel). usage_kind vaut prestation par défaut : le débit est un coût, sans vente. extra crée une dépense à valider. booking_item_id pose le coût sur cette carte. Plafond total obligatoire, en euros par défaut. transactions : nombre d’achats, 1 par défaut. produit vaut travel_3 par défaut : Visa Travel 3 % sans 3DS (PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D), pour les hôtels, le GDS et la plupart des commerçants voyage. trois_ds vrai, avec travel_3, demande le 3DS frictionless (PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300) : le 3DS seulement pour un commerçant qui l’exige, comme Ryanair. Si cette variante manque, la création est refusée. Sinon, si la carte sans 3DS n’est pas émissible, PLIANT_VIRTUAL_TRAVEL, puis une carte à usage unique (1 achat) ou une carte virtuelle. produit commercial_choice émet seulement PLIANT_VIRTUAL_TRAVEL_CC (Visa Commercial Choice Travel, sans 3DS). Si elle n’est pas émissible, la création est refusée, sans repli vers le 3 %. commercial_choice avec trois_ds est refusé. Toute autre config _CC reste interdite, y compris en repli. Le nombre est toujours envoyé sur une carte voyage, plafond total et montant d’un achat égal au plafond. La réponse donne card_config, et avertissement si les cartes voyage ne sont pas activées. Aucune restriction : ni devise, ni pays, ni commerçant, ni catégorie, ni mode d’acceptation. La carte reste rattachée au dossier : chaque débit s’y rapproche. Ne renvoie jamais le numéro ni le CVV. lire_carte_pliant, juste après, donne le numéro au jeton général, au jeton carte, et à une clé tbk_ qui a le droit Créer une carte Pliant. Jeton général, jeton carte, ou clé tbk_ avec le droit Créer une carte Pliant. Sans confirmer, aperçu seulement : la carte n’est pas créée.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, ex. TB-2026-0082"),
      nom: z.string().trim().max(40).describe("Nom de la carte, ex. Visa"),
      plafond: z.union([z.number(), z.string()]).optional().describe("Plafond, ex. 10. Sans plafond, la carte n’est pas créée"),
      devise: z.string().trim().max(8).optional().describe("Devise du plafond, 3 lettres. Défaut EUR"),
      transactions: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Nombre d’achats autorisés. Défaut 1 : carte à usage unique. 5 : carte réutilisable, dans le plafond total"),
      montant_transaction: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Maximum d’un paiement. Défaut : le plafond"),
      prenom: z.string().trim().max(50).optional().describe("Prénom du titulaire. Défaut : le voyageur du dossier"),
      nom_titulaire: z.string().trim().max(50).optional().describe("Nom du titulaire"),
      trois_ds: z
        .boolean()
        .optional()
        .describe("3DS frictionless avec travel_3, seulement si le commerçant l’exige (ex. Ryanair). Refusé avec commercial_choice"),
      produit: z
        .enum(["travel_3", "commercial_choice"])
        .optional()
        .describe("travel_3 : Visa Travel 3 % (défaut). commercial_choice : PLIANT_VIRTUAL_TRAVEL_CC seulement, sans 3DS et sans repli"),
      usage_kind: z
        .enum(["prestation", "extra"])
        .optional()
        .describe("prestation (défaut) : le débit est un coût. extra : le débit crée une dépense à valider"),
      booking_item_id: z.string().trim().max(80).optional().describe("Carte prestation cible, facultatif"),
      carte_id: z.string().trim().max(80).optional().describe("Même identifiant que booking_item_id"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(
        args,
        {
          action: "carte_pliant",
          dossier_id: args.dossier_id,
          reference: args.reference,
          nom: args.nom,
          plafond: args.plafond,
          devise: args.devise,
          transactions: args.transactions,
          trois_ds: args.trois_ds === true,
          produit: args.produit || "travel_3",
          usage_kind: args.usage_kind || "prestation",
          booking_item_id: args.booking_item_id || args.carte_id,
        },
        () =>
          createPliantCard({
            dossier_id: str(args, "dossier_id"),
            reference: str(args, "reference"),
            nom: str(args, "nom"),
            plafond: args.plafond,
            devise: str(args, "devise"),
            transactions: args.transactions,
            montant_transaction: args.montant_transaction,
            prenom: str(args, "prenom"),
            nom_titulaire: str(args, "nom_titulaire"),
            trois_ds: args.trois_ds === true,
            produit: args.produit,
            usage_kind: args.usage_kind,
            booking_item_id: str(args, "booking_item_id") || str(args, "carte_id"),
          })
      ),
  },
  {
    name: "lire_carte_pliant",
    openWorld: true,
    cardSecrets: true,
    description:
      "Numéro, expiration, CVV et titulaire d’une carte Pliant du dossier, et de celle-là seulement. dossier_id ou reference, et carte_id s’il y a plusieurs cartes (celui de creer_carte_pliant). Rien n’est enregistré. Jeton général, jeton TRAVELBA_MCP_CARD_TOKENS, ou clé tbk_ avec le droit Créer une carte Pliant. Sans ce droit, la clé refuse. Lecture seule.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte sur le dossier"),
    },
    run: (args) =>
      readPliantCard({
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        carte_id: str(args, "carte_id"),
      }),
  },
  {
    name: "bloquer_carte_pliant",
    write: true,
    openWorld: true,
    description:
      "Gèle une carte virtuelle Pliant du dossier : elle ne peut plus payer, et le gel se retire. dossier_id ou reference, et carte_id s’il y a plusieurs cartes. debloquer vrai retire le gel (lock Pliant, pas une suppression). Le statut est enregistré sur le dossier. Ne renvoie pas le numéro. Jeton général, jeton carte, ou clé tbk_ avec le droit Créer une carte Pliant.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, ex. TB-2026-0088"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte sur le dossier, celui de creer_carte_pliant"),
      debloquer: z.boolean().optional().describe("Vrai pour retirer le gel. Absent ou faux : la carte est gelée"),
    },
    run: (args) =>
      blockPliantCard({
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        carte_id: str(args, "carte_id"),
        debloquer: args.debloquer === true,
      }),
  },
  {
    name: "publier_carnet",
    write: true,
    description:
      "Passe le dossier en Visible : le client le voit, le séjour est confirmé, la carte hôtel peut partir. Il faut au moins une carte. Un dossier archivé reste caché. Un carnet déjà montré n’est pas renvoyé. Sans confirmer, aperçu seulement : rien n’est montré et aucun message ne part. L’aperçu et la réponse portent hotels_a_completer, les cartes hôtel incomplètes ou mal saisies. Rien n’est bloqué pour autant.",
    input: {
      id: z.string().trim().optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const held = holdUnlessConfirmed(args, { action: "publier_carnet", id: args.id, reference: args.reference });
      if (!held) return publishCarnet(args);
      try {
        return { ...held, hotels_a_completer: await readHotelsACompleter(args) };
      } catch (err) {
        console.error("[mcp] hotels apercu", err instanceof Error ? err.message : "error");
        return held;
      }
    },
  },
  {
    name: "mettre_a_jour_dossier",
    write: true,
    description:
      "Met à jour les notes, les dates, le titre, la couverture, le statut, la commission d’agence, les remises commerciales, la société de facturation ou une dépense (depense : carte_id, libelle, quantite, prix_unitaire, montant, valider ; le montant vaut quantité × prix unitaire, le montant seul recalcule le prix unitaire ; montant et prix_unitaire sont en euros, une devise citée dans le libellé ne les convertit pas ; valider affiche au client une dépense automatique « à valider ») d’un dossier, puis le grand livre. titre est le nom du séjour. statut : non_visible, visible ou annule. Les anciens mots restent acceptés : brouillon et devis deviennent non_visible, confirme devient visible. visible montre le séjour et le confirme, sans prévenir le client : publier_carnet envoie le message. Quand le statut passe à visible, la réponse porte hotels_a_completer (cartes hôtel incomplètes). Rien n’est bloqué. Un séjour visible peut recevoir la carte hôtel. non_visible le cache. annule l’annule ; non_visible le rouvre, caché. couverture : « catalogue », un lieu, ou un identifiant photo-… retire la photo importée et affiche la photo du catalogue de ce séjour. Une URL https, ou une image JPEG, PNG ou WebP en base64 (5 Mo maximum), dépose cette image. credit est la mention affichée, « Image générée par IA » par défaut. commission_agence : 10, 7,5, 5, 0 (aucune commission), ou compte pour suivre le compte. 0 retire la ligne du grand livre. remise : { type: montant ou pourcentage, valeur } retire des euros du total TTC après commissions et frais, ou null pour l’effacer. Un pourcentage est entre 0 et 100. Le total ne devient pas négatif. societe_id facture une société déjà sur la fiche. particulier : true retire la société du dossier. La réponse renvoie statut non_visible, visible ou annule.",
    input: {
      id: z.string().trim().optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      notes_client: z.string().max(5000).optional().describe("Note visible par le client"),
      infos_pratiques: z.string().max(4000).optional().describe("Infos pratiques sur place, visibles au client"),
      notes_internes: z.string().max(5000).optional().describe("Note interne à l’agence"),
      date_depart: z.string().max(40).optional().describe("Date de départ, AAAA-MM-JJ, vide pour effacer"),
      date_retour: z.string().max(40).optional().describe("Date de retour, AAAA-MM-JJ, vide pour effacer"),
      commission_agence: z
        .string()
        .trim()
        .max(20)
        .optional()
        .describe("Taux du dossier : 10, 7,5, 5 ou 0 (aucune). « compte » retire la dérogation."),
      societe_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Société de facturation déjà sur la fiche du client"),
      particulier: z
        .boolean()
        .optional()
        .describe("Séjour particulier. Retire la société du dossier"),
      titre: z.string().trim().max(200).optional().describe("Titre du séjour"),
      prix_forfait: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Prix forfait du voyage. Une seule ligne de transaction, aucune carte n’a de prix"),
      prix_par_carte: z
        .boolean()
        .optional()
        .describe("Revient au prix par carte. Le forfait ne compte plus"),
      statut: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("non_visible, visible ou annule. brouillon, devis et confirme restent acceptés"),
      couverture: z
        .string()
        .trim()
        .max(8_000_000)
        .optional()
        .describe(
          "catalogue, un lieu, un identifiant photo-…, une URL https, ou une image JPEG, PNG ou WebP en base64 (5 Mo)"
        ),
      credit: z
        .string()
        .trim()
        .max(120)
        .optional()
        .describe("Mention de la couverture importée. Défaut : Image générée par IA"),
      remise: z
        .object({
          id: z.string().trim().optional().describe("Ligne à modifier ou à retirer. Absent : une ligne de plus"),
          libelle: z.string().trim().max(120).optional().describe("Libellé de la remise"),
          quantite: z.union([z.number(), z.string()]).optional().describe("Quantité, 1 par défaut"),
          type: z.enum(["montant", "pourcentage"]).optional().describe("montant en euros, ou pourcentage de la vente"),
          prix_unitaire: z.union([z.number(), z.string()]).optional().describe("Prix unitaire, si la remise est un montant"),
          pourcentage: z.union([z.number(), z.string()]).optional().describe("Pourcentage de la vente globale, à la place du prix unitaire"),
          montant: z.union([z.number(), z.string()]).optional().describe("Montant en euros : recalcule le prix unitaire"),
          valeur: z.number().optional().describe("Ancienne saisie, sans id : euros ou pourcentage, quantité 1, libellé Remise commerciale"),
          retirer: z.boolean().optional().describe("true retire la ligne id"),
        })
        .nullable()
        .optional()
        .describe("Une remise de plus si id est absent. id modifie cette ligne. retirer retire la ligne. null retire toutes les remises. Le pourcentage porte sur la vente TTC avant remise, les lignes ne se composent pas, la somme ne dépasse pas cette vente."),
      depense: z
        .object({
          carte_id: z.string().trim().describe("Identifiant de la dépense (carte_id d’une ligne kind « expense » de fiche_dossier)"),
          libelle: z.string().trim().max(200).optional().describe("Nouveau libellé"),
          quantite: z.union([z.number(), z.string()]).optional().describe("Quantité, ex. 2 ou 1,5"),
          prix_unitaire: z.union([z.number(), z.string()]).optional().describe("Prix unitaire client, en devise du dossier"),
          montant: z
            .union([z.number(), z.string()])
            .optional()
            .describe("Montant total en euros. Seul : la quantité reste et le prix unitaire se recalcule. Une devise citée dans le libellé ne le convertit pas"),
          valider: z
            .boolean()
            .optional()
            .describe(
              "true : valide une dépense automatique « à valider » (dépense Pliant) : elle compte alors côté client (livre, prix, facture). false : la remet à valider, cachée au client"
            ),
        })
        .optional()
        .describe(
          "Corrige ou valide une dépense du dossier : quantité × prix unitaire = montant. Une dépense venue d’une carte Pliant garde son origine ; la transaction Pliant ne change pas. Une dépense automatique reste cachée au client tant que valider n’est pas vrai"
        ),
    },
    run: async (args) => {
      const { depense, ...rest } = args as Record<string, unknown> & { depense?: unknown };
      const hasOther = Object.keys(rest).some((key) => key !== "id" && key !== "reference" && rest[key] !== undefined);
      const base = hasOther || !depense ? await updateBooking(rest) : null;
      if (!depense) return base;
      const expense = await updateBookingExpense({ id: rest.id, reference: rest.reference, depense });
      return base ? { ...(base as Record<string, unknown>), ...expense } : expense;
    },
  },
  {
    name: "attribuer_dossier",
    write: true,
    selfJournal: true,
    description:
      "Pose qui est en charge du dossier, le champ en_charge de fiche_dossier et chercher_dossiers (null = à prendre). dossier_id ou reference. membre : staff_id, e-mail ou nom, résolu comme la liste de l’équipe. Plusieurs correspondances : erreur qui liste les candidats. liberer true remet le dossier à prendre, sans membre. Sans confirmer, aperçu avant et après, rien n’est écrit. confirmer true écrit. Un agent peut se mettre en charge ; attribuer à un collègue ou libérer suit le droit Attribuer un dossier. Le journal note l’avant et l’après. Aucun message au client.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      membre: z.string().trim().max(160).optional().describe("staff_id, e-mail ou nom du collègue"),
      liberer: z.boolean().optional().describe("true : remet le dossier à prendre"),
      confirmer: confirmOpt,
    },
    run: (args) => attribuerDossier(args),
  },
  {
    name: "confirmer_service",
    write: true,
    openWorld: true,
    description:
      "Confirme un chauffeur, un accueil VIP ou un enregistrement déjà demandé sur le dossier. dossier_id et carte_id viennent de services_a_confirmer.",
    input: {
      dossier_id: z.string().trim().describe("Identifiant du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte de service"),
    },
    run: (args) => confirmService(args),
  },
  {
    name: "traiter_email",
    write: true,
    description:
      "Sort un e-mail de la file. refuser le classe sans dossier. rattacher dépose les pièces et, par défaut, crée ou complète les cartes du mail (vol, voiture, hôtel, transfert, train, activité). Une confirmation d’hôtel exacte complète la carte déjà là ; deux numéros distincts donnent deux cartes, même hôtel et mêmes dates. Une voiture, un transfert, un train ou une activité se complète sur la même confirmation, ou sur les mêmes dates et le même fournisseur quand le numéro manque. Un hôtel dans une autre ville ouvre son propre dossier, titre = la destination, Non visible. La pièce est sur la carte créée ou complétée. Cartes nouvelles cachées, prix de vente 0 s’il n’est pas déjà saisi, prix fournisseur en coût. Une dépense Pliant du même montant est proposée, pas rattachée. Un vol : une carte par trajet, le même vol le même jour et le même PNR ajoute le voyageur. cartes true (ou omis) crée ou complète ces cartes. cartes false ne dépose que les fichiers. Un reçu ou e-billet (Amadeus, compagnie) complète par défaut les cartes vol du même numéro, du même jour et des mêmes passagers : PNR, numéro de billet, place, PDF sur l’aller et le retour. Un mail déjà traité est refusé, sauf repartir true (autre dossier, les pièces du premier restent) ou forcer true (même dossier, pièces non recopiées ; aussi quand le mail n’a fait que déposer des fichiers). Un nouveau PNR sur une carte qui en a déjà un ne l’écrase pas : alerte « Possible doublon de billets ». Les cartes nouvelles restent cachées. Aucun message. mettre_a_jour met à jour les étapes du dossier : sans confirmer, aperçu (étapes à créer ou à compléter, confirmation, dates, vols, prix fournisseur, voyageurs, écarts). confirmer true écrit. Une étape vide du même type est remplie. Chaque trajet reste une carte, même s’il partage le PNR. Le prix de vente n’est pas pris dans le mail. Une annulation ne met pas les étapes à jour. creer_dossier est le bouton Créer un dossier : il trouve ou crée la fiche (client_id, ou email, ou le nom du billet ; sans e-mail si le billet n’en a pas), crée le dossier caché, les cartes du billet (une carte par trajet, le PNR sur chacune) et dépose les fichiers. Une annulation ne crée pas de dossier. Aucune invitation.",
    input: {
      id: z.string().trim().describe("Identifiant de l’e-mail en attente"),
      action: z
        .enum(["rattacher", "mettre_a_jour", "refuser", "creer_dossier"])
        .describe("rattacher, mettre_a_jour, refuser ou creer_dossier"),
      dossier_id: z
        .string()
        .trim()
        .optional()
        .describe("Dossier choisi, obligatoire pour rattacher et mettre_a_jour"),
      cartes: z
        .boolean()
        .optional()
        .describe("rattacher seulement : omis ou true crée ou complète les cartes du mail, cachées, sans message. false ne dépose que les fichiers"),
      repartir: z
        .boolean()
        .optional()
        .describe("rattacher seulement : true redépose un mail déjà traité sur un autre dossier. Les pièces du premier restent"),
      forcer: z
        .boolean()
        .optional()
        .describe("rattacher seulement : true rejoue un mail déjà traité sur le même dossier. Les pièces déjà là ne sont pas recopiées"),
      confirmer: confirmOpt,
      client_id: z
        .string()
        .trim()
        .optional()
        .describe("Fiche déjà choisie, pour creer_dossier. Sinon le billet sert à trouver ou créer la fiche"),
      email: z
        .string()
        .trim()
        .max(254)
        .optional()
        .describe("E-mail du voyageur pour trouver ou créer la fiche. Pas une adresse fournisseur ni agence"),
      prenom: z.string().trim().max(80).optional().describe("Prénom, si la fiche est créée depuis le billet"),
      nom: z.string().trim().max(80).optional().describe("Nom, si la fiche est créée depuis le billet"),
    },
    run: (args) => settleEmail(args),
  },
  {
    name: "rattacher_message",
    write: true,
    openWorld: true,
    description:
      "Rattache à un dossier un e-mail Gmail donné par son identifiant de message, boîte benjamin@travelba.fr ou contact@travelba.fr, même sans le label reservations-tba et même s’il n’est pas dans emails_en_attente. Réutilise la chaîne d’ingest : la pièce est masquée au client, visible_to_client du séjour n’est pas modifié, aucun message n’est envoyé. Sans confirmer, aperçu seulement. confirmer true dépose. cartes false ne dépose que les fichiers. repartir true redépose un mail déjà traité sur un autre dossier. forcer true rejoue le même dossier sans recopier les pièces.",
    input: {
      message_id: z.string().trim().max(80).describe("Identifiant du message Gmail"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      cartes: z
        .boolean()
        .optional()
        .describe("omis ou true crée ou complète les cartes du mail, cachées. false ne dépose que les fichiers"),
      repartir: z.boolean().optional().describe("true redépose un mail déjà traité sur un autre dossier"),
      forcer: z.boolean().optional().describe("true rejoue le même dossier sans recopier les pièces"),
      confirmer: z.boolean().optional().describe("true pour déposer. Sans true : aperçu"),
    },
    run: async (args) => {
      const { rattacherMessageGmail } = await import("@/lib/crm/mcp-gmail-attach");
      return rattacherMessageGmail(args);
    },
  },
  {
    name: "creer_client",
    write: true,
    description:
      "Crée une fiche client (prénom, nom). L’e-mail est facultatif : sans e-mail, la fiche est créée quand même et aucune invitation n’est envoyée. L’adresse peut être ajoutée plus tard. Raison sociale, SIRET, TVA et adresse créent la société de facturation sur cette fiche, sans doublon de SIRET. N’envoie pas d’invitation. Un e-mail déjà utilisé est refusé.",
    input: {
      email: z.string().trim().max(254).optional().describe("E-mail du client. Facultatif : sans e-mail, aucune invitation"),
      prenom: z.string().trim().describe("Prénom"),
      nom: z.string().trim().describe("Nom"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone"),
      ...COMPANY_FIELDS,
    },
    run: (args) => createClient(args),
  },
  {
    name: "mettre_a_jour_client",
    write: true,
    description:
      "Met à jour le prénom, le nom, le nom d’usage, l’e-mail, le téléphone, la société ou la commission d’agence d’un client déjà identifié. nom_usage écrit la colonne usage_name (nom d’usage ou nom d’épouse). Vide pour l’effacer. commission_agence : 10, 7,5, 5, 0 (aucune) ou defaut pour 10 %. Les dossiers sans dérogation suivent. 0 retire leur commission. masquer_prix vrai : l’espace client, le carnet, l’aperçu et les partages de ce client ne reçoivent plus aucun prix, montant, solde, transaction, relevé ni lien de paiement, sur tous ses dossiers. Faux les montre de nouveau. zero_frais vrai : aucun frais de billeterie ni commission d’agence automatique sur les dossiers de cette fiche (comme sans_frais). Les frais déjà là sont retirés des dossiers non facturés. Un dossier partagé avec un compte jumeau suit la fiche propriétaire. Faux n’ajoute rien. La société est enregistrée sur la fiche (même SIRET : mise à jour, pas une seconde ligne). supprimer_societe_id retire une société vide, sans raison sociale ni SIRET, qui n’est pas utilisée. Ne crée pas de fiche. Aucun message.",
    input: {
      id: z.string().trim().describe("Identifiant du client"),
      prenom: z.string().max(80).optional().describe("Prénom"),
      nom: z.string().max(80).optional().describe("Nom"),
      nom_usage: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Nom d’usage ou nom d’épouse (usage_name). Vide pour l’effacer"),
      email: z.string().trim().optional().describe("E-mail"),
      telephone: z.string().max(40).optional().describe("Téléphone"),
      societe: z.string().max(200).optional().describe("Raison sociale, comme raison_sociale"),
      commission_agence: z
        .string()
        .trim()
        .max(20)
        .optional()
        .describe("Taux du compte : 10, 7,5, 5 ou 0 (aucune). « defaut » remet 10 %."),
      supprimer_societe_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Retire cette société si elle est vide et n’est pas utilisée"),
      masquer_prix: z
        .boolean()
        .optional()
        .describe("Vrai : l’espace client de cette fiche ne reçoit plus aucun prix ni transaction. Faux : les montre."),
      zero_frais: z
        .boolean()
        .optional()
        .describe("Vrai : aucun frais automatique sur les dossiers de cette fiche, et retrait sur les dossiers non facturés. Faux : n’ajoute rien."),
      ...COMPANY_FIELDS,
    },
    run: (args) => updateClient(args),
  },
  {
    name: "modifier_titulaire",
    write: true,
    description:
      "Met à jour la fiche du titulaire et son passeport, ou le passeport d’un accompagnateur si compagnon_id est indiqué. Prénoms, nom, nom de passeport, nom d’usage, date de naissance, lieu de naissance, sexe, nationalité, date de délivrance, expiration, numéro. Mêmes champs d’identité que l’accompagnateur. Le nom de passeport peut différer du nom de la fiche. L’adresse personnelle (adresse, code_postal, ville, pays) est le domicile du titulaire, pas la facturation, et ne s’applique pas à un accompagnateur. pays_passeport choisit le livret (FR, IL) et n’est pas recopié dans la nationalité. Plusieurs livrets : la délivrance, l’expiration, le numéro, le lieu ou le nom de passeport exigent pays_passeport. L’autre nationalité reste. Le numéro peut être corrigé. Il n’est ni lu ni renvoyé. fidelite (programme et numero) ajoute ou remplace un programme du titulaire ou de l’accompagnateur, sans effacer les autres. lien, avec compagnon_id : conjoint, enfant, parent, famille, ami ou autre. Aucun message.",
    input: {
      id: z.string().trim().describe("Identifiant du client, le titulaire"),
      compagnon_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Accompagnateur de cette fiche. Sans lui, le passeport du titulaire"),
      prenoms: z.string().trim().max(120).optional().describe("Prénoms, dans l’ordre du passeport"),
      nom: z.string().trim().max(80).optional().describe("Nom de la fiche"),
      nom_passeport: z.string().trim().max(80).optional().describe("Nom imprimé sur le passeport, s’il diffère"),
      nom_usage: z.string().trim().max(80).optional().describe("Nom d’usage ou nom d’épouse"),
      date_naissance: z.string().trim().max(40).optional().describe("Naissance, AAAA-MM-JJ"),
      lieu_naissance: z.string().trim().max(120).optional().describe("Lieu de naissance"),
      sexe: z.string().trim().max(20).optional().describe("M, F ou X"),
      nationalite: z.string().trim().max(80).optional().describe("Nationalité, code ou nom. Pas le pays du passeport"),
      delivrance: z.string().trim().max(40).optional().describe("Délivrance du passeport, AAAA-MM-JJ"),
      expiration: z.string().trim().max(40).optional().describe("Expiration du passeport, AAAA-MM-JJ"),
      numero: z.string().trim().max(40).optional().describe("Numéro du passeport. Il n’est ni lu ni renvoyé"),
      adresse: z.string().trim().max(300).optional().describe("Adresse personnelle du titulaire, pas la facturation"),
      code_postal: z.string().trim().max(20).optional().describe("Code postal du domicile"),
      ville: z.string().trim().max(80).optional().describe("Ville du domicile"),
      pays: z.string().trim().max(80).optional().describe("Pays du domicile"),
      pays_passeport: z.string().trim().max(80).optional().describe("Pays émetteur du livret à modifier. Pas la nationalité"),
      fidelite: z
        .union([
          z.object({
            programme: z
              .string()
              .trim()
              .max(40)
              .describe("Flying Blue, Miles & More, Executive Club, Skywards, Marriott Bonvoy, ALL Accor, Grand Voyageur ou Great Members"),
            numero: z.string().trim().max(40).describe("Numéro. Ajouté ou remplacé. Les autres programmes restent"),
          }),
          z
            .array(
              z.object({
                programme: z.string().trim().max(40),
                numero: z.string().trim().max(40),
              })
            )
            .min(1)
            .max(8),
        ])
        .optional()
        .describe("Un programme, ou une liste. Titulaire, ou accompagnateur si compagnon_id"),
      lien: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("Lien de l’accompagnateur : conjoint, enfant, parent, famille, ami, autre. Vide pour l’effacer"),
    },
    run: (args) => updateHolderProfile(args),
  },
  {
    name: "mettre_a_jour_accompagnant",
    write: true,
    description:
      "Modifie un accompagnateur déjà sur la fiche : prénoms, nom, nom d’usage, date de naissance, sexe. compagnon_id est celui de la fiche (pas voyageur_id). Le nom, les prénoms, le nom d’usage, la naissance et le sexe sont recopiés sur son passeport et sur les séjours. Le numéro, la délivrance et l’expiration ne changent pas. Le numéro n’est ni lu ni renvoyé. Aucun message.",
    input: {
      compagnon_id: z.string().trim().max(80).describe("Identifiant de l’accompagnateur"),
      client_id: z.string().trim().max(80).optional().describe("Fiche du titulaire, pour vérifier le rattachement"),
      prenoms: z.string().trim().max(120).optional().describe("Prénoms, dans l’ordre du passeport"),
      nom: z.string().trim().max(80).optional().describe("Nom"),
      nom_usage: z.string().trim().max(80).optional().describe("Nom d’usage ou nom d’épouse. Vide pour l’effacer"),
      date_naissance: z.string().trim().max(40).optional().describe("Naissance, AAAA-MM-JJ. Vide pour l’effacer"),
      sexe: z.string().trim().max(20).optional().describe("M, F ou X"),
    },
    run: (args) => updateCompanionIdentity(args),
  },
  {
    name: "ajouter_accompagnant",
    write: true,
    description:
      "Crée un accompagnateur sur la fiche d’un client déjà là, comme le formulaire Ajouter un accompagnateur. Sans dossier : ni message, ni invitation. client_id est le titulaire. prenoms, nom, date_naissance (AAAA-MM-JJ), sexe (M, F ou X), lieu_naissance, nationalite, lien (conjoint, enfant, parent, famille, ami, autre). nom_usage est facultatif. pays_passeport, numero, delivrance et expiration sont facultatifs et écrivent le livret. Le numéro n’est pas renvoyé. La réponse donne compagnon_id : c’est le voyageur_id de ajouter_piece sans dossier. Un doublon exact (mêmes prénoms, même nom et même date de naissance déjà sur la fiche) est refusé, avec l’id déjà là.",
    input: {
      client_id: z.string().trim().max(80).describe("Fiche du titulaire"),
      prenoms: z.string().trim().max(120).describe("Prénoms, dans l’ordre du passeport"),
      nom: z.string().trim().max(80).describe("Nom"),
      nom_usage: z.string().trim().max(80).optional().describe("Nom d’usage ou nom d’épouse"),
      date_naissance: z.string().trim().max(40).describe("Naissance, AAAA-MM-JJ"),
      sexe: z.string().trim().max(20).describe("M, F ou X"),
      lieu_naissance: z.string().trim().max(120).describe("Lieu de naissance"),
      nationalite: z.string().trim().max(80).describe("Nationalité, code ISO ou adjectif (Française)"),
      lien: z.string().trim().max(40).describe("conjoint, enfant, parent, famille, ami ou autre"),
      pays_passeport: z.string().trim().max(80).optional().describe("Pays émetteur du livret. Pas la nationalité"),
      numero: z.string().trim().max(40).optional().describe("Numéro du passeport. Il n’est pas renvoyé"),
      delivrance: z.string().trim().max(40).optional().describe("Délivrance, AAAA-MM-JJ"),
      expiration: z.string().trim().max(40).optional().describe("Expiration, AAAA-MM-JJ"),
    },
    run: (args) => ajouterAccompagnant(args),
  },
  {
    name: "fiche_vers_accompagnant",
    write: true,
    description:
      "Transforme une fiche client en accompagnant d’une autre fiche. source_client_id est la fiche à verser, titulaire_id la fiche d’accueil, lien (conjoint, enfant, parent, famille, ami, autre). compagnon_id facultatif : un accompagnant déjà là, sans pièce, reçoit l’identité et les passeports au lieu d’un doublon. Un homonyme exact est reconnu. dry_run est vrai par défaut : aperçu, rien n’est écrit. L’écriture exige dry_run false et confirmer true. Les pièces d’identité (passeport, carte d’identité) et le scan sont copiés vers l’accompagnant, sans recopier le fichier s’il est déjà chez le titulaire. Des pièces identiques (même type, même pays, même numéro, même expiration) ne partent qu’une fois : la plus complète (scan, délivrance). Les autres sont dans doublons_ignores. Un champ déjà rempli et différent n’est pas écrasé : il est cité. Les lignes voyageur du même nom, sur les séjours du titulaire, sont rattachées à cet accompagnant. La fiche source n’est pas supprimée (supprimer_client reste un appel à part). Refus si elle a encore un dossier, un encours, ou un grand livre non nul. Aucun message, aucune invitation. Le numéro de passeport n’est pas renvoyé, quatre caractères au plus.",
    input: {
      source_client_id: z.string().trim().max(80).describe("Fiche à verser en accompagnant"),
      titulaire_id: z.string().trim().max(80).describe("Fiche qui accueille l’accompagnant"),
      lien: z.string().trim().max(40).describe("conjoint, enfant, parent, famille, ami ou autre"),
      compagnon_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Accompagnant déjà sur la fiche d’accueil, à compléter. Sinon un homonyme exact est repris, ou un accompagnant est créé"),
      dry_run: z
        .boolean()
        .optional()
        .describe("true par défaut : aperçu, rien n’est écrit. false avec confirmer true pour écrire"),
      confirmer: z.boolean().optional().describe("true pour écrire. Sans true, aperçu seulement"),
    },
    run: (args) => ficheVersAccompagnant(args),
  },
  {
    name: "definir_role_societe",
    write: true,
    description:
      "Pose le rôle du client sur sa société, comme la fiche agence. admin : wallet société, voit les dépenses de son équipe, pas le carnet d’un collaborateur (ses dossiers et ceux où il voyage restent). conjoint admin : le jumelage reste, sans le grand livre de la société. Pour un compte particulier, poser particulier : la liaison familiale est conservée. membre : collaborateur, payeur_id est l’admin société qui paie (pas lui-même, pas un autre collaborateur). particulier : ni payeur ni plafond. droit_depense est le plafond en euros, vide pour l’effacer. Aucun message.",
    input: {
      id: z.string().trim().describe("Identifiant du client"),
      role: z.string().trim().describe("admin, conjoint admin, membre ou particulier"),
      payeur_id: z.string().trim().max(80).optional().describe("Admin société qui paie, obligatoire pour un membre"),
      droit_depense: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Plafond personnel en euros. Vide : pas de plafond"),
    },
    run: (args) => setCompanyRole(args),
  },
  {
    name: "inviter_client",
    write: true,
    openWorld: true,
    description:
      "Crée l’accès à l’espace du client et envoie l’invitation, le même flux que le bouton de la fiche. canal : whatsapp, email ou les_deux. Sans canal, une fiche avec e-mail part par e-mail et par WhatsApp si le téléphone est valide ; une fiche sans e-mail mais avec un téléphone part par WhatsApp seul. Le lien n’est pas renvoyé. Un accès déjà invité ou déjà ouvert n’est pas renvoyé. Un compte de l’agence est refusé. Sans confirmer, aperçu des canaux qui partent, rien n’est écrit.",
    input: {
      id: z.string().trim().describe("Identifiant du client"),
      canal: z
        .enum(["whatsapp", "email", "les_deux"])
        .optional()
        .describe("whatsapp, email ou les_deux. Sans valeur : e-mail et WhatsApp si la fiche a un e-mail ; WhatsApp seul s’il n’y a qu’un téléphone"),
      confirmer: confirmOpt,
    },
    run: (args) => inviteClientAccess(args),
  },
  {
    name: "renvoyer_acces_whatsapp",
    write: true,
    openWorld: true,
    selfJournal: true,
    description:
      "Renvoie les accès du client par WhatsApp, comme le bouton de la fiche. customer_id. confirmer doit être true : sans lui, rien n’est envoyé. Le message a un seul bouton, Ouvrir mon espace : lien personnel valable 30 jours, plusieurs ouvertures. Aucun mot de passe. Le lien n’est pas renvoyé. Un nouvel envoi laisse les liens encore valables. L’auteur est le jeton. La réponse donne twilio_sid et statut. Sans le modèle approuvé TWILIO_CONTENT_ACCES_CLIENT, rien n’est envoyé.",
    input: {
      customer_id: z.string().trim().max(80).describe("Identifiant du client"),
      confirmer: z.boolean().optional().describe("true pour envoyer. Sans true, rien ne part"),
    },
    run: (args) => renvoyerAccesWhatsapp(args),
  },
  {
    name: "annoncer_option_hotel",
    write: true,
    openWorld: true,
    selfJournal: true,
    description:
      "Annonce l’accès Hôtels déjà activé, comme le bouton Annoncer par WhatsApp de la fiche. client_id. confirmer doit être true : sans lui, rien n’est envoyé. Un seul bouton, Ouvrir mon espace, vers la rubrique Hôtels : lien personnel valable 30 jours, plusieurs ouvertures. Aucun mot de passe. Le lien n’est pas renvoyé. Un nouvel envoi laisse les liens encore valables. Réservé aux administrateurs. Sans le modèle approuvé TWILIO_CONTENT_OPTION_HOTEL, rien n’est envoyé.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      confirmer: z.boolean().optional().describe("true pour envoyer. Sans true, rien ne part"),
    },
    run: (args) => annoncerOptionHotel(args),
  },
  {
    name: "ajouter_piece",
    write: true,
    openWorld: true,
    description:
      "Dépose une pièce (visa, ETA, passeport, assurance) dans l’espace client, comme le formulaire Pièces. client_id, ou dossier_id / reference. voyageur_id : voyageur du séjour, ou accompagnateur déjà lié au client sans dossier. Fichier en base64. Sur un séjour, la pièce du même type déjà liée à ce voyageur est remplacée : une ETA ne remplace pas un visa. Un passeport déjà enregistré est complété : le fichier et les champs fournis (numéro, expiration, pays, délivrance) sont écrits. La délivrance est aussi posée quand elle est lue sur le fichier. Autorité, noms, naissance, nationalité, sexe et lieu restent. Un voyageur sans compagnon reçoit le fichier sur son voyageur_id, au nom déjà corrigé sur le séjour. Un second pays (Israël, puis France) ajoute un livret : il ne remplace pas le premier. Le pays émetteur n’est pas recopié dans la nationalité. Par défaut, une formalité (visa ou ETA) liée au séjour envoie le fichier du visa par WhatsApp au client et au voyageur concerné s’il a un autre numéro. Le modèle est autorisation_validee_document_v2 (PDF) ou autorisation_validee_image_v2 (JPEG ou PNG) dès qu’il est approuvé, sinon la v1. Le texte v2 est « Bonne nouvelle ! Votre autorisation {{3}} a été validée. Vous la trouverez ci-jointe. » {{3}} est le nom réel : ESTA, ETA, ETA-IL, eTA Canada, NZeTA, ETIAS, e-Visa et le pays, sinon Visa ou ETA. Sans modèle approuvé, rien ne part et la raison le dit. Le client déjà prévenu n’est pas renvoyé. Un passeport, ou une pièce sans séjour, n’envoie rien. notifier false coupe l’envoi. carte_embarquement dépose un PDF sur le dossier, type carte d’embarquement, le même que le bouton Cartes d’embarquement : aucun WhatsApp. Le numéro n’est pas renvoyé. Sans confirmer, aperçu seulement : la pièce n’est pas déposée et rien ne part.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      voyageur_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Voyageur du dossier, ou accompagnateur déjà lié au client, sans dossier"),
      type: z.string().trim().max(40).describe("visa, eta, passeport, carte_identite, assurance, autre ou carte_embarquement"),
      pays: z.string().trim().max(80).optional().describe("Pays émetteur, code ou nom. Pas la nationalité"),
      numero: z.string().trim().max(40).optional().describe("Numéro de la pièce. Il n’est pas renvoyé"),
      expiration: z.string().trim().max(40).optional().describe("Expiration, AAAA-MM-JJ"),
      delivrance: z.string().trim().max(40).optional().describe("Délivrance du passeport, AAAA-MM-JJ. Écrite aussi si elle est lue sur le fichier"),
      nom_fichier: z.string().trim().max(180).describe("Nom du fichier, ex. eta-il.pdf"),
      type_mime: z.string().trim().max(120).optional().describe("Type mime, ex. application/pdf"),
      contenu: z.string().trim().max(36_000_000).describe("Fichier en base64, 25 Mo maximum"),
      notifier: z
        .boolean()
        .optional()
        .describe("WhatsApp « formalité prête ». Vrai si omis. false pour ne pas écrire au client"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(
        args,
        { action: "ajouter_piece", client_id: args.client_id, dossier_id: args.dossier_id, type: args.type, notifier: args.notifier },
        () => addTravelPiece(args)
      ),
  },
  {
    name: "requalifier_piece",
    write: true,
    description:
      "Change le type d’une pièce déjà liée à son dossier. document_id et type : visa, eta, passeport, carte_identite, assurance, autre ou carte_embarquement. carte_embarquement aligne la pièce sur le PDF du dossier (type carte d’embarquement) que le bouton Cartes d’embarquement et notifier_carte_embarquement attendent. Le même identifiant est conservé, le fichier n’est pas recopié, aucun message ne part. Une pièce déjà sur le dossier ne se requalifie qu’en carte d’embarquement ou autre. Une pièce sans séjour n’est pas touchée. Le numéro n’est pas renvoyé.",
    input: {
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce déjà déposée"),
      type: z
        .string()
        .trim()
        .max(40)
        .describe("visa, eta, passeport, carte_identite, assurance, autre ou carte_embarquement"),
    },
    run: (args) => requalifyPiece(args),
  },
  {
    name: "notifier_piece",
    write: true,
    openWorld: true,
    selfJournal: true,
    description:
      "Renvoie le document du visa ou de l’ETA déjà déposé, joint au WhatsApp. document_id. destinataires : tous (défaut), client ou voyageur. Le modèle est autorisation_validee_document_v2 ou autorisation_validee_image_v2 dès approbation, sinon la v1. Le texte nomme l’autorisation (ESTA, ETA, ETA-IL, eTA Canada, e-Visa…). Sans modèle approuvé, rien ne part. Déjà envoyé compte un envoi v1 ou v2 de ce fichier : une ancienne carte sans pièce jointe ne bloque pas. Deux pièces du même client partent chacune avec son fichier. forcer true renvoie même si le nouveau modèle est déjà parti. Ne redépose pas le fichier. L’envoi, y compris l’échec, est au journal d’agence. La réponse donne statut (envoye ou echec) et resume, sans numéro de téléphone. Sans confirmer, aperçu seulement : rien ne part.",
    input: {
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce déjà dans l’espace"),
      destinataires: z
        .enum(["tous", "client", "voyageur"])
        .optional()
        .describe("tous par défaut. voyageur : seulement le voyageur de la pièce, sans renvoyer le client"),
      forcer: z
        .boolean()
        .optional()
        .describe("true pour renvoyer même si ce fichier est déjà parti avec le nouveau modèle. Faux si omis"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "notifier_piece", document_id: args.document_id, destinataires: args.destinataires }, () =>
        notifyTravelPiece(args)
      ),
  },
  {
    name: "envoyer_message_libre",
    write: true,
    openWorld: true,
    description:
      "Envoie un message WhatsApp libre, rédigé par l’agence. Ce n’est pas le modèle d’autorisation « Bonne nouvelle ! Votre autorisation a été validée ». client_id (ou customer_id), ou dossier_id / reference. voyageur_id ou compagnon_id : un voyageur du dossier, titulaire, conjoint ou accompagnant. Une pièce du dossier peut partir vers ce voyageur. texte : le message en français. document_id facultatif : une pièce déjà déposée, PDF, JPEG ou PNG. Un passeport ou une carte d’identité est refusé. Sans confirmer, aperçu seulement : le texte qui partirait, la fenêtre de 24 h, le modèle, rien n’est envoyé. confirmer true envoie. Dans la fenêtre de 24 h, le texte part tel quel, avec la pièce s’il y en a une. Hors fenêtre, le modèle UTILITY message_libre_texte, message_libre_document (PDF) ou message_libre_image. Sans modèle approuvé, rien ne part et la raison nomme deposer_modeles_message_libre_whatsapp. Le SID est dans crm_whatsapp_content_sids. Aucun envoi sans confirmer.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Client, y compris le conjoint jumelé du titulaire. dossier_id ou reference à la place"),
      customer_id: z.string().trim().max(80).optional().describe("Même identifiant que client_id"),
      dossier_id: z.string().trim().max(80).optional().describe("Dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, par exemple TB-2026-0124"),
      voyageur_id: z.string().trim().max(80).optional().describe("Voyageur du dossier. Titulaire, conjoint ou accompagnant"),
      compagnon_id: z.string().trim().max(80).optional().describe("Accompagnant lié au dossier, si voyageur_id est omis"),
      texte: z.string().trim().max(700).describe("Message en français, rédigé par l’agence"),
      document_id: z.string().trim().max(80).optional().describe("Pièce déjà déposée sur le dossier ou la fiche. PDF, JPEG ou PNG. Pas un passeport"),
      confirmer: z.boolean().optional().describe("true pour envoyer. Sans true, aperçu seulement"),
    },
    run: (args) => envoyerMessageLibre(args),
  },
  {
    name: "notifier_carte_embarquement",
    write: true,
    openWorld: true,
    description:
      "Envoie au client du dossier la carte d’embarquement déjà déposée. document_id : PDF de type carte d’embarquement. Le fichier part en en-tête Document du modèle carte_embarquement. Un PDF de plusieurs pages (une page par passager ; un bébé reste sur la page de l’adulte) part en un message par passager, avec le prénom, le vol, le trajet, l’horaire et le siège lus sur la page. Rien n’est inventé. Si un .pkpass du même passager est déjà déposé, le lien Apple Wallet de ce passager part ensuite, quand le modèle message libre est approuvé. Si la lecture échoue : prenom, vol, trajet, date_heure, siege, ou passagers (mêmes champs, nom facultatif). Un passager déjà prévenu ne repart pas, même si un autre PDF du même vol et du même siège est déposé ensuite, sauf forcer true. Sans PDF lisible, rien ne part. Sans modèle approuvé par Meta, rien ne part et la réponse décrit le modèle à soumettre. Le numéro de pièce n’est pas renvoyé. Sans confirmer, aperçu seulement : rien ne part.",
    input: {
      document_id: z.string().trim().max(80).describe("Identifiant de la carte d’embarquement déjà sur le dossier"),
      prenom: z.string().trim().max(80).optional().describe("Prénom, si la lecture du PDF a échoué"),
      nom: z.string().trim().max(80).optional().describe("Nom, facultatif, si la lecture du PDF a échoué"),
      vol: z.string().trim().max(40).optional().describe("Vol, si la lecture du PDF a échoué"),
      trajet: z.string().trim().max(80).optional().describe("Trajet, si la lecture du PDF a échoué"),
      date_heure: z.string().trim().max(60).optional().describe("Date et heure de départ, si la lecture du PDF a échoué"),
      siege: z.string().trim().max(12).optional().describe("Siège, si la lecture du PDF a échoué"),
      passagers: z
        .array(
          z.object({
            prenom: z.string().trim().max(80),
            nom: z.string().trim().max(80).optional(),
            vol: z.string().trim().max(40),
            trajet: z.string().trim().max(80),
            date_heure: z.string().trim().max(60),
            siege: z.string().trim().max(12),
          })
        )
        .max(9)
        .optional()
        .describe("Un passager par page, si la lecture du PDF a échoué. Rien n’est inventé."),
      forcer: z.boolean().optional().describe("true pour renvoyer une carte déjà partie pour ce passager et ce vol"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "notifier_carte_embarquement", document_id: args.document_id }, () => notifyBoardingPass(args)),
  },
  {
    name: "envoyer_billet_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Envoie les billets de train ou d’avion déjà déposés sur un dossier. Un vol part avec vol_depart_h24. Un train part avec train_depart_h24, sinon le repli train_billet. Un vol n’emprunte jamais train_billet. Jamais un message libre. dossier_id ou reference. voyageur_id facultatif : n’importe quel voyageur du dossier (titulaire, conjoint ou accompagnant) ; sinon tous les voyageurs joignables, un envoi par numéro. document_id facultatif : un seul PDF. Le serveur signe le lien du PDF (/api/whatsapp/autorisations/). Sans confirmer, aperçu seulement : rien ne part. confirmer true envoie. Un billet déjà parti vers le même numéro ne repart pas, sauf forcer true. Sans billet_voyage ni train_billet approuvé, rien ne part. Les SID se lisent dans crm_whatsapp_content_sids, puis TWILIO_CONTENT_BILLET_VOYAGE et TWILIO_CONTENT_TRAIN_BILLET. L’ancien SID train_billet refusé n’est pas utilisé. L’envoi, y compris l’échec, est au journal. Le téléphone n’est pas renvoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(40).optional().describe("Référence TB-AAAA-NNNN"),
      voyageur_id: z.string().trim().max(80).optional().describe("Voyageur du dossier. Omis : tous les voyageurs joignables"),
      document_id: z.string().trim().max(80).optional().describe("Un seul billet PDF. Omis : tous les billets du dossier"),
      forcer: z.boolean().optional().describe("true pour renvoyer un billet déjà parti vers ce numéro"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(
        args,
        {
          action: "envoyer_billet_whatsapp",
          dossier_id: args.dossier_id,
          reference: args.reference,
          voyageur_id: args.voyageur_id,
          document_id: args.document_id,
          modele: "billet_voyage",
        },
        () => envoyerBilletWhatsapp(args)
      ),
  },
  {
    name: "creer_dossier",
    write: true,
    description:
      "Crée un dossier pour un client déjà en fiche. Destination, dates, notes. titre est facultatif : sans titre, le nom du séjour est la destination (la ville, pas le nom de l’hôtel). Une correspondance aérienne (moins de 24 h, sans hôtel) n’est pas la destination. Le titre et la destination ne citent pas le domicile (ville de départ, retour d’un aller-retour, ville de la fiche). Un aller simple vers une ville où l’on reste garde cette ville. Aller-retour = ville où l’on fait demi-tour. La société de la fiche est facturée par défaut : l’unique société, ou la première s’il y en a plusieurs. societe_id en choisit une autre. particulier : true laisse le séjour particulier. Sans société sur la fiche, le séjour reste particulier. facturer_societe sans société est une erreur. Le statut est non_visible : le client ne le voit pas. Aucune invitation, aucun message. Renvoie l’identifiant et la référence TB-AAAA-NNNN.",
    input: {
      client_id: z.string().trim().describe("Identifiant du client"),
      titre: z
        .string()
        .trim()
        .max(200)
        .optional()
        .describe("Titre du séjour. Sans titre, la destination devient le nom"),
      destination: z.string().trim().max(200).optional().describe("Destination"),
      date_depart: z.string().trim().max(40).optional().describe("Départ, AAAA-MM-JJ"),
      date_retour: z.string().trim().max(40).optional().describe("Retour, AAAA-MM-JJ"),
      notes: z.string().trim().max(5000).optional().describe("Note visible par le client une fois le séjour montré"),
      notes_internes: z.string().trim().max(5000).optional().describe("Note interne, jamais côté client"),
      devise: z.string().trim().max(12).optional().describe("Devise du dossier, 3 lettres. EUR si omise. THB reste THB"),
      societe_id: z.string().trim().max(80).optional().describe("Société de facturation déjà sur la fiche"),
      particulier: z
        .boolean()
        .optional()
        .describe("Séjour particulier, même si la fiche a une société. Sinon la société est facturée"),
      facturer_societe: z
        .boolean()
        .optional()
        .describe("Demande explicite de facturer la société. Erreur s’il n’y en a aucune"),
      prix_forfait: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Prix forfait du voyage, saisi une fois. Nécessite la colonne en base"),
    },
    run: (args) => createDossier(args),
  },
  {
    name: "ajouter_voyageur",
    write: true,
    description:
      "Ajoute un voyageur au dossier et à la liste du client. La correspondance est le prénom (le début des prénoms), le nom de naissance ou d’usage, et la date de naissance. Jamais le seul nom de famille. Une autre date, ou aucun compagnon exact, crée un accompagnant : on ne met pas à jour un autre voyageur sans compagnon_id. Le nom d’usage et le premier prénom rattachent un compagnon déjà en fiche quand la date concorde (Victoria Boukris = Victoria Marie Tetard, nom d’usage Boukris). Plusieurs homonymes : celui qui a un passeport, sinon il faut compagnon_id. Civilité, prénoms, nom, naissance, nationalité, téléphone. Le passeport est enregistré comme sur la fiche. Le numéro n’est pas renvoyé. L’e-mail n’ouvre pas de compte et n’est pas enregistré. Aucun message.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      compagnon_id: z.string().trim().max(80).optional().describe("Compagnon déjà en fiche. Prénoms et nom deviennent facultatifs"),
      prenoms: z.string().trim().optional().describe("Prénoms. Le premier suffit pour reconnaître un compagnon"),
      nom: z.string().trim().optional().describe("Nom de naissance ou nom d’usage"),
      civilite: z.string().trim().max(40).optional().describe("Monsieur, Madame ou autre"),
      sexe: z.string().trim().max(20).optional().describe("M, F ou X"),
      date_naissance: z.string().trim().max(40).optional().describe("Naissance, AAAA-MM-JJ"),
      lieu_naissance: z.string().trim().max(120).optional().describe("Lieu de naissance"),
      nationalite: z.string().trim().max(80).optional().describe("Nationalité, code ou nom. Pas le pays du passeport"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone"),
      email: z.string().trim().max(200).optional().describe("E-mail, contrôlé mais non enregistré"),
      passeport: z
        .object({
          numero: z.string().trim().max(40).optional().describe("Numéro. Il n’est pas renvoyé"),
          delivrance: z.string().trim().max(40).optional().describe("Délivrance, AAAA-MM-JJ"),
          expiration: z.string().trim().max(40).optional().describe("Expiration, AAAA-MM-JJ"),
          autorite: z.string().trim().max(160).optional().describe("Autorité de délivrance"),
          pays: z.string().trim().max(80).optional().describe("Pays de délivrance, pas la nationalité"),
        })
        .optional()
        .describe("Passeport, enregistré comme sur la fiche"),
    },
    run: (args) => addVoyageur(args),
  },
  {
    name: "modifier_voyageur",
    write: true,
    description:
      "Modifie un voyageur déjà sur le dossier, par voyageur_id (crm_booking_travelers, celui de fiche_dossier), même s’il n’est pas un compagnon de la fiche. Prénoms, nom, nom d’usage, date de naissance, lieu de naissance, sexe, nationalité, téléphone, e-mail, lien, fidélité. Le nom est recopié sur les cartes hôtel et vol où ce voyageur apparaît : les autres voyageurs, les clés, les sièges et les numéros de billet restent. pays_passeport choisit le livret (IL, FR). Un second pays ajoute un passeport, il ne remplace pas le premier. Plusieurs livrets : le numéro, la délivrance ou l’expiration exigent pays_passeport. Le numéro n’est pas renvoyé. rattacher_fiche true l’ajoute comme accompagnateur. Si un homonyme est déjà sur la fiche, ou si le nom est celui du titulaire, la réponse cite les compagnons et n’en crée pas : compagnon_id lie celui-là, nouveau true en crée un autre. Rien n’est fusionné tout seul. Ce n’est pas compagnon_id à la place de voyageur_id : ajouter_voyageur refuse un voyageur_id. L’e-mail d’un accompagnateur est un contact, il n’ouvre pas de compte. L’e-mail du titulaire ne change pas ici (mettre_a_jour_client). Sans compagnon, le téléphone, l’e-mail et la fidélité attendent rattacher_fiche. Si la ligne est le titulaire, la renommer renomme sa fiche et son passeport. detacher_titulaire true avec compagnon_id détache la ligne du titulaire et la rattache à cet accompagnant (déjà sur la fiche, ou créé par fiche_vers_accompagnant) : la fiche du titulaire et son passeport ne changent pas. Aucun message.",
    input: {
      voyageur_id: z.string().trim().describe("Identifiant du voyageur sur le séjour"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier, pour vérifier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, pour vérifier"),
      prenoms: z.string().trim().max(120).optional().describe("Prénoms"),
      nom: z.string().trim().max(80).optional().describe("Nom"),
      nom_usage: z.string().trim().max(80).optional().describe("Nom d’usage"),
      lien: z.string().trim().max(40).optional().describe("Lien avec le titulaire"),
      civilite: z.string().trim().max(40).optional().describe("Monsieur, Madame ou autre"),
      sexe: z.string().trim().max(20).optional().describe("M, F ou X"),
      date_naissance: z.string().trim().max(40).optional().describe("Naissance, AAAA-MM-JJ"),
      nationalite: z.string().trim().max(80).optional().describe("Nationalité, code ou nom"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone"),
      email: z.string().trim().max(200).optional().describe("E-mail de contact d’un accompagnateur. Pas celui du titulaire"),
      programme: z.string().trim().max(40).optional().describe("Programme : Flying Blue, Marriott Bonvoy, ALL Accor…"),
      numero_fidelite: z.string().trim().max(40).optional().describe("Numéro du programme. Il n’est pas un numéro de passeport"),
      lieu_naissance: z.string().trim().max(120).optional().describe("Lieu de naissance"),
      pays_passeport: z.string().trim().max(80).optional().describe("Pays émetteur du livret (IL, FR). Pas la nationalité. Un autre pays ajoute un livret"),
      delivrance: z.string().trim().max(40).optional().describe("Délivrance du passeport, AAAA-MM-JJ"),
      expiration: z.string().trim().max(40).optional().describe("Expiration du passeport, AAAA-MM-JJ"),
      numero: z.string().trim().max(40).optional().describe("Numéro du passeport. Il n’est ni lu ni renvoyé"),
      rattacher_fiche: z
        .boolean()
        .optional()
        .describe("true : ajoute ce voyageur comme accompagnateur de la fiche. Un homonyme est cité, pas fusionné"),
      compagnon_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Accompagnateur déjà en fiche à lier. Pas un voyageur_id"),
      nouveau: z
        .boolean()
        .optional()
        .describe("true : crée un accompagnateur même si un homonyme est déjà sur la fiche"),
      detacher_titulaire: z
        .boolean()
        .optional()
        .describe("true : la ligne n’est plus le titulaire. compagnon_id reçoit la ligne. La fiche du titulaire et son passeport ne changent pas"),
    },
    run: (args) => updateVoyageur(args),
  },
  {
    name: "infos_voyage_whatsapp",
    write: true,
    description:
      "Coche ou décoche « Reçoit les infos voyage WhatsApp » pour un conjoint voyageur du dossier. La case est cochée par défaut. actif false la retire pour ce dossier seulement. Réservé au lien conjoint (épouse, époux, mari, femme) avec un téléphone. Aucun message, aucune invitation, aucun accès au compte.",
    input: {
      voyageur_id: z.string().trim().describe("Identifiant du voyageur sur le séjour"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier, pour vérifier"),
      actif: z.boolean().describe("true : la case est cochée. false : ce dossier ne part plus vers ce conjoint"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const id = String(args.voyageur_id || "").trim();
      if (!id) throw new McpWriteError("Indiquez le voyageur.");
      if (typeof args.actif !== "boolean") throw new McpWriteError("Indiquez actif, vrai ou faux.");
      const result = await setSpouseTravelWhatsapp(createServiceClient(), {
        travelerId: id,
        bookingId: typeof args.dossier_id === "string" ? args.dossier_id.trim() : null,
        enabled: args.actif,
        staffId: currentMcpAccess().staff?.id || null,
      });
      if (!result.ok) throw new McpWriteError(result.error);
      return { voyageur_id: result.voyageur_id, actif: result.actif, envoye: false };
    },
  },
  {
    name: "retirer_voyageur",
    write: true,
    description:
      "Retire un voyageur du séjour et des passagers de toutes les cartes. Le nombre de billets est recalculé sur les vrais numéros, sinon sur les passagers restants. Le frais de billeterie suit le nombre de voyageurs. Le compagnon reste sur la fiche. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      voyageur_id: z.string().trim().max(80).optional().describe("Identifiant du voyageur sur le séjour"),
      compagnon_id: z.string().trim().max(80).optional().describe("Compagnon à retirer de ce séjour"),
    },
    run: (args) => removeVoyageur(args),
  },
  {
    name: "fusionner_compagnon",
    write: true,
    description:
      "Reprend les séjours d’un compagnon sans pièce sur le compagnon conservé, puis retire le doublon. Un compagnon qui a un passeport ou une autre pièce n’est pas retiré. Aucun message.",
    input: {
      garder_id: z.string().trim().describe("Compagnon conservé"),
      retirer_id: z.string().trim().describe("Doublon sans pièce"),
    },
    run: (args) => mergeCompagnon(args),
  },
  {
    name: "supprimer_compagnon",
    write: true,
    destructive: true,
    description:
      "Supprime un accompagnateur de la fiche et ses pièces d’identité, fichiers compris, comme le bouton Retirer. Réservé aux administrateurs. confirmer est le nom complet (prénoms et nom, casse et accents indifférents). S’il est voyageur sur un dossier, refus en listant les dossiers. retirer_des_dossiers true retire d’abord les lignes voyageur. Les réservations, les paiements, les factures et le grand livre ne sont pas modifiés. Aucun numéro de pièce, aucun message.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      compagnon_id: z.string().trim().max(80).describe("Identifiant de l’accompagnateur"),
      confirmer: z.string().trim().max(200).describe("Nom complet de l’accompagnateur, pour confirmer"),
      retirer_des_dossiers: z
        .boolean()
        .optional()
        .describe("true : le retire d’abord des dossiers où il est voyageur. Sinon, refus si un dossier le cite"),
    },
    run: (args) => supprimerCompagnon(args),
  },
  {
    name: "ajouter_vol",
    write: true,
    description:
      "Ajoute une carte vol au dossier, comme dans l’agence : compagnie, numéro, aéroports, horaires locaux, cabine, PNR, voyageurs, prix, bagages. La carte arrive masquée. Avec un prix, elle est « Avec prix » et aura sa ligne quand le séjour sera montré. Sans prix, ou prix à zéro, elle est « Sans prix » : rien n’est affiché au client et aucune ligne n’est créée. avec_prix exige un montant. sans_prix n’en prend pas. Aucun frais de billeterie n’est ajouté. Une correspondance (arrivée et départ en avion en moins de 24 h, sans hôtel ni autre service sur place) sort du titre et d’une destination qui n’est qu’une liste de villes. Le domicile (départ, retour, ville de la fiche) en sort aussi. Une nuit d’hôtel garde la ville, sauf si c’est seulement le domicile. Un aller simple vers une ville où l’on reste la garde. Une devise différente de celle du dossier reste le prix du document, sans conversion. Même PNR, autre segment : une autre carte. Même vol, même jour, même PNR : la carte déjà là est complétée, sans seconde carte. forcer_doublon true crée quand même, et c’est journalisé. Le séjour caché ne débite pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      compagnie: z.string().trim().describe("Compagnie"),
      numero: z.string().trim().max(20).optional().describe("Numéro de vol"),
      depart_iata: z.string().trim().describe("Aéroport de départ, 3 lettres"),
      arrivee_iata: z.string().trim().describe("Aéroport d’arrivée, 3 lettres"),
      ville_depart: z.string().trim().max(80).optional().describe("Ville de départ, avec la ville d’arrivée"),
      ville_arrivee: z.string().trim().max(80).optional().describe("Ville d’arrivée, avec la ville de départ"),
      depart: z.string().trim().describe("Décollage local, AAAA-MM-JJTHH:mm"),
      arrivee: z.string().trim().describe("Arrivée locale, AAAA-MM-JJTHH:mm"),
      decalage_jour: z.number().optional().describe("Jours à ajouter si l’arrivée est encore le jour du départ, 0 à 3"),
      cabine: z.string().trim().max(80).optional().describe("Cabine"),
      pnr: z.string().trim().max(40).optional().describe("PNR"),
      voyageurs: z.array(z.string()).optional().describe("Identifiants des voyageurs du dossier"),
      prix: z.union([z.number(), z.string()]).optional().describe(PRIX_BILLET),
      prix_total: z.union([z.number(), z.string()]).optional().describe(PRIX_GROUPE),
      avec_prix: z.boolean().optional().describe("Avec prix : le prix de vente est obligatoire"),
      sans_prix: z.boolean().optional().describe("Sans prix : aucun prix pour le client, aucune ligne"),
      devise: z.string().trim().max(12).optional().describe("Devise du prix. Celle du dossier si omise"),
      fournisseur: z.string().trim().max(120).optional().describe("Fournisseur"),
      terminal_depart: z.string().trim().max(20).optional().describe("Terminal de départ"),
      terminal_arrivee: z.string().trim().max(20).optional().describe("Terminal d’arrivée"),
      bagages: z
        .union([z.string(), z.array(z.record(z.string(), z.unknown()))])
        .optional()
        .describe("Franchise commune : phrase, ou liste { type soute|cabine|sous_siege, quantite, poids_kg, dimensions }. Absente : rien n’est inventé"),
      bagages_passagers: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .describe("Franchise par passager : { nom, bagages }. À utiliser quand les bagages diffèrent"),
      forcer_doublon: z.boolean().optional().describe("true : crée une seconde carte malgré une réservation déjà au dossier. Journalisé"),
      confirmer_doublon: z.boolean().optional().describe("true : confirme un même hôtel et les mêmes dates sans référence commune"),
    },
    run: (args) => addVol(args),
  },
  {
    name: "modifier_vol",
    write: true,
    description:
      "Corrige une carte vol déjà au dossier : aéroports, horaires locaux, cabine, PNR, voyageurs, prix, bagages. voyageur_ids remplace les passagers de la carte (les voyageur_id de fiche_dossier) et ne change pas le prix. avec_prix exige un montant et crée la ligne. sans_prix retire le prix affiché et la ligne. Un prix à zéro est « Sans prix ». Aucun frais de billeterie n’est ajouté ni retiré. Quand depart_iata et arrivee_iata sont tous les deux connus, l’avertissement sur les codes IATA non imprimés est retiré. effacer_avertissement retire toute lecture douteuse. L’heure saisie reste l’heure de l’aéroport ; le fuseau (Europe/Paris, Asia/Bangkok) est enregistré sur la carte. prix est un billet. prix_total est le total du groupe, gardé au centime, sans prix unitaire imposé. devise omise garde la devise déjà sur la carte (euro par défaut), pas la devise du document fournisseur. Le séjour caché ne débite pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte vol"),
      compagnie: z.string().trim().max(120).optional().describe("Compagnie"),
      numero: z.string().trim().max(20).optional().describe("Numéro de vol"),
      depart_iata: z.string().trim().max(8).optional().describe("Aéroport de départ, 3 lettres"),
      arrivee_iata: z.string().trim().max(8).optional().describe("Aéroport d’arrivée, 3 lettres"),
      ville_depart: z.string().trim().max(80).optional().describe("Ville de départ, avec la ville d’arrivée"),
      ville_arrivee: z.string().trim().max(80).optional().describe("Ville d’arrivée, avec la ville de départ"),
      depart: z.string().trim().max(40).optional().describe("Décollage local, AAAA-MM-JJTHH:mm"),
      arrivee: z.string().trim().max(40).optional().describe("Arrivée locale, AAAA-MM-JJTHH:mm"),
      decalage_jour: z.number().optional().describe("Jours à ajouter si l’arrivée est encore le jour du départ, 0 à 3"),
      cabine: z.string().trim().max(80).optional().describe("Cabine"),
      pnr: z.string().trim().max(40).optional().describe("PNR"),
      forcer_doublon: z.boolean().optional().describe("true : autorise une carte qui recoupe une réservation déjà au dossier. Journalisé"),
      voyageur_ids: z
        .array(z.string())
        .optional()
        .describe("Identifiants des voyageurs du dossier. Remplace les passagers de la carte"),
      voyageurs: z.array(z.string()).optional().describe("Même liste que voyageur_ids. Omis : les billets déjà sur la carte restent"),
      prix: z.union([z.number(), z.string()]).optional().describe(PRIX_BILLET),
      prix_total: z.union([z.number(), z.string()]).optional().describe(PRIX_GROUPE),
      avec_prix: z.boolean().optional().describe("Avec prix : le prix de vente est obligatoire"),
      sans_prix: z.boolean().optional().describe("Sans prix : aucun prix pour le client, la ligne de vente est retirée"),
      devise: z.string().trim().max(12).optional().describe("Devise du prix. Celle du dossier si omise"),
      fournisseur: z.string().trim().max(120).optional().describe("Fournisseur"),
      terminal_depart: z.string().trim().max(20).optional().describe("Terminal de départ. Vide pour l’effacer"),
      terminal_arrivee: z.string().trim().max(20).optional().describe("Terminal d’arrivée. Vide pour l’effacer"),
      effacer_avertissement: z
        .boolean()
        .optional()
        .describe("Retire la lecture douteuse de cette carte, y compris l’avertissement sur les codes IATA"),
      bagages: z
        .union([z.string(), z.array(z.record(z.string(), z.unknown())), z.null()])
        .optional()
        .describe("Franchise commune. null retire les bagages. Omis : la franchise déjà là reste"),
      bagages_passagers: z
        .union([z.array(z.record(z.string(), z.unknown())), z.null()])
        .optional()
        .describe("Franchise par passager. null retire les bagages"),
    },
    run: (args) => updateVol(args),
  },
  {
    name: "retirer_passager_vol",
    write: true,
    description:
      "Retire un seul nom de passager d’une carte vol (carte_id). nom, ou prenom et nom, doit correspondre exactement au nom stocké, au nom affiché par fiche_dossier, ou au nom complet. Un fragment, un nom absent ou plusieurs correspondances sont refusés, avec la liste des passagers. Un nom qui n’est pas un voyageur du dossier peut être retiré. Les autres passagers, leurs billets, le nombre de billets, le prix, le PNR et le grand livre restent. Si le nom correspond à un voyageur du dossier, l’aperçu le dit : le voyageur reste sur le séjour. Sans confirmer, aperçu seulement. confirmer true écrit. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte vol"),
      nom: z.string().trim().max(160).optional().describe("Nom du passager, tel qu’il est écrit ou affiché"),
      prenom: z.string().trim().max(80).optional().describe("Prénom, avec le nom"),
      confirmer: z.boolean().optional().describe("true pour écrire. Sans cela, aperçu seulement"),
    },
    run: (args) => retirerPassagerVol(args),
  },
  {
    name: "retirer_carte",
    write: true,
    description:
      "Retire une carte du dossier et ses justificatifs (pièces liées par la carte ou comme document source). Une pièce encore liée à une autre carte du dossier reste attachée à cette carte. Le retrait est restaurable : le fichier n’est pas effacé du stockage. Les frais de billeterie ne sont pas recréés, et leur débit au grand livre est annulé. Le séjour caché ne débite pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte"),
    },
    run: (args) => removeCarte(args),
  },
  {
    name: "retablir_carte",
    write: true,
    selfJournal: true,
    description:
      "Rétablit une carte marquée Remplacée (lifecycle superseded) : elle redevient active et superseded_by redevient vide. dossier_id ou reference, carte_id. Sans confirmer, aperçu. confirmer true écrit. visible_to_client ne change pas. Aucun message. Pas de débit tant que la carte est cachée. Une carte qui n’est pas remplacée est refusée.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte remplacée"),
      confirmer: z.boolean().optional().describe("true pour écrire. Sans cela, aperçu seulement"),
    },
    run: (args) => retablirCarte(args),
  },
  {
    name: "definir_visibilite_carte",
    write: true,
    description:
      "Montre ou cache une seule carte du dossier (vol, hôtel, frais ou autre prestation), et peut cocher ou décocher « Inclure dans les transactions ». visible vrai la montre au client, faux la cache ; omis, la visibilité ne change pas. inclure_transactions vrai crée ou rétablit le débit, faux l’annule, sur la même ligne. Le prix est le total exact si la carte porte un total de groupe. Ne publie pas le carnet et n’envoie rien : ni e-mail, ni WhatsApp. Sur un carnet déjà montré, un brouillon est préparé ; l’agence l’envoie en un clic. Le grand livre est recalculé comme à l’enregistrement d’une carte dans l’agence, sans doublon. Le séjour caché ne débite pas. Une carte non incluse dans les transactions ne crée pas de ligne.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte"),
      visible: z.boolean().optional().describe("vrai : montrée au client. faux : cachée. Omis : la visibilité ne change pas"),
      inclure_transactions: z
        .boolean()
        .optional()
        .describe("Case « Inclure dans les transactions ». vrai coche, faux décoche. Omis : la case ne change pas"),
    },
    run: (args) => setCarteVisibilite(args),
  },
  {
    name: "preparer_message_carnet",
    write: true,
    description:
      "Prépare le message WhatsApp d’un dossier déjà montré au client : les prestations ajoutées au carnet, en une phrase, avec le lien. Plusieurs prestations tiennent dans un seul brouillon. carte_ids limite la phrase à ces cartes, sinon toutes les prestations déjà montrées. Rien n’est envoyé : l’agence l’envoie en un clic. Pas de prix, pas de commission, pas de fournisseur.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_ids: z
        .array(z.string())
        .optional()
        .describe("Cartes à citer. Omis : les prestations déjà montrées dans le carnet"),
    },
    run: (args) => prepareCarnetMessage(args),
  },
  {
    name: "ajouter_hotel",
    write: true,
    description:
      "Ajoute une carte hôtel, masquée. Sans prix, elle est « Sans prix ». Un prix la passe « Avec prix » et crée sa ligne quand le séjour est montré. avec_prix exige un montant. Nom, ville, pays, dates, chambre, pension, inclus, confirmation, fournisseur, prix (THB compris), adresse, heures d’arrivée et de départ, photos https et texte d’annulation s’ils sont indiqués. Si la pension ou les inclus disent le petit-déjeuner, la carte le garde (inclus ou non inclus). Même référence et même séjour : la carte existante est complétée, la réponse le dit, la visibilité ne change pas. Un prix de vente différent est refusé, avec le carte_id. Même hôtel et mêmes dates sans référence commune : confirmer_doublon true. forcer_doublon true crée une seconde carte, journalisé. Le séjour caché ne débite pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      nom: z.string().trim().describe("Nom de l’hôtel"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      pays: z.string().trim().max(80).optional().describe("Pays"),
      arrivee: z.string().trim().describe("Arrivée, AAAA-MM-JJ"),
      depart: z.string().trim().describe("Départ, AAAA-MM-JJ"),
      chambre: z.string().trim().max(120).optional().describe("Type de chambre"),
      pension: z.string().trim().max(120).optional().describe("Pension"),
      inclus: z.union([z.string(), z.array(z.string())]).optional().describe("Inclus, une ligne ou une liste"),
      confirmation: z.string().trim().max(80).optional().describe("Référence de confirmation"),
      fournisseur: z.string().trim().max(120).optional().describe("Fournisseur, ex. Little Emperors"),
      prix: z.union([z.number(), z.string()]).optional().describe("Prix de vente. Absent : Sans prix"),
      avec_prix: z.boolean().optional().describe("Avec prix : le prix de vente est obligatoire"),
      sans_prix: z.boolean().optional().describe("Sans prix : aucun prix pour le client"),
      devise: z.string().trim().max(12).optional().describe("Devise du prix. THB reste THB"),
      annulation: z.string().trim().max(2000).optional().describe("Conditions d’annulation, seulement si elles sont connues"),
      adresse: z.string().trim().max(240).optional().describe("Adresse de l’hôtel"),
      heure_arrivee: z.string().trim().max(5).optional().describe("Heure d’arrivée HH:mm, seulement si elle est connue"),
      heure_depart: z.string().trim().max(5).optional().describe("Heure de départ HH:mm, seulement si elle est connue"),
      photos: z
        .array(
          z.union([
            z.string().trim().max(500),
            z.object({
              url: z.string().trim().max(500).describe("Adresse https de la photo"),
              legende: z.string().trim().max(120).optional().describe("Légende"),
            }),
          ])
        )
        .max(8)
        .optional()
        .describe("Jusqu’à huit photos https de la chambre ou de l’hôtel"),
      voyageurs: z.array(z.string()).optional().describe("Identifiants des voyageurs du dossier"),
      forcer_doublon: z.boolean().optional().describe("true : crée une seconde carte malgré une réservation déjà au dossier. Journalisé"),
      confirmer_doublon: z.boolean().optional().describe("true : confirme un même hôtel et les mêmes dates sans référence commune"),
    },
    run: (args) => addHotel(args),
  },
  {
    name: "fiche_hotel",
    description:
      "Lit la fiche hôtel réutilisable (hors Little Emperors) : contacts par rôle, photos, description, sources, statut à vérifier ou vérifiée. nom et ville, ou carte_id. Lecture seule. Aucun message.",
    input: {
      nom: z.string().trim().max(180).optional().describe("Nom de l’hôtel"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      return lireFicheHotel(createServiceClient(), args);
    },
  },
  {
    name: "enrichir_hotel",
    write: true,
    openWorld: true,
    description:
      "Recherche les informations publiques d’une carte hôtel et alimente la fiche réutilisable. Ne remplit que les champs vides de la carte. forcer_photos true relance les photos et remplace celles déjà posées : une image sous 1000 px de large ou 600 px de haut est écartée, la suivante de la page ou du catalogue est essayée. La réponse contient la fiche (contacts, photos, description, sources, statut). Les e-mails restent à vérifier. La visibilité ne change pas. Aucun message. Sans clé Perplexity, la fiche déjà connue est quand même renvoyée.",
    input: {
      carte_id: z.string().trim().max(80).describe("Identifiant de la carte hôtel"),
      forcer_photos: z
        .boolean()
        .optional()
        .describe("true : remplacer les photos de la carte et de la fiche. Les images trop petites sont ignorées"),
    },
    run: async (args) => {
      const result = await enrichirHotel(args);
      if (result.statut === "introuvable" || result.statut === "pas_hotel") throw new McpWriteError(result.message);
      return result;
    },
  },
  {
    name: "corriger_fiche_hotel",
    write: true,
    description:
      "Corrige les contacts de la fiche hôtel réutilisable, par rôle (réception, réservations, concierge : e-mail et téléphone), le pays, et peut la passer en Vérifiée. fiche_id, ou dossier_id (ou reference) avec carte_id. pays remplit le pays de la fiche. valider true est le bouton Valider : mêmes contrôles, la visibilité de la carte ne change pas, aucun message. Un e-mail ou un téléphone invalide n’écrit rien. Sans valider, un e-mail modifié repasse à vérifier.",
    input: {
      fiche_id: z.string().trim().max(80).optional().describe("Identifiant de la fiche hôtel"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel"),
      hotel: z.string().trim().max(160).optional().describe("Nom de l’hôtel, s’il y en a plusieurs"),
      contacts: z
        .union([
          z
            .array(
              z.object({
                role: z.string().trim().max(40).describe("réception, réservations ou concierge"),
                email: z.string().trim().max(180).optional().describe("E-mail de ce rôle"),
                telephone: z.string().trim().max(40).optional().describe("Téléphone international, ex. +33 1 73 95 60 00"),
              })
            )
            .max(3),
          z.object({
            reception: z.object({ email: z.string().trim().max(180).optional(), telephone: z.string().trim().max(40).optional() }).optional(),
            reservations: z.object({ email: z.string().trim().max(180).optional(), telephone: z.string().trim().max(40).optional() }).optional(),
            concierge: z.object({ email: z.string().trim().max(180).optional(), telephone: z.string().trim().max(40).optional() }).optional(),
          }),
        ])
        .optional()
        .describe("Contacts à corriger. Les rôles omis ne changent pas"),
      pays: z.string().trim().max(80).optional().describe("Pays de la fiche réutilisable"),
      valider: z.boolean().optional().describe("true : passe la fiche en Vérifiée, comme le bouton Valider"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const result = await corrigerFicheHotel(createServiceClient(), args);
      if (!result.ok) throw new McpWriteError(result.message);
      return result;
    },
  },
  {
    name: "modifier_hotel",
    write: true,
    description:
      "Corrige une carte hôtel déjà au dossier : hôtel, ville, pays, téléphone, dates, chambres, régime, confirmations, voyageurs, coût net, conditions d’annulation, avantages, notes. Si le régime ou les avantages disent le petit-déjeuner, la carte le garde (inclus ou non inclus). Le prix de vente ne change que si prix est indiqué, y compris égal au coût net, sans marge. Un prix pose la carte Avec prix ; zéro la remet Sans prix. Un coût net saisi à la main en devise (MAD) garde l’euro indiqué : aucun taux n’est inventé. reference_le remplit le coût net et le prix de vente avec le montant Little Emperors, dans sa devise, et calcule l’équivalent en euros (cours BCE du jour de la réservation, sinon du jour de l’import ; pour l’AED, le SAR, le QAR et les autres parités fixes sur le dollar, cours BCE EUR/USD multiplié par la parité officielle). Le taux, sa date, sa méthode et sa source sont enregistrés. Cours indisponible : équivalent vide, avertissement journalisé et renvoyé, aucun taux inventé. Un prix de vente déjà différent de 0 est conservé, sauf forcer_prix true. Le dossier Visible suit le recalcul habituel du grand livre : la ligne existante est mise à jour, aucune écriture supplémentaire n’est créée. La visibilité ne change pas. Aucun message. effacer_avertissement retire la lecture douteuse sans remplacer les autres détails.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().describe("Identifiant de la carte hôtel"),
      nom: z.string().trim().max(160).optional().describe("Nom de l’hôtel"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      pays: z.string().trim().max(80).optional().describe("Pays"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone international de l’hôtel, ex. +359 88 449 3924"),
      adresse: z.string().trim().max(240).optional().describe("Adresse"),
      arrivee: z.string().trim().max(10).optional().describe("Arrivée, AAAA-MM-JJ"),
      depart: z.string().trim().max(10).optional().describe("Départ, AAAA-MM-JJ"),
      chambre: z.string().trim().max(120).optional().describe("Chambre, s’il n’y en a qu’une"),
      chambres: z
        .array(
          z.union([
            z.string().trim().max(120),
            z.object({
              type: z.string().trim().max(120).optional().describe("Type de chambre"),
              regime: z.string().trim().max(120).optional().describe("Régime de cette chambre"),
              confirmation: z.string().trim().max(80).optional().describe("Confirmation hôtel de cette chambre"),
              voyageurs: z.string().trim().max(240).optional().describe("Voyageurs de cette chambre"),
            }),
          ])
        )
        .max(8)
        .optional()
        .describe("Chambres de la carte"),
      pension: z.string().trim().max(120).optional().describe("Régime, ex. petit-déjeuner"),
      regime: z.string().trim().max(120).optional().describe("Régime, comme pension"),
      confirmation: z.string().trim().max(80).optional().describe("Confirmation. Le numéro déjà sur la carte reste"),
      confirmations: z.array(z.string().trim().max(80)).max(8).optional().describe("Confirmations hôtel"),
      voyageurs: z.array(z.string()).optional().describe("Identifiants des voyageurs du dossier"),
      fournisseur: z.string().trim().max(120).optional().describe("Fournisseur"),
      prix_net: z.union([z.number(), z.string()]).optional().describe("Coût net fournisseur. Ce n’est pas le prix de vente"),
      devise_net: z.string().trim().max(12).optional().describe("Devise du coût net, ex. MAD. EUR si omise"),
      prix_net_eur: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Équivalent en euros du coût net, s’il est connu. Aucun taux n’est inventé"),
      prix: z
        .union([z.number(), z.string()])
        .optional()
        .describe("Prix de vente client. Absent : le prix de vente ne change pas. Peut être égal au coût net, sans marge. Zéro est accepté"),
      devise: z.string().trim().max(12).optional().describe("Devise du prix de vente. Celle du dossier si omise"),
      annulation: z.union([z.string(), z.array(z.string())]).optional().describe("Conditions d’annulation, seulement si elles sont connues"),
      avantages: z.union([z.string(), z.array(z.string())]).optional().describe("Avantages, une ligne ou une liste"),
      notes: z.string().trim().max(2000).optional().describe("Notes de la carte"),
      precheckin_url: z.string().trim().max(400).optional().describe("Lien https de pré-check-in hôtel, visible au client"),
      forcer_doublon: z.boolean().optional().describe("true : autorise une carte hôtel qui recoupe une réservation déjà facturée. Journalisé"),
      reference_le: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe(
          "Référence Little Emperors. Remplit le coût net et le prix de vente avec le montant de l’API, converti en euros. Un prix de vente déjà différent de 0 est conservé, sauf forcer_prix"
        ),
      forcer_prix: z
        .boolean()
        .optional()
        .describe("Avec reference_le : remplace un prix de vente déjà saisi et différent de 0"),
      effacer_avertissement: z
        .boolean()
        .optional()
        .describe("Retire la lecture douteuse de cette carte, sans remplacer les autres détails et sans changer la visibilité"),
    },
    run: (args) => updateHotel(args),
  },
  {
    name: "poser_photo_hotel",
    write: true,
    description:
      "Pose une photo choisie sur une carte hôtel (carte_id) ou une fiche hôtel réutilisable (fiche_id), ou les deux. url est une adresse https qui doit répondre 200 avec une image. Une photo déjà présente n’est pas recopiée. La visibilité ne change pas. Aucun message.",
    input: {
      carte_id: z.string().trim().max(80).optional().describe("Carte hôtel"),
      fiche_id: z.string().trim().max(80).optional().describe("Fiche hôtel réutilisable"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier, avec carte_id"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, avec carte_id"),
      url: z.string().trim().max(500).describe("URL https de la photo"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const result = await poserPhotoHotel(createServiceClient(), args);
      if (!result.ok) throw new McpWriteError(result.message);
      return result;
    },
  },
  {
    name: "ajouter_accueil_vip",
    write: true,
    description:
      "Ajoute un accueil VIP collé à un vol du dossier. Chaque étape (arrivée, départ) exige le vol correspondant : l’aéroport et l’heure sont ceux de ce vol, et suivent le vol s’il change. Un aller-retour se relie à deux vols. Le prix est facultatif. Le séjour caché ne débite pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      fournisseur: z.string().trim().describe("Prestataire, ex. Coral Thailand"),
      type: z.string().trim().describe("arrivée, départ ou aller-retour"),
      vol_arrivee: z.string().trim().max(80).optional().describe("Vol d’arrivée du dossier. Obligatoire pour une arrivée ou un aller-retour"),
      vol_depart: z.string().trim().max(80).optional().describe("Vol de départ du dossier. Obligatoire pour un départ ou un aller-retour"),
      passagers: z.union([z.number(), z.string()]).describe("Nombre de voyageurs"),
      bagages: z.union([z.number(), z.string()]).describe("Nombre de bagages"),
      hotline: z.string().trim().max(40).optional().describe("Téléphone du prestataire"),
      email: z.string().trim().max(200).optional().describe("E-mail du prestataire"),
      confirmation: z.string().trim().max(80).optional().describe("Référence de réservation"),
      informations: z.string().trim().describe("Texte à montrer au client, listes à puces conservées"),
      prix: z.union([z.number(), z.string()]).optional().describe("Prix vendu, facultatif"),
      devise: z.string().trim().max(12).optional().describe("Devise du prix. Celle du dossier si omise"),
      document_id: z.string().trim().max(80).optional().describe("Confirmation déjà déposée sur le dossier"),
    },
    run: (args) => addAccueilVip(args),
  },
  {
    name: "classer_courrier_hotel",
    write: true,
    selfJournal: true,
    description:
      "Classe un fil d’hôtel déjà parti, sans envoyer d’e-mail. Le classement (date, auteur, note facultative) prime sur le statut calculé tant qu’aucun message entrant de l’hôtel n’arrive après. rouvrir true retire le classement et le fil reprend son statut calculé. reference ou dossier_id, demande (Lien de paiement, Transfert, Upgrade et accueil, Pré-check-in, Note de la maison, Concierge, Autre demande). hotel si plusieurs hôtels du dossier ont la même demande. carte_id ou courrier_id ciblent une carte ou un fil. Aucun message n’est envoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, ex. TB-2026-0079"),
      demande: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Lien de paiement, Transfert, Upgrade et accueil, Pré-check-in, Note de la maison, Concierge ou Autre demande"),
      hotel: z.string().trim().max(160).optional().describe("Nom de l’hôtel, si le dossier en a plusieurs"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel"),
      courrier_id: z.string().trim().max(80).optional().describe("Identifiant du fil, à la place de demande"),
      note: z.string().trim().max(500).optional().describe("Note interne facultative. Pas de numéro de carte"),
      rouvrir: z.boolean().optional().describe("vrai : retire le classement. Aucun e-mail"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const access = currentMcpAccess();
      return setHotelCourrierClass(
        createServiceClient(),
        args,
        { staffId: access.staff?.id || null, name: access.staff?.name || "Jeton MCP" },
        { journalPath: "/api/mcp" }
      );
    },
  },
  {
    name: "deplacer_courrier_hotel",
    write: true,
    selfJournal: true,
    description:
      "Déplace un message, ou son fil Gmail, d’une carte hôtel vers une autre carte du même dossier. message_id ou extrait désigne le message. carte_cible est la carte d’arrivée. fil true emporte les messages du même fil Gmail, pas les autres courriers de la carte. Sans confirmer, aperçu : rien n’est écrit. confirmer true écrit. Aucun e-mail. visible_to_client n’est pas modifié.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, ex. TB-2026-0148"),
      message_id: z.string().trim().max(80).optional().describe("Identifiant du message du fil"),
      extrait: z.string().trim().max(300).optional().describe("Extrait unique du message, si message_id est absent"),
      carte_cible: z.string().trim().max(80).describe("Carte hôtel de destination, dans le même dossier"),
      fil: z.boolean().optional().describe("true : tout le fil Gmail de ce message. Sinon ce message seul"),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const access = currentMcpAccess();
      return moveHotelCourrier(
        createServiceClient(),
        args,
        { staffId: access.staff?.id || null, name: access.staff?.name || "Jeton MCP" },
        { journalPath: "/api/mcp" }
      );
    },
  },
  {
    name: "relire_liens_paiement",
    write: true,
    selfJournal: true,
    description:
      "Relit une réponse déjà reçue à une demande de lien de paiement et enregistre le lien, y compris s’il est dans un mail joint (.eml ou .msg). demande_id, ou dossier_id, ou reference. Sans cible : toutes les réponses de lien de paiement qui n’ont pas encore de lien. apercu true par défaut : liste ce qui serait rempli, rien n’est écrit. apercu false écrit le lien manquant, sans doublon et sans remplacer un lien déjà là. remplacer true avec message_id lit ce message Gmail (contact@travelba.fr puis benjamin@travelba.fr), déballe un lien EdgePilot, remplace le lien de la chaîne (même une connexion HERA) et remet le paiement en file. carte_id vise une seule carte hôtel. apercu false est exigé pour écrire. La réponse donne un lien masqué. L’URL complète n’est pas renvoyée. Sans lien : statut « lien introuvable ». Aucun message.",
    input: {
      demande_id: z.string().trim().max(80).optional().describe("Identifiant de la demande de lien de paiement"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier, ex. TB-2026-0347"),
      apercu: z
        .boolean()
        .optional()
        .describe("true par défaut : liste ce qui serait rempli, sans écrire. false enregistre les liens manquants, ou le remplacement si remplacer est true"),
      remplacer: z
        .boolean()
        .optional()
        .describe("true remplace le lien déjà enregistré par celui du message_id et remet le paiement en file"),
      message_id: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("Identifiant Gmail du mail qui contient le nouveau lien"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel, s’il y en a plusieurs"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { relireLiensPaiement } = await import("@/lib/crm/hotel-payment-reread");
      const { recordAgencyJournal } = await import("@/lib/crm/agency-log");
      const access = currentMcpAccess();
      const result = await relireLiensPaiement(createServiceClient(), {
        demandeId: typeof args.demande_id === "string" ? args.demande_id : "",
        dossierId: typeof args.dossier_id === "string" ? args.dossier_id : "",
        reference: typeof args.reference === "string" ? args.reference : "",
        apercu: args.apercu !== false,
        remplacer: args.remplacer === true,
        messageId: typeof args.message_id === "string" ? args.message_id : "",
        carteId: typeof args.carte_id === "string" ? args.carte_id : "",
      });
      if (result.ecrit > 0 && access.staff) {
        await recordAgencyJournal({
          staffId: access.staff.id,
          action: "update",
          entityType: "dossier",
          entityId: result.dossier_id,
          summary: `Liens de paiement relus : ${result.ecrit} enregistré${result.ecrit > 1 ? "s" : ""}.`,
          path: "/api/mcp",
        });
      }
      return result;
    },
  },
  {
    name: "enregistrement_en_ligne",
    write: true,
    description:
      "Enregistrement en ligne d’un vol du dossier. Sans statut : lecture, pour vérifier avant de proposer un enregistrement (statut, heure d’ouverture, qui l’a fait, alerte si c’est ouvert et pas fait). Avec carte_id et statut : met à jour. Statuts : à faire, ouvert, en cours, fait, cartes reçues, envoyées au client. Une carte d’embarquement déjà au dossier passe à cartes reçues, un envoi déjà fait reste envoyées. L’auteur est le bot Enregistrement en ligne. Pas de passeport, pas de MRZ.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte vol. Obligatoire pour changer le statut"),
      statut: z
        .string()
        .trim()
        .max(80)
        .optional()
        .describe("à faire, ouvert, en cours, fait, cartes reçues ou envoyées au client. Omis : lecture seule"),
    },
    run: (args) => enregistrementEnLigne(args),
  },
  {
    name: "envoyer_releve",
    write: true,
    openWorld: true,
    description:
      "Envoie le relevé de compte du client, comme le bouton admin. customer_id. canal whatsapp par défaut. L’e-mail n’est pas ouvert. Le PDF est le même, déposé au coffre, puis envoyé sur WhatsApp : hors des 24 heures, le modèle approuvé TWILIO_CONTENT_RELEVE (en-tête Document) ; dans la fenêtre, le message de session. Chaque essai est écrit dans le journal, y compris un échec. L’auteur est le jeton, pas un collaborateur. La réponse donne twilio_sid et statut. Un second envoi réussi pour le même client dans les cinq minutes est refusé, sauf force. Sans confirmer, aperçu seulement : rien ne part.",
    input: {
      customer_id: z.string().trim().max(80).describe("Identifiant du client"),
      channel: z.enum(["whatsapp", "email"]).optional().describe("whatsapp par défaut. email est refusé : ce canal n’est pas ouvert"),
      force: z.boolean().optional().describe("Renvoie même si un relevé réussi est parti dans les cinq dernières minutes"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      runIfConfirmed(args, { action: "envoyer_releve", customer_id: args.customer_id, channel: args.channel ?? "whatsapp" }, () =>
        envoyerReleve(args)
      ),
  },
  {
    name: "preparer_facture_mb3m",
    write: true,
    openWorld: true,
    description:
      "Prépare la facture MB3M du dossier, comme le bouton Préparer la facture ou Reprendre. dossier_id ou reference (TB-…). Même fonction que le bouton : si la pro forma ouverte a déjà ces lignes, ou si la facture imprimée les couvre déjà, aucune seconde pièce n’est créée. Les crédits postés du client partent en règlements MB3M (reglements : date, montant, numero_mb3m, statut envoye, deja_dans_mb3m ou erreur), d’abord sur la facture CRM puis sur les factures Amadeus. Un règlement déjà saisi dans un autre dossier du même client est lettré pour son reste, le dossier de la facture d’abord. Sans lien CRM, l’avertissement nomme ce règlement. Un vol dont le PNR est déjà une facture MB3M (RefCommand) n’est pas refacturé : vols_amadeus dit « déjà dans MB3M via Amadeus (facture n°…) ». Sans PNR identique, la ligne reste ; suggestions_amadeus ne fait que signaler. La réponse donne statut (preparee, deja_en_place, mise_a_jour, imprimee, avertissement, bloque_lettrage, en_cours, echec), numero_mb3m, lignes (libellé, activité, net, marge), reglements, erreur, avertissement et auteur (le jeton). Un avertissement déjà enregistré (facture Amadeus non déplacée) donne statut avertissement, y compris quand la pièce est déjà en place. Un règlement introuvable alors qu’il reste un montant dû n’est pas une liste vide : reglements porte l’erreur et avertissement la reprend. Un échec MB3M reste dans la réponse, il n’efface pas la pièce. Si la pro forma a déjà un règlement lettré, ou si cette lecture échoue, aucune pièce n’est créée ni annulée : statut bloque_lettrage ou avertissement, erreur vide. La pièce du CRM ne passe pas en échec. N’imprime pas la facture dans MB3M. Sans confirmer, aperçu seulement : aucune pièce n’est créée. Si des lignes ne partent pas, la réponse les liste (dossier, libellé, montant, raison) et n’envoie rien tant que accepter_lignes n’est pas vrai. Si le total envoyé diffère du total CRM sans que ces lignes expliquent l’écart, l’envoi est bloqué.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      confirmer: confirmOpt,
      accepter_lignes: z
        .boolean()
        .optional()
        .describe("Vrai : envoie quand même les lignes listées comme non envoyées. Un écart inexpliqué reste bloqué."),
    },
    run: (args) =>
      runIfConfirmed(args, { action: "preparer_facture_mb3m", dossier_id: args.dossier_id, reference: args.reference }, () =>
        preparerFactureMb3m(args)
      ),
  },
  {
    name: "statut_facture_mb3m",
    description:
      "Lit la facture MB3M déjà enregistrée sur le dossier. dossier_id ou reference. statut : a_preparer, en_cours, echouee, pro_forma, imprimee ou avertissement quand la pièce porte un avertissement (facture Amadeus non déplacée), y compris si elle est déjà en place. numero_mb3m, lignes, erreur de la dernière préparation, avertissement, auteur. Ne prépare rien et n’appelle pas MB3M.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
    },
    run: (args) => statutFactureMb3m(args),
  },
  {
    name: "envoyer_facture",
    write: true,
    openWorld: true,
    selfJournal: true,
    description:
      "Prépare l’envoi de la facture pro forma et la demande de paiement, par e-mail et par WhatsApp. dossier_id ou reference. Sans confirmer, rien n’est envoyé : la réponse donne l’aperçu (reste à payer, échéance, RIB présent ou manquant, lien Stripe s’il existe, message, canaux prêts). confirmer true envoie les canaux demandés. email et whatsapp omettent un canal quand ils sont faux ; omis, les deux sont demandés. Le PDF est joint. Le montant restant dû, le RIB et le lien de paiement sont dans le message. Hors des 24 heures, WhatsApp part avec le modèle approuvé facture_paiement (TWILIO_CONTENT_FACTURE, en-tête Document) ; sinon ce canal est refusé et le modèle à soumettre est décrit. Aucune mention du logiciel de facturation pour le client. L’envoi est noté au journal avec l’auteur (le jeton, ou le membre de la clé). Un second envoi réussi dans les cinq minutes est refusé, sauf force. lien_stripe enregistre un lien Stripe déjà émis pour le dossier ; il n’en crée pas.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      confirmer: z.boolean().optional().describe("Vrai : envoie. Omis ou faux : aperçu seulement"),
      email: z.boolean().optional().describe("E-mail. Omis : demandé. Faux : pas d’e-mail"),
      whatsapp: z.boolean().optional().describe("WhatsApp. Omis : demandé. Faux : pas de WhatsApp"),
      lien_stripe: z.string().trim().max(400).optional().describe("Lien Stripe déjà émis. Vide : retire le lien enregistré"),
      force: z.boolean().optional().describe("Renvoie même si un envoi réussi est parti dans les cinq dernières minutes"),
    },
    run: (args) => envoyerFacture(args),
  },
  {
    name: "sejours_restaurants",
    description:
      "Dossiers en séjour ce soir, heure locale : hôtel, ville, dates, voyageurs, WhatsApp du client (téléphone et s’il peut recevoir un message). couverts vaut toujours 2. Lecture seule. Pas de passeport.",
    run: (args) => sejoursRestaurants(args),
  },
  {
    name: "list_restaurants",
    description:
      "Catalogue restaurants. ville : les fiches de cette ville (pour vérifier qu’une maison n’existe pas déjà avant create_restaurant). restaurant_id : une fiche. q : recherche sur le nom ou la ville. statut : actif, a_valider ou exclu. Chaque fiche porte fiche_complete et champs_manquants (photo de la salle, photo du plat, description, fourchette, lien), selection (pourquoi elle est hors sélection, sinon null) et tous les champs de create_restaurant. Lecture seule. Pas de numéro de carte.",
    input: {
      ville: z.string().trim().max(80).optional().describe("Ville. Seule : filtre la liste"),
      restaurant_id: z.string().trim().max(80).optional().describe("Identifiant : lit une fiche"),
      q: z.string().trim().max(80).optional().describe("Recherche sur le nom ou la ville"),
      statut: z.string().trim().max(20).optional().describe("actif, a_valider ou exclu"),
      page: listPage,
      limite: listLimit,
    },
    run: (args) => listRestaurantsTool(args),
  },
  {
    name: "create_restaurant",
    write: true,
    description:
      "Crée une fiche restaurant. nom et ville obligatoires. Une maison du même nom dans la même ville est refusée (la fiche existante est citée) sauf forcer true. Statut a_valider par défaut : la fiche reste hors sélection tant que l’agence ne l’active pas. categories : la première est la catégorie principale (pizzeria, japonais, francais, incontournable, italien, festif, enfants, terrasse…). Étoilé, gastronomique et prépaiement obligatoire sont exclus et ne peuvent pas être choisis. La réponse porte fiche_complete et champs_manquants. Pas de numéro de carte : empreinte_carte est seulement oui ou non.",
    input: {
      nom: z.string().trim().max(200).describe("Nom"),
      ville: z.string().trim().max(80).describe("Ville"),
      forcer: z.boolean().optional().describe("Crée malgré une fiche du même nom dans la ville"),
      ...RESTAURANT_FIELDS,
    },
    run: (args) => createRestaurantTool(args),
  },
  {
    name: "update_restaurant",
    write: true,
    description:
      "Met à jour une fiche restaurant (restaurant_id). Seuls les champs indiqués changent. statut actif active la fiche (elle entre dans la sélection), a_valider la remet en relecture, exclu la sort avec un motif. Mêmes champs que create_restaurant. La réponse porte fiche_complete et champs_manquants. Pas de numéro de carte.",
    input: {
      restaurant_id: z.string().trim().max(80).describe("Identifiant de la fiche"),
      nom: z.string().trim().max(200).optional().describe("Nom"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      ...RESTAURANT_FIELDS,
    },
    run: (args) => updateRestaurantTool(args),
  },
  {
    name: "tables_restaurant",
    write: true,
    description:
      "Crée ou met à jour une table du soir (A ou B) : restaurant, heure, confirmation, compte (défaut concierge@travelba.fr), statut. Les couverts sont fixés à 2. Garantie : quatre derniers chiffres seulement, jamais le numéro complet. statut annulee ou annuler true passe la table en annulée, avec l’heure et les frais. Un gastronomique, un étoilé ou un prépaiement est refusé.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      date: z.string().trim().max(20).describe("Soir, aaaa-mm-jj"),
      table: z.string().trim().max(2).describe("A ou B"),
      restaurant_id: z.string().trim().max(80).optional(),
      heure: z.string().trim().max(8).optional(),
      couverts: z.union([z.number(), z.string()]).optional().describe("Toujours 2. Un autre nombre est refusé"),
      confirmation: z.string().trim().max(80).optional(),
      compte: z.string().trim().max(200).optional().describe("Défaut concierge@travelba.fr"),
      garantie: z.string().trim().max(8).optional().describe("Quatre derniers chiffres. Jamais le numéro complet"),
      statut: z.string().trim().max(40).optional().describe("a_reserver, reservee, proposee, choisie, a_annuler, annulee, echec"),
      annuler: z.union([z.boolean(), z.string()]).optional().describe("Passe la table en annulée"),
      frais: z.union([z.number(), z.string()]).optional().describe("Frais d’annulation en euros"),
    },
    run: (args) => tablesRestaurant(args),
  },
  {
    name: "choix_restaurant",
    description:
      "Choix du client et envoi de 16 h : pré-message, puis une fiche par restaurant. J’accepte sur l’une passe l’autre à annuler. Lecture seule. date limite à un soir.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      date: z.string().trim().max(20).optional().describe("Soir aaaa-mm-jj. Omis : tous les soirs du dossier"),
    },
    run: (args) => choixRestaurant(args),
  },
  {
    name: "create_restaurant_whatsapp_templates",
    write: true,
    openWorld: true,
    description:
      "Dépose chez Twilio, depuis le serveur et avec ses identifiants, les trois modèles WhatsApp restaurants : restaurant_selection (pré-message), restaurant_proposition (carrousel salle et plat) et restaurant_proposition_carte (avec la carte). Mêmes textes que scripts/create-restaurant-whatsapp-templates.ts. Chaque modèle est soumis à Meta en catégorie UTILITY. Idempotent : un modèle qui porte déjà ce nom est repris, pas dupliqué. Renvoie pour chacun le nom, le content_sid (HX…) et le statut d’approbation. N’envoie aucun WhatsApp. Ne renvoie aucun secret. Le cron utilise un modèle approuvé dès la variable TWILIO_CONTENT_RESTAURANT_* posée, ou le retrouve par son nom si elle ne l’est pas.",
    run: (args) => createRestaurantWhatsappTemplates(args),
  },
  {
    name: "get_restaurant_whatsapp_templates_status",
    openWorld: true,
    description:
      "Statut d’approbation Meta des trois modèles WhatsApp restaurants (restaurant_selection, restaurant_proposition, restaurant_proposition_carte) : nom, content_sid, statut (approved, pending, rejected, unsubmitted, absent), source (variable ou retrouvé par son nom chez Twilio), motif de refus. pret vrai quand les trois sont approuvés. Lecture seule, n’envoie aucun message, ne crée rien.",
    run: (args) => getRestaurantWhatsappTemplatesStatus(args),
  },
  {
    name: "deposer_modeles_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Dépose chez Twilio, depuis le serveur et avec ses identifiants, les modèles espace_client_lien, option_hotel_activee et facture_paiement. Un nom déjà refusé n’est pas repris. Même geste que create_restaurant_whatsapp_templates. Chaque modèle est soumis à Meta en catégorie UTILITY. Idempotent par nom. Le content_sid est écrit dans le réglage crm_whatsapp_content_sids : l’envoi le lit sans redéploiement, et retombe sur la variable du même nom si le réglage est vide. Renvoie nom, content_sid et statut. N’envoie aucun WhatsApp. Ne renvoie aucun secret. Réservé aux administrateurs.",
    run: (args) => deposerModelesWhatsapp(args),
  },
  {
    name: "statut_modeles_whatsapp",
    openWorld: true,
    description:
      "Statut d’approbation Meta de espace_client_lien, option_hotel_activee et facture_paiement : nom, content_sid, statut, source (reglage, env ou retrouvé par son nom). pret vrai quand les trois sont approuvés. Lecture seule. N’envoie aucun message. Réservé aux administrateurs.",
    run: (args) => statutModelesWhatsapp(args),
  },
  {
    name: "deposer_modeles_autorisation_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Dépose chez Twilio, depuis le serveur et avec ses identifiants, les modèles autorisation_validee_document_v2 (PDF) et autorisation_validee_image_v2 (JPEG ou PNG), et conserve les v1. Un nom déjà refusé n’est pas repris. Chaque modèle est soumis à Meta en catégorie UTILITY. Idempotent par nom. Le texte v2 est « Bonjour {{2}}, Bonne nouvelle ! Votre autorisation {{3}} a été validée. Vous la trouverez ci-jointe. Le Concierge ». {{3}} a l’exemple ESTA. Les exemples de média sont https://travelba.fr/api/whatsapp/autorisations/exemple/esta-exemple.pdf et esta-exemple.jpg. Le content_sid est écrit dans le réglage crm_whatsapp_content_sids : l’envoi utilise la v2 dès qu’elle est approuvée, sinon la v1, et retombe sur TWILIO_CONTENT_AUTORISATION_VALIDEE_DOCUMENT_V2, _IMAGE_V2, puis les variables v1. Renvoie nom, content_sid, statut et pret. pret vrai quand les deux v2 sont approuvées. N’envoie aucun WhatsApp. Ne renvoie aucun secret. Réservé aux administrateurs.",
    run: (args) => deposerModelesAutorisationWhatsapp(args),
  },
  {
    name: "statut_modeles_autorisation_whatsapp",
    openWorld: true,
    description:
      "Statut d’approbation Meta de autorisation_validee_document_v2, autorisation_validee_image_v2 et des modèles v1 : nom, content_sid, statut, pret. pret vrai quand les deux v2 sont approuvées. L’envoi utilise alors la v2, sinon la v1. Lecture seule. N’envoie aucun message. Ne renvoie aucun secret. Réservé aux administrateurs.",
    run: (args) => statutModelesAutorisationWhatsapp(args),
  },
  {
    name: "deposer_modeles_message_libre_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Dépose chez Twilio, depuis le serveur et avec ses identifiants, les modèles message_libre_texte, message_libre_document (PDF) et message_libre_image (JPEG ou PNG). Un nom déjà refusé n’est pas repris. Chaque modèle est soumis à Meta en catégorie UTILITY. Idempotent par nom. Le texte est « Bonjour {{1}}, Votre conseiller Travel BA vous adresse ce message : {{2}} Le Concierge » sans pièce, et « Bonjour {{2}}, Votre conseiller Travel BA vous adresse ce message. Vous trouverez le document ci-joint. {{3}} Le Concierge » avec une pièce. Les exemples de média sont https://travelba.fr/api/whatsapp/autorisations/exemple/esta-exemple.pdf et esta-exemple.jpg. Le content_sid est écrit dans crm_whatsapp_content_sids : l’envoi le lit sans redéploiement, et retombe sur TWILIO_CONTENT_MESSAGE_LIBRE_TEXTE, _DOCUMENT ou _IMAGE. Renvoie nom, content_sid, statut et pret. pret vrai quand les trois sont approuvés. N’envoie aucun WhatsApp. Ne renvoie aucun secret. Ce n’est pas le modèle d’autorisation. Réservé aux administrateurs.",
    run: (args) => deposerModelesMessageLibreWhatsapp(args),
  },
  {
    name: "statut_modeles_message_libre_whatsapp",
    openWorld: true,
    description:
      "Statut d’approbation Meta de message_libre_texte, message_libre_document et message_libre_image : nom, content_sid, statut, pret. pret vrai quand les trois sont approuvés. Lecture seule. N’envoie aucun message. Ne renvoie aucun secret. Réservé aux administrateurs.",
    run: (args) => statutModelesMessageLibreWhatsapp(args),
  },
  {
    name: "lister_membres",
    selfJournal: true,
    description:
      "Membres de l’agence : nom, e-mail, rôle, accès ouvert ou coupé. Réservé aux administrateurs (clé nominative admin ou jeton général). Un agent reçoit un refus clair. Lecture.",
    run: () => listerMembres(),
  },
  {
    name: "ajouter_membre",
    write: true,
    selfJournal: true,
    description:
      "Ajoute un membre @travelba.fr, rôle admin ou agent. nom facultatif : à défaut, il est tiré de l’adresse. Envoie l’invitation comme la page Équipe. Réservé aux administrateurs. Le lien n’est pas réécrit au journal.",
    input: {
      email: z.string().trim().max(254).describe("Adresse @travelba.fr"),
      role: z.enum(["admin", "agent"]).describe("admin ou agent"),
      nom: z.string().trim().max(120).optional().describe("Nom affiché. À défaut, déduit de l’adresse"),
    },
    run: (args) => ajouterMembre({ email: str(args, "email"), role: str(args, "role"), nom: str(args, "nom") }),
  },
  {
    name: "changer_role_membre",
    write: true,
    selfJournal: true,
    description:
      "Change le rôle d’un membre : admin ou agent. staff_id de lister_membres. Le dernier administrateur ne peut pas être rétrogradé. Réservé aux administrateurs.",
    input: {
      staff_id: z.string().trim().max(80).describe("Identifiant du membre"),
      role: z.enum(["admin", "agent"]).describe("admin ou agent"),
    },
    run: (args) => changerRoleMembre({ staff_id: str(args, "staff_id"), role: str(args, "role") }),
  },
  {
    name: "desactiver_membre",
    write: true,
    selfJournal: true,
    description:
      "Coupe l’accès d’un membre et ferme ses sessions. staff_id. On ne se désactive pas soi-même. Le dernier administrateur reste. Ses clés API sont refusées tant que l’accès est coupé. Réservé aux administrateurs.",
    input: {
      staff_id: z.string().trim().max(80).describe("Identifiant du membre"),
    },
    run: (args) => desactiverMembre({ staff_id: str(args, "staff_id") }),
  },
  {
    name: "lister_cles_api",
    selfJournal: true,
    description:
      "Clés API nominatives : libellé, préfixe visible, propriétaire, création, dernier usage, révocation, expiration. Jamais la clé en clair. Réservé aux administrateurs.",
    run: () => listerClesApi(),
  },
  {
    name: "creer_cle_api",
    write: true,
    selfJournal: true,
    description:
      "Crée une clé MCP pour un membre de l’agence. staff_id, libelle, expire_le facultatif (AAAA-MM-JJ). La clé en clair n’est renvoyée qu’une fois, dans cle. Réservé aux administrateurs. Le journal ne contient pas la clé.",
    input: {
      staff_id: z.string().trim().max(80).describe("Membre qui portera la clé"),
      libelle: z.string().trim().max(80).describe("Nom de la clé, par exemple Assistant de Raphael"),
      expire_le: z.string().trim().max(10).optional().describe("Expiration AAAA-MM-JJ, fin de jour UTC. Vide : sans expiration"),
    },
    run: (args) =>
      creerCleApi({
        staff_id: str(args, "staff_id"),
        libelle: str(args, "libelle"),
        expire_le: str(args, "expire_le"),
      }),
  },
  {
    name: "revoquer_cle_api",
    write: true,
    selfJournal: true,
    description:
      "Révoque une clé API. cle_id de lister_cles_api. Elle est refusée dès la requête suivante. Réservé aux administrateurs.",
    input: {
      cle_id: z.string().trim().max(80).describe("Identifiant de la clé"),
    },
    run: (args) => revoquerCleApi({ cle_id: str(args, "cle_id") }),
  },
  {
    name: "supprimer_client",
    write: true,
    destructive: true,
    description:
      "Supprime définitivement la fiche, ses dossiers et ses pièces, comme le bouton Supprimer. Réservé aux administrateurs. confirmer est le nom complet du client (casse et accents indifférents). Les virements rapprochés reviennent dans la file. Le numéro de pièce n’est pas renvoyé.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      confirmer: z.string().trim().max(200).describe("Nom complet du client, pour confirmer"),
    },
    run: (args) => supprimerClient(args),
  },
  {
    name: "enregistrer_societes",
    write: true,
    destructive: true,
    description:
      "Enregistre les sociétés de facturation du client, comme Enregistrer sur la fiche. La liste remplace les sociétés : une société absente est retirée, sauf un compte Crédit ou Pro. Pour ajouter une société sans retirer les autres, utiliser ajouter_societe. confirmer true est obligatoire. Même SIRET : la ligne existante est mise à jour.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      confirmer: z.boolean().describe("true pour remplacer la liste"),
      societes: z
        .array(
          z.object({
            id: z.string().trim().max(80).optional().describe("Société déjà là. Absent : création"),
            raison_sociale: z.string().trim().max(300).optional(),
            siret: z.string().trim().max(40).optional(),
            identifiant_entreprise: z.string().trim().max(40).optional().describe("Numéro de registre hors SIRET"),
            tva: z.string().trim().max(40).optional(),
            email: z.string().trim().max(180).optional(),
            adresse: z.string().trim().max(300).optional(),
            code_postal: z.string().trim().max(20).optional(),
            ville: z.string().trim().max(80).optional(),
            pays: z.string().trim().max(80).optional().describe("Code ISO ou nom. Kosovo = XK"),
          })
        )
        .max(12)
        .describe("Sociétés à garder, dans l’ordre"),
    },
    run: (args) => enregistrerSocietes(args),
  },
  {
    name: "ajouter_societe",
    write: true,
    description:
      "Ajoute une société de facturation au client. Les autres sociétés ne changent pas, et les dossiers déjà facturés gardent leur société. La première reste la principale, recopiée sur la fiche. Un SIRET déjà présent est refusé : modifier_societe corrige cette société. Hors France, le SIRET n’est pas exigé : identifiant_entreprise et pays ISO (Kosovo = XK). Le numéro fiscal n’a pas de forme imposée. Le code postal est facultatif. Pas de téléphone sur la société. Aucun message.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      raison_sociale: z.string().trim().max(300).optional().describe("Raison sociale"),
      siret: z.string().trim().max(40).optional().describe("SIRET, 14 chiffres, société française. Déjà présent : refus, sans modification"),
      identifiant_entreprise: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("Identifiant d’entreprise hors SIRET (numéro de registre, NUI)"),
      tva: z.string().trim().max(40).optional().describe("Numéro de TVA ou numéro fiscal. Hors France : aucune forme imposée"),
      email: z.string().trim().max(180).optional().describe("E-mail de facturation"),
      adresse: z.string().trim().max(300).optional().describe("Adresse de facturation"),
      code_postal: z.string().trim().max(20).optional().describe("Code postal. Facultatif hors France"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      pays: z.string().trim().max(80).optional().describe("Pays, code ISO (XK) ou nom (Kosovo, Kosova)"),
    },
    run: (args) => ajouterSociete(args),
  },
  {
    name: "modifier_societe",
    write: true,
    description:
      "Modifie une société de facturation déjà là, par societe_id (celui de fiche_client). Seuls les champs indiqués changent. Les autres sociétés et les dossiers facturés ne bougent pas. Si c’est la société principale, la fiche reprend ses champs. Hors France : identifiant_entreprise, pays ISO, numéro fiscal sans forme imposée, code postal facultatif. Pas de téléphone sur la société. Aucun message.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      societe_id: z.string().trim().max(80).describe("Identifiant de la société, renvoyé par fiche_client"),
      raison_sociale: z.string().trim().max(300).optional().describe("Raison sociale"),
      siret: z.string().trim().max(40).optional().describe("SIRET, 14 chiffres, société française"),
      identifiant_entreprise: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("Identifiant d’entreprise hors SIRET (numéro de registre, NUI)"),
      tva: z.string().trim().max(40).optional().describe("Numéro de TVA ou numéro fiscal. Hors France : aucune forme imposée"),
      email: z.string().trim().max(180).optional().describe("E-mail de facturation"),
      adresse: z.string().trim().max(300).optional().describe("Adresse de facturation"),
      code_postal: z.string().trim().max(20).optional().describe("Code postal. Facultatif hors France"),
      ville: z.string().trim().max(80).optional().describe("Ville"),
      pays: z.string().trim().max(80).optional().describe("Pays, code ISO (XK) ou nom (Kosovo, Kosova)"),
    },
    run: (args) => modifierSociete(args),
  },
  {
    name: "regler_acces_hotels",
    write: true,
    description:
      "Réglage Accès Hôtels de la fiche. actif ouvre ou ferme l’option. mode_reel passe en mode réel (sinon démonstration). reservation_api ouvre la réservation directe par l’API : elle reste fermée sans le mode réel. demande accepter ou refuser traite la demande en attente. Réservé aux administrateurs. Aucun message au client.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      actif: z.boolean().optional().describe("true ouvre l’accès hôtels"),
      mode_reel: z.boolean().optional().describe("true : mode réel. Sinon démonstration"),
      reservation_api: z.boolean().optional().describe("true : réservation directe par l’API. Fermé sans le mode réel"),
      demande: z.enum(["accepter", "refuser"]).optional().describe("Traite la demande d’accès en attente"),
    },
    run: (args) => reglerAccesHotels(args),
  },
  {
    name: "archiver_dossier",
    write: true,
    destructive: true,
    description:
      "Archive le dossier, comme Archiver. Le client ne le voit plus et les débits ouverts sont retirés. confirmer true. On le rouvre avec restaurer_dossier. Ce n’est pas une suppression.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      confirmer: z.boolean().describe("true pour archiver"),
    },
    run: (args) => archiverDossier(args),
  },
  {
    name: "supprimer_dossier",
    write: true,
    destructive: true,
    description:
      "Supprime un dossier créé par erreur. Retire le relevé (débits du séjour), le séjour d’hôtel direct et la réservation Little Emperors. Refus si une carte Pliant liée n’est pas gelée : bloquer_carte_pliant d’abord. confirmer true. Réservé aux administrateurs. Ce n’est pas archiver_dossier.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      confirmer: z.boolean().describe("true pour supprimer"),
    },
    run: (args) => supprimerDossier(args),
  },
  {
    name: "restaurer_dossier",
    write: true,
    description:
      "Rouvre un dossier archivé, comme Réactiver. Le grand livre reprend. Le carnet reste caché tant qu’il n’est pas montré.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
    },
    run: (args) => restaurerDossier(args),
  },
  {
    name: "dupliquer_dossier",
    write: true,
    description:
      "Duplique le dossier, comme Dupliquer : visas, refus et courriers compris. Le nouveau séjour est caché, avec une référence neuve. Aucune invitation, aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
    },
    run: (args) => dupliquerDossier(args),
  },
  {
    name: "cacher_carnet",
    write: true,
    description:
      "Passe le dossier en Non visible, l’inverse de publier_carnet. Le client ne le voit plus et le débit ouvert est retiré. confirmer true. Aucun message. Pour le montrer à nouveau : publier_carnet (Visible).",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      confirmer: z.boolean().describe("true pour cacher"),
    },
    run: (args) => cacherCarnet(args),
  },
  {
    name: "ajouter_carte",
    write: true,
    description:
      "Ajoute une carte au dossier, comme le formulaire d’étape : train, transfert, activité, voiture, bateau, assurance, frais, chauffeur, VIP, visa, enregistrement, dépense, accueil, vol ou hôtel. La carte reste cachée. Le séjour caché ne débite pas. Aucun message. Pour une dépense, prix est en euros : une devise citée dans le titre, par exemple « (39 863,32 MXN) », ne convertit pas ce montant. Une saisie hors euros passe par details.devise. Pour un train, details.voiture et details.places (« Prénom 320, … ») sont recopiés sur chaque passager (voiture, seat). Une place absente reste vide. La visibilité ne change pas. Vol et hôtel détaillés : ajouter_vol et ajouter_hotel. Même référence et même séjour : la carte existante est complétée. forcer_doublon true crée quand même, journalisé. Pas de numéro de pièce ni de carte.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      type: z.string().trim().max(40).describe("train, transfert, activite, frais, depense, vol, hotel…"),
      titre: z.string().trim().max(300).optional(),
      fournisseur: z.string().trim().max(120).optional(),
      confirmation: z.string().trim().max(80).optional(),
      debut: z.string().trim().max(40).optional().describe("Date ou heure locale"),
      fin: z.string().trim().max(40).optional(),
      prix: z.union([z.number(), z.string()]).optional().describe("Montant en euros. Une devise citée dans le titre ne le convertit pas"),
      inclure_transactions: z.boolean().optional(),
      details: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Champs de la carte, sans numéro de pièce. Dépense hors euros : details.devise (ex. MXN) et le montant dans cette devise"),
      forcer_doublon: z.boolean().optional().describe("true : crée une seconde carte malgré une réservation déjà au dossier. Journalisé"),
      confirmer_doublon: z.boolean().optional().describe("true : confirme un même hôtel et les mêmes dates sans référence commune"),
    },
    run: (args) => ajouterCarte(args),
  },
  {
    name: "modifier_carte",
    write: true,
    description:
      "Corrige une carte déjà au dossier (carte_id de fiche_dossier) : titre, fournisseur, confirmation, dates, prix, détails, categorie_mb3m. details est fusionné en profondeur avec les détails déjà là : les clés absentes restent, un objet imbriqué est fusionné, un tableau remplace le tableau. null dans details retire cette clé. effacer est la liste explicite des clés de premier niveau à retirer (effacer: [\"phone\"]). categorie_mb3m vaut automatique ou divers_terrestres. divers_terrestres facture cette ligne en activité 22, fournisseur DIVERS TERRESTRE, et la sort de la retenue billetterie. Le vol reste un vol : itinéraire, enregistrement, carte d’embarquement. fiche_dossier.cartes d’un vol porte categorie_mb3m. effacer_avertissement retire la lecture douteuse sans remplacer les autres détails. Pour un train, details.voiture et details.places (« Prénom 320, … ») sont recopiés sur chaque passager (voiture, seat). Une place absente reste vide. Ne change pas la visibilité et n’envoie rien. Le séjour caché ne débite pas. Vol et hôtel détaillés : modifier_vol et modifier_hotel.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).describe("Identifiant de la carte"),
      titre: z.string().trim().max(300).optional(),
      fournisseur: z.string().trim().max(120).optional(),
      confirmation: z.string().trim().max(80).optional(),
      debut: z.string().trim().max(40).optional(),
      fin: z.string().trim().max(40).optional(),
      prix: z.union([z.number(), z.string()]).optional(),
      categorie_mb3m: z
        .enum(["automatique", "divers_terrestres"])
        .optional()
        .describe("Facture MB3M : automatique, ou divers terrestres (activité 22)"),
      details: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Fusion profonde. null retire la clé. Les clés absentes restent"),
      effacer: z
        .array(z.string().trim().max(80))
        .max(40)
        .optional()
        .describe("Clés de premier niveau à retirer, ex. [\"phone\"]. Sans point"),
      effacer_avertissement: z
        .boolean()
        .optional()
        .describe("Retire la lecture douteuse. Les autres détails restent"),
      forcer_doublon: z.boolean().optional().describe("true : autorise une carte qui recoupe une réservation déjà au dossier. Journalisé"),
    },
    run: (args) => modifierCarte(args),
  },
  {
    name: "valider_lecture",
    write: true,
    selfJournal: true,
    description:
      "Lève la lecture douteuse, comme Vérifié et Tout valider. Sans carte_id, ou avec tout true : toutes les cartes marquées du dossier. carte_id seul : cette carte. needs_review et review_reason partent. Les autres détails restent. La visibilité ne change pas, la carte reste cachée jusqu’à Montrer. Aucun message. La réponse donne les cartes vérifiées et resume pour le journal.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      carte_id: z.string().trim().max(80).optional().describe("Une carte. Omis, ou tout true : toutes les cartes marquées"),
      tout: z.boolean().optional().describe("true : toutes les cartes marquées du dossier, même si carte_id est indiqué"),
    },
    run: async (args) => {
      const result = await validerLecture(args);
      if (result.cartes.length) {
        const access = currentMcpAccess();
        await recordAgencyJournal({
          staffId: access.staff?.id || null,
          action: "update",
          entityType: "dossier",
          entityId: result.dossier_id,
          summary: result.resume,
          diff: { cartes: result.cartes.map((row) => ({ id: row.id, titre: row.titre })) },
          path: "/api/mcp",
        });
      }
      return result;
    },
  },
  {
    name: "reordonner_cartes",
    write: true,
    description:
      "Range les cartes du dossier dans l’ordre indiqué, comme le glisser de l’agence. ordre : les identifiants de cartes, du premier au dernier. Les dépenses ne bougent pas. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      ordre: z.array(z.string().trim().max(80)).min(1).max(80).describe("Identifiants de cartes, dans l’ordre"),
    },
    run: (args) => reordonnerCartes(args),
  },
  {
    name: "deposer_piece_dossier",
    write: true,
    description:
      "Dépose un fichier sur le dossier, ou sur une carte si carte_id est indiqué. Même geste que Documents du dossier. contenu est le fichier en base64. La pièce reste cachée. carte d'embarquement met à jour l’enregistrement. Un .pkpass déjà signé par la compagnie est une carte d’embarquement : le passager, le vol, le siège, la porte et le PNR sont lus au dépôt, rien n’est inventé, le fichier n’est pas re-signé. Pas de numéro de pièce dans la réponse, aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).optional().describe("Carte à laquelle attacher le fichier"),
      type: z.string().trim().max(40).optional().describe("other, ou carte d'embarquement"),
      nom_fichier: z.string().trim().max(180).describe("Nom du fichier, avec l’extension"),
      type_mime: z.string().trim().max(120).optional(),
      contenu: z.string().max(40_000_000).describe("Fichier en base64"),
    },
    run: (args) => deposerPieceDossier(args),
  },
  {
    name: "retirer_piece_dossier",
    write: true,
    destructive: true,
    description:
      "Retire une pièce du dossier sans effacer le fichier. document_id et le dossier (dossier_id ou reference). confirmer true. La pièce sort de la liste et reste masquée au client. restaurer true la remet, avec la visibilité d’avant. Une pièce d’un autre dossier est refusée. N’efface pas une pièce du coffre client.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce du dossier"),
      confirmer: z.boolean().describe("true pour retirer ou restaurer"),
      restaurer: z.boolean().optional().describe("true remet la pièce retirée, sans la montrer si elle était masquée"),
    },
    run: (args) => retirerPieceDossier(args),
  },
  {
    name: "lister_pieces_dossier",
    description:
      "Liste les pièces d’un dossier (dossier_id ou reference TB-AAAA-NNNN). Pour chaque pièce : id, nom, type_mime, taille en octets (null si inconnue), ajoute_le, source (mail, upload ou import), carte rattachée (carte_id, type, libelle, titre) ou null, visibilite (visible ou masquee), email_id du mail d’origine ou null. Pas de contenu, pas d’URL signée. Les pièces retirées sont absentes, sauf inclure_retirees true. Une pièce importée ou déposée reste masquée tant qu’elle n’est pas montrée.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional().describe("Référence TB-AAAA-NNNN"),
      inclure_retirees: z.boolean().optional().describe("true inclut les pièces retirées, marquées retiree"),
    },
    run: (args) => listerPiecesDossier(args),
  },
  {
    name: "lire_piece_dossier",
    signedUrl: true,
    description:
      "Lit une pièce de dossier (document_id), y compris une pièce retirée. Un PDF ou un texte renvoie le texte extrait, numéros de carte et de passeport masqués. Sans texte lisible, une URL signée de dix minutes (url_signee), pas de fichier binaire. Pas d’URL quand le texte est là.",
    input: {
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce du dossier"),
    },
    run: (args) => lirePieceDossier(args),
  },
  {
    name: "rattacher_piece_carte",
    write: true,
    description:
      "Rattache une pièce à une carte du même dossier (document_id, carte_id, dossier_id ou reference). detacher true retire le lien. La visibilité ne change pas. Aucun message. Un billet rattaché à un vol apparaît aussi sur les autres vols du même PNR ou du même numéro de billet, sans copie du fichier. Une carte d’embarquement, une facture ou un voucher d’hôtel reste sur sa carte. Une pièce ou une carte d’un autre dossier est refusée. Une pièce retirée est refusée.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce"),
      carte_id: z.string().trim().max(80).optional().describe("Carte du même dossier"),
      detacher: z.boolean().optional().describe("true retire le lien avec la carte"),
    },
    run: (args) => rattacherPieceCarte(args),
  },
  {
    name: "changer_visibilite_piece",
    write: true,
    description:
      "Montre ou masque une pièce au client (document_id, visible, dossier_id ou reference). visible true la montre, false la masque. Ne publie pas le séjour et n’envoie rien. Une pièce importée ou déposée reste masquée tant que visible n’est pas true. Une pièce d’un autre dossier, ou retirée, est refusée.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce"),
      visible: z.boolean().describe("true montre au client, false masque"),
    },
    run: (args) => changerVisibilitePiece(args),
  },
  {
    name: "deplacer_piece_dossier",
    write: true,
    selfJournal: true,
    description:
      "Déplace une pièce d’un dossier vers un autre (piece_id, ou document_id). Le dossier source : dossier_id ou reference. Le dossier cible : dossier_cible (identifiant ou référence TB-AAAA-NNNN). carte_id facultative : une seule carte, sur le dossier cible ; sans carte, la pièce reste sur le dossier. La visibilité est conservée (masquée reste masquée). Sans confirmer, aperçu. confirmer true copie le fichier et sa vignette vers le dossier cible, met à jour le chemin, et ne retire l’ancien fichier que s’il n’est plus référencé. Le rattachement du mail suit la pièce s’il ne reste plus de pièce de ce mail sur le dossier source. Deux dossiers de clients différents : refus, sauf accepter_client true. Une pièce retirée, ou déjà sur la cible, est refusée. Aucun message.",
    input: {
      piece_id: z.string().trim().max(80).optional().describe("Identifiant de la pièce du dossier"),
      document_id: z.string().trim().max(80).optional().describe("Même identifiant que piece_id"),
      dossier_id: z.string().trim().max(80).optional().describe("Dossier source"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier source"),
      dossier_cible: z.string().trim().max(80).optional().describe("Dossier cible : identifiant ou référence"),
      reference_cible: z.string().trim().max(80).optional().describe("Référence du dossier cible, si dossier_cible est vide"),
      carte_id: z.string().trim().max(80).optional().describe("Carte du dossier cible. Une seule. Vide : la pièce n’est pas sur une carte"),
      confirmer: confirmOpt,
      accepter_client: z.boolean().optional().describe("true si les deux dossiers ne sont pas au même client"),
    },
    run: (args) => deplacerPieceDossier(args),
  },
  {
    name: "pieces_client",
    description:
      "Liste les pièces d’identité de la fiche, du conjoint lié et des accompagnants des deux. client_id. Chaque ligne : document_id (celui de supprimer_piece_client), compagnon_id, titulaire, prénom, nom, type (passeport ou carte_identite), pays, fin (quatre derniers caractères), expire_le, delivrance, a_un_scan. Lecture seule. Le numéro complet n’est pas renvoyé. Aucun message.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
    },
    run: (args) => lirePiecesClient(args),
  },
  {
    name: "supprimer_piece_client",
    write: true,
    destructive: true,
    description:
      "Retire une pièce d’identité de la fiche client (titulaire ou compagnon) et son fichier, comme Retirer cette pièce. Réservé aux administrateurs. document_id et client_id. confirmer true. Ne retire pas une pièce de dossier (retirer_piece_dossier). Le numéro n’est pas renvoyé : au plus les trois derniers caractères (fin). Aucun message.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      document_id: z.string().trim().max(80).describe("Identifiant de la pièce du coffre"),
      confirmer: z.boolean().describe("true pour retirer"),
    },
    run: (args) => supprimerPieceClient(args),
  },
  {
    name: "lire_journal",
    description:
      "Lit le journal de l’agence : qui, quand, quelle action, résumé. entite et id limitent à un client ou un dossier (ouvert à l’agence). Sans cible, le droit Voir le journal est requis. Pas d’export, pas de hash, pas de numéro de pièce.",
    input: {
      entite: z
        .enum(["client", "dossier", "finance", "document", "message", "membre", "reglage", "session", "carte"])
        .optional(),
      id: z.string().trim().max(80).optional().describe("Identifiant de l’entité"),
      action: z.string().trim().max(40).optional().describe("create, update, delete, send…"),
      limite: z.number().int().min(1).max(50).optional(),
    },
    run: (args) => lireJournal(args),
  },
  {
    name: "reactiver_membre",
    write: true,
    selfJournal: true,
    description:
      "Rouvre l’accès d’un membre désactivé, comme le bouton de la page Équipe. staff_id. Réservé aux administrateurs. Les clés révoquées restent révoquées.",
    input: {
      staff_id: z.string().trim().max(80).describe("Identifiant du membre"),
    },
    run: (args) => reactiverMembre({ staff_id: str(args, "staff_id") }),
  },
  {
    name: "reprendre_facture_mb3m",
    write: true,
    openWorld: true,
    destructive: true,
    description:
      "Avoir et nouvelle facture MB3M, seulement si MB3M_ALLOW_CREDIT_NOTE vaut true. Sinon l’outil refuse : le CRM n’émet pas d’avoir et n’imprime pas la pièce. dossier_id ou reference. N’imprime pas la nouvelle pièce dans MB3M. La réponse donne le numéro d’avoir et le nouveau numéro. Sans confirmer, aperçu seulement : aucun avoir n’est émis.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const { MB3M_CREDIT_NOTE_REFUSAL, mb3mCreditNoteAllowed } = await import("@/lib/crm/mb3m");
      if (!mb3mCreditNoteAllowed()) throw new McpWriteError(MB3M_CREDIT_NOTE_REFUSAL);
      return runIfConfirmed(args, { action: "reprendre_facture_mb3m", dossier_id: args.dossier_id, reference: args.reference }, () =>
        reprendreFactureMb3m(args)
      );
    },
  },
  {
    name: "creer_fiche_mb3m",
    write: true,
    openWorld: true,
    description:
      "Envoie la fiche client dans MB3M, comme Créer dans MB3M. client_id. societe_id n’envoie que cette société. L’adresse de la fiche est requise pour le client. Une adresse de facturation sans raison sociale n’est pas une société : seule la fiche personne est créée, avec l’adresse du client, pays étranger compris. Une société sans code postal est refusée, en la nommant. Ne prépare pas une facture de dossier.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant du client"),
      societe_id: z.string().trim().max(80).optional().describe("Société à créer, et seulement celle-là"),
    },
    run: (args) => creerFicheMb3m(args),
  },
  {
    name: "comptabilite_sortie",
    write: true,
    destructive: true,
    description:
      "Paiement fournisseur, comme la page Argent. action : rattacher, deplacer, detacher, ligne, refuser, hors_voyage, remettre. source revolut ou pliant, sortie_id. dossier_id pour rattacher, déplacer ou refuser. carte_id choisit la ligne ; sejour true laisse le montant sur le séjour ; nouvelle_depense { titre, prix } ouvre une dépense. prix est facultatif : sans prix, le libellé est posé et il n’y a pas de vente. titre, avec carte_id, renomme la ligne sans changer le prix. montant_eur pour une sortie hors euros. detacher accepte cout_id, ou sortie_id seul (dossier_id facultatif) quand cette sortie n’a qu’un coût. detacher, deplacer, hors_voyage et refuser exigent confirmer true. La vente du client ne change pas, sauf un prix de nouvelle dépense. Pas de numéro de carte.",
    input: {
      action: z
        .enum(["rattacher", "deplacer", "detacher", "ligne", "refuser", "hors_voyage", "remettre"])
        .describe("Geste de la page Argent"),
      confirmer: z.boolean().optional().describe("true pour détacher, déplacer, hors voyage ou refuser"),
      source: z.enum(["revolut", "pliant"]).optional(),
      sortie_id: z.string().trim().max(80).optional().describe("Identifiant du mouvement Revolut ou Pliant"),
      cout_id: z.string().trim().max(80).optional().describe("Coût déjà rattaché, pour détacher ou changer de ligne"),
      titre: z.string().trim().max(160).optional().describe("Libellé de la ligne, sans changer le prix vendu"),
      dossier_id: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).optional(),
      sejour: z.boolean().optional().describe("true : montant du séjour, sans ligne"),
      montant_eur: z.union([z.number(), z.string()]).optional(),
      nouvelle_depense: z
        .object({
          titre: z.string().trim().max(160).optional(),
          prix: z.union([z.number(), z.string()]).optional().describe("Prix vendu. Omis : pas de vente, seulement le libellé"),
        })
        .optional(),
      confirmer_doublon: z.boolean().optional().describe("true pour créer un extra malgré une carte proche"),
    },
    run: (args) => comptabiliteSortie(args),
  },
  {
    name: "refuser_encaissement",
    write: true,
    destructive: true,
    description:
      "Refuse un crédit Revolut, une ligne d’un versement Stripe, ou un paiement Stripe encore dans la file, comme Refuser. source revolut ou stripe, id du mouvement. confirmer true. Les frais Stripe et les intérêts ne se créditent pas. Un mouvement déjà rapproché est refusé : remettre_non_rattache le remet en file.",
    input: {
      source: z.enum(["revolut", "stripe"]),
      id: z.string().trim().max(80).describe("Identifiant du mouvement"),
      confirmer: z.boolean().describe("true pour refuser"),
    },
    run: (args) => refuserEncaissement(args),
  },
  {
    name: "statut_formalite",
    description:
      "Lit le parcours d’une formalité sur un dossier (dossier_id ou reference) : ETA-IL, ESTA, ETA Royaume-Uni. Pour chaque pays détecté : lancé ou pas, étape, statut, qui a lancé, voyageurs. offre_visa dit si le service est proposé. Ne lance rien. Pas de numéro de passeport, pas les réponses du formulaire.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
    },
    run: (args) => statutFormalite(args),
  },
  {
    name: "recherches_hotels",
    description:
      "Lit les gestes de la rubrique Hôtels de l’espace client : page ouverte, recherche, suggestion, fiche, chambre, tri, page, filtre, demande, erreur. client_id ou nom, du et au (jours). Chaque ligne : client, heure, résumé, lien vers la fiche. Pas de prix net, pas de marge.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      nom: z.string().trim().max(80).optional().describe("Nom ou prénom"),
      du: z.string().trim().max(10).optional().describe("Début, aaaa-mm-jj"),
      au: z.string().trim().max(10).optional().describe("Fin, aaaa-mm-jj"),
      page: listPage,
      limite: listLimit,
    },
    run: (args) => lireRecherchesHotels(args),
  },
  {
    name: "lancer_formalite",
    write: true,
    selfJournal: true,
    description:
      "Lance une formalité à la place du client (ETA-IL, ESTA, ETA Royaume-Uni), comme le bouton du dossier. dossier_id ou reference, pays, voyageurs (voyageur_id, tous si omis), reponses (adresse, emploi, pays_visites, refus — les mêmes champs que le client ; Israël n’en a pas). Sans confirmer, renvoie le prix, les frais d’État et ce qui manque : rien n’est lancé. confirmer true active le visa si besoin et démarre le même parcours que la confirmation du client. Si la demande de ce pays est déjà lancée et que voyageurs contient des personnes qu’elle ne couvre pas, elles sont ajoutées : l’étape, les réponses, le paiement et les pièces des voyageurs déjà traités ne changent pas. Le forfait de 25 € ne compte que les voyageurs ajoutés. Aucun nouveau paiement Pliant pour les autres. Pour l’ETA-IL, le remplissage du portail part tout de suite pour ces voyageurs ajoutés, quelle que soit l’étape. Rien n’est envoyé, rien n’est payé : l’envoi et le paiement restent à confirmer à l’écran. Le plafond de la carte n’augmente que pour les ajoutés. Un voyageur déjà ajouté mais jamais rempli se relance avec relancer_remplissage_visa. Aucun message. Les voyageurs déjà couverts restent refusés (« Le parcours est déjà lancé »), sauf refus ou expiration : mettre_a_jour_visa_voyageur. Le client voit le suivi par voyageur, y compris l’état du remplissage. L’auteur est le membre, ou le jeton.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      pays: z.string().trim().max(40).describe("Israël, États-Unis, Royaume-Uni, ou IL, US, GB, ESTA, ETA-IL"),
      voyageurs: z
        .array(z.string().trim().max(80))
        .max(20)
        .optional()
        .describe("voyageur_id des passagers. Omis : tous les voyageurs du dossier"),
      reponses: z
        .object({
          adresse: z.string().trim().max(500).optional().describe("Adresse du séjour aux États-Unis"),
          emploi: z.string().trim().max(300).optional(),
          pays_visites: z.string().trim().max(500).optional(),
          refus: z.string().trim().max(300).optional().describe("Refus de visa antérieur, États-Unis et Royaume-Uni"),
        })
        .optional()
        .describe("Réponses du formulaire. Israël : omettre"),
      confirmer: z.boolean().optional().describe("true pour lancer. Sans cela, aperçu du prix seulement"),
    },
    run: (args) => lancerFormalite(args),
  },
  {
    name: "annuler_mouvement",
    write: true,
    destructive: true,
    description:
      "Annule un débit saisi à la main du grand livre, comme le bouton Annuler ce mouvement. id du mouvement. confirmer doit être true. Un crédit se retire avec remettre_non_rattache. Le mouvement passe en annulé et sort du solde. L’auteur est au journal.",
    input: {
      id: z.string().trim().max(80).describe("Identifiant du mouvement"),
      confirmer: z.boolean().describe("true pour annuler"),
    },
    run: async (args) => {
      if (args.confirmer !== true) throw new McpWriteError("confirmer doit être true.");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { LedgerVoidError, voidManualLedgerMovement } = await import("@/lib/crm/ledger-void");
      try {
        return await voidManualLedgerMovement(createServiceClient(), str(args, "id") || "", currentMcpAccess().actor);
      } catch (err) {
        if (err instanceof LedgerVoidError) throw new McpWriteError(err.message);
        throw err;
      }
    },
  },
  {
    name: "fusionner_clients",
    write: true,
    destructive: true,
    description:
      "Fusionne un doublon dans la fiche conservée, comme le bouton de la fiche. Réservé aux administrateurs. client_id est la fiche gardée, doublon_id celle qui disparaît. confirmer est le nom complet de la fiche gardée. Dossiers, voyageurs, pièces, grand livre, paiements, activité et fils WhatsApp sont déplacés. Rien n’est effacé avant le déplacement. Deux passeports ou cartes d’identité différents exigent forcer true. Les deux accès aussi.",
    input: {
      client_id: z.string().trim().max(80).describe("Fiche conservée"),
      doublon_id: z.string().trim().max(80).describe("Doublon à reprendre"),
      confirmer: z.string().trim().max(200).describe("Nom complet de la fiche conservée"),
      forcer: z.boolean().optional().describe("true si les pièces d’identité diffèrent"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { MergeCustomersError, mergeCustomers } = await import("@/lib/crm/merge-customers");
      try {
        return await mergeCustomers(createServiceClient(), {
          keepId: str(args, "client_id") || "",
          dropId: str(args, "doublon_id") || "",
          confirmer: args.confirmer,
          force: args.forcer === true,
          actor: currentMcpAccess().actor,
        });
      } catch (err) {
        if (err instanceof MergeCustomersError) throw new McpWriteError(err.message);
        throw err;
      }
    },
  },
  {
    name: "changer_client_dossier",
    write: true,
    selfJournal: true,
    description:
      "Rattache un dossier à un autre client, comme Changer de client sur l’onglet Client. dossier_id ou reference. client_id choisit une fiche déjà là : pour un homonyme, prendre l’identifiant après chercher_clients (e-mail, téléphone, société, naissance, dossiers). Sans client_id, prenom et nom créent la fiche (e-mail, téléphone et société facultatifs), sans invitation. Sans confirmer, aperçu seulement : ce qui bouge, et les homonymes si une fiche est créée. confirmer true écrit, tout ou rien : si un accompagnant ne peut pas suivre, rien de ce geste ne reste. Le client du dossier change. Un voyageur coché qui était l’ancien client lui-même prend le nom du nouveau, sauf garder_ancien_titulaire true : il n’est pas renommé, il devient accompagnant du nouveau titulaire, avec lien (conjoint, enfant, parent, famille, ami, autre). Les compagnons du séjour suivent. Un compagnon encore sur un autre dossier de l’ancien client est copié, sans la colonne générée. Les écritures du grand livre et du relevé, et les paiements de ce dossier, suivent. Le payeur et la société suivent seulement s’ils venaient de l’ancien client. Le séjour Visible disparaît de l’ancien espace et apparaît dans le nouveau. Aucun e-mail, aucun WhatsApp.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      client_id: z.string().trim().max(80).optional().describe("Fiche déjà choisie. Pour un homonyme, l’identifiant, pas seulement le nom"),
      prenom: z.string().trim().max(80).optional().describe("Prénom, si la fiche est créée"),
      nom: z.string().trim().max(80).optional().describe("Nom, si la fiche est créée"),
      email: z.string().trim().max(254).optional().describe("E-mail facultatif. Aucune invitation"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone facultatif"),
      societe: z.string().trim().max(200).optional().describe("Raison sociale facultative"),
      confirmer: z.boolean().optional().describe("Vrai : rattache. Omis ou faux : aperçu seulement"),
      garder_ancien_titulaire: z
        .boolean()
        .optional()
        .describe("true : le voyageur qui était l’ancien titulaire n’est pas renommé. Il devient accompagnant. lien est obligatoire"),
      lien: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("Lien de l’ancien titulaire devenu accompagnant : conjoint, enfant, parent, famille, ami, autre"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { ReassignClientError, changeBookingClient } = await import("@/lib/crm/reassign-booking-client");
      const prenom = str(args, "prenom");
      const nom = str(args, "nom");
      try {
        const result = await changeBookingClient(createServiceClient(), {
          bookingId: str(args, "dossier_id") || "",
          reference: str(args, "reference") || "",
          customerId: str(args, "client_id") || "",
          create: prenom || nom ? { firstName: prenom || "", lastName: nom || "", email: str(args, "email"), phone: str(args, "telephone"), companyName: str(args, "societe") } : null,
          confirmer: args.confirmer === true,
          keepFormerTraveler: args.garder_ancien_titulaire === true,
          lien: str(args, "lien") || null,
        });
        if (result.applique) {
          const staff = currentMcpAccess().staff;
          await recordAgencyJournal({
            staffId: staff?.id || null,
            action: "update",
            entityType: "dossier",
            entityId: result.dossier_id,
            summary: result.journal.summary,
            diff: result.journal.diff,
            path: "/api/mcp",
          });
        }
        return result;
      } catch (err) {
        if (err instanceof ReassignClientError) throw new McpWriteError(err.message);
        throw err;
      }
    },
  },
  {
    name: "depenses_types",
    write: true,
    destructive: true,
    selfJournal: true,
    description:
      "Raccourcis du bloc Dépenses, comme Réglages › Dépenses types. Réservé aux administrateurs. Sans enregistrer, lecture : libellé, montant, actif, billeterie. enregistrer true remplace la liste (lignes). Un raccourci ajouté sur un dossier est une dépense libre, quantité 1. billeterie true refuse ce raccourci tant que les frais de billeterie automatiques (25 € par voyageur dès qu’il y a un vol) sont sur le dossier. Ces frais automatiques ne sont ni modifiés ni retirés. Aucune dépense déjà posée ne change.",
    input: {
      enregistrer: z.boolean().optional().describe("true remplace la liste. Omis : lecture seulement"),
      lignes: z
        .array(
          z.object({
            id: z.string().trim().max(80).optional().describe("Raccourci déjà là. Absent : création"),
            libelle: z.string().trim().max(80).describe("Libellé de la dépense"),
            montant: z.union([z.number(), z.string()]).describe("Montant en euros, quantité 1"),
            actif: z.boolean().optional().describe("false retire le raccourci des dossiers"),
            billeterie: z
              .boolean()
              .optional()
              .describe("true : ne pas l’ajouter si les frais de billeterie automatiques sont déjà là"),
          })
        )
        .max(20)
        .optional()
        .describe("Liste entière à garder, dans l’ordre. Obligatoire avec enregistrer"),
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { ExpensePresetError, readOrSaveExpensePresets } = await import("@/lib/crm/expense-presets-db");
      const staff = currentMcpAccess().staff;
      try {
        const result = await readOrSaveExpensePresets(
          createServiceClient(),
          { enregistrer: args.enregistrer === true, lignes: args.lignes },
          staff?.id || null
        );
        if (result.enregistre && staff) {
          await recordAgencyJournal({
            staffId: staff.id,
            action: "update",
            entityType: "setting",
            entityId: "expense-presets",
            summary: `Dépenses types enregistrées par ${staff.name}.`,
            path: "/api/mcp",
          });
        }
        return result;
      } catch (err) {
        if (err instanceof ExpensePresetError) throw new McpWriteError(err.message);
        throw err;
      }
    },
  },
  hotelMailTool(
    "courrier_hotel",
    "envoyer",
    "Prépare un courrier type à l’hôtel du dossier : Lien de paiement, Upgrade et accueil, Pré-check-in, Note de la maison, Transfert, Concierge, Autre demande ou Demande de remboursement. Pour le pré-check-in, carte_garantie est false par défaut : le mail part avec les passeports seulement, aucun lien sécurisé n’est créé, le corps ne mentionne pas la carte. carte_garantie true joint le lien (3 ouvertures, jusqu’à 3 jours après le départ). La demande de remboursement est toujours disponible. mode carte (paiement Pliant connu) cite le titulaire, la confirmation, les dates, le montant payé et les quatre derniers chiffres. mode virement, ou sans paiement carte, ne cite ni carte ni quatre derniers chiffres et demande un virement sur le compte de l’agence, sans IBAN. montant et devise sont facultatifs : sans montant, aucune somme n’est inventée. L’envoi manuel ne dépend pas de l’interrupteur automatique. Le PS myLER et les copies Little Emperors ne partent que si la réservation est passée par Little Emperors. Sans confirmer, aperçu seulement : destinataires, objet, corps, carte_incluse. confirmer true envoie. Aucun numéro de carte dans le texte."
  ),
  hotelMailTool(
    "relancer_hotel",
    "relancer",
    "Prépare la relance d’un courrier hôtel déjà parti. Sans confirmer, aperçu : destinataires, objet, corps. confirmer true envoie dans le même fil. Aucun numéro de carte."
  ),
  hotelMailTool(
    "repondre_hotel",
    "repondre",
    "Prépare la réponse au dernier message de l’hôtel, ou au corps indiqué. Sans confirmer, aperçu : destinataires, objet, corps. confirmer true envoie. Aucun numéro de carte."
  ),
  hotelMailTool(
    "demande_hotel",
    "pas_besoin",
    "Passe une demande hôtel (Pas besoin) ou la remet. action : pas_besoin ou remettre. Sans confirmer, aperçu du courrier, rien n’est écrit. confirmer true enregistre. Aucun e-mail."
  ),
  {
    name: "remboursement_hotel",
    write: true,
    openWorld: true,
    description:
      "Prépare la demande de remboursement d’un hôtel, payé par carte Pliant ou par virement. dossier_id ou reference, carte_id s’il y a plusieurs hôtels. mode : carte ou virement. montant et devise sont facultatifs. Sans paiement carte, ou en virement, le texte ne cite ni carte ni quatre derniers chiffres et demande un virement sur le compte de l’agence, sans IBAN. Sans montant, aucune somme n’est inventée. apercu est vrai par défaut : statut, objet, corps, aucune écriture, aucun envoi. confirmer true envoie. L’envoi manuel ne dépend pas de l’interrupteur auto_hotel_refund_enabled, qui ne concerne que l’automatique. Le crédit Pliant correspondant passe le statut à remboursé et alerte l’agence. Aucun crédit au grand livre. Aucun numéro de carte complet.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).optional().describe("Carte hôtel, s’il y en a plusieurs"),
      apercu: z.boolean().optional().describe("true par défaut : rien n’est envoyé. false avec confirmer true envoie"),
      confirmer: z.boolean().optional().describe("true pour envoyer. Sans true : aperçu, rien ne part"),
      mode: z.enum(["carte", "virement"]).optional().describe("carte si un paiement Pliant est connu. virement : aucun numéro. Absent : carte seulement si les quatre derniers chiffres d’un paiement sont connus"),
      montant: z.union([z.number(), z.string()]).optional().describe("Montant à rembourser, en unité majeure. Absent : pas de somme inventée sur un virement"),
      devise: z.string().trim().max(8).optional().describe("Code devise. EUR si elle est absente"),
    },
    run: async (args: ToolArgs) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { runHotelRefundTool } = await import("@/lib/crm/hotel-refund-run");
      return runHotelRefundTool(createServiceClient(), args);
    },
  },
  {
    name: "modifier_plafond_pliant",
    write: true,
    openWorld: true,
    description:
      "Change le plafond d’une carte Pliant. Avec dossier_id ou reference : carte du dossier, comme Modifier le plafond. carte_id s’il y a plusieurs cartes, plafond en euros. Sans dossier : carte générale hors dossier, identifiée par carte_id, pliant_card_id, ou last4 s’il est unique. Sans confirmer, aperçu : libellé, quatre derniers chiffres, titulaire, statut, plafond actuel et nouveau, période. confirmer true écrit le plafond, relit la carte, et ne confirme que si le plafond relu est le nouveau. Sur un dossier, le montant par transaction suit le plafond et la période reste TOTAL. Hors dossier, la période déjà lue (MONTHLY, TOTAL, etc.) est conservée, et le montant par transaction n’est aligné que s’il suivait déjà le plafond. Le numéro complet ne sort pas. Jeton général, jeton carte, ou clé tbk_ avec le droit Créer une carte Pliant.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).optional().describe("Carte du dossier, ou identifiant Pliant"),
      pliant_card_id: z.string().trim().max(80).optional().describe("Identifiant Pliant, hors dossier"),
      last4: z.string().trim().max(8).optional().describe("Quatre derniers chiffres, s’ils désignent une seule carte"),
      plafond: z.union([z.number(), z.string()]).describe("Nouveau plafond en euros"),
      confirmer: z.boolean().optional().describe("true pour modifier. Sans true : aperçu"),
    },
    run: (args: ToolArgs) => modifierPlafondPliant(args),
  },
  {
    name: "lister_cartes_pliant",
    openWorld: true,
    description:
      "Liste ou lit les cartes Pliant en direct, y compris les cartes générales hors dossier. Filtres facultatifs : last4, label, carte_id ou pliant_card_id, statut. Chaque carte porte l’identifiant Pliant, le libellé, les quatre derniers chiffres, le titulaire, le statut, si elle est hors dossier, le plafond, le montant par transaction, le consommé de la période, le disponible, la devise et la période (MONTHLY, TOTAL, etc.). Lecture seule. Aucun numéro complet, aucune expiration, aucun CVV. Jeton général, jeton carte, ou clé tbk_ avec le droit Créer une carte Pliant.",
    input: {
      last4: z.string().trim().max(8).optional().describe("Quatre derniers chiffres"),
      label: z.string().trim().max(80).optional().describe("Libellé, même partiel"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant Pliant"),
      pliant_card_id: z.string().trim().max(80).optional().describe("Identifiant Pliant"),
      statut: z.string().trim().max(40).optional().describe("Statut Pliant, ex. ACTIVE ou LOCKED"),
    },
    run: (args: ToolArgs) => listerCartesPliant(args),
  },
  {
    name: "cloturer_carte_pliant",
    write: true,
    openWorld: true,
    destructive: true,
    description:
      "Clôture une carte Pliant du dossier, comme Supprimer la carte. Ce n’est pas un gel : la carte ne peut plus payer. dossier_id ou reference, carte_id s’il y en a plusieurs. Sans confirmer, aperçu seulement. confirmer true clôture. Le numéro complet ne sort pas.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80).optional(),
      confirmer: z.boolean().optional().describe("true pour clôturer. Sans true : aperçu"),
    },
    run: (args: ToolArgs) => cloturerCartePliant(args),
  },
  {
    name: "importer_pieces",
    write: true,
    description:
      "Lit des PDF ou des photos (nom, type_mime, contenu en base64) comme la dropzone. Sans confirmer, aperçu seulement : titre, dates, voyageurs, cartes, avertissements. Rien n’est écrit. confirmer true avec client_id crée un dossier caché. confirmer true avec dossier_id complète ce séjour et y dépose les fichiers. Un e-ticket qui couvre plusieurs vols du même PNR apparaît sur chaque carte, sans recopier le fichier. Une annulation ne crée pas de dossier. Aucune invitation, aucun message.",
    input: {
      fichiers: z
        .array(
          z.object({
            nom: z.string().trim().max(180).describe("Nom du fichier"),
            type_mime: z.string().trim().max(120).optional().describe("application/pdf, image/jpeg ou image/png"),
            contenu: z.string().trim().max(12_000_000).describe("Fichier en base64"),
          })
        )
        .min(1)
        .max(8),
      client_id: z.string().trim().max(80).optional().describe("Fiche, pour créer un dossier"),
      dossier_id: z.string().trim().max(80).optional().describe("Séjour à compléter. L’emporte sur client_id"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => importerPieces(args),
  },
  {
    name: "deposer_billet",
    write: true,
    description:
      "Lit un billet déposé (PDF ou e-mail) et prépare la carte vol : PNR, prix, création ou mise à jour. Sans confirmer, aperçu seulement. confirmer true crée la carte s’il n’y en a pas, ou met à jour celle du PNR ou de carte_id, puis dépose le fichier une seule fois. Il apparaît sur chaque vol du même PNR et sur les segments lus. Sans PNR et sans carte, refus. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      carte_id: z.string().trim().max(80).optional().describe("Carte vol, si le PNR n’est pas lu"),
      fichier: z.object({
        nom: z.string().trim().max(180),
        type_mime: z.string().trim().max(120).optional(),
        contenu: z.string().trim().max(12_000_000).describe("PDF ou e-mail en base64"),
      }),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => deposerBillet(args),
  },
  {
    name: "detacher_email",
    write: true,
    destructive: true,
    description:
      "Retire un mail appliqué au mauvais séjour. Sans confirmer, aperçu seulement : cartes, pièces, voyageurs, et si le dossier entier part. confirmer true retire et remet le mail en file. Un mail bloqué (crédit, arrivée, carte gardée) n’est pas retiré. Aucun message.",
    input: {
      id: z.string().trim().max(80).describe("Identifiant du mail"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => detacherEmail(args),
  },
  {
    name: "societe_depense",
    write: true,
    description:
      "Choisit la société de facturation d’une dépense, comme le sélecteur du séjour. dossier_id ou reference, carte_id de la dépense, societe_id. suivre_voyage true reprend la société du voyage. Sans confirmer, aperçu : sociétés du compte, société actuelle, société demandée. confirmer true écrit. Le grand livre suit. Moins de deux sociétés : refus. La société du séjour entier reste mettre_a_jour_dossier.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      carte_id: z.string().trim().max(80).describe("Dépense du dossier"),
      societe_id: z.string().trim().max(80).optional().describe("Société du compte facturé"),
      suivre_voyage: z.boolean().optional().describe("true : la dépense reprend la société du voyage"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => societeDepense(args),
  },
  {
    name: "partager_sejour",
    write: true,
    openWorld: true,
    description:
      "Envoie le lien du séjour publié à un accompagnateur par WhatsApp, comme Envoyer à … . compagnon_id, dossier_id ou reference. Sans confirmer, aperçu : prénom, titre, destinataire masqué, texte avec « lien personnel ». Le lien n’est pas renvoyé. confirmer true envoie. Rien ne part sans confirmation.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      compagnon_id: z.string().trim().max(80).describe("Accompagnateur du voyage"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => partagerSejour(args),
  },
  {
    name: "partager_dossier_interne",
    write: true,
    selfJournal: true,
    description:
      "Crée un lien interne en lecture seule pour qu’un collègue voie l’itinéraire et les prix, même si le dossier est Non visible. dossier_id ou reference. avec_couts false par défaut : prix de vente seulement. true ajoute le coût et la marge de chaque carte. duree_jours 7 par défaut, de 1 à 30. Le jeton est une empreinte, le lien expire et se révoque. Aucun message, aucune notification. visible_to_client, le grand livre et les transactions ne changent pas. La réponse donne url et expire_le.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      avec_couts: z.boolean().optional().describe("false par défaut. true : coût et marge de chaque carte"),
      duree_jours: z.number().int().min(1).max(30).optional().describe("Durée du lien en jours. 7 par défaut, 30 au plus"),
    },
    run: (args: ToolArgs) => partagerDossierInterne(args),
  },
  {
    name: "revoquer_partage_interne",
    write: true,
    selfJournal: true,
    description:
      "Révoque un lien de partage interne. partage_id, ou dossier_id ou reference pour tous les liens encore ouverts de ce dossier. Le dossier, sa visibilité, le grand livre et les transactions ne changent pas. Aucun message.",
    input: {
      partage_id: z.string().trim().max(80).optional().describe("Identifiant du lien renvoyé par partager_dossier_interne"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
    },
    run: (args: ToolArgs) => revoquerPartageInterne(args),
  },
  {
    name: "partager_voyage",
    write: true,
    selfJournal: true,
    description:
      "Crée, régénère ou désactive le lien public du voyage, tel que le client le voit dans son espace : prix, cartes et documents montrés, lecture seule. action : creer, regenerer ou desactiver. dossier_id ou reference. creer refuse si un lien est déjà actif. regenerer coupe l’ancien et renvoie une nouvelle url. desactiver retire le lien. Aucun message. visible_to_client, le grand livre et les transactions ne changent pas. Le journal ne contient pas le jeton. La réponse de creer ou regenerer donne url une seule fois.",
    input: {
      action: z.enum(["creer", "regenerer", "desactiver"]).describe("creer, regenerer ou desactiver"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
    },
    run: (args: ToolArgs) => partagerVoyage(args),
  },
  {
    name: "file_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Tient la file WhatsApp. action : repondre (texte, ou modele sejour_texte ou rappel), reprendre (le Concierge se tait jusqu’au matin), rendre (le fil revient au Concierge), traiter (demande_id), noter (message_id, note good, bad ou clear), creer_fiche (prenom, nom, telephone, aucune invitation). Sans confirmer, aperçu. confirmer true écrit. Seule repondre envoie un message, et rien ne part sans confirmation. Le téléphone est masqué.",
    input: {
      action: z.enum(["repondre", "reprendre", "rendre", "traiter", "noter", "creer_fiche"]),
      telephone: z.string().trim().max(40).optional(),
      texte: z.string().trim().max(1200).optional(),
      modele: z.enum(["sejour_texte", "rappel"]).optional(),
      dossier_id: z.string().trim().max(80).optional(),
      client_id: z.string().trim().max(80).optional(),
      demande_id: z.string().trim().max(80).optional(),
      message_id: z.string().trim().max(80).optional(),
      note: z.enum(["good", "bad", "clear"]).optional(),
      prenom: z.string().trim().max(80).optional(),
      nom: z.string().trim().max(80).optional(),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => fileWhatsapp(args),
  },
  {
    name: "messages_whatsapp",
    description:
      "Lit les messages WhatsApp de la boîte (/admin/boite?onglet=whatsapp), entrants et sortants. Sans client_id, dossier_id, reference ni telephone : la file des fils, à traiter d’abord, puis les plus récents. Chaque fil : client_id, client, téléphone masqué (quatre derniers chiffres), aperçu, date, non_lus, a_traiter, tient (Concierge ou agence). Avec client_id, dossier_id, reference ou telephone : le fil complet, du plus ancien au plus récent. Chaque message : sens (entrant ou sortant), date ISO, texte, auteur (client, Concierge, agence ou modèle), statut Twilio (envoyé, livré, lu, échec) s’il est connu, pièces (type et nom, sans URL). depuis (date ISO), page et limite (100 au plus) paginent comme les autres listes. N’envoie rien, ne marque rien comme lu, ne change pas qui tient le fil. Aucun numéro de passeport ni de carte. Même droit que file_whatsapp.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(40).optional().describe("Référence TB-…"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone du fil. La réponse le masque"),
      depuis: z.string().trim().max(40).optional().describe("Date ISO : messages à partir de ce moment"),
      page: listPage,
      limite: listLimit,
    },
    run: (args: ToolArgs) =>
      messagesWhatsapp({
        client_id: str(args, "client_id"),
        dossier_id: str(args, "dossier_id"),
        reference: str(args, "reference"),
        telephone: str(args, "telephone"),
        depuis: str(args, "depuis"),
        ...pageOf(args),
      }),
  },
  {
    name: "proposition_concierge",
    write: true,
    openWorld: true,
    description:
      "Traite une proposition du Concierge ou une relance. action : approuver, refuser, modifier (texte), relancer. Sans confirmer, aperçu du texte et si un message partirait. confirmer true enregistre. Un message ne part que si le canal est ouvert et confirmer est true. Refuser n’envoie rien.",
    input: {
      action: z.enum(["approuver", "refuser", "modifier", "relancer"]),
      id: z.string().trim().max(80).describe("Proposition, ou relance si action est relancer"),
      texte: z.string().trim().max(2000).optional().describe("Texte corrigé, pour modifier"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => propositionConcierge(args),
  },
  {
    name: "envoyer_restaurants",
    write: true,
    openWorld: true,
    description:
      "Envoie tout de suite le WhatsApp restaurants d’une soirée, comme le bouton Envoyer. dossier_id ou reference, date AAAA-MM-JJ. Sans confirmer, aperçu des messages (intro, A, B). confirmer true envoie. Rien ne part sans confirmation. Le cron de 16 h ne change pas.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      date: z.string().trim().max(20).describe("Soirée, AAAA-MM-JJ"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => envoyerRestaurants(args),
  },
  {
    name: "deposer_modeles_train_whatsapp",
    write: true,
    openWorld: true,
    description:
      "Dépose chez Twilio les modèles du parcours train. Les listes train_horaires_aller_3 à _9 et train_horaires_retour_3 à _9 ne sont pas soumises à Meta : session de 24 h, titre de ligne = heure de départ, id train:aller:N ou train:retour:N, plus Autres horaires. train_accroche est le modèle approuvé hors fenêtre (bouton Voir les horaires, sans accolade). Puis train_classe, train_tarif, train_accord, train_modifier, train_billet, et billet_voyage (vouvoiement, passager, PDF). Un quick-reply dont le titre contient une accolade est recréé. N’envoie aucun WhatsApp. Ne renvoie aucun secret.",
    run: (args) => deposerModelesTrainWhatsapp(args),
  },
  {
    name: "statut_modeles_train_whatsapp",
    openWorld: true,
    description:
      "Statut d’approbation Meta des modèles WhatsApp train. pret vrai quand les modèles soumis sont approuvés (train_accroche, train_classe, train_tarif, train_accord, train_modifier, train_billet). billet_voyage est listé à part : son absence ne rend pas pret faux, l’envoi des billets reste alors sur train_billet. modeles_approuves les nomme. listes_session nomme train_horaires_aller_* et train_horaires_retour_* : elles restent hors Meta, une liste non soumise ne rend pas pret faux. Lecture seule. N’envoie aucun message.",
    run: (args) => statutModelesTrainWhatsapp(args),
  },
  {
    name: "creer_demande_train",
    write: true,
    openWorld: true,
    description:
      "Crée une demande de train sur un dossier, comme le bouton Demande de train. dossier_id ou reference. depart (ville ou gare) et arrivee. date_aller, heure_aller_min (08:00 par défaut, « À partir de 8h »), date_retour, heure_retour_min (16:00 par défaut). aller_simple vrai pour un aller simple. voyageur_ids : défaut, tous les voyageurs du dossier. notes facultatives. telephone_test facultatif, forme +33700000000 : tous les WhatsApp de cette demande partent vers ce numéro, la fiche client ne change pas. Sans confirmer, aperçu : champs, placement, dates du séjour, destinataire WhatsApp. confirmer true crée la demande, n’envoie aucun WhatsApp, et prévient seulement le bot SNCF. Si la ville de domicile est inconnue, depart est obligatoire.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(40).optional(),
      depart: z.string().trim().max(80).optional(),
      arrivee: z.string().trim().max(80).optional(),
      date_aller: z.string().trim().max(12).optional(),
      heure_aller_min: z.string().trim().max(20).optional(),
      date_retour: z.string().trim().max(12).optional(),
      heure_retour_min: z.string().trim().max(20).optional(),
      aller_simple: z.boolean().optional(),
      voyageur_ids: z.array(z.string().trim().max(80)).max(12).optional(),
      notes: z.string().trim().max(400).optional(),
      telephone_test: z.string().trim().max(20).optional(),
      confirmer: confirmOpt,
    },
    run: (args) => creerDemandeTrain(args),
  },
  {
    name: "demandes_train",
    description:
      "Demandes de train ouvertes pour le bot SNCF. Sans filtre : nouvelle, recherche, propositions, en_attente, prix à reconfirmer, choix reçu. statut facultatif pour n’en garder qu’un (y compris commande ou annulee).",
    input: { statut: z.string().trim().max(40).optional() },
    run: (args) => demandesTrain(args),
  },
  {
    name: "lire_demande_train",
    description:
      "Tout le nécessaire pour acheter : itinéraire, dates, créneaux, placement, voyageurs (nom de la pièce, naissance, âge, carte SNCF), e-mail et téléphone du client. Pas de numéro de carte bancaire. Paiement : creer_carte_pliant avec trois_ds true, SNCF Connect exige le 3DS. carte_arrivee n’est pas ce paiement.",
    input: { demande_id: z.string().trim().max(80) },
    run: (args) => lireDemandeTrain(args),
  },
  {
    name: "prendre_demande_train",
    write: true,
    description: "Passe une demande nouvelle en recherche en cours. Sans confirmer, aperçu.",
    input: { demande_id: z.string().trim().max(80), confirmer: confirmOpt },
    run: (args) => prendreDemandeTrain(args),
  },
  {
    name: "deposer_propositions_train",
    write: true,
    openWorld: true,
    description:
      "Dépose les trains aller et retour. Au moins 3 trains par sens, 9 au plus (10 boutons avec Autres horaires). Moins de 3 est refusé. Le message au client nomme les gares des propositions, pas la ville demandée si elle diffère. segments peut porter la suite (Lausanne → Montreux → Gstaad). prix : {\"2nde\": {\"non_remboursable\": n, \"flex\": n}, \"1ere\": {\"non_remboursable\": n, \"flex\": n}}. Une autre clé, ou un nombre seul, est refusée. Sans confirmer, aperçu. confirmer true enregistre et envoie les boutons de l’aller si TWILIO_CONTENT_TRAIN_HORAIRES_ALLER_N est posé. Ensuite le retour s’il y en a un, la classe, puis le tarif seulement s’il en existe plusieurs pour cette classe sur les trains choisis. Le choix se fait en cliquant un bouton. Rien n’est acheté ici.",
    input: {
      demande_id: z.string().trim().max(80),
      aller: z
        .array(z.record(z.string(), z.unknown()))
        .max(9)
        .describe(
          'Trains. numero, depart_gare, arrivee_gare, date AAAA-MM-JJ, heure_depart, heure_arrivee. segments facultatif : liste {depart_gare, arrivee_gare, numero, transporteur, heure_depart, heure_arrivee} pour la correspondance finale. prix obligatoire dans cette forme : {"2nde": {"non_remboursable": n, "flex": n}, "1ere": {"non_remboursable": n, "flex": n}}. 2de et 1re sont acceptés comme alias. Toute autre clé est refusée.'
        ),
      retour: z
        .array(z.record(z.string(), z.unknown()))
        .max(9)
        .optional()
        .describe("Même forme que aller, y compris prix {2nde, 1ere} et segments."),
      confirmer: confirmOpt,
    },
    run: (args) => deposerPropositionsTrain(args),
  },
  {
    name: "signaler_train_indisponible",
    write: true,
    openWorld: true,
    description:
      "Le train n’est plus disponible au moment d’acheter. Sans confirmer, aperçu du message. confirmer true remet la demande en recherche. Rien n’est débité.",
    input: { demande_id: z.string().trim().max(80), train: z.string().trim().max(20), confirmer: confirmOpt },
    run: (args) => signalerTrainIndisponible(args),
  },
  {
    name: "enregistrer_commande_train",
    write: true,
    description:
      "Après achat sur SNCF Connect : référence, prix payé, PDF du billet. Crée la carte train cachée et passe la demande à commandé. Le PDF part le matin du départ. Sans confirmer, aperçu.",
    input: {
      demande_id: z.string().trim().max(80),
      reference_sncf: z.string().trim().max(40),
      prix: z.union([z.number(), z.string()]),
      nom_fichier: z.string().trim().max(180).optional(),
      contenu: z.string().optional().describe("PDF en base64"),
      confirmer: confirmOpt,
    },
    run: (args) => enregistrerCommandeTrain(args),
  },
  {
    name: "annuler_demande_train",
    write: true,
    description: "Annule une demande qui n’est pas encore commandée. Sans confirmer, aperçu. confirmer true écrit.",
    input: { demande_id: z.string().trim().max(80), confirmer: confirmOpt },
    run: (args) => annulerDemandeTrain(args),
  },
  {
    name: "reproposer_tarif_train",
    write: true,
    openWorld: true,
    description:
      "Relance la question classe et tarif sur une demande déjà choisie (aller et retour gardés). Sans confirmer, aperçu des combinaisons chiffrées sur les deux trains, sans prix. confirmer true efface le tarif impossible et envoie les boutons. Un seul tarif n’est pas une question : il est indiqué au récapitulatif. Rien n’est acheté.",
    input: { demande_id: z.string().trim().max(80), confirmer: confirmOpt },
    run: (args) => reproposerTarifTrain(args),
  },
  {
    name: "piloter_demande_train",
    write: true,
    openWorld: true,
    description:
      "Actions sur une demande de train : relancer, reverifier, horaires, tarifs, pause, reprendre, annuler, changer, billets, message, prendre, rendre, ia, ia_globale, telephone, reinitialiser. reset est le même geste que reinitialiser : efface les choix et les propositions, remet la demande en recherche, et garde telephone_test. telephone pose ou retire telephone_test (vide pour retirer). ia true ou false ne change que cette demande, pas l’interrupteur global. L’aperçu donne destinataire, le numéro qui recevra le WhatsApp. Sans confirmer, rien n’est envoyé. confirmer true écrit et peut envoyer. Pause et prise en main coupent l’automatique et l’IA. L’IA n’achète pas et ne confirme pas à la place du client.",
    input: {
      demande_id: z.string().trim().max(80),
      action: z.string().trim().max(40),
      texte: z.string().trim().max(400).optional(),
      ia: z.boolean().optional(),
      aller_date: z.string().trim().max(12).optional(),
      retour_date: z.string().trim().max(12).optional(),
      aller_creneau: z.string().trim().max(40).optional(),
      retour_creneau: z.string().trim().max(40).optional(),
      telephone_test: z.string().trim().max(20).optional().describe("Pour l’action telephone. Vide retire le numéro de test."),
      confirmer: confirmOpt,
    },
    run: (args) => piloterDemandeTrain(args),
  },
  {
    name: "sejour_hotel",
    write: true,
    openWorld: true,
    description:
      "Traite un séjour d’hôtel réservé par le client. client_id, sejour_id, action : repondre (texte), paye, lien_expire, envoyer_carte, prix (prix_hotel en euros), annuler, annuler_hotel, rembourser. Sans confirmer, aperçu : phase, effets, et si un courrier ou un remboursement part. confirmer true écrit. Réservé aux administrateurs. Aucun numéro de carte.",
    input: {
      client_id: z.string().trim().max(80),
      sejour_id: z.string().trim().max(80),
      action: z.enum(["repondre", "paye", "lien_expire", "envoyer_carte", "prix", "annuler", "annuler_hotel", "rembourser"]),
      texte: z.string().trim().max(4000).optional().describe("Réponse de l’hôtel, pour repondre"),
      prix_hotel: z.union([z.number(), z.string()]).optional().describe("Prix hôtel en euros, pour prix"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => sejourHotel(args),
  },
  {
    name: "reprendre_formalite",
    write: true,
    description:
      "Recommence une demande ESTA (US), ETA Royaume-Uni (GB) ou ETA-IL (IL). dossier_id ou reference, pays. Sans confirmer, aperçu : le client revoit la carte de départ, le remplissage est effacé. confirmer true recommence. Aucun message, aucun paiement. Le remplissage du portail et les frais d’État restent à l’écran.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      pays: z.enum(["US", "GB", "IL"]),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => reprendreFormalite(args),
  },
  {
    name: "marquer_formalite_prete",
    write: true,
    selfJournal: true,
    description:
      "Passe une demande de formalité déjà lancée à l’état Pièce (prête), comme quand l’autorisation est au coffre. demande_id : identifiant de la demande, complet ou préfixe (166a5abd). voyageurs : voyageur_id concernés ; omis, ceux déjà sur la demande. Sans confirmer, aperçu. confirmer true écrit l’étape Pièce et le statut piece. Les réponses, le paiement et l’auteur restent. Ce n’est pas reprendre_formalite : le parcours n’est pas effacé. Aucun WhatsApp, aucun e-mail.",
    input: {
      demande_id: z.string().trim().max(80).describe("Identifiant de la demande, ou son préfixe"),
      voyageurs: z
        .array(z.string().trim().max(80))
        .max(20)
        .optional()
        .describe("voyageur_id couverts. Omis : ceux déjà enregistrés"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => marquerFormalitePrete(args),
  },
  {
    name: "lire_visa_voyageurs",
    description:
      "Lit le statut de formalité de chaque voyageur d’un dossier (dossier_id ou reference, pays facultatif). Pour chacun : prénom, statut (non_demande, en_cours, pret, refuse, expire, document_manquant), phrase, date d’envoi, relances, qui a relancé, quatre derniers caractères de la référence, remplissage (a_lancer, en_cours, pret, bloque, ou vide). Pas de nationalité, pas de numéro de passeport, pas de numéro complet.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      pays: z.string().trim().max(40).optional().describe("Israël, États-Unis, Royaume-Uni, ou IL, US, GB"),
    },
    run: (args) => lireVisaVoyageurs(args),
  },
  {
    name: "mettre_a_jour_visa_voyageur",
    write: true,
    selfJournal: true,
    description:
      "Met à jour le statut d’un voyageur sur une formalité. dossier_id ou reference, pays, voyageur_id, statut (non_demande, en_cours, pret, refuse, expire, document_manquant). envoyee_le (aaaa-mm-jj), reference (seuls les 4 derniers caractères sont gardés), motif si refus, decision (pret, refuse ou expire), payee true marque la demande payée sans nouveau paiement Pliant. Sans confirmer, aperçu. confirmer true écrit. Aucun WhatsApp. Aucun numéro complet n’est renvoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      pays: z.string().trim().max(40),
      voyageur_id: z.string().trim().max(80),
      statut: z.enum(["non_demande", "en_cours", "pret", "refuse", "expire", "document_manquant"]).optional(),
      decision: z.enum(["pret", "refuse", "expire"]).optional(),
      envoyee_le: z.string().trim().max(10).optional(),
      reference_externe: z.string().trim().max(40).optional().describe("Référence officielle. Seuls les 4 derniers caractères sont gardés"),
      motif: z.string().trim().max(240).optional(),
      payee: z.boolean().optional(),
      confirmer: z.boolean().optional(),
    },
    run: (args) => mettreAJourVisaVoyageur(args),
  },
  {
    name: "deposer_autorisation_visa",
    write: true,
    description:
      "Rattache une pièce déjà déposée (document_id) comme autorisation d’un voyageur. dossier_id ou reference, pays, voyageur_id. La pièce reste masquée : visible_to_client n’est pas passé à vrai. Sans confirmer, aperçu. confirmer true écrit le rattachement et le statut prêt, ou expiré si la date est dépassée ou avant le retour. Aucun WhatsApp. Aucun numéro n’est renvoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      pays: z.string().trim().max(40),
      voyageur_id: z.string().trim().max(80),
      document_id: z.string().trim().max(80),
      confirmer: z.boolean().optional(),
    },
    run: (args) => deposerAutorisationVisa(args),
  },
  {
    name: "relancer_remplissage_visa",
    write: true,
    description:
      "Relance le remplissage ETA-IL d’un voyageur déjà ajouté à une demande lancée, même si l’étape n’est plus Préparation. reference ou dossier_id, pays (Israël ou IL), voyageur_id. Sans confirmer, aperçu : rien n’est lancé. confirmer true ne concerne que ce voyageur. L’étape, les pièces et les paiements des autres ne changent pas. Si le formulaire est déjà prêt, ou en cours depuis moins de dix minutes, rien n’est relancé. Un remplissage sans nouvelle depuis dix minutes est bloqué et peut être relancé. Rien n’est envoyé, rien n’est payé, aucun forfait, aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence du dossier"),
      pays: z.string().trim().max(40).describe("Israël ou IL"),
      voyageur_id: z.string().trim().max(80).describe("Voyageur déjà sur la demande"),
      confirmer: z.boolean().optional().describe("true pour lancer le remplissage. Sans cela, aperçu seulement"),
    },
    run: (args) => relancerRemplissageVisa(args),
  },
  {
    name: "ratehawk",
    write: true,
    openWorld: true,
    description:
      "Ratehawk. rechercher lit les disponibilités, sans écrire et sans confirmer : destination (multicomplete) ou region_id, ou hid, arrivee, depart, recherche (adultes, enfants), residence (fr par défaut). Huit hôtels, deux tarifs. fiche true : page d’un hid, tous les tarifs, hash h- pour prereserver. net = prix d’achat, vente = prix d’achat majoré de la marge. statut lit une commande. prereserver (hash h-, hid, prix) fige le tarif. confirmer true renvoie devis (jeton signé), prix (prix final), prix_depart, prix_augmente, ecart, ecart_pourcent et devise. Ce devis est l’argument devis de reserver. Si prix_augmente est vrai, reserver attend prix_accepte true. reserver (devis, hid, hotel, arrivee, depart, chambres, recherche, telephone) réserve en deposit, sans numéro de carte. telephone : 5 à 35 caractères, refusé dès l’aperçu, et encore à la réservation. user_ip est l’adresse IP de l’appel. invalid_params répète le champ refusé par ETG. annuler (commande) annule. Sans confirmer, aperçu. confirmer true exécute. Aucun message au client.",
    input: {
      action: z.enum(["statut", "rechercher", "prereserver", "reserver", "annuler"]),
      hash: z.string().trim().max(200).optional(),
      hid: z.union([z.number(), z.string()]).optional(),
      hids: z.array(z.union([z.number(), z.string()])).max(300).optional().describe("Identifiants d’hôtel, pour rechercher"),
      destination: z.string().trim().max(80).optional().describe("Ville ou hôtel. Multicomplete ETG, pour rechercher"),
      region_id: z.union([z.number(), z.string()]).optional().describe("Région ETG, à la place de destination"),
      fiche: z.boolean().optional().describe("true : tous les tarifs d’un seul hid, avec hash"),
      prix: z.union([z.number(), z.string()]).optional(),
      devis: z.string().trim().max(4000).optional().describe("Jeton signé renvoyé par prereserver (champ devis) quand confirmer est vrai. À passer tel quel à reserver."),
      hotel: z.string().trim().max(200).optional(),
      arrivee: z.string().trim().max(20).optional(),
      depart: z.string().trim().max(20).optional(),
      residence: z.string().trim().max(8).optional().describe("Résidence du passeport, code pays. Défaut fr pour rechercher"),
      telephone: z.string().trim().max(40).optional().describe("Téléphone ETG, 5 à 35 caractères. Absent ou hors limites : refus dès l’aperçu de reserver."),
      chambres: z.array(z.object({ voyageurs: z.array(z.object({ prenom: z.string().max(80), nom: z.string().max(80), enfant: z.boolean().optional(), age: z.number().optional() })).max(8) })).max(8).optional(),
      recherche: z.array(z.object({ adultes: z.number(), enfants: z.array(z.number()).max(6).optional() })).max(8).optional(),
      prix_accepte: z.boolean().optional(),
      accepter_prix: z.boolean().optional(),
      commande: z.string().trim().max(80).optional(),
      dossier: z.string().trim().max(80).optional(),
      scenario: z.string().trim().max(40).optional(),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => ratehawk(args),
  },
  {
    name: "carte_arrivee",
    write: true,
    openWorld: true,
    description:
      "Crée la carte d’arrivée du pré-check-in, comme le bouton de la fiche hôtel. dossier_id ou reference, carte_id de l’hôtel. Sans confirmer, aperçu, aucune carte. confirmer true crée la carte. La réponse donne les quatre derniers chiffres et le titulaire, jamais le numéro complet. Aucun message.",
    input: {
      dossier_id: z.string().trim().max(80).optional(),
      reference: z.string().trim().max(80).optional(),
      carte_id: z.string().trim().max(80),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => carteArrivee(args),
  },
  {
    name: "facture_groupee",
    write: true,
    selfJournal: true,
    description:
      "Prépare une facture pro forma groupée pour plusieurs dossiers d’un même payeur, et une seule pièce pro forma MB3M à son nom. client_id, dossiers (identifiants ou références TB-…). Une section par dossier : référence, destination, dates, voyageurs, lignes de vente, chaque remise commerciale en négatif à son libellé, sous-total, paiements déjà reçus. Total général, total payé, reste à payer. Le total payé compte aussi les crédits du portefeuille du payeur (sans dossier, par exemple un prélèvement SEPA), dans la limite du reste. Un dossier en commission garde sa ligne déjà au livre, sans pourcentage. Le PDF est déposé sur chaque dossier, masqué au client. confirmer true crée aussi la pièce MB3M (AddPieces), sans l’imprimer, puis envoie les règlements reçus de tous les dossiers et du portefeuille (SavePayment, WriteMatching) sur cette seule pièce. Un crédit déjà enregistré n’est pas renvoyé. Le lettrage ne dépasse pas le solde. Un échec de règlement laisse la facture et remonte un avertissement. facture_id met à jour cette facture et remplace la pro forma MB3M si elle n’est pas imprimée et si elle n’a pas de règlement lettré. Une pièce imprimée n’est pas remplacée ; les règlements reçus sont tout de même lettrés. Un règlement lettré, ou une lecture du lettrage impossible, bloque le remplacement : la pièce n’est ni annulée ni réécrite, statut bloque_lettrage ou avertissement, sans erreur. Si le solde est lisible, les règlements encore ouverts sont lettrés dessus. action mb3m, avec facture_id ou numero FG-AAAA-NNNN, pousse une facture déjà générée vers MB3M sans refaire le PDF, règlements compris. action complement, avec facture_id de la facture d’origine, ne reprend que les lignes ajoutées ou augmentées, sans redéduire les paiements déjà imputés, nouveau numéro FG, référence « Complément de FG-… », nouvelle pièce MB3M sans remplacer l’origine. lignes corrige les intitulés. action retirer retire les justificatifs sans effacer le fichier ; restaurer les remet, toujours masqués. Sans confirmer, aperçu seulement : MB3M n’est pas appelé en écriture. Si des lignes ne partent pas, elles sont listées (dossier, libellé, montant, raison) et la pièce n’est pas créée tant que accepter_lignes n’est pas vrai. Un écart de total inexpliqué bloque l’envoi. Aucun e-mail, aucun WhatsApp, aucun avoir.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant de la fiche"),
      dossiers: z.array(z.string().trim().max(80)).max(30).optional().describe("Identifiants ou références TB-…, au moins deux"),
      facture_id: z.string().trim().max(80).optional().describe("Facture groupée à mettre à jour, pousser vers MB3M, retirer ou restaurer"),
      numero: z.string().trim().max(40).optional().describe("Numéro FG-AAAA-NNNN, pour créer la pièce MB3M sans refaire le PDF"),
      action: z.enum(["generer", "retirer", "restaurer", "mb3m", "complement"]).optional().describe("generer par défaut. mb3m ne refait pas le PDF. complement prépare la facture complémentaire"),
      confirmer: confirmOpt,
      accepter_lignes: z
        .boolean()
        .optional()
        .describe("Vrai : envoie la pièce même si des lignes CRM sont listées comme non envoyées. Un écart inexpliqué reste bloqué."),
      lignes: z
        .array(z.object({ key: z.string().trim().max(120), libelle: z.string().trim().max(200) }))
        .max(40)
        .optional()
        .describe("Intitulés corrigés du complément, clé de l’aperçu"),
    },
    run: (args: ToolArgs) =>
      factureGroupee({
        client_id: typeof args.client_id === "string" ? args.client_id : undefined,
        dossiers: Array.isArray(args.dossiers) ? args.dossiers.filter((value): value is string => typeof value === "string") : undefined,
        facture_id: typeof args.facture_id === "string" ? args.facture_id : undefined,
        numero: typeof args.numero === "string" ? args.numero : undefined,
        action: typeof args.action === "string" ? args.action : undefined,
        confirmer: args.confirmer === true,
        accepter_lignes: args.accepter_lignes === true,
        lignes: Array.isArray(args.lignes)
          ? args.lignes.flatMap((row) => {
              if (!row || typeof row !== "object") return [];
              const item = row as { key?: unknown; libelle?: unknown };
              return [{ key: typeof item.key === "string" ? item.key : "", libelle: typeof item.libelle === "string" ? item.libelle : "" }];
            })
          : undefined,
      }),
  },
  {
    name: "facture_societe",
    write: true,
    selfJournal: true,
    description:
      "Prépare une facture pro forma société pour les dossiers company_id d’une société partagée, tous membres confondus, et une seule pièce pro forma MB3M au nom de la société (raison sociale, SIRET, adresse de crm_companies). societe_id. dossiers (identifiants ou références TB-…). Sans dossiers, liste le bureau. Les crédits société sont déduits une fois, quel que soit le membre qui les porte, dans la limite du reste, dossiers les plus anciens d’abord. Tous les dossiers cochés : le reste égale l’encours société. Le PDF est déposé sur chaque dossier, masqué. confirmer true crée aussi la pièce MB3M, sans l’imprimer. action retirer, restaurer ou mb3m. Sans confirmer, aperçu, aucun appel MB3M en écriture. Aucun e-mail, aucun WhatsApp.",
    input: {
      societe_id: z.string().trim().max(80).describe("Identifiant de la société partagée"),
      dossiers: z.array(z.string().trim().max(80)).max(30).optional().describe("Identifiants ou références TB-…, au moins deux"),
      facture_id: z.string().trim().max(80).optional().describe("Facture société à mettre à jour, pousser vers MB3M, retirer ou restaurer"),
      numero: z.string().trim().max(40).optional().describe("Numéro FG-AAAA-NNNN, pour créer la pièce MB3M sans refaire le PDF"),
      action: z.enum(["generer", "retirer", "restaurer", "mb3m", "complement"]).optional().describe("generer par défaut. mb3m ne refait pas le PDF. complement prépare la facture complémentaire"),
      confirmer: confirmOpt,
      accepter_lignes: z
        .boolean()
        .optional()
        .describe("Vrai : envoie la pièce même si des lignes CRM sont listées comme non envoyées. Un écart inexpliqué reste bloqué."),
      lignes: z
        .array(z.object({ key: z.string().trim().max(120), libelle: z.string().trim().max(200) }))
        .max(40)
        .optional()
        .describe("Intitulés corrigés du complément"),
    },
    run: (args: ToolArgs) =>
      factureSociete({
        societe_id: typeof args.societe_id === "string" ? args.societe_id : undefined,
        dossiers: Array.isArray(args.dossiers) ? args.dossiers.filter((value): value is string => typeof value === "string") : undefined,
        facture_id: typeof args.facture_id === "string" ? args.facture_id : undefined,
        numero: typeof args.numero === "string" ? args.numero : undefined,
        action: typeof args.action === "string" ? args.action : undefined,
        confirmer: args.confirmer === true,
        accepter_lignes: args.accepter_lignes === true,
        lignes: Array.isArray(args.lignes)
          ? args.lignes.flatMap((row) => {
              if (!row || typeof row !== "object") return [];
              const item = row as { key?: unknown; libelle?: unknown };
              return [{ key: typeof item.key === "string" ? item.key : "", libelle: typeof item.libelle === "string" ? item.libelle : "" }];
            })
          : undefined,
      }),
  },
  {
    name: "compte_jumeau",
    write: true,
    selfJournal: true,
    description:
      "Lie ou délie deux fiches. Chacune garde son accès. Le titulaire voit toujours ses dossiers. Le conjoint ne voit un dossier de l’autre que s’il voyage et que l’objet est Perso ou Perso imputé entreprise. Un voyage seul reste à celui qui part. La facturation (payeur, société, taux, zéro frais, IBAN) est recopiée à la liaison. Les voyageurs perso et leurs pièces se lisent des deux côtés. Les voyageurs pro restent sur leur fiche. Les WhatsApp de voyage d’un dossier partagé partent aux deux numéros, une fois si le numéro est le même. Sans copie de dossier, sans second débit, sans second relevé. client_id et jumeau_id. action lier ou delier. Sans confirmer, aperçu. confirmer true écrit. Aucun e-mail, aucun WhatsApp à la liaison.",
    input: {
      client_id: z.string().trim().max(80).describe("Identifiant de la première fiche"),
      jumeau_id: z.string().trim().max(80).describe("Identifiant de l’autre fiche"),
      action: z.enum(["lier", "delier"]).describe("lier ou delier"),
      confirmer: confirmOpt,
    },
    run: async (args: ToolArgs) => {
      try {
        const { createServiceClient } = await import("@/lib/supabase/admin");
        const staff = currentMcpAccess().staff;
        const admin = createServiceClient();
        const clientId = typeof args.client_id === "string" ? args.client_id : "";
        const linking = args.action !== "delier";
        const result = await setCustomerTwin(admin, {
          clientId,
          twinId: typeof args.jumeau_id === "string" ? args.jumeau_id : "",
          action: linking ? "lier" : "delier",
          confirmer: args.confirmer === true,
          staff: staff ? { id: staff.id, name: staff.name, path: "/api/mcp" } : null,
        });
        if (result.applique && linking) {
          const { mirrorSpouseBilling } = await import("@/lib/crm/spouse-billing");
          await mirrorSpouseBilling(admin, clientId).catch(() => undefined);
        }
        return result;
      } catch (error) {
        if (error instanceof TwinLinkError) throw new McpWriteError(error.message);
        throw error;
      }
    },
  },
  {
    name: "messages_app",
    write: true,
    selfJournal: true,
    description:
      "Lit les messages de l’application TBA ou y répond. Sans client_id ni fil : la file, du plus récent, non-lus d’abord. fil ou client_id ouvre le fil. texte et confirmer true envoient la réponse et la notification au client. Sans confirmer, aperçu, rien n’est envoyé et le fil n’est pas marqué lu. Pas WhatsApp. Pas de photo par cet outil. Le texte de la pièce n’est pas une URL.",
    input: {
      client_id: z.string().trim().max(80).optional().describe("Identifiant du client"),
      fil: z.string().trim().max(80).optional().describe("Identifiant du fil"),
      texte: z.string().trim().max(4000).optional().describe("Réponse. Requis avec confirmer"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) =>
      messagesApp({
        client_id: typeof args.client_id === "string" ? args.client_id : undefined,
        fil: typeof args.fil === "string" ? args.fil : undefined,
        texte: typeof args.texte === "string" ? args.texte : undefined,
        confirmer: args.confirmer === true,
      }),
  },
  {
    name: "lister_inscriptions",
    description:
      "Liste les demandes d’inscription. statut : brouillon, en_attente, a_completer, validee, refusee. Sans statut, les dernières. Réservé aux administrateurs. Le droit Valider les inscriptions peut être ouvert au rôle manager.",
    input: {
      statut: z.string().trim().max(40).optional().describe("Filtre de statut"),
    },
    run: (args: ToolArgs) => listerInscriptions(typeof args.statut === "string" ? args.statut : undefined),
  },
  {
    name: "voir_inscription",
    description:
      "Lit une demande d’inscription : identité, statut, parrain, fiches dont l’e-mail ou le téléphone correspond. Aucun rattachement. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {
      demande_id: z.string().trim().max(80).describe("Identifiant de la demande"),
    },
    run: (args: ToolArgs) => voirInscription(typeof args.demande_id === "string" ? args.demande_id : ""),
  },
  {
    name: "valider_inscription",
    write: true,
    openWorld: true,
    description:
      "Valide une demande et ouvre l’accès par l’invitation déjà en place (e-mail, puis WhatsApp si le message part). mode rattacher exige client_id, la fiche qui correspond. mode creer ouvre une fiche nouvelle, même si une autre correspond : le choix est explicite. Sans mode, et si une fiche correspond, rien n’est fait. Sans confirmer, aperçu : rien n’est écrit, rien ne part. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {
      demande_id: z.string().trim().max(80),
      mode: z.enum(["rattacher", "creer"]).optional().describe("rattacher ou creer. Obligatoire si une fiche correspond déjà"),
      client_id: z.string().trim().max(80).optional().describe("Fiche à rattacher"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => validerInscription(args),
  },
  {
    name: "refuser_inscription",
    write: true,
    openWorld: true,
    description:
      "Refuse une demande. motif facultatif. envoyer true envoie le motif au demandeur, seulement avec confirmer true. Sans confirmer, aperçu, rien n’est écrit et rien ne part. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {
      demande_id: z.string().trim().max(80),
      motif: z.string().trim().max(500).optional(),
      envoyer: z.boolean().optional().describe("true pour écrire au demandeur. Sans true, le motif reste dans la fiche"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => refuserInscription(args),
  },
  {
    name: "completer_inscription",
    write: true,
    openWorld: true,
    description:
      "Demande un complément. message est envoyé au demandeur, seulement avec confirmer true. Sans confirmer, aperçu, rien ne part. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {
      demande_id: z.string().trim().max(80),
      message: z.string().trim().max(1000).describe("Ce qu’il faut préciser"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => completerInscription(args),
  },
  {
    name: "creer_invitation",
    write: true,
    openWorld: true,
    description:
      "Crée une invitation au Travel Club TBA : lien signé, à usage unique, avec une date d’expiration. Une demande ne se crée pas sans ce lien. prenom, nom, telephone, ou client_id pour une invitation de l’agence. parrain_id envoie au nom de ce membre, vers le téléphone du proche, dans la limite de 10 invitations. envoyer true tente le modèle WhatsApp Business. Sans identifiants, le lien wa.me est renvoyé. Sans confirmer, aperçu, rien n’est créé et rien ne part. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {
      prenom: z.string().trim().max(80).optional(),
      nom: z.string().trim().max(80).optional(),
      telephone: z.string().trim().max(40).optional(),
      email: z.string().trim().max(180).optional(),
      client_id: z.string().trim().max(80).optional().describe("Fiche à inviter, invitation de l’agence"),
      parrain_id: z.string().trim().max(80).optional().describe("Membre au nom de qui l’invitation de parrainage part"),
      envoyer: z.boolean().optional().describe("true pour l’API WhatsApp Business. Sans true, lien à partager"),
      confirmer: confirmOpt,
    },
    run: (args: ToolArgs) => creerInvitationInscription(args),
  },
  {
    name: "lister_parrainages",
    description:
      "Parrainages par parrain : code, nombre en attente, nombre validés, note de récompense. Aucun mouvement d’argent. Réservé aux administrateurs. Le droit peut être ouvert au rôle manager.",
    input: {},
    run: () => listerParrainages(),
  },
  {
    name: "gerer_societe_partagee",
    write: true,
    description:
      "Société partagée : membres et rôles. societe_id. action lire, ajouter, role ou depart. client_id est l’identifiant de fiche : un nom, même unique, ne rattache personne. Sans confirmer, aperçu, rien n’est écrit. Un départ pose la date de fin : les dossiers déjà à la société restent, les nouveaux sont particuliers par défaut. Le RIB n’est pas renvoyé, au plus quatre caractères. Aucun prélèvement n’est lancé.",
    input: {
      societe_id: z.string().trim().max(80).describe("Identifiant de la société partagée"),
      client_id: z.string().trim().max(80).optional().describe("Identifiant de la fiche. Obligatoire pour ajouter, changer le rôle ou le départ"),
      nom: z.string().trim().max(120).optional().describe("Ignoré pour le rattachement. Un homonyme se rattache par client_id"),
      role: z.string().trim().max(40).optional().describe("admin_payeur, co_admin ou membre"),
      action: z.enum(["lire", "ajouter", "role", "depart"]).optional().describe("lire par défaut"),
      plafond: z.number().optional().describe("Plafond de dépense en euros, vide pour l’effacer"),
      confirmer: z.boolean().optional().describe("true pour écrire. Sans true : aperçu"),
    },
    run: (args) =>
      gererSocietePartagee({
        societe_id: str(args, "societe_id"),
        client_id: str(args, "client_id"),
        nom: str(args, "nom"),
        role: str(args, "role"),
        action: str(args, "action"),
        plafond: typeof args.plafond === "number" ? args.plafond : undefined,
        confirmer: flag(args, "confirmer"),
      }),
  },
  {
    name: "creer_societe_partagee",
    write: true,
    selfJournal: true,
    description:
      "Crée une société partagée (crm_companies et ses membres), y compris sans SIRET, pour une société étrangère. nom. siret facultatif : 14 chiffres, vide sinon. lignes : identifiants crm_billing_companies à rattacher (shared_company_id), chacune doit appartenir à un membre. membres : client_id et rôle admin_payeur, co_admin ou membre. dry_run true par défaut : aperçu de la société, des membres, des lignes, des dossiers et des transactions qui seraient rattachés, rien n’est écrit. dry_run false écrit. Relancer ne crée pas de doublon. Un dossier particulier reste particulier. Un dossier déjà sur une autre société n’est pas pris. visible_to_client ne change pas. Aucun crédit n’est créé. Réservé aux administrateurs.",
    input: {
      nom: z.string().trim().min(1).max(200).describe("Raison sociale"),
      siret: z.string().trim().max(40).optional().describe("14 chiffres. Vide pour une société étrangère"),
      lignes: z.array(z.string().trim().max(80)).max(40).optional().describe("Identifiants des lignes crm_billing_companies à rattacher"),
      membres: z
        .array(
          z.object({
            client_id: z.string().trim().max(80).describe("Identifiant de la fiche"),
            role: z.enum(["admin_payeur", "co_admin", "membre"]),
          })
        )
        .max(40)
        .describe("Membres à rattacher"),
      dry_run: z.boolean().optional().describe("true par défaut : aperçu. false écrit"),
    },
    run: (args) =>
      creerSocietePartagee({
        nom: str(args, "nom"),
        siret: str(args, "siret"),
        lignes: Array.isArray(args.lignes) ? args.lignes.filter((id): id is string => typeof id === "string") : [],
        membres: Array.isArray(args.membres)
          ? args.membres.flatMap((member) => {
              if (!member || typeof member !== "object") return [];
              const row = member as { client_id?: unknown; role?: unknown };
              return [{ client_id: typeof row.client_id === "string" ? row.client_id : "", role: typeof row.role === "string" ? row.role : "" }];
            })
          : [],
        dry_run: args.dry_run === false ? false : true,
      }),
  },
  {
    name: "recherche_hotels_unifiee",
    write: true,
    description:
      "Recherche hôtels de l’agence : destination ou hôtel, dates, chambres (adultes et âges). Chaque hôtel une fois, tarifs triés par prix net, commission (Expedia : non communiquée), statut de chaque fournisseur. Aucun prix de vente, aucune réservation. Coupé si UNIFIED_HOTEL_SEARCH_ENABLED est fermé. Sans confirmer, aucun lien n’est écrit. confirmer true consigne un lien proposed ou confirmé déjà en base.",
    input: {
      destination: z.string().trim().max(80).optional().describe("Ville ou lieu"),
      hotel: z.string().trim().max(80).optional().describe("Nom d’hôtel"),
      checkIn: z.string().trim().max(10).describe("Arrivée, aaaa-mm-jj"),
      checkOut: z.string().trim().max(10).describe("Départ, aaaa-mm-jj"),
      rooms: z
        .array(
          z.object({
            adults: z.number().int().min(1).max(8),
            children: z.array(z.object({ age: z.number().int().min(0).max(17) })).max(6).optional(),
          })
        )
        .min(1)
        .max(8),
      coords: z.object({ lat: z.number(), lng: z.number() }).optional().describe("GPS. Vide : ville du catalogue photo si elle est connue"),
      confirmer: z.boolean().optional().describe("true pour consigner un lien. Sans true : recherche seule"),
    },
    run: (args) => rechercheHotelsUnifiee(args, args.confirmer === true),
  },
  {
    name: "chambres_hotel_unifiee",
    write: false,
    description:
      "Toutes les chambres d’une fiche déjà trouvée : RateHawk et Little Emperors, identifiants de la fiche, dates, occupation. Tarifs au format de la recherche, prix net, commission, tri par prix fournisseur. Aucun prix de vente, aucune réservation. Coupé si UNIFIED_HOTEL_SEARCH_ENABLED est fermé. Expedia Rapid n’est pas appelé.",
    input: {
      ratehawkHids: z.array(z.union([z.number().int().positive(), z.string().trim().max(20)])).max(40).optional().describe("Identifiants RateHawk de la fiche, doublons compris"),
      providerIds: z
        .object({
          ratehawk: z.array(z.union([z.number().int().positive(), z.string().trim().max(20)])).max(40).optional(),
          little_emperors: z.array(z.string().trim().max(40)).max(20).optional(),
          expedia: z.array(z.string().trim().max(40)).max(20).optional(),
        })
        .optional(),
      checkIn: z.string().trim().max(10).describe("Arrivée, aaaa-mm-jj"),
      checkOut: z.string().trim().max(10).describe("Départ, aaaa-mm-jj"),
      rooms: z
        .array(
          z.object({
            adults: z.number().int().min(1).max(8),
            children: z.array(z.object({ age: z.number().int().min(0).max(17) })).max(6).optional(),
          })
        )
        .min(1)
        .max(8)
        .optional(),
      adults: z.number().int().min(1).max(8).optional(),
      childrenAges: z.array(z.number().int().min(0).max(17)).max(6).optional(),
      currency: z.string().trim().max(3).optional(),
    },
    run: (args) => chambresHotelUnifiee(args),
  },
  {
    name: "ajouter_tarif_recherche_hotel",
    write: true,
    description:
      "Pose un tarif de la recherche hôtels agence sur un dossier existant, comme le bouton Ajouter au dossier client. Carte hôtel cachée, sans prix de vente, sans fournisseur. Le prix proposé est celui affiché au client. Aucune réservation fournisseur, aucun paiement, aucun message. Sans confirmer, aperçu. confirmer true écrit.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      options: z
        .array(
          z.object({
            hotel: z.object({
              name: z.string().trim().max(160),
              city: z.string().trim().max(80).optional(),
              stars: z.number().optional(),
            }),
            rate: z.object({
              source: z.string().trim().max(40),
              roomName: z.string().trim().max(160).optional(),
              netCents: z.number(),
              currency: z.string().trim().max(3).optional(),
              eurCents: z.number().nullable().optional(),
              board: z.object({ code: z.string().optional(), label: z.string().optional() }).optional(),
              cancellation: z
                .object({
                  text: z.string().optional(),
                  refundable: z.boolean().optional(),
                  freeUntil: z.string().nullable().optional(),
                })
                .optional(),
            }),
            stay: z.object({
              checkIn: z.string().trim().max(10),
              checkOut: z.string().trim().max(10),
              rooms: z.array(
                z.object({
                  adults: z.number().int().min(1).max(8),
                  children: z.array(z.object({ age: z.number().int().min(0).max(17) })).optional(),
                })
              ),
            }),
          })
        )
        .min(1)
        .max(3),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const { attachHotelQuotesFromMcp } = await import("@/lib/crm/hotel-providers/quote-dossier-run");
      return attachHotelQuotesFromMcp(createServiceClient(), args);
    },
  },
  {
    name: "decider_rapprochement_hotel",
    write: true,
    description:
      "Confirme ou rejette un rapprochement d’hôtel au statut proposed. id du lien. decision confirmer ou rejeter. Sans confirmer, les deux fiches (nom, adresse, GPS, distance, score), rien n’est écrit. confirmer true met à jour le statut. Coupé si UNIFIED_HOTEL_SEARCH_ENABLED est fermé.",
    input: {
      id: z.string().trim().max(80).describe("Identifiant du lien"),
      decision: z.enum(["confirmer", "rejeter", "confirm", "reject"]).describe("Confirmer relie. Rejeter laisse les fiches séparées"),
      confirmer: confirmOpt,
    },
    run: (args) =>
      deciderRapprochementHotel(
        { id: args.id, decision: args.decision, confirmer: args.confirmer },
        currentMcpAccess().staff?.id ?? null
      ),
  },
  {
    name: "anomalies_little_emperors",
    write: true,
    description:
      "Écarts entre un mail et la carte hôtel Little Emperors. L’API reste la source (dates, chambre, prix fournisseur, statut). Sans decision : liste les anomalies ouvertes (référence, champ, valeur API, valeur du mail). decision api, mail ou ignorer, avec l’id. Sans confirmer, aperçu. confirmer true applique la valeur API, la valeur du mail, ou ignore. Le prix de vente ne change pas. Aucune étape n’est créée. Rien n’est montré au client.",
    input: {
      id: z.string().trim().max(120).optional().describe("Identifiant de l’anomalie, pour la résoudre"),
      decision: z.enum(["api", "mail", "ignorer"]).optional().describe("Appliquer l’API, appliquer le mail, ou ignorer"),
      dossier_id: z.string().trim().max(80).optional().describe("Limiter la lecture à un dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…, si dossier_id est absent"),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const admin = createServiceClient();
      const decision = args.decision === "api" || args.decision === "mail" || args.decision === "ignorer" ? args.decision : null;
      if (!decision) {
        const anomalies = await listLeAnomalies(admin, {
          dossierId: str(args, "dossier_id"),
          reference: str(args, "reference"),
        });
        return { anomalies };
      }
      const id = str(args, "id");
      if (!id) throw new McpWriteError("Indiquez l’anomalie.");
      const result = await resolveLeAnomaly(admin, {
        id,
        decision,
        confirmer: args.confirmer === true,
        actorId: currentMcpAccess().staff?.id ?? null,
      });
      if (!result.ok) throw new McpWriteError(result.error);
      return result;
    },
  },
  {
    name: "chaine_hotel_production",
    description:
      "Dit si la chaîne autonome peut payer seule en production : worker, Chromium, cron d’arrivée, cron de paiement, dernière tentative, demande de lien (hôtel, boîte d’essai ou fermée). Aucun secret, aucune adresse, aucune valeur d’environnement.",
    input: {},
    run: async () => {
      const { readHotelChainProduction } = await import("@/lib/crm/hotel-chain");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      return readHotelChainProduction(createServiceClient());
    },
  },
  {
    name: "chaine_hotel",
    description:
      "État de la chaîne d’une réservation autonome : arrivée, pause, carte gelée, demande de lien, lien reçu (adresse masquée), paiement, justificatif. pause vrai : ni lien ni paiement. carte_gelee vrai si la carte Pliant est gelée, y compris quand Pliant la dit bloquée et que la base dit encore active. dossier_id ou reference. Rien n’est envoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
    },
    run: async (args) => {
      const { readHotelChain } = await import("@/lib/crm/hotel-chain");
      const { readPliantCardStatus } = await import("@/lib/crm/pliant");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      return readHotelChain(createServiceClient(), {
        dossierId: str(args, "dossier_id"),
        reference: str(args, "reference"),
        readCardStatus: readPliantCardStatus,
      });
    },
  },
  {
    name: "relancer_chaine_hotel",
    write: true,
    description:
      "Reprend ou met en pause une ligne de chaîne hôtel. pause true arrête la demande de lien et le paiement, pause false les rouvre. nouvelle_carte true gèle l’ancienne carte et en émet une neuve en euros au montant exact. Sans nouvelle_carte, une carte gelée est dégelée : c’est la même carte. maintenant true force l’envoi immédiat de la demande de lien pour la ligne demandée, même si la fenêtre de deux jours ouvrés avant l’arrivée n’est pas encore ouverte. Les autres gardes du cron restent : pause, e-mail, montant, interrupteur, HOTEL_AUTO_PAY_LIVE sinon la boîte d’essai. paiement true remet le paiement en file pour le prochain cron, sans ouvrir la page et sans second envoi tant qu’une 3DS est encore ouverte. carte_id vise une seule carte hôtel. envoi n’est vrai que si un courrier est parti. envoi_programme est l’aperçu. demande_envoyee dit si la ligne a déjà une demande. Sans confirmer, aperçu : rien n’est envoyé.",
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel, s’il y en a plusieurs"),
      pause: z.boolean().optional().describe("true met la ligne en pause. false la reprend. Omis : la pause ne change pas"),
      maintenant: z
        .boolean()
        .optional()
        .describe("true force l’envoi immédiat, même avant les deux jours ouvrés avant l’arrivée. Sans confirmer : aperçu, rien ne part"),
      nouvelle_carte: z
        .boolean()
        .optional()
        .describe("true : gèle la carte actuelle et émet une carte neuve en euros au montant exact"),
      paiement: z
        .boolean()
        .optional()
        .describe("true remet le paiement en file pour le prochain cron. N’ouvre pas la page. Une 3DS encore ouverte n’est pas relancée."),
      confirmer: confirmOpt,
    },
    run: async (args) => {
      const { resumeHotelChain } = await import("@/lib/crm/hotel-chain");
      const { readPliantCardStatus } = await import("@/lib/crm/pliant");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const result = await resumeHotelChain(createServiceClient(), {
        dossierId: str(args, "dossier_id"),
        reference: str(args, "reference"),
        carteId: str(args, "carte_id"),
        confirmer: args.confirmer === true,
        pause: typeof args.pause === "boolean" ? args.pause : undefined,
        maintenant: args.maintenant === true,
        paiement: args.paiement === true,
        nouvelleCarte: args.nouvelle_carte === true,
        readCardStatus: readPliantCardStatus,
      });
      if (!result.ok) throw new McpWriteError("message" in result ? result.message : "Dossier introuvable.");
      return result;
    },
  },
];

function hotelMailTool(name: string, mode: "envoyer" | "relancer" | "repondre" | "pas_besoin", description: string) {
  return {
    name,
    write: true,
    openWorld: mode !== "pas_besoin",
    description,
    input: {
      dossier_id: z.string().trim().max(80).optional().describe("Identifiant du dossier"),
      reference: z.string().trim().max(80).optional().describe("Référence TB-…"),
      demande: z.string().trim().max(80).describe("Lien de paiement, Upgrade et accueil, Pré-check-in, Note de la maison, Transfert, Concierge, Autre demande ou Demande de remboursement"),
      hotel: z.string().trim().max(160).optional().describe("Nom de l’hôtel, s’il y en a plusieurs"),
      carte_id: z.string().trim().max(80).optional().describe("Identifiant de la carte hôtel"),
      destinataires: z.array(z.string().trim().max(180)).max(12).optional().describe("Adresses. Absentes : celles du courrier"),
      copie: z.array(z.string().trim().max(180)).max(12).optional(),
      objet: z.string().trim().max(300).optional().describe("Objet. Absent : le modèle"),
      corps: z.string().trim().max(8000).optional().describe("Texte. Absent : le modèle"),
      carte: z.enum(["pliant", "client"]).optional().describe("Lien de paiement : pliant pour prélever. Pré-check-in : active la carte en garantie, sauf si carte_garantie est false"),
      carte_garantie: z
        .boolean()
        .optional()
        .describe("Pré-check-in. true joint le lien sécurisé de la carte en garantie : 3 ouvertures, jusqu’à 3 jours après le départ. false par défaut : passeports seulement, aucun lien, le corps ne cite pas la carte. L’aperçu dit carte_incluse."),
      action: z.enum(["pas_besoin", "remettre"]).optional().describe("Pour demande_hotel seulement"),
      confirmer: z.boolean().optional().describe("true pour envoyer ou enregistrer. Sans true : aperçu"),
      montant: z.union([z.number(), z.string()]).optional().describe("Demande de remboursement : montant, en unité majeure. Absent : aucune somme inventée"),
      devise: z.string().trim().max(8).optional().describe("Demande de remboursement : code devise"),
      mode: z.enum(["carte", "virement"]).optional().describe("Demande de remboursement. carte : paiement Pliant connu. virement : aucun numéro, compte de l’agence, sans IBAN"),
    },
    run: (args: ToolArgs) => {
      const action = args.action === "remettre" ? "remettre" : args.action === "pas_besoin" ? "pas_besoin" : mode;
      return runHotelMail(args, name === "demande_hotel" ? action : mode);
    },
  };
}

export function registerTravelbaTools(server: McpServer) {
  for (const tool of MCP_TOOLS) {
    const input = "input" in tool ? tool.input : undefined;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: input,
        annotations: {
          readOnlyHint: tool.write !== true,
          destructiveHint: tool.destructive === true,
          openWorldHint: tool.openWorld === true,
        },
      },
      async (args) =>
        guard(
          tool.name,
          tool.write === true,
          keepPieceNumber(tool),
          keepSignedUrl(tool),
          keepCardSecrets(tool),
          tool.selfJournal === true,
          (args ?? {}) as ToolArgs,
          () => tool.run((args ?? {}) as ToolArgs)
        )
    );
  }
}

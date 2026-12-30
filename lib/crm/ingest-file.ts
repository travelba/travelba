import "server-only";
import { generateText, Output, APICallError } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import {
  extractImages,
  extractText,
  getDocumentProxy,
  renderPageAsImage,
} from "unpdf";
import { trySharp } from "@/lib/crm/sharp";
import { openPdf } from "@/lib/crm/pdf-raster";
import { downloadCrmFile } from "@/lib/crm/files";
import { clearLittleEmperorsContacts } from "@/lib/crm/hotel-contact";
import {
  applyPrintedGuestNames,
  applyStructuredHints,
  fillStayFromItems,
  classifyIngestFamily,
  parsedItemsFromText,
  parserItemsComplete,
  shouldUseVision,
  structuredHintFromPdfText,
  tagSourceFileName,
  type IngestFamily,
} from "@/lib/crm/ingest-parse";
import { mergeFileExtracts, type FileExtractResult } from "@/lib/crm/ingest-merge";
import { completeFlightRoutes } from "@/lib/crm/flight-route";
import { absorbModelReview, snapshotReview } from "@/lib/crm/review-doubt";
import { redactIngestText } from "@/lib/crm/ingest-redact";
import {
  aiGatewayConfigured,
  bookingExtractLlmSchema,
  detectCancellationDocument,
  emptyBookingExtract,
  joinAgencyNotes,
  parkAgencyNotes,
  guessIngestMime,
  openaiApiKey,
  sanitizeExtractedPrices,
  type BookingExtract,
  type IngestStreamEvent,
  type IngestWarning,
} from "@/lib/crm/ingest-types";

const LLM_TEXT_SLICE = 40000;
const LLM_CONCURRENCY = 3;
const MAX_RASTER_PAGES = 5;
const MAX_NATIVE_PDF_BYTES = 8 * 1024 * 1024;

const PROMPT_COMMON = `Tu es l’assistant d’une agence de voyage française (Travel Business Agency).
Un dépôt = UN séjour. Si plusieurs voyages : extraire le plus complet et le dire dans notes_internal.
notes_client = toujours null. L’import n’écrit jamais une note visible par le client.
notes_internal = réserves d’agence seulement (plusieurs options tarifaires, « Devis — tarifs non bloqués, à confirmer. »).

document_status : confirmed | quote | identity | cancelled.
- quote = « none are on hold », plusieurs options tarifaires, pas de nom de réservation. La réserve va dans notes_internal, jamais dans notes_client.
- identity = passeport → ne pas créer de prestation.
- cancelled = le fournisseur annule la réservation (« Cancellation confirmation », « has been cancelled », « a été annulée »). PAS une politique d’annulation ni « free cancellation ».

Règles d’honnêteté :
- Ne jamais inventer. Absent = null. Pas de check-in 15:00 / check-out 12:00.
- Un logo, une signature ou une capture d’exemple n’est pas une réservation. Laisser vides : PNR ABC123, DEF456, XYZ123, ABCDE1, ABCDEFG, 97531XY ; vols 1234, 5678, LX123, HV5802, TO3456, AF123, UA100 ; hôtels Hôtel Exemples, Option Hôtelière, The Grand Hotel ; voyageurs John Doe, Jane Doe, John Smith, Jean Dupont, Marie Dupont, Marie Durand, Pierre Durand, Paul Durand, Marie Curie, Marie Dubois, Josephine Peterson, Michael Peterson.
- Ne jamais extraire de PAN / CVC, même masqué.
- Ne pas extraire conditions d’annulation, net fournisseur, franchise, CGV.
- Inclus (petit-déj, spa, taxes) UNIQUEMENT si une phrase l’écrit. Sinon included = [].
- Traduire en français les libellés de chambre / inclus. Garder les noms propres.
- Horaires ISO 8601 seulement s’ils sont imprimés (heures locales du lieu).
- Devise : $ = USD, € = EUR, £ = GBP, CHF = CHF.
- Montant imprimé : 5,920.33 (virgule = milliers, format US/UK) = 5920.33, pas 920.33. 5.920,33 = 5920.33.
- kind : flight | hotel | transfer | activity | rail | car | cruise | insurance | fee.
- Un PDF peut produire PLUSIEURS cartes.
- details.source_file_name = nom exact du fichier source.
- details.needs_review = true si lecture douteuse. Dans ce cas details.review_reason = une phrase courte en français qui nomme le champ douteux (ex. « Le nom de l’hôtel n’est pas imprimé. »). Sinon review_reason = null.
- Si needs_review est true : review_fields liste seulement les champs vraiment douteux, { champ, valeur, alternative }. valeur est le texte lu, ou null. alternative est une autre valeur du même document qui contredit la première, ou null. review_page est le numéro de page, ou null. review_excerpt est un court extrait du document, ou null. N’invente ni champ, ni valeur, ni extrait.
- Si needs_review est false : review_fields = [], review_page = null, review_excerpt = null.
- amount des items : toujours null (pas le net client).
- details.document_amount = montant imprimé sur CE fichier (total visible). Absent = null. Pas une ligne « NET » fournisseur seule.
- total_amount : somme des prix vendus saisis sur les cartes. Ne pas le remplir avec le total PDF.
- details.document_currency = EUR | USD | CHF | GBP selon le symbole / code imprimé.

Voyageurs :
- Noms imprimés, casse normale.
- Si « 2 adults » sans noms : travelers = [{first_name:"Adulte", last_name:"1"}, {first_name:"Adulte", last_name:"2"}].
- Si des noms sont imprimés, ne pas ajouter de voyageurs « Adulte N ».
- Ne pas créer d’enfant sans nom.

title et destination : villes où l’on séjourne, séparées par « · ». Jamais la ville de départ, ni le retour au même endroit, ni le domicile du client. Un aller simple vers une ville où l’on reste garde cette ville, même Paris.
Une correspondance (arrivée et départ en avion en moins de 24 h, sans hôtel ni autre service sur place) n’est ni dans le titre ni dans la destination. La destination d’un aller simple est la dernière ville. Celle d’un aller-retour est la ville où l’on fait demi-tour. Une nuit d’hôtel garde la ville, sauf si c’est seulement le domicile.`;

const PROMPT_FLIGHT = `Vol :
- Aller et retour = DEUX items si les deux sont imprimés (même PDF). Correspondance = DEUX items. Pas de retour fantôme.
- Plusieurs e-tickets passagers pour le MÊME vol (même n°, même jour, même PNR) = UN item. Deux PNR différents restent deux items, passagers séparés. Les noms vont dans travelers. Ne pas remplir details.ticket_count : le prix extrait est le total du groupe. « AF/ZLFJIN » (code compagnie / PNR) n’est pas un passager. Un prénom ou un nom égal au PNR, ou un nom qui est un code compagnie, n’est pas un voyageur. L’agent saisit le prix du billet pour l’aller-retour (aller simple : le prix de ce vol).
- confirmation_ref = PNR GDS 6 lettres. details.pnr = réf. compagnie. Jamais l’IATA 8 chiffres agence (20287864, 20255270, 96020293, 20289905).
- details.airline = transporteur opérant. details.airline_iata = code IATA 2 lettres s’il est imprimé (AF, CM). Sinon null. supplier = émetteur du billet (Hahn Air ≠ Air Panama ; Copa opérant = Copa).
- details.from / to = IATA. Souvent absent du PDF : Gelabert/Albrook=PAC, Isla Colón=BOC, Enrique Malek=DAV, Tocumen=PTY, Charles-de-Gaulle=CDG, Orly=ORY, Tel Aviv=TLV, Genève=GVA, Heathrow=LHR, Marseille Provence=MRS, Seychelles=SEZ, Dubaï=DXB (Al Maktoum=DWC). Une ville à plusieurs aéroports (Paris, Londres) reste vide, sauf si le nom d’aéroport est imprimé. Dans un même dossier, l’arrivée d’un segment est le départ du suivant. needs_review pour les codes IATA seulement s’ils restent inconnus. Le titre du vol est « ville → ville ».
- details.city_from / city_to = villes. « 03 August 09:45 » : année = ligne « Lundi 03 août 2026 ».
- Une correspondance (on atterrit et on redécolle en moins de 24 h, sans hôtel) n’est pas une ville du titre ni la destination. Amsterdam entre Paris et Tel Aviv n’est pas la destination. Francfort avec une nuit d’hôtel l’est.
- Terminal / siège seulement s’ils sont imprimés. « Heure limite d’enregistrement » n’est pas l’horaire du vol.
- Carte fidélité : ne pas extraire.
- « Scan for check-in. Not to be used as boarding pass » n’est PAS un hôtel.
- Vol de nuit : start_at = décollage ; noter J+1 dans details.notes si l’arrivée est le lendemain.
- Bagages inclus seulement s’ils sont imprimés. details.baggage = la phrase. passengers[].baggage = la franchise de ce passager (soute, cabine, sous le siège, poids, dimensions). Un bagage seulement proposé à l’achat n’est pas inclus. Rien d’imprimé = null.
- « bagage à main », « hand baggage », « hand luggage » sans dimensions cabine (55×40×25 / 56×45×25) ni « cabine » / « compartiment supérieur » / « carry-on » / « trolley » n’est PAS un bagage cabine. 40×30×20 = sac sous le siège. En cas de doute, baggage = null. Ne jamais réécrire « bagage à main » en « bagage cabine ».
- Une formule « Chère Madame X », un tarif (Saver, Flex, Basic, Economy…) n’est pas un passager.`;

const PROMPT_HOTEL = `Hôtel :
- UN item même s’il y a deux chambres / deux réf. : details.rooms = [{room, guests, confirmation_ref}, …]. Une ligne par chambre distincte, sans répéter le même libellé.
- confirmation_ref = première réf. ou les deux séparées par « ; » (ex. 97620170;97620172).
- title de la carte = details.hotel_name (nom de l’établissement), PAS la ville. details.city = ville. details.address, details.board si écrite.
- details.website, details.phone, details.email seulement s’ils sont imprimés. Ne jamais inventer un téléphone ou un e-mail.
- Little Emperors : nom, adresse, ville, site s’il est écrit. Pas de téléphone, pas d’e-mail.
- Little Emperors : details.included = chaque ligne imprimée sous « Little Emperors Benefits » ou « LE Benefits » (surclassement, petit-déjeuner, crédit hôtel, enregistrement anticipé, départ tardif), traduite en français. Pas seulement le petit-déjeuner. « Fourth Night Free » juste avant ce bloc = nuit offerte. L’astérisque de bas de page se rattache au bénéfice étoilé. Pas la politique d’annulation, pas le dépôt.
- Nantipa / vouchers Costa Rica : 08/02/2026 = 2 août (MM/JJ), pas 8 février. Check-in 15:00 dans les CGV ≠ heure de la carte (date only).
- Confirmation type The Leela : Check In 14-SEP-26 = date only. Ignorer 14:00/12:00 de politique et Pick Up / Drop Off 00:00. TENTATIVE → details.needs_review.
- Expedia TAAP : le voyageur imprimé va dans travelers et dans customer_first_name / customer_last_name. confirmation_ref = n° de voyage. Une politique d’annulation ne rend pas le document cancelled. Si une phrase d’annulation est imprimée, details.notes = cette phrase, sinon null.
- Devis Passion Collection / « none are on hold » : document_status=quote, un item hôtel, rooms = les options. Pas de NET.`;

const PROMPT_TAAP_CAR = `Location de voiture Expedia TAAP :
- UN item kind=car. Jamais un hôtel, même si le mail dit « Confirmation de voyage ».
- title = véhicule imprimé (« Peugeot 3008 ou similaire »). supplier = loueur s’il est écrit, sinon Expedia TAAP.
- confirmation_ref = n° de confirmation ou d’itinéraire. Pas un n° de téléphone.
- start_at / end_at = prise en charge et restitution, avec l’heure si elle est écrite. details.pickup et details.dropoff = les lieux.
- details.vehicle, details.driver (conducteur), details.phone (téléphone du loueur), details.notes = conditions d’annulation imprimées. Absent = null.
- details.document_amount = prix payé ou total imprimé. amount = null : ce n’est pas le prix de vente.
- Ne pas inventer le loueur, l’heure, le téléphone ou l’annulation.`;

const PROMPT_OTHER = `Toucan Discovery = activités (kind=activity). Les « étapes » du cadre ne sont PAS des réservations hôtel.
Transfert : details.pickup / dropoff. Si « 2 h 30 avant le vol » sans heure clock → details.pickup_note, pas d’heure inventée.
Train (rail) : comme un vol (n°, gares, horaires si écrits). E-billet SNCF, TGV ou Lyria : une carte par trajet, aller et retour séparés. details.passengers[].voiture et details.passengers[].seat pour chaque voyageur nommé. Une place non lue reste vide. La carte reste masquée.
Voiture (SIXT / loueur) : kind=car. confirmation_ref = n° de réservation. start_at / end_at = prise et restitution. details.pickup / dropoff / vehicle. Pas de franchise, caution, TTC, protection.
Bateau (cruise) : une carte pour la traversée, pas un jour par port.`;

const PROMPT_VUELING = `Confirmation Vueling :
- Aller et retour imprimés = DEUX items. confirmation_ref = code de réservation (6 caractères).
- Paris (Orly) = ORY. Ibiza = IBZ.
- Chaque passager a sa ligne de services. passengers[].baggage = uniquement les bagages de cette ligne (valise enregistrée, compartiment supérieur, sous le siège), avec le poids et les dimensions s’ils sont écrits.
- Un total « 6 bagages enregistrés » ne remplace pas le détail par passager.
- Le total payé est le prix fournisseur, jamais le prix de vente.`;

const PROMPT_TRANSAVIA = `Confirmation Transavia :
- Aller et retour imprimés = DEUX items. confirmation_ref = numéro de réservation (6 caractères).
- Passagers (MR / MRS / CHD) → travelers, une fois chacun, casse normale. Ne pas les remplacer par « Adulte N ».
- Heure de départ et heure d’arrivée seulement. « Début de l’enregistrement » n’est pas l’horaire du vol.
- Paris (Orly) = ORY. Tel Aviv = TLV. title / destination = ville d’arrivée, pas Paris.
- Tarif Basic : « bagage à main » 40 × 30 × 20 cm = sac sous le siège, jamais un bagage cabine. Sans dimensions ni mention cabine, baggage = null. Le bagage en soute payant n’est pas inclus. Smart / Max : cabine seulement si 55 × 40 × 25 (ou équivalent) est imprimé.
- « Total des services additionnels » n’est pas le prix des billets : document_amount null si le tarif des vols n’est pas imprimé.`;

const PROMPT_MAEVA = `Confirmation maeva.com / Pierre & Vacances :
- UN hôtel (résidence). title = details.hotel_name (établissement), PAS la ville. details.city = station.
- Arrivée / départ en date only. Pas d’horaire inventé (15:00 / 12:00).
- confirmation_ref = N° de dossier, UNIQUEMENT sur la carte hôtel. Les extras n’ont pas cette réf.
- VOS OPTIONS = cartes séparées : forfaits (activity), matériel de ski (activity), cours (activity), assurance (insurance).
- Lignes d’un même total → details.included (ex. « 1 × Adulte 26–64 ans »). details.duration si « 6 jours consécutifs » est écrit.
- Ignorer totaux à 0 €, frais de dossier, CGV, cagnotte, PAN, n° de transaction bancaire.
- E-mail agence ≠ customer_email. Pas d’enfants sans nom.
- amount des items = null. details.document_amount = total TTC du dossier, une seule fois.`;

const FAMILY_PROMPT: Record<IngestFamily, string> = {
  amadeus: PROMPT_FLIGHT,
  little_emperors: PROMPT_HOTEL,
  nantipa: PROMPT_HOTEL,
  hotel_letter: PROMPT_HOTEL,
  quote: `${PROMPT_HOTEL}\nCe fichier est un devis.`,
  sixt: PROMPT_OTHER,
  transfer: PROMPT_OTHER,
  toucan: PROMPT_OTHER,
  maeva: `${PROMPT_HOTEL}\n${PROMPT_MAEVA}`,
  transavia: `${PROMPT_FLIGHT}\n${PROMPT_TRANSAVIA}`,
  vueling: `${PROMPT_FLIGHT}\n${PROMPT_VUELING}`,
  expedia_taap_car: PROMPT_TAAP_CAR,
  expedia_taap: `${PROMPT_HOTEL}\nExpedia TAAP : recopier le voyageur imprimé sur le client et les voyageurs. Ne pas classer cancelled à cause d’une politique d’annulation.`,
  identity: "C’est une pièce d’identité. document_status=identity. Aucun item de réservation.",
  unknown: `${PROMPT_FLIGHT}\n${PROMPT_HOTEL}\n${PROMPT_OTHER}\n${PROMPT_MAEVA}\n${PROMPT_TRANSAVIA}\n${PROMPT_VUELING}`,
};

type UserPart =
  | { type: "text"; text: string }
  | { type: "image"; image: Uint8Array; mediaType: string }
  | { type: "file"; data: Uint8Array; mediaType: string; filename?: string };

export type PreparedIngestFile = {
  name: string;
  type?: string | null;
  bytes?: Uint8Array;
  path?: string;
  /** Texte déjà extrait (ex. corps d'un e-mail) : traité comme un document texte. */
  text?: string | null;
};

function ingestModel() {
  const key = openaiApiKey();
  if (key) return createOpenAI({ apiKey: key })("gpt-4o");
  return "openai/gpt-4o";
}

function isRetryableLlmError(err: unknown) {
  if (APICallError.isInstance(err)) {
    const status = err.statusCode;
    if (status === 401 || status === 403 || status === 408 || status === 429) {
      return true;
    }
    if (status != null && status >= 500) return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return /timeout|ECONNRESET|429|temporar|rate limit/i.test(message);
}

async function generateExtract(content: UserPart[], useGateway: boolean) {
  return generateText({
    model: useGateway ? "openai/gpt-4o" : ingestModel(),
    output: Output.object({
      schema: bookingExtractLlmSchema,
      name: "booking",
      description: "Dossier de réservation extrait des documents",
    }),
    messages: [{ role: "user", content }],
    ...(useGateway
      ? {
          providerOptions: {
            gateway: {
              tags: ["feature:booking-ingest"],
              models: ["google/gemini-2.5-flash"],
            },
          },
        }
      : {}),
  });
}

async function imagePart(bytes: Uint8Array, mediaType: string): Promise<UserPart> {
  if (mediaType.includes("heic") || mediaType.includes("heif")) {
    const sharp = await trySharp();
    if (sharp) {
      try {
        const jpeg = await sharp(Buffer.from(bytes)).jpeg({ quality: 85 }).toBuffer();
        return { type: "image", image: new Uint8Array(jpeg), mediaType: "image/jpeg" };
      } catch {
        /* keep original */
      }
    }
  }
  return { type: "image", image: bytes, mediaType };
}

async function jpegFromRaw(
  data: Uint8Array,
  raw?: { width: number; height: number; channels: 1 | 3 | 4 }
): Promise<UserPart | null> {
  const sharp = await trySharp();
  if (!sharp) {
    return {
      type: "image",
      image: data,
      mediaType: raw ? "image/jpeg" : "image/png",
    };
  }
  try {
    const pipeline = raw
      ? sharp(data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } })
      : sharp(data);
    const jpeg = await pipeline
      .resize({ width: 1200, withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();
    return { type: "image", image: new Uint8Array(jpeg), mediaType: "image/jpeg" };
  } catch {
    return null;
  }
}

async function embeddedPdfImages(
  pdf: Awaited<ReturnType<typeof getDocumentProxy>>,
  pageCount: number
): Promise<UserPart[]> {
  const parts: UserPart[] = [];
  const max = Math.min(pageCount, MAX_RASTER_PAGES);
  for (let page = 1; page <= max; page++) {
    const images = await extractImages(pdf, page);
    for (const img of images.slice(0, 4)) {
      const part = await jpegFromRaw(new Uint8Array(img.data), {
        width: img.width,
        height: img.height,
        channels: img.channels,
      });
      if (part) parts.push(part);
    }
  }
  return parts;
}

async function rasterPdfPages(bytes: Uint8Array, pageCount: number): Promise<UserPart[]> {
  const pdf = await openPdf(bytes);
  const parts: UserPart[] = [];
  const max = Math.min(pageCount, MAX_RASTER_PAGES);
  for (let page = 1; page <= max; page++) {
    try {
      const png = await renderPageAsImage(pdf, page, {
        canvasImport: () => import("@napi-rs/canvas"),
        scale: 1.4,
      });
      const part = await jpegFromRaw(new Uint8Array(png as ArrayBuffer));
      if (part) parts.push(part);
    } catch {
      /* try embedded images for this page below */
    }
  }
  if (parts.length) return parts;
  return embeddedPdfImages(pdf, pageCount);
}

function familyPrompt(family: IngestFamily, name: string) {
  return `${PROMPT_COMMON}\n\n${FAMILY_PROMPT[family]}\n\nFichier source : « ${name} ». details.source_file_name = ce nom.`;
}

function finalizeExtract(extract: BookingExtract, texts: string[], name: string): BookingExtract {
  const absorbed: BookingExtract = {
    ...extract,
    items: (extract.items || []).map((item) => ({
      ...item,
      details: absorbModelReview({ ...(item.details || {}) }, name),
    })),
  };
  const next = sanitizeExtractedPrices(applyStructuredHints(absorbed, texts));
  return {
    ...next,
    items: completeFlightRoutes(tagSourceFileName(next.items || [], name)).map((item) => snapshotReview(item)),
  };
}

async function llmExtract(opts: {
  name: string;
  family: IngestFamily;
  content: UserPart[];
  texts: string[];
  pdfBytes?: Uint8Array;
  sparse: boolean;
}): Promise<BookingExtract> {
  const key = openaiApiKey();
  const run = async (parts: UserPart[], gateway: boolean) => {
    const result = await generateExtract(parts, gateway);
    if (!result.output) {
      throw new Error("Lecture incomplète. Réessayez avec des fichiers plus lisibles.");
    }
    const extracted = finalizeExtract(result.output as BookingExtract, opts.texts, opts.name);
    if (opts.family !== "little_emperors") return extracted;
    return { ...extracted, items: clearLittleEmperorsContacts(extracted.items) };
  };

  try {
    const extracted = await run(opts.content, !key);
    const geminiPdf =
      opts.sparse &&
      opts.pdfBytes &&
      opts.pdfBytes.byteLength <= MAX_NATIVE_PDF_BYTES &&
      !extracted.items.length;
    if (geminiPdf) {
      try {
        const gemini = await run(
          [
            { type: "text", text: familyPrompt(opts.family, opts.name) },
            {
              type: "file",
              data: opts.pdfBytes!,
              mediaType: "application/pdf",
              filename: opts.name,
            },
          ],
          true
        );
        if (gemini.items.length) return gemini;
      } catch {
        /* keep first extract */
      }
    }
    return extracted;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Lecture")) throw err;
    if (!key || !isRetryableLlmError(err)) {
      throw new Error("Lecture automatique impossible. Réessayez avec des fichiers plus lisibles.");
    }
    const fallbackParts: UserPart[] =
      opts.sparse && opts.pdfBytes && opts.pdfBytes.byteLength <= MAX_NATIVE_PDF_BYTES
        ? [
            { type: "text", text: familyPrompt(opts.family, opts.name) },
            {
              type: "file",
              data: opts.pdfBytes,
              mediaType: "application/pdf",
              filename: opts.name,
            },
          ]
        : opts.content;
    try {
      return await run(fallbackParts, true);
    } catch (fallbackErr) {
      if (fallbackErr instanceof Error && fallbackErr.message.startsWith("Lecture")) {
        throw fallbackErr;
      }
      throw new Error("Lecture automatique impossible. Réessayez avec des fichiers plus lisibles.");
    }
  }
}

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length || 1) }, () =>
    worker()
  );
  await Promise.all(workers);
  return out;
}

function compactForReconcile(extract: BookingExtract) {
  return {
    document_status: extract.document_status,
    title: extract.title,
    destination: extract.destination,
    start_date: extract.start_date,
    end_date: extract.end_date,
    notes_client: null,
    notes_internal: extract.notes_internal,
    travelers: extract.travelers,
    items: (extract.items || []).map((item) => ({
      kind: item.kind,
      title: item.title,
      confirmation_ref: item.confirmation_ref,
      start_at: item.start_at,
      end_at: item.end_at,
      supplier: item.supplier,
      details: {
        needs_review: item.details?.needs_review,
        review_reason: item.details?.review_reason,
        source_file_name: item.details?.source_file_name,
        from: item.details?.from,
        to: item.details?.to,
        city_from: item.details?.city_from,
        city_to: item.details?.city_to,
        hotel_name: item.details?.hotel_name,
        city: item.details?.city,
        flight_number: item.details?.flight_number,
        pickup: item.details?.pickup,
        dropoff: item.details?.dropoff,
      },
    })),
  };
}

function shouldReconcile(extract: BookingExtract) {
  if (!extract.items.length) return false;
  if (!extract.title) return true;
  if (extract.items.some((item) => item.details?.needs_review)) return true;
  if (
    !(extract.travelers || []).length &&
    extract.items.some((item) => item.kind === "flight")
  ) {
    return true;
  }
  return false;
}

async function reconcileExtract(extract: BookingExtract): Promise<BookingExtract> {
  if (!aiGatewayConfigured() || !shouldReconcile(extract)) return extract;
  const content: UserPart[] = [
    {
      type: "text",
      text: `${PROMPT_COMMON}

Voici les cartes déjà extraites (JSON compact). Complète UNIQUEMENT les champs vides (title, destination, voyageurs s’ils sont imprimés dans les libellés). Ne jamais inventer d’horaire, d’inclus, de prix, de PNR. Si un champ est douteux : details.needs_review=true, details.review_reason = une phrase courte qui nomme ce champ, et review_fields ne cite que ce champ (valeur lue, alternative seulement si le document se contredit). Sinon review_fields = [], review_page = null, review_excerpt = null. Ne fusionne pas un aller et un retour. Ne change pas source_file_name. notes_client reste null. Une réserve d’agence va dans notes_internal.`,
    },
    { type: "text", text: JSON.stringify(compactForReconcile(extract)) },
  ];
  try {
    const key = openaiApiKey();
    const result = await generateExtract(content, !key);
    if (!result.output) return extract;
    const read = result.output as BookingExtract;
    const next = sanitizeExtractedPrices({
      ...read,
      items: (read.items || []).map((item) => ({
        ...item,
        details: absorbModelReview({ ...(item.details || {}) }, item.details?.source_file_name),
      })),
    });
    const parked = parkAgencyNotes({
      notes_client: next.notes_client,
      notes_internal: joinAgencyNotes(extract.notes_internal, extract.notes_client, next.notes_internal),
    });
    return {
      ...extract,
      title: extract.title || next.title,
      destination: extract.destination || next.destination,
      notes_client: null,
      notes_internal: parked.notes_internal,
      travelers: (extract.travelers || []).length ? extract.travelers : next.travelers,
      items: extract.items.map((item, index) => {
        const incoming = next.items[index];
        if (!incoming) return item;
        return {
          ...item,
          title: item.title || incoming.title,
          details: {
            ...(item.details || {}),
            needs_review: item.details?.needs_review || incoming.details?.needs_review,
            review_reason: item.details?.review_reason || incoming.details?.review_reason,
            review_findings: item.details?.review_findings || incoming.details?.review_findings,
          },
        };
      }),
    };
  } catch {
    return extract;
  }
}

async function readPdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  try {
    const pdf = await openPdf(bytes);
    const extracted = await extractText(pdf, { mergePages: true });
    return {
      text: redactIngestText(extracted.text || ""),
      pages: extracted.totalPages || 1,
    };
  } catch {
    return { text: "", pages: 1 };
  }
}

/** Texte du corps ou du PDF. Une image ne compte pas : elle n’est pas une confirmation écrite. */
export async function preparedFileText(file: PreparedIngestFile) {
  if (typeof file.text === "string") return file.text;
  const name = file.name || "";
  const mediaType = file.type || "";
  const pdf = mediaType === "application/pdf" || name.toLowerCase().endsWith(".pdf");
  if (!pdf) return "";
  try {
    const bytes = await loadPreparedBytes(file);
    const extracted = await readPdfText(bytes);
    return extracted.text;
  } catch {
    return "";
  }
}

async function loadPreparedBytes(file: PreparedIngestFile) {
  if (file.bytes) return file.bytes;
  if (file.path) {
    const downloaded = await downloadCrmFile(file.path);
    return downloaded.bytes;
  }
  throw new Error("Fichier introuvable");
}

async function processPreparedFile(
  file: PreparedIngestFile,
  signal?: AbortSignal
): Promise<FileExtractResult> {
  if (signal?.aborted) throw new Error("Lecture annulée");
  const name = file.name;
  const hasInlineText = typeof file.text === "string";
  const mediaType = file.type || guessIngestMime(name);
  const isPdf =
    !hasInlineText &&
    (mediaType === "application/pdf" || name.toLowerCase().endsWith(".pdf"));
  const isImage = !hasInlineText && !isPdf;

  let bytes: Uint8Array = new Uint8Array();
  let text = "";
  let pages = 1;
  if (hasInlineText) {
    text = redactIngestText(file.text || "");
  } else {
    bytes = await loadPreparedBytes(file);
    if (isPdf) {
      const extracted = await readPdfText(bytes);
      text = extracted.text;
      pages = extracted.pages;
    }
  }

  const family = classifyIngestFamily(text, name);
  if (family === "identity") {
    return {
      name,
      family,
      identity: true,
      extract: { ...emptyBookingExtract(), document_status: "identity" },
    };
  }

  const parsed = parsedItemsFromText(text, name);
  const complete = parserItemsComplete(family, parsed.items, parsed.travelers);
  const fromParser = () =>
    sanitizeExtractedPrices(
      applyPrintedGuestNames(
        fillStayFromItems({
          ...emptyBookingExtract(),
          document_status:
            parsed.status ||
            (family === "quote" ? "quote" : detectCancellationDocument(text) ? "cancelled" : "confirmed"),
          title: parsed.title || "",
          destination: parsed.destination || "",
          notes_client: null,
          notes_internal: parsed.notes.join("\n") || null,
          travelers: parsed.travelers,
          items:
            family === "little_emperors"
              ? clearLittleEmperorsContacts(tagSourceFileName(parsed.items, name))
              : tagSourceFileName(parsed.items, name),
        })
      )
    );
  if (complete) {
    return { name, family, extract: fromParser() };
  }

  const dense = text.replace(/\s/g, "").length;
  const vision = shouldUseVision({
    denseChars: dense,
    itemCount: parsed.items.length,
    family,
    isImage,
    parserComplete: complete,
  });

  const hint = text ? structuredHintFromPdfText(text) : "";
  const content: UserPart[] = [{ type: "text", text: familyPrompt(family, name) }];
  if (text) {
    content.push({
      type: "text",
      text: `PDF « ${name} » (${pages} page${pages > 1 ? "s" : ""}) :\n${text.slice(0, LLM_TEXT_SLICE)}${
        hint ? `\n\nIndices structurés :\n${hint}` : ""
      }`,
    });
  }
  if (isImage) {
    content.push(await imagePart(bytes, mediaType.startsWith("image/") ? mediaType : "image/jpeg"));
    content.push({
      type: "text",
      text: `Image « ${name} » : billet, voucher ou capture. Ne pas extraire de numéro de carte. « Scan for check-in » n’est pas un hôtel.`,
    });
  } else if (vision) {
    try {
      const images = await rasterPdfPages(bytes, pages);
      content.push(...images);
    } catch {
      /* text only */
    }
  }

  if (!aiGatewayConfigured()) {
    if (parsed.items.length) {
      return {
        name,
        family,
        extract: fromParser(),
        warning: "Lecture IA indisponible : cartes du parseur uniquement, à relire.",
      };
    }
    return {
      name,
      family,
      extract: emptyBookingExtract(),
      error: "Lecture automatique indisponible ici — carte à saisir à la main.",
    };
  }

  try {
    const extract = await llmExtract({
      name,
      family,
      content,
      texts: text ? [text] : [],
      pdfBytes: isPdf ? bytes : undefined,
      sparse: vision && isPdf,
    });
    return {
      name,
      family,
      extract,
      warning: extract.items.length ? undefined : "Aucune carte extraite — à saisir ou réessayer.",
    };
  } catch (err) {
    if (parsed.items.length) {
      return {
        name,
        family,
        extract: fromParser(),
        warning: "Lecture IA incomplète : cartes du parseur uniquement, à relire.",
      };
    }
    return {
      name,
      family,
      extract: emptyBookingExtract(),
      error: err instanceof Error ? err.message : "Lecture impossible",
    };
  }
}

export async function extractBookingFromPrepared(
  files: PreparedIngestFile[],
  opts?: {
    onEvent?: (event: IngestStreamEvent) => void;
    signal?: AbortSignal;
  }
): Promise<{ extract: BookingExtract; warnings: IngestWarning[] }> {
  if (!files.length) throw new Error("Ajoutez au moins un PDF ou une photo.");
  const total = files.length;
  const results = await mapPool(files, LLM_CONCURRENCY, async (file, index) => {
    opts?.onEvent?.({
      event: "file",
      index,
      total,
      name: file.name,
      status: "reading",
    });
    opts?.onEvent?.({
      event: "progress",
      done: index,
      total,
      current: file.name,
    });
    try {
      const result = await processPreparedFile(file, opts?.signal);
      const status = result.error ? "error" : result.identity ? "identity" : "ok";
      opts?.onEvent?.({
        event: "file",
        index,
        total,
        name: file.name,
        status,
        family: result.family,
        itemCount: result.extract.items?.length || 0,
        message: result.error || result.warning,
      });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Lecture impossible";
      opts?.onEvent?.({
        event: "file",
        index,
        total,
        name: file.name,
        status: "error",
        message,
      });
      return {
        name: file.name,
        family: "unknown" as IngestFamily,
        extract: emptyBookingExtract(),
        error: message,
      };
    }
  });

  const merged = mergeFileExtracts(results);
  if (!merged.extract.items.length && results.every((row) => row.error)) {
    throw new Error("Lecture automatique impossible. Réessayez avec des fichiers plus lisibles.");
  }
  const reconciled = await reconcileExtract(merged.extract);
  const extract = { ...reconciled, items: completeFlightRoutes(reconciled.items) };
  opts?.onEvent?.({
    event: "progress",
    done: total,
    total,
    current: undefined,
  });
  return { extract, warnings: merged.warnings };
}

export async function extractBookingFromFiles(files: File[]): Promise<BookingExtract> {
  const prepared: PreparedIngestFile[] = [];
  for (const file of files) {
    prepared.push({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  }
  const { extract } = await extractBookingFromPrepared(prepared);
  return extract;
}

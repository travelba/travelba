import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { roundTripPairs } from "./flight-roundtrip";
import { redactIngestText } from "./ingest-redact";
import {
  bookingExtractSchema,
  bookingNotesFromImport,
  bookingStatusFromExtract,
  emptyBookingExtract,
  keepAgentPrices,
  normalizeHotelExtractItem,
  sanitizeExtractedPrices,
  sellingTotalFromExtract,
} from "./ingest-types";
import {
  applyStructuredHints,
  classifyIngestFamily,
  inferAirportIata,
  parseAmadeusFlights,
  parseAmadeusReceipt,
  parseDdMonYy,
  parseHotelConfirmationLetter,
  parseExpediaTaap,
  parseExpediaTaapCar,
  frenchLeBenefitLine,
  parseLittleEmperorsGuests,
  parseLittleEmperorsHotel,
  parseLittleEmperorsIncluded,
  reopenFalseSupplierCancellation,
  parseMaevaStay,
  parseNantipaConfirmation,
  parserItemsComplete,
  parseSixtCar,
  parseTransferConfirmation,
  parseUsMonthDayYear,
  parsedItemsFromText,
  parseDocumentMoney,
  parseTicketPassengers,
  shouldUseVision,
  structuredHintFromPdfText,
} from "./ingest-parse";
import { IMPORT_QUOTE_NOTE } from "./email-detach";
import { decideEmailIngestAction } from "./email-match";
import { findMatchingItem, mergeExtractItems } from "./item-match";
import { flightBaggageView } from "./flight-baggage";

const AMADEUS_HAHN = `
Reçu de Billet Electronique Reference du dossier XL8LPD CheckMyTrip App
IATA 20287864
Lundi 03 août 2026
Hahn Air Technologies X1 218 (Opéré Par Air Panama, X1)
03 August 09:45 AÉROPORT MARCOS A. GELABERT PANAMA
(VILLE)
Départ
03 August 10:45 ISLA COLON INTL BOCAS DEL TOROArrivée
Scan for check-in. Not to be used
as boarding pass.
Economique (Y)Classe
Bagages autorisés 2PC pour PAX
Référence du dossier compagnie X1/N0OP1Q
Reçu de paiement
Mode de paiement : CCVI XXXXXXXXXXXX8445
Compagnie émettrice : HAHN AIR
`;

const AMADEUS_COPA = `
Reçu de Billet Electronique Reference du dossier XLDW2Z CheckMyTrip App
IATA 20255270
Mercredi 12 août 2026
Copa Airlines CM 18 (Opéré Par Copa Airlines, CM)
12 August 09:50 ENRIQUE MALEK INTL DAVIDDépart
12 August 11:03 AÉROPORT DE TOCUMEN PANAMA (VILLE)Arrivée
Economique (W)Classe
Bagages autorisés 1PC pour PAX
Référence du dossier compagnie CM/ACHLQR
Compagnie émettrice : COPA AIRLINES
`;

const LE_HOTEL = `
Costa Rica Marriott Hotel Hacienda
Belen
Heredia
Reservation Details
Check in
10 August 2026
Check out
11 August 2026
Booking Reference
97620170;97620172
Address
700 Meters West From Bridgestone/Firestone, Heredia Province, Heredia, 40703
Guest Room Pool Access 2 Double
Adults
3
Booking name
Guest A
Daily breakfast for two guests
Guest Room Pool Access 2 Double
Adults
3
Booking name
Guest B
Total
$858.80
Cancellation policy
Free cancellation before 23:59 on 8 August 2026
`;

const NANTIPA = `
Santa Teresa - Cobano, Puntarenas
NANTIPA
18093Reservation Number:
RESERVATIONS DETAILS____________________ 08/02/2026 08/07/2026
VILLA BF 5PAX 1 5 2BRI 5 $ 1,530.00 $ 7,650.00
GENERAL HOTEL POLICIES
Check In: 15:00 hours (16:00 in Villas) / Check Out: 12:00 hours
`;

const TRANSFER = `
TRANSFER CONFIRMATION
Service:Départ(DROPOFF)
Type de véhicule: Van
Itinéraire : Waldorf Astoria Panama → Aéroport International de Tocumen (PTY)
Date : 18 août 2026
Heure de prise en charge : 18h45
Le tarif total du service de transport est de 85,00 USD.
`;

describe("redactIngestText", () => {
  it("masque une ligne CCVI", () => {
    const out = redactIngestText("Mode de paiement : CCVI XXXXXXXXXXXX8445");
    assert.equal(out.includes("8445"), false);
    assert.equal(out.includes("CCVI"), false);
  });

  it("masque un PAN dans les notes sans casser l’extract", () => {
    const cleaned = sanitizeExtractedPrices({
      document_status: "quote",
      title: "Rio",
      destination: "Rio",
      start_date: null,
      end_date: null,
      currency: "USD",
      total_amount: 1,
      notes_client: "Mode de paiement : CCVI XXXXXXXXXXXX8445\nDevis à confirmer.",
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [],
      travelers: [],
    });
    assert.equal(cleaned.total_amount, 0);
    assert.equal(cleaned.document_status, "quote");
    assert.equal(cleaned.notes_client, null);
    assert.equal((cleaned.notes_internal || "").includes("8445"), false);
    assert.match(cleaned.notes_internal || "", /Devis/);
  });

  it("masque une ligne Numéro de la carte maeva", () => {
    const out = redactIngestText("Numéro de la carte \t**** #### #### ##**");
    assert.match(out, /masqué|\[carte\]/);
    assert.equal(out.includes("####"), false);
  });
});

describe("keepAgentPrices", () => {
  it("conserve le prix unitaire saisi sur le billet", () => {
    const kept = keepAgentPrices({
      document_status: "confirmed",
      title: "Marrakech",
      destination: "Marrakech",
      start_date: "2026-08-12",
      end_date: "2026-08-15",
      currency: "EUR",
      total_amount: 1485.5,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [
        {
          kind: "flight",
          title: "Paris → Marrakech",
          supplier: null,
          confirmation_ref: "ABC123",
          start_at: "2026-08-12T09:40:00",
          end_at: null,
          amount: 742.75,
          details: {},
        },
      ],
      travelers: [],
    });
    assert.equal(kept.total_amount, 1485.5);
    assert.equal(kept.items[0].amount, 742.75);
  });

  it("enregistre le prix document lu sans le mélanger au prix vendu ni changer la devise", () => {
    const kept = keepAgentPrices({
      document_status: "confirmed",
      title: "Tel Aviv",
      destination: "Tel Aviv",
      start_date: "2026-12-14",
      end_date: "2026-12-20",
      currency: "EUR",
      total_amount: null,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [
        {
          kind: "hotel",
          title: "Dan",
          supplier: null,
          confirmation_ref: "ABC",
          start_at: "2026-12-14",
          end_at: "2026-12-20",
          amount: null,
          details: { document_amount: 858.8, document_currency: "USD" },
        },
        {
          kind: "visa",
          title: "ETA",
          supplier: null,
          confirmation_ref: null,
          start_at: null,
          end_at: null,
          amount: null,
          details: {},
        },
      ],
      travelers: [],
    });
    assert.equal(kept.items[0].amount, null);
    assert.equal(kept.items[0].details?.document_amount, 858.8);
    assert.equal(kept.items[0].details?.document_currency, "USD");
    assert.equal(kept.currency, "EUR");
    assert.equal(kept.items[1].details?.document_amount, undefined);
  });

  it("ne recopie pas le total du billet sur chaque segment du même dossier", () => {
    const kept = keepAgentPrices({
      document_status: "confirmed",
      title: "Seychelles",
      destination: "Seychelles",
      start_date: "2027-08-25",
      end_date: "2027-08-25",
      currency: "EUR",
      total_amount: null,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [
        {
          kind: "flight",
          title: "EK 706",
          supplier: "Emirates",
          confirmation_ref: "X97UJQ",
          start_at: "2027-08-25T08:25:00",
          end_at: "2027-08-25T12:55:00",
          amount: null,
          details: { document_amount: 5235, document_currency: "EUR" },
        },
        {
          kind: "flight",
          title: "EK 75",
          supplier: "Emirates",
          confirmation_ref: "X97UJQ",
          start_at: "2027-08-25T14:40:00",
          end_at: "2027-08-25T20:00:00",
          amount: null,
          details: { document_amount: 5235, document_currency: "EUR" },
        },
      ],
      travelers: [],
    });
    assert.equal(kept.items[0].details?.document_amount, 5235);
    assert.equal(kept.items[1].details?.document_amount, undefined);
  });
});

describe("inferAirportIata", () => {
  it("mappe Gelabert, Isla Colón, David, Tocumen", () => {
    assert.equal(inferAirportIata("AÉROPORT MARCOS A. GELABERT PANAMA")?.iata, "PAC");
    assert.equal(inferAirportIata("ISLA COLON INTL BOCAS DEL TORO")?.iata, "BOC");
    assert.equal(inferAirportIata("ENRIQUE MALEK INTL DAVID")?.iata, "DAV");
    assert.equal(inferAirportIata("AÉROPORT DE TOCUMEN PANAMA (VILLE)")?.iata, "PTY");
    assert.equal(inferAirportIata("CHARLES-DE-GAULLE PARIS")?.iata, "CDG");
    assert.equal(inferAirportIata("AÉROPORT DE GENÈVE GENÈVE")?.iata, "GVA");
    assert.equal(inferAirportIata("HEATHROW LONDRES")?.iata, "LHR");
    assert.equal(inferAirportIata("MARSEILLE PROVENCE MARSEILLE")?.iata, "MRS");
    assert.equal(inferAirportIata("Seychelles")?.iata, "SEZ");
    assert.equal(inferAirportIata("Mahé")?.iata, "SEZ");
    assert.equal(inferAirportIata("Dubai")?.iata, "DXB");
    assert.equal(inferAirportIata("Dubaï")?.iata, "DXB");
    assert.equal(inferAirportIata("Al Maktoum International")?.iata, "DWC");
    assert.equal(inferAirportIata("Dubai World Central")?.iata, "DWC");
    assert.equal(inferAirportIata("Paris"), null);
    assert.equal(inferAirportIata("Aéroport international Hurghada")?.iata, "HRG");
    assert.equal(inferAirportIata("Aéroport international Hurghada")?.city, "Hurghada");
    assert.equal(inferAirportIata("Le Caire")?.iata, "CAI");
    assert.equal(inferAirportIata("Cairo")?.iata, "CAI");
  });
});

describe("billet compagnie, distance et passagers", () => {
  const EASYJET = `
Reçu de Billet Electronique
Référence du dossier WFPMHG
Référence du dossier compagnie U2/KDQ68JS
Passager / Numéro De Billet
TEST/PAX MR 000-0000001234
Compagnie émettrice : EASYJET
Lundi 03 novembre 2026
EASYJET U2 4692 (Opéré Par easyJet, )
03 November 09:10 Aéroport international Hurghada
Départ
03 November 11:40 Le Caire
Arrivée
Distance 3 610,00 km
Émissions CO2 120 kg
`;

  it("garde KDQ68JS entier et ignore la distance", () => {
    const flights = parseAmadeusFlights(EASYJET);
    assert.equal(flights.length, 1);
    assert.equal(flights[0]?.pnr, "KDQ68JS");
    assert.equal(flights[0]?.confirmation_ref, "WFPMHG");
    assert.equal(flights[0]?.flight_number, "U2 4692");
    assert.equal(flights[0]?.from, "HRG");
    assert.equal(flights[0]?.to, "CAI");
    assert.equal(parseDocumentMoney(EASYJET), null);
    const items = parsedItemsFromText(EASYJET).items;
    assert.equal(items.length, 1);
    assert.equal(items[0]?.details?.document_amount ?? null, null);
    assert.equal(JSON.stringify(items).includes("3610"), false);
    assert.equal(JSON.stringify(items).includes("3 610"), false);
  });

  it("lit le tableau passager, le numéro à 13 chiffres et ignore la carte fidélité", () => {
    const people = parseTicketPassengers(EASYJET);
    assert.equal(people.length, 1);
    assert.equal(people[0]?.first_name, "Pax");
    assert.equal(people[0]?.last_name, "Test");
    assert.equal(people[0]?.ticket_number, "0000000001234");
    assert.equal(people[0]?.ticket_last4, "1234");
    assert.equal(JSON.stringify(people).includes("5019257094"), false);
  });

  it("lit NOM/PRENOM MR, MRS, MSTR et le titre collé", () => {
    const slash = parseTicketPassengers("Passager MARTIN/LEA MRS 057-2123456789");
    assert.equal(slash[0]?.first_name, "Lea");
    assert.equal(slash[0]?.last_name, "Martin");
    assert.equal(slash[0]?.ticket_number, "0572123456789");
    const child = parseTicketPassengers("MARTIN/NOA MSTR");
    assert.deepEqual(
      child.map((row) => `${row.first_name} ${row.last_name}`),
      ["Noa Martin"]
    );
    const glued = parseTicketPassengers("MARTIN/LEAMRS");
    assert.equal(glued[0]?.first_name, "Lea");
    assert.equal(glued[0]?.last_name, "Martin");
    const compound = parseTicketPassengers("COHEN ZARDI/BENJAMIN MR 057-2368656588");
    assert.equal(compound[0]?.first_name, "Benjamin");
    assert.equal(compound[0]?.last_name, "Cohen Zardi");
    const eve = parseTicketPassengers("COHEN ZARDI/EVE BOUKOBZA");
    assert.equal(eve[0]?.first_name, "Eve Boukobza");
    assert.equal(eve[0]?.last_name, "Cohen Zardi");
    const hyphen = parseTicketPassengers("COHEN-ZARDI/LOUIS MR");
    assert.equal(hyphen[0]?.first_name, "Louis");
    assert.equal(hyphen[0]?.last_name, "Cohen-Zardi");
    assert.equal(parseTicketPassengers("Référence du dossier compagnie AF/ABC123").length, 0);
    assert.equal(parseTicketPassengers("Référence du dossier compagnie AF/ZLFJIN, LY/ZLFJIN").length, 0);
    assert.equal(parseTicketPassengers("Référence du dossier compagnie AF/XETHOS").length, 0);
    assert.equal(parseTicketPassengers("Référence du dossier compagnie AF/XFTSWW").length, 0);
    assert.equal(parseTicketPassengers("Référence du dossier compagnie AF/ZFSBMS").length, 0);
  });
});

const ZOE_RECEIPT = `
Reçu de Billet Electronique
Référence du dossier ZLFJIN
Passager / Numéro De Billet
BENILLOUCHE/ZOE MS 114-3812456790
Compagnie émettrice : EL AL
Mardi 24 novembre 2026
El Al LY 9843 (Opéré Par El Al, LY)
24 November 18:00 Ben Gurion TEL AVIV Terminal : 3Départ
24 November 22:00 Charles-de-Gaulle PARIS Terminal : 2EArrivée
Siège 12A - Confirmé pour Ms Zoe Benillouche
Référence du dossier compagnie AF/ZLFJIN, LY/ZLFJIN
Numéro de billet : 114-3812456790 Ms Zoe Benillouche
`;

describe("reçu compagnie, une passagère et des références AF/PNR", () => {
  it("garde Zoe Benillouche et ignore AF/ZLFJIN et LY/ZLFJIN", () => {
    const people = parseTicketPassengers(ZOE_RECEIPT);
    assert.deepEqual(
      people.map((row) => `${row.first_name} ${row.last_name}`),
      ["Zoe Benillouche"]
    );
    assert.equal(people[0]?.ticket_number, "1143812456790");
    const parsed = parsedItemsFromText(ZOE_RECEIPT);
    assert.equal(parsed.travelers.length, 1);
    assert.equal(parsed.travelers[0]?.first_name, "Zoe");
    assert.equal(parsed.travelers[0]?.last_name, "Benillouche");
    const flight = parsed.items.find((item) => item.kind === "flight");
    const details = flight?.details as { passengers?: { first_name: string; last_name: string }[]; ticket_count?: number };
    assert.equal(details?.ticket_count, undefined);
    assert.deepEqual(
      (details?.passengers || []).map((row) => `${row.first_name} ${row.last_name}`),
      ["Zoe Benillouche"]
    );
    assert.equal(JSON.stringify(parsed).includes("Zlfjin"), false);
  });
});

const RECEIPT = `
Reçu de Billet Electronique
Référence du dossier ABC123
Dimanche 04 avril 2027
-Passager Numéro De Billet Compagnie émettrice
-Mr Lea Martin 057-2123456789 Air France
Compagnie émettrice : AIR FRANCE
Air France AF 1001 (Opéré Par Air France, )
04 April 08:20 Aéroport Charles-de-Gaulle PARIS Terminal : 6Départ
04 April 10:00 Côte d'Azur NICE Terminal : 2Arrivée
Siège 12A(Non smoking,AISLE) - Confirmé pour Mr Lea Martin
Dimanche 11 avril 2027
Air France AF 1002 (Opéré Par Air France, )
11 April 09:40 Côte d'Azur NICE Terminal : 2Départ
11 April 11:15 Aéroport Charles-de-Gaulle PARIS Terminal : 6Arrivée
Siège 14C(Non smoking,WINDOW) - Confirmé pour Mr Lea Martin
Référence du dossier compagnie AF/ABC123
Numéro de billet : 057-2123456789 Mr Lea Martin date d'émission:
Nº de carte fidélité AF5019257094 pour Mr Lea Martin
`;

describe("reçu Amadeus fictif", () => {
  it("nomme le passager, le billet à 13 chiffres et la place de chaque segment", () => {
    const parsed = parsedItemsFromText(RECEIPT);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.travelers[0]?.first_name, "Lea");
    assert.equal(parsed.travelers[0]?.last_name, "Martin");
    const out = parsed.items[0];
    const back = parsed.items[1];
    assert.equal(out?.details?.flight_number, "AF 1001");
    assert.equal(out?.details?.from, "CDG");
    assert.equal(out?.details?.to, "NCE");
    assert.equal(out?.confirmation_ref, "ABC123");
    const people = out?.details?.passengers as { first_name: string; last_name: string; ticket_number?: string; seat?: string }[];
    assert.equal(people?.[0]?.ticket_number, "0572123456789");
    assert.equal(people?.[0]?.seat, "12A");
    assert.equal((back?.details?.passengers as { seat?: string }[])?.[0]?.seat, "14C");
    assert.equal(JSON.stringify(parsed).includes("5019257094"), false);
    assert.equal(JSON.stringify(parsed).includes("\"Mr\""), false);
  });
});

describe("parseAmadeusReceipt", () => {
  it("lit Hahn Air / Air Panama sans IATA imprimé", () => {
    const parsed = parseAmadeusReceipt(AMADEUS_HAHN);
    assert.ok(parsed);
    assert.equal(parsed.confirmation_ref, "XL8LPD");
    assert.equal(parsed.pnr, "N0OP1Q");
    assert.equal(parsed.airline, "Air Panama");
    assert.equal(parsed.supplier, "HAHN AIR");
    assert.equal(parsed.flight_number, "X1 218");
    assert.equal(parsed.from, "PAC");
    assert.equal(parsed.to, "BOC");
    assert.equal(parsed.start_at, "2026-08-03T09:45:00");
    assert.equal(parsed.end_at, "2026-08-03T10:45:00");
    assert.equal(parsed.baggage, "2PC");
    assert.equal(parsed.cabin, "Economique (Y)");
    assert.notEqual(parsed.confirmation_ref, "20287864");
  });

  it("lit Copa David → Tocumen", () => {
    const parsed = parseAmadeusReceipt(AMADEUS_COPA);
    assert.ok(parsed);
    assert.equal(parsed.confirmation_ref, "XLDW2Z");
    assert.equal(parsed.airline, "Copa Airlines");
    assert.equal(parsed.flight_number, "CM 18");
    assert.equal(parsed.from, "DAV");
    assert.equal(parsed.to, "PTY");
    assert.equal(parsed.start_at, "2026-08-12T09:50:00");
  });
});

describe("annulation fournisseur", () => {
  it("marque cancelled sans traiter une politique d’annulation comme un événement", () => {
    const cancelled = parsedItemsFromText(
      "Cancellation confirmation\nYour reservation has been cancelled.\nBooking Reference: 38181SH005103\nGuest Test"
    );
    assert.equal(cancelled.status, "cancelled");
    const policy = parsedItemsFromText(LE_HOTEL);
    assert.notEqual(policy.status, "cancelled");
    const taapPolicy = parsedItemsFromText(`Confirmation de voyage TAAP
Politique d'annulation
Annulation gratuite jusqu'au 10 novembre 2026
N° de voyage : 10000000000001
`);
    assert.notEqual(taapPolicy.status, "cancelled");
  });
});

const TAAP_MAIL = `
Confirmation de voyage TAAP
N° de voyage : 10000000000001
Voyageur : Camille Martin
Hôtel : Maison Exemple
Adresse : 10 rue de l'Exemple
Ville : Lyon
Arrivée : 17 novembre 2026
Départ : 20 novembre 2026
Chambre : Superior, 1 lit king
1 adulte
Prix total : 412,50 €
Inclus
Petit-déjeuner inclus
Politique d'annulation
Annulation gratuite jusqu'au 10 novembre 2026.
`;

describe("Expedia TAAP", () => {
  it("recopie le voyageur imprimé et les champs présents, sans inventer l’annulation", () => {
    const parsed = parseExpediaTaap(TAAP_MAIL);
    assert.ok(parsed);
    assert.equal(parsed.travelers[0]?.first_name, "Camille");
    assert.equal(parsed.travelers[0]?.last_name, "Martin");
    assert.equal(parsed.hotel.hotel_name, "Maison Exemple");
    assert.equal(parsed.hotel.city, "Lyon");
    assert.equal(parsed.hotel.confirmation_ref, "10000000000001");
    assert.equal(parsed.hotel.start_at, "2026-11-17");
    assert.equal(parsed.hotel.end_at, "2026-11-20");
    assert.equal(parsed.hotel.rooms[0]?.room, "Superior, 1 lit king");
    assert.match(parsed.hotel.rooms[0]?.guests || "", /1 adulte/i);
    assert.equal(parsed.amount, 412.5);
    assert.equal(parsed.currency, "EUR");
    assert.match(parsed.printed_cancellation || "", /Annulation gratuite/);
    assert.equal(parsed.hotel.included.includes("Petit-déjeuner inclus"), true);

    const hinted = applyStructuredHints(
      {
        document_status: "cancelled",
        title: "",
        destination: "",
        start_date: null,
        end_date: null,
        currency: "EUR",
        total_amount: null,
        notes_client: "Annulation fournisseur — à rattacher au dossier existant, sans créer de voyage.",
        customer_email: null,
        customer_first_name: null,
        customer_last_name: null,
        items: [],
        travelers: [],
      },
      [TAAP_MAIL]
    );
    assert.equal(hinted.document_status, "confirmed");
    assert.equal(hinted.customer_first_name, "Camille");
    assert.equal(hinted.customer_last_name, "Martin");
    assert.equal(hinted.travelers[0]?.last_name, "Martin");
    assert.equal(hinted.start_date, "2026-11-17");
    assert.equal(hinted.end_date, "2026-11-20");
    const hotel = hinted.items.find((item) => item.kind === "hotel");
    assert.equal(hotel?.title, "Maison Exemple");
    assert.equal(hotel?.confirmation_ref, "10000000000001");
    assert.equal(hotel?.supplier, "Expedia TAAP");
    assert.equal(hotel?.details?.document_amount, 412.5);
    assert.equal(hotel?.details?.document_currency, "EUR");
    assert.equal(hotel?.details?.rooms?.[0]?.room, "Superior, 1 lit king");
    assert.match(String(hotel?.details?.notes || ""), /Annulation gratuite/);
    assert.equal(hotel?.amount, null);

    const decision = decideEmailIngestAction({
      extract: hinted,
      suggestedCustomerId: null,
      suggestedBookingId: null,
      candidates: [],
    });
    assert.equal(decision.kind, "create_customer");
    if (decision.kind === "create_customer") {
      assert.equal(decision.firstName, "Camille");
      assert.equal(decision.lastName, "Martin");
    }
  });

  it("lit une location de voiture et n’en fait pas un hôtel", () => {
    const mail = `
Confirmation de voyage TAAP
De : noreply@expediataap.fr

Location de voiture
Peugeot 3008 ou similaire
Conducteur : Camille Martin

N° de confirmation : 81899756

Prise en charge et restitution
Nice (NCE)
04/04/2027 10:30
Nice (NCE)
11/04/2027 09:00

Loueur : Europcar
Téléphone : +33 4 00 00 00 00

Prix total : 337,23 €

Conditions d'annulation
Annulation gratuite jusqu'au 1 avril 2027.
`;
    assert.equal(classifyIngestFamily(mail, "taap.txt"), "expedia_taap_car");
    const car = parseExpediaTaapCar(mail);
    assert.ok(car);
    assert.equal(car.vehicle, "Peugeot 3008 ou similaire");
    assert.equal(car.driver, "Camille Martin");
    assert.equal(car.travelers[0]?.first_name, "Camille");
    assert.equal(car.travelers[0]?.last_name, "Martin");
    assert.equal(car.confirmation_ref, "81899756");
    assert.equal(car.pickup, "Nice (NCE)");
    assert.equal(car.dropoff, "Nice (NCE)");
    assert.equal(car.start_at, "2027-04-04T10:30:00");
    assert.equal(car.end_at, "2027-04-11T09:00:00");
    assert.equal(car.supplier, "Europcar");
    assert.equal(car.phone, "+33 4 00 00 00 00");
    assert.equal(car.amount, 337.23);
    assert.equal(car.currency, "EUR");
    assert.match(car.cancellation || "", /Annulation gratuite/);

    const parsed = parsedItemsFromText(mail);
    assert.equal(parsed.items.some((item) => item.kind === "hotel"), false);
    const item = parsed.items.find((item) => item.kind === "car");
    assert.equal(item?.title, "Peugeot 3008 ou similaire");
    assert.equal(item?.amount, null);
    assert.equal(item?.details?.document_amount, 337.23);
    assert.equal(item?.details?.phone, "+33 4 00 00 00 00");
    assert.match(String(item?.details?.notes || ""), /Annulation gratuite/);
    assert.notEqual(parsed.status, "cancelled");
    assert.equal(classifyIngestFamily(TAAP_MAIL, "hotel.txt"), "expedia_taap");
  });

  it("laisse vide ce qui n’est pas imprimé", () => {
    const sparse = `
Expedia TAAP
Confirmation de voyage
N° de voyage : 10000000000002
Voyageur : Lea Bernard
Hôtel : Hotel Vide
Ville : Nice
Arrivée : 2 mars 2026
Départ : 4 mars 2026
`;
    const parsed = parsedItemsFromText(sparse);
    const hotel = parsed.items.find((item) => item.kind === "hotel");
    assert.equal(parsed.travelers[0]?.first_name, "Lea");
    assert.equal(hotel?.details?.rooms?.length || 0, 0);
    assert.equal(hotel?.details?.included?.length || 0, 0);
    assert.equal(hotel?.details?.notes ?? null, null);
    assert.equal(hotel?.details?.document_amount ?? null, null);
    assert.notEqual(parsed.status, "cancelled");
  });

  it("rouvre une confirmation classée annulée à tort", () => {
    const reopened = reopenFalseSupplierCancellation(
      {
        document_status: "cancelled",
        title: "Lyon",
        destination: "Lyon",
        start_date: "2026-11-17",
        end_date: "2026-11-20",
        currency: "EUR",
        total_amount: null,
        notes_client: "Annulation fournisseur — à rattacher au dossier existant, sans créer de voyage.",
        customer_email: null,
        customer_first_name: null,
        customer_last_name: null,
        items: [],
        travelers: [{ first_name: "Camille", last_name: "Martin" }],
      },
      "Confirmation de voyage TAAP - 17 nov."
    );
    assert.equal(reopened.document_status, "confirmed");
    assert.equal(reopened.customer_first_name, "Camille");
    assert.equal(reopened.customer_last_name, "Martin");
    assert.equal(reopened.notes_client, null);
  });

  it("laisse la réserve de devis en note interne", () => {
    const text = "Devis\nnone are on hold\nHôtel Exemple";
    const parsed = parsedItemsFromText(text);
    assert.equal(parsed.status, "quote");
    assert.equal(parsed.notes.includes("Devis — tarifs non bloqués, à confirmer."), true);
    const hinted = applyStructuredHints(
      { ...emptyBookingExtract(), notes_client: "Plusieurs options tarifaires." },
      [text]
    );
    assert.equal(hinted.notes_client, null);
    assert.match(hinted.notes_internal || "", /Plusieurs options tarifaires/);
    assert.match(hinted.notes_internal || "", /Devis — tarifs non bloqués, à confirmer/);
    const saved = bookingNotesFromImport(hinted, IMPORT_QUOTE_NOTE);
    assert.equal(saved.notes_client, null);
    assert.match(saved.notes_internal || "", /Plusieurs options tarifaires/);
  });
});

describe("parseDocumentMoney", () => {
  it("lit le total hôtel Little Emperors sans le coller au prix vendu", () => {
    assert.deepEqual(parseDocumentMoney(LE_HOTEL), { amount: 858.8, currency: "USD" });
    const items = parsedItemsFromText(LE_HOTEL).items;
    assert.equal(items[0]?.amount, null);
    assert.equal(items[0]?.details?.document_amount, 858.8);
    assert.equal(items[0]?.details?.document_currency, "USD");
    const cleaned = sanitizeExtractedPrices({
      document_status: "confirmed",
      title: "Costa Rica",
      destination: "Costa Rica",
      start_date: "2026-08-10",
      end_date: "2026-08-11",
      currency: "USD",
      total_amount: 858.8,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items,
      travelers: [],
    });
    assert.equal(cleaned.total_amount, 0);
    assert.equal(cleaned.items[0].amount, null);
    assert.equal(cleaned.items[0].details?.document_amount, 858.8);
  });

  it("lit le tarif transfert USD", () => {
    assert.deepEqual(parseDocumentMoney(TRANSFER), { amount: 85, currency: "USD" });
    const items = parsedItemsFromText(TRANSFER).items;
    assert.equal(items[0]?.details?.document_amount, 85);
  });

  it("ne coupe pas un total 5,920.33 en 920.33", () => {
    assert.deepEqual(parseDocumentMoney("Amount due\n£5,920.33\n"), {
      amount: 5920.33,
      currency: "GBP",
    });
    assert.deepEqual(parseDocumentMoney("Total 5.920,33 EUR"), {
      amount: 5920.33,
      currency: "EUR",
    });
    assert.deepEqual(parseDocumentMoney("Prix 920,33 EUR"), {
      amount: 920.33,
      currency: "EUR",
    });
  });
});

describe("parseLittleEmperorsHotel", () => {
  it("garde un hôtel et deux chambres, sans le net", () => {
    const parsed = parseLittleEmperorsHotel(LE_HOTEL);
    assert.ok(parsed);
    assert.match(parsed.hotel_name || "", /Marriott Hotel Hacienda Belen/i);
    assert.equal(parsed.confirmation_ref, "97620170;97620172");
    assert.equal(parsed.start_at, "2026-08-10");
    assert.equal(parsed.end_at, "2026-08-11");
    assert.equal(parsed.rooms.length, 2);
    assert.deepEqual(
      parseLittleEmperorsGuests(LE_HOTEL).map((row) => `${row.first_name} ${row.last_name}`),
      ["Guest A", "Guest B"]
    );
    const withGuests = parsedItemsFromText(LE_HOTEL);
    assert.equal(withGuests.travelers[0]?.first_name, "Guest");
    assert.equal(withGuests.travelers[0]?.last_name, "A");
    assert.equal(parsed.included.includes("Petit-déjeuner quotidien pour deux personnes"), true);
    assert.equal(JSON.stringify(parsed).includes("858"), false);
    assert.equal(parsed.phone, null);
    assert.equal(parsed.email, null);
  });

  it("Little Emperors garde le site et ignore téléphone et e-mail", () => {
    const parsed = parseLittleEmperorsHotel(`${LE_HOTEL}
Website
https://www.maison-test.example/hotel
Phone: +506 2222 1111
Email: stay@maison-test.example
`);
    assert.equal(parsed?.website, "https://www.maison-test.example/hotel");
    assert.equal(parsed?.phone, null);
    assert.equal(parsed?.email, null);
    const item = parsedItemsFromText(`${LE_HOTEL}
Website
https://www.maison-test.example/hotel
Phone: +506 2222 1111
Email: stay@maison-test.example
`).items.find((row) => row.kind === "hotel");
    assert.equal(item?.details?.phone ?? null, null);
    assert.equal(item?.details?.email ?? null, null);
    assert.equal(item?.details?.website, "https://www.maison-test.example/hotel");
    assert.equal(item?.details?.source_family, "little_emperors");
  });

  it("reprend tout le bloc Little Emperors Benefits, pas seulement le petit-déjeuner", () => {
    const text = `
Example Hotel
London
Reservation Details
Check in
29 October 2026
Check out
03 November 2026
Booking Reference
10000001
Address
1 Test Street, London
Classic Premier
Adults
2
Booking name
Guest Test
Fourth Night Free
Little Emperors Benefits
Priority upgrade at check-in*
Daily breakfast for two guests
$100 hotel credit per stay
Early check-In, subject to availability
Guaranteed 2pm Late check-out
*subject to availability and black out dates (excluding speciality suites)
IATA 96020293
Payment Details
Total
£2,325.00
Cancellation policy
Free cancellation before 23:59 on 28 October 2026
`;
    const included = parseLittleEmperorsIncluded(text);
    assert.deepEqual(included, [
      "Quatrième nuit offerte",
      "Surclassement prioritaire à l'enregistrement — sous réserve de disponibilité et hors dates d'exclusion (hors suites spéciales)",
      "Petit-déjeuner quotidien pour deux personnes",
      "Crédit hôtel de 100 $ par séjour",
      "Enregistrement anticipé, sous réserve de disponibilité",
      "Départ tardif garanti à 14h00",
    ]);
    const parsed = parseLittleEmperorsHotel(text);
    assert.deepEqual(parsed?.included, included);
    assert.equal(JSON.stringify(parsed).includes("2325"), false);
    assert.equal(included.some((row) => /annulation/i.test(row)), false);
  });

  it("lit les bénéfices LE même avec des tirets", () => {
    const included = parseLittleEmperorsIncluded(`
Reservation Details
Booking Reference
10000002
LE Benefits
- Priority upgrade at check-in
- Daily breakfast for two guests
- £50 hotel credit per stay
Deposit
No deposit required
`);
    assert.deepEqual(included, [
      "Surclassement prioritaire à l'enregistrement",
      "Petit-déjeuner quotidien pour deux personnes",
      "Crédit hôtel de 50 £ par séjour",
    ]);
    assert.equal(
      frenchLeBenefitLine("Upgrade at time of check in (subject to availability)"),
      "Surclassement à l'enregistrement, sous réserve de disponibilité"
    );
    assert.equal(
      frenchLeBenefitLine("$70 daily (for 2 people) breakfast credit"),
      "Crédit petit-déjeuner de 70 $ par jour pour 2 personnes"
    );
  });

  it("continue le bloc après la ligne IATA et ignore une phrase qui n’est pas un bénéfice", () => {
    const included = parseLittleEmperorsIncluded(`
Reservation Details
Booking Reference
10000003
Booking name
Guest Test
Best Available Rate
Little Emperors Benefits
Priority upgrade at check-in*
Early check in/late check out*
*subject to availability and black out dates (excluding speciality suites)
IATA 96020293
Daily (for 2 people) breakfast credit
Hotel credit per stay
Hotel credit per stay
Payment Details Terms and Conditions
Early check-in cannot be guaranteed.
`);
    assert.deepEqual(included, [
      "Surclassement prioritaire à l'enregistrement — sous réserve de disponibilité et hors dates d'exclusion (hors suites spéciales)",
      "Enregistrement anticipé et départ tardif — sous réserve de disponibilité et hors dates d'exclusion (hors suites spéciales)",
      "Crédit petit-déjeuner quotidien pour 2 personnes",
      "Crédit hôtel par séjour",
    ]);
    assert.equal(
      parseLittleEmperorsIncluded("Early check-in cannot be guaranteed.\nTaxes included.").length,
      0
    );
  });

  it("lit un mail LE Benefits, y compris l’astérisque coupé et les puces *", () => {
    const mail = parseLittleEmperorsIncluded(`
LE Benefits
- Priority upgrade at check-in*
- Daily breakfast for two guests
- $100 hotel credit per stay
- Early check-In, subject to availability
- Guaranteed 2pm Late check-out
*subject to availability and black out dates (excluding speciality
suites)
Deposit
No deposit required
`);
    assert.deepEqual(mail, [
      "Surclassement prioritaire à l'enregistrement — sous réserve de disponibilité et hors dates d'exclusion (hors suites spéciales)",
      "Petit-déjeuner quotidien pour deux personnes",
      "Crédit hôtel de 100 $ par séjour",
      "Enregistrement anticipé, sous réserve de disponibilité",
      "Départ tardif garanti à 14h00",
    ]);
    const virtuoso = parseLittleEmperorsIncluded(`
Virtuoso benefits:
*   Priority upgrade at check-in*
*   Daily breakfast for two guests
*   $100 hotel credit per stay
*   Early check in/late check out*
*subject to availability and black out dates (excluding speciality suites)
`);
    assert.deepEqual(virtuoso, [
      "Surclassement prioritaire à l'enregistrement",
      "Petit-déjeuner quotidien pour deux personnes",
      "Crédit hôtel de 100 $ par séjour",
      "Enregistrement anticipé et départ tardif",
    ]);
  });
});

describe("parseNantipaConfirmation", () => {
  it("lit les dates US sans l’heure CGV 15:00", () => {
    const parsed = parseNantipaConfirmation(NANTIPA);
    assert.ok(parsed);
    assert.equal(parsed.confirmation_ref, "18093");
    assert.equal(parsed.start_at, "2026-08-02");
    assert.equal(parsed.end_at, "2026-08-07");
    assert.equal(parsed.start_at?.includes("T"), false);
    assert.match(parsed.rooms[0]?.room || "", /VILLA/i);
  });
});

describe("parseTransferConfirmation", () => {
  it("lit dropoff Van sans le tarif", () => {
    const parsed = parseTransferConfirmation(TRANSFER);
    assert.ok(parsed);
    assert.match(parsed.pickup || "", /Waldorf/i);
    assert.match(parsed.dropoff || "", /Tocumen/i);
    assert.equal(parsed.vehicle, "Van");
    assert.equal(parsed.start_at, "2026-08-18T18:45:00");
  });
});

describe("parseUsMonthDayYear", () => {
  it("lit 08/02/2026 comme 2 août", () => {
    assert.equal(parseUsMonthDayYear("08/02/2026 08/07/2026"), "2026-08-02");
  });
});

describe("structuredHintFromPdfText", () => {
  it("marque un devis Passion comme quote", () => {
    const hint = structuredHintFromPdfText("DevisPassion Collection | Luxury Travel\nNº 33826");
    assert.match(hint, /quote/i);
  });

  it("ne prend pas Scan for check-in pour un hôtel", () => {
    const hint = structuredHintFromPdfText(AMADEUS_HAHN);
    assert.match(hint, /VOL /);
    assert.equal(hint.includes("HOTEL"), false);
    assert.equal(hint.includes("8445"), false);
  });

  it("classe Toucan comme activités", () => {
    const hint = structuredHintFromPdfText(
      "TOUCAN DISCOVERY\nÉTAPE 1\nEl Silencio Lodge\nParc National Manuel Antonio"
    );
    assert.match(hint, /activités/i);
    assert.equal(hint.includes("HOTEL"), false);
  });
});

describe("applyStructuredHints", () => {
  it("fusionne dix e-tickets du même vol et complète l’IATA", () => {
    const extract = applyStructuredHints(
      {
        document_status: "confirmed",
        title: "Panama",
        destination: "Panama",
        start_date: null,
        end_date: null,
        currency: "USD",
        total_amount: 12,
        notes_client: null,
        customer_email: null,
        customer_first_name: null,
        customer_last_name: null,
        items: Array.from({ length: 5 }, () => ({
          kind: "flight" as const,
          title: "Vol",
          supplier: null,
          confirmation_ref: "XL8LPD",
          start_at: "2026-08-03T09:45:00",
          end_at: null,
          amount: 99,
          details: { flight_number: "X1 218" },
        })),
        travelers: [],
      },
      [AMADEUS_HAHN, AMADEUS_HAHN, AMADEUS_COPA]
    );
    const flights = extract.items.filter((item) => item.kind === "flight");
    assert.equal(flights.length, 2);
    const hahn = flights.find((item) => item.details?.flight_number === "X1 218");
    assert.equal(hahn?.details?.from, "PAC");
    assert.equal(hahn?.details?.to, "BOC");
    const copa = flights.find((item) => item.details?.flight_number === "CM 18");
    assert.equal(copa?.details?.from, "DAV");
  });
});

describe("findMatchingItem hotel dual-ref", () => {
  it("rapproche 97620170 et 97620170;97620172", () => {
    const existing = [{ kind: "hotel", confirmation_ref: "97620170", title: "Marriott" }];
    const hit = findMatchingItem(existing, {
      kind: "hotel",
      confirmation_ref: "97620170;97620172",
    });
    assert.equal(hit?.title, "Marriott");
  });
});

describe("mergeExtractItems", () => {
  it("garde un vol pour cinq passagers", () => {
    const merged = mergeExtractItems(
      Array.from({ length: 5 }, (_, i) => ({
        kind: "flight",
        confirmation_ref: "XL8LPD",
        start_at: "2026-08-03T09:45:00",
        title: `Pax ${i}`,
        details: { flight_number: "X1 218" },
      }))
    );
    assert.equal(merged.length, 1);
    assert.equal((merged[0]?.details as { ticket_count?: number } | undefined)?.ticket_count, undefined);
  });
});

const SAMPLE_DIR = "/tmp/ingest-samples/text";
const UPLOAD_DIR = "/tmp/ingest-uploads";

const AMADEUS_AF_RT = `
Reçu de Billet Electronique Reference du dossier AB12CD CheckMyTrip App
IATA 20289905
Vendredi 18 septembre 2026
Check-in
Air France AF 1142 (Opéré Par Air France, AF)
18 September 15:00 CHARLES-DE-GAULLE PARIS Terminal : 2F - Aerogare 2
Terminal F
Départ
18 September 16:10 AÉROPORT DE GENÈVE GENÈVE Terminal : 1Arrivée
Economique (V)Classe
Bagages autorisés 2PC pour PAX
Dimanche 20 septembre 2026
Check-in
Air France AF 1643 (Opéré Par Air France, AF)
20 September 10:30 AÉROPORT DE GENÈVE GENÈVE Terminal : 1Départ
20 September 11:45 CHARLES-DE-GAULLE PARIS Terminal : 2F - Aerogare 2
Terminal F
Arrivée
Economique (F)Classe
Bagages autorisés 2PC pour PAX
Référence du dossier compagnie AF/AB12CD
Compagnie émettrice : AIR FRANCE
`;

const AMADEUS_BA = `
Reçu de Billet Electronique Reference du dossier XY34ZT CheckMyTrip App
Samedi 03 octobre 2026
British Airways BA 346 (Opéré Par British Airways, BA)
03 October 09:20 HEATHROW LONDRES Terminal : 3Départ
03 October 12:20 MARSEILLE PROVENCE MARSEILLE Terminal : 1Arrivée
Economique (N)Classe
Bagages autorisés 1PC pour PAX
Référence du dossier compagnie BA/XY34ZT
Compagnie émettrice : BRITISH AIRWAYS
`;

const SIXT = `
Votre réservation chez SIXT Genève (Genf) Aéroport est confirmée : #1234567890
Pickup on 18 Septembre 2026 at 16:00
Genève (Genf) Aéroport - Terminal 1, Centre de location de
voitures
Voir l’itinéraire
Return on 20 Septembre 2026 at 09:30
Genève (Genf) Aéroport - Route de Pre-Bois 29 (P51), Geneve
(Meyrin), Suisse 1215
See map
Votre catégorie réservée est Intermédiaire SUV
Smart #3 Brabus ou similaire
Total (TTC) CHF 333.10
Caution remboursable
Numéro de réservation : 1234567890
`;

const LEELA = `
Greetings from The Leela Mumbai!
we are pleased to confirm your reservation as per the details below:
Reservation StatusGuest Name(s)
Guest Test
Reservation Number
1500001111
Check In
14-SEP-26
Check Out
17-SEP-26
Adults Per Room
1
Room Type
Premier City View
Grand Total
13,750.00 INR
TENTATIVE
The Leela Mumbai
Sahar,Andheri East,Mumbai-400059,India
Total Duration of Stay
3
14:00 12:00
Pick Up Time
Drop Off Time
00:00 00:00
RESERVATION CONFIRMATION
Cancellation Policy : Reservation must be cancelled 48 hours prior
`;

const MAEVA = `
1 / 6 pers. 	Appartement 	63 m2
Votre réservation à Avoriaz est validée
maeva.com <serviceclients@maeva.com>
Bonjour Alex,
Merci d'avoir choisi maeva.com !
Vous venez de régler le solde de votre séjour.
Votre réservation à Avoriaz est confirmée.
N° DE DOSSIER : 15000001
Avoriaz - Haute Savoie - Savoie Mont Blanc
Résidence Pierre & Vacances Premium L'Amara *****
Résidences de Prestige
Arrivée le :
20 mars
Retour le :
27 mars
RÉCAPITULATIF DE VOTRE COMMANDE - N° DOSSIER : 15000001
Arrivée le : 20 mars 2027
Départ le : 27 mars 2027
Résidence Pierre & Vacances Premium
L'Amara *****
Avoriaz
Appartement Appartement
Appartement 6 personnes - 2 chambres - Balcon 3 836,00 €
Logement seul 	1 	3 836,00 €
VOS OPTIONS
Total Forfaits Remontées Mécaniques 	3 	710,00 €
Forfait Les Portes du Soleil Adulte de 26 à 64 Ans inclus
(Forfaits 6 Jours consécutifs) 1 	284,00 €
Forfait Les Portes du Soleil Enfant de 5 à 15 Ans inclus
(Forfaits 6 Jours consécutifs) 2 	426,00 €
Total Matériel de Glisse 	3 	168,00 €
Cagnotte fidélité 	Réseaux Sociaux
Gamme Eco - skis 	1 	76,00 €
Pack Mini-Kid ( moins de 6 ans) - skis + chaussures 	2 	92,00 €
Total Prestations Packfood 	0 	0,00 €
Total Assurances 	0 	0,00 €
Casque enfant 	2 	28,00 €
Assurance Multirisques 	1 	189,00 €
SKI JOURNEE - COURS COLLECTIFS JOURNEE 	2 	654,00 €
Frais de dossier 	41,00 €
TOTAL 	5 626,00 €
Déjà réglé : 	5 626,00 €
Numéro de la carte 	**** #### #### ##**
Reste à régler : 	0,00 €
`;

describe("parseAmadeusFlights aller-retour", () => {
  it("crée deux segments CDG → GVA et GVA → CDG", () => {
    const flights = parseAmadeusFlights(AMADEUS_AF_RT);
    assert.equal(flights.length, 2);
    assert.equal(flights[0].from, "CDG");
    assert.equal(flights[0].to, "GVA");
    assert.equal(flights[0].flight_number, "AF 1142");
    assert.equal(flights[0].start_at, "2026-09-18T15:00:00");
    assert.equal(flights[0].terminal, "2F");
    assert.equal(flights[1].from, "GVA");
    assert.equal(flights[1].to, "CDG");
    assert.equal(flights[1].flight_number, "AF 1643");
    assert.equal(flights[1].start_at, "2026-09-20T10:30:00");
  });

  it("lit Heathrow → Marseille", () => {
    const parsed = parseAmadeusReceipt(AMADEUS_BA);
    assert.ok(parsed);
    assert.equal(parsed.from, "LHR");
    assert.equal(parsed.to, "MRS");
    assert.equal(parsed.flight_number, "BA 346");
    assert.equal(parsed.start_at, "2026-10-03T09:20:00");
    assert.equal(parsed.terminal, "3");
  });
});

describe("parseSixtCar", () => {
  it("lit prise et restitution sans le TTC", () => {
    const parsed = parseSixtCar(SIXT);
    assert.ok(parsed);
    assert.equal(parsed.confirmation_ref, "1234567890");
    assert.equal(parsed.start_at, "2026-09-18T16:00:00");
    assert.equal(parsed.end_at, "2026-09-20T09:30:00");
    assert.match(parsed.pickup || "", /Genève/);
    assert.match(parsed.vehicle || "", /Intermédiaire SUV/);
    assert.equal(JSON.stringify(parsed).includes("333"), false);
  });
});

describe("parseHotelConfirmationLetter", () => {
  it("lit The Leela en date only, sans 14:00 ni tarif", () => {
    const parsed = parseHotelConfirmationLetter(LEELA);
    assert.ok(parsed);
    assert.equal(parsed.start_at, "2026-09-14");
    assert.equal(parsed.end_at, "2026-09-17");
    assert.equal(parsed.start_at?.includes("T"), false);
    assert.match(parsed.hotel_name || "", /Leela Mumbai/i);
    assert.equal(parsed.needs_review, true);
    const built = parsedItemsFromText(LEELA);
    assert.equal(built.items[0]?.details?.review_reason, "Réservation provisoire (tentative).");
    assert.equal(JSON.stringify(parsed).includes("13750"), false);
  });
});

describe("parseMaevaStay", () => {
  it("lit la résidence et les prestations ski, sans frais ni PAN", () => {
    assert.equal(classifyIngestFamily(MAEVA, "maeva.pdf"), "maeva");
    const parsed = parseMaevaStay(MAEVA);
    assert.ok(parsed);
    assert.match(parsed.hotel.hotel_name || "", /L['’]Amara/i);
    assert.equal(parsed.hotel.city, "Avoriaz");
    assert.equal(parsed.hotel.confirmation_ref, "15000001");
    assert.equal(parsed.hotel.start_at, "2027-03-20");
    assert.equal(parsed.hotel.end_at, "2027-03-27");
    assert.equal(parsed.hotel.start_at?.includes("T"), false);
    assert.equal(parsed.hotel.board, "Logement seul");
    assert.match(parsed.hotel.rooms[0]?.room || "", /6 personnes/);
    assert.equal(parsed.confirmed, true);

    const titles = parsed.extras.map((row) => row.title);
    assert.equal(titles.includes("Forfaits Les Portes du Soleil"), true);
    assert.equal(titles.includes("Location matériel de ski"), true);
    assert.equal(titles.includes("Cours collectifs journée"), true);
    assert.equal(titles.some((title) => /Assurance Multirisques/i.test(title)), true);
    assert.equal(titles.some((title) => /frais/i.test(title)), false);

    const forfaits = parsed.extras.find((row) => row.title === "Forfaits Les Portes du Soleil");
    assert.equal(forfaits?.duration, "6 jours consécutifs");
    assert.equal(forfaits?.included.some((row) => /1 × Adulte 26–64/.test(row)), true);
    assert.equal(forfaits?.included.some((row) => /2 × Enfant 5–15/.test(row)), true);

    const gear = parsed.extras.find((row) => row.title === "Location matériel de ski");
    assert.equal(gear?.included.some((row) => /Gamme Eco/i.test(row)), true);
    assert.equal(gear?.included.some((row) => /Mini-Kid/i.test(row)), true);
    assert.equal(gear?.included.some((row) => /Casque enfant/i.test(row)), true);

    const items = parsedItemsFromText(MAEVA).items;
    assert.equal(parserItemsComplete("maeva", items), true);
    assert.equal(
      shouldUseVision({
        denseChars: 4000,
        itemCount: items.length,
        family: "maeva",
        isImage: false,
        parserComplete: true,
      }),
      false
    );
    assert.equal(items.filter((item) => item.kind === "hotel").length, 1);
    assert.equal(items.filter((item) => item.kind === "activity").length, 3);
    assert.equal(items.filter((item) => item.kind === "insurance").length, 1);
    assert.equal(items.filter((item) => item.kind === "fee").length, 0);
    assert.equal(
      items.every((item) => !item.start_at || !item.start_at.includes("T")),
      true
    );
    const hotel = items.find((item) => item.kind === "hotel");
    assert.equal(hotel?.amount, null);
    assert.equal(hotel?.details?.document_amount, 5626);
    assert.equal(hotel?.confirmation_ref, "15000001");
    assert.equal(
      items.filter((item) => item.kind !== "hotel").every((item) => !item.confirmation_ref),
      true
    );
    assert.equal(items.filter((item) => item.kind !== "hotel").every((item) => item.details?.document_amount == null), true);
    assert.equal(parseDocumentMoney(MAEVA)?.amount, 5626);
    assert.equal(JSON.stringify(items).includes("####"), false);
    const hint = structuredHintFromPdfText(MAEVA);
    assert.match(hint, /MAEVA/);
  });
});

describe("parseDdMonYy", () => {
  it("lit 14-SEP-26", () => {
    assert.equal(parseDdMonYy("14-SEP-26"), "2026-09-14");
  });
});

describe("échantillons PDF agence", () => {
  const eticket = `${SAMPLE_DIR}/etickets/eticket-01.txt`;
  if (!existsSync(eticket)) return;

  it("parse un e-ticket Amadeus réel", () => {
    const parsed = parseAmadeusReceipt(readFileSync(eticket, "utf8"));
    assert.ok(parsed);
    assert.equal(parsed.from, "PAC");
    assert.equal(parsed.to, "BOC");
    assert.equal(parsed.start_at, "2026-08-03T09:45:00");
    assert.equal(parsed.confirmation_ref.length, 6);
  });

  it("parse le Marriott Little Emperors réel", () => {
    const parsed = parseLittleEmperorsHotel(
      readFileSync(`${SAMPLE_DIR}/hotel/hotel-01.txt`, "utf8")
    );
    assert.ok(parsed);
    assert.equal(parsed.confirmation_ref, "97620170;97620172");
    assert.equal(parsed.rooms.length, 2);
    assert.match(parsed.hotel_name || "", /Marriott/i);
  });

  it("parse Nantipa réel en MM/DD", () => {
    const parsed = parseNantipaConfirmation(
      readFileSync(`${SAMPLE_DIR}/hotel/nantipa-01.txt`, "utf8")
    );
    assert.ok(parsed);
    assert.equal(parsed.start_at, "2026-08-02");
    assert.equal(parsed.end_at, "2026-08-07");
  });
});

describe("PDF déposés (upload)", () => {
  const files = existsSync(UPLOAD_DIR)
    ? readdirSync(UPLOAD_DIR).filter((name) => name.endsWith(".txt"))
    : [];
  if (!files.length) return;

  it("découpe l’aller-retour Air France en deux vols", () => {
    const name = files.find((row) => /PARIS_GENEVA|GENEVA/i.test(row));
    if (!name) return;
    const flights = parseAmadeusFlights(readFileSync(`${UPLOAD_DIR}/${name}`, "utf8"));
    assert.equal(flights.length, 2);
    assert.equal(flights[0].from, "CDG");
    assert.equal(flights[0].to, "GVA");
    assert.equal(flights[1].from, "GVA");
    assert.equal(flights[1].to, "CDG");
    assert.equal(flights[0].start_at, "2026-09-18T15:00:00");
  });

  it("lit Heathrow → Marseille", () => {
    const name = files.find((row) => /LONDON_MARSEILLE|MARSEILLE/i.test(row));
    if (!name) return;
    const parsed = parseAmadeusReceipt(readFileSync(`${UPLOAD_DIR}/${name}`, "utf8"));
    assert.equal(parsed?.from, "LHR");
    assert.equal(parsed?.to, "MRS");
  });

  it("lit SIXT sans le tarif CHF", () => {
    const name = files.find((row) => /SIXT/i.test(row));
    if (!name) return;
    const parsed = parseSixtCar(readFileSync(`${UPLOAD_DIR}/${name}`, "utf8"));
    assert.ok(parsed);
    assert.equal(parsed.start_at, "2026-09-18T16:00:00");
    assert.equal(parsed.end_at, "2026-09-20T09:30:00");
    assert.equal(JSON.stringify(parsed).includes("333"), false);
  });

  it("lit The Leela sans heure de politique ni transfert 00:00", () => {
    const hit = files.find((row) =>
      /The Leela Mumbai/i.test(readFileSync(`${UPLOAD_DIR}/${row}`, "utf8"))
    );
    if (!hit) return;
    const text = readFileSync(`${UPLOAD_DIR}/${hit}`, "utf8");
    const parsed = parseHotelConfirmationLetter(text);
    assert.ok(parsed);
    assert.equal(parsed.start_at, "2026-09-14");
    assert.equal(parsed.end_at, "2026-09-17");
    assert.equal(parseTransferConfirmation(text), null);
  });
});

describe("sellingTotalFromExtract", () => {
  it("somme les prix vendus des cartes, pas les montants PDF", () => {
    const extract = {
      document_status: "confirmed" as const,
      title: "Costa Rica",
      destination: "Costa Rica",
      start_date: "2026-08-02",
      end_date: "2026-08-07",
      currency: "USD",
      total_amount: null,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [
        {
          kind: "hotel" as const,
          title: "Santa Teresa",
          supplier: null,
          confirmation_ref: "18093",
          start_at: "2026-08-02",
          end_at: "2026-08-07",
          amount: null,
          details: {
            hotel_name: "Nantipa",
            city: "Santa Teresa",
            document_amount: 858.8,
            source_file_name: "hotel.pdf",
          },
        },
        {
          kind: "hotel" as const,
          title: "Nantipa",
          supplier: null,
          confirmation_ref: "18093b",
          start_at: "2026-08-02",
          end_at: "2026-08-07",
          amount: null,
          details: {
            hotel_name: "Nantipa",
            document_amount: 858.8,
            source_file_name: "hotel.pdf",
          },
        },
        {
          kind: "transfer" as const,
          title: "Aéroport → Hôtel",
          supplier: null,
          confirmation_ref: null,
          start_at: "2026-08-02",
          end_at: null,
          amount: null,
          details: { document_amount: 85, source_file_name: "transfer.pdf" },
        },
      ],
      travelers: [],
    };
    assert.equal(sellingTotalFromExtract(extract), 0);
    assert.equal(
      sellingTotalFromExtract({
        ...extract,
        total_amount: 2100,
        items: extract.items.map((item, index) =>
          index === 0 ? { ...item, amount: 400 } : { ...item, amount: 85 }
        ),
      }),
      570
    );
    assert.equal(sellingTotalFromExtract({ ...extract, items: [] }), 0);
    assert.equal(bookingStatusFromExtract(extract, "draft"), "confirmed");
    assert.equal(
      bookingStatusFromExtract({ ...extract, document_status: "quote" }, "draft"),
      "quoted"
    );
    assert.equal(
      bookingStatusFromExtract({ ...extract, document_status: "cancelled" }, "draft"),
      "cancelled"
    );
  });

  it("met le nom d’hôtel en title, pas la ville", () => {
    const item = normalizeHotelExtractItem({
      kind: "hotel",
      title: "Santa Teresa",
      supplier: null,
      confirmation_ref: "18093",
      start_at: "2026-08-02",
      end_at: "2026-08-07",
      amount: null,
      details: { hotel_name: "Nantipa", city: "Santa Teresa" },
    });
    assert.equal(item.title, "Nantipa");
    assert.equal(item.details?.hotel_name, "Nantipa");
    const cleaned = sanitizeExtractedPrices({
      document_status: "confirmed",
      title: "Costa Rica",
      destination: "Costa Rica",
      start_date: "2026-08-02",
      end_date: "2026-08-07",
      currency: "USD",
      total_amount: null,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [item],
      travelers: [],
    });
    assert.equal(cleaned.items[0].title, "Nantipa");
  });
});

const TRANSAVIA = `
votre confirmation de réservation
Numéro de réservation ABC123 Date de réservation 14-09-2026
Paris (Orly)
Tel Aviv
Vol aller : Paris (Orly) - Tel Aviv
Vol retour : Tel Aviv - Paris (Orly)
Numéro de vol
TO 1001
Date
14-12-2026
Heure de départ
11:30
Heure d'arrivée
17:10
Début de l'enregistrement 3h00 heures avant le départ de votre vol.
Numéro de vol
TO 1002
Date
23-12-2026
Heure de départ
14:10
Heure d'arrivée
18:25
Début de l'enregistrement 4h00 avant le départ de votre vol.
Passagers
MR . PAUL MARTIN ( 01/02/1980 )
Votre tarif Basic contient :
MRS . ANNE MARTIN ( 03/04/1990 )
Votre tarif Basic contient :
CHD . LEA MARTIN ( 05/06/2020 )
Votre tarif Basic contient :
CHD . NOAH MARTIN ( 05/06/2020 )
MR . PAUL MARTIN ( 01/02/1980 )
MRS . ANNE MARTIN ( 03/04/1990 )
CHD . LEA MARTIN ( 05/06/2020 )
CHD . NOAH MARTIN ( 05/06/2020 )
1 bagage à main de max. 40 x 30 x 20 cm
bagage de soute: 25 kg € 61.99
Total des services additionnels 247.96 €
Total 247.96 €
© 2026, Transavia
`;

describe("parseTransaviaConfirmation", () => {
  it("importe les deux vols et chaque passager une seule fois", () => {
    assert.equal(classifyIngestFamily(TRANSAVIA, "confirmation.pdf"), "transavia");
    const parsed = parsedItemsFromText(TRANSAVIA);
    assert.equal(parserItemsComplete("transavia", parsed.items, parsed.travelers), true);
    assert.equal(parsed.destination, "Tel Aviv");
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0]?.kind, "flight");
    assert.equal(parsed.items[0]?.confirmation_ref, "ABC123");
    assert.equal(parsed.items[0]?.details?.flight_number, "TO 1001");
    assert.equal(parsed.items[0]?.details?.from, "ORY");
    assert.equal(parsed.items[0]?.details?.to, "TLV");
    assert.equal(parsed.items[0]?.start_at, "2026-12-14T11:30:00");
    assert.equal(parsed.items[0]?.end_at, "2026-12-14T17:10:00");
    assert.equal(parsed.items[0]?.details?.baggage, "1 bagage à main 40 × 30 × 20 cm");
    assert.equal(
      flightBaggageView(parsed.items[0]?.details as Record<string, unknown>)?.resume,
      "1 sac sous le siège, 40 × 30 × 20 cm"
    );
    assert.doesNotMatch(String(flightBaggageView(parsed.items[0]?.details as Record<string, unknown>)?.resume), /cabine/);
    assert.equal(parsed.items[0]?.details?.document_amount, undefined);
    assert.equal(parsed.items[1]?.details?.flight_number, "TO 1002");
    assert.equal(parsed.items[1]?.details?.from, "TLV");
    assert.equal(parsed.items[1]?.details?.to, "ORY");
    assert.equal(parsed.items[1]?.start_at, "2026-12-23T14:10:00");
    assert.equal(parsed.items[0]?.details?.passengers?.length, 4);
    assert.equal(parsed.items[1]?.details?.passengers?.length, 4);
    assert.notEqual(parsed.items[1]?.start_at, "2026-12-23T04:00:00");
    assert.deepEqual(
      parsed.travelers.map((row) => `${row.first_name} ${row.last_name}`),
      ["Paul Martin", "Anne Martin", "Lea Martin", "Noah Martin"]
    );
    const hinted = applyStructuredHints(
      {
        document_status: "confirmed",
        title: "",
        destination: "",
        start_date: null,
        end_date: null,
        currency: "EUR",
        total_amount: null,
        notes_client: null,
        customer_email: null,
        customer_first_name: null,
        customer_last_name: null,
        items: [],
        travelers: [],
      },
      [TRANSAVIA]
    );
    assert.equal(hinted.travelers.length, 4);
    assert.equal(hinted.destination, "Tel Aviv");
    assert.equal(inferAirportIata("Paris (Orly)")?.iata, "ORY");
    assert.equal(inferAirportIata("Tel Aviv")?.iata, "TLV");
    assert.equal(inferAirportIata("NICE")?.iata, "NCE");
    assert.equal(inferAirportIata("NCE")?.iata, "NCE");
    assert.equal(inferAirportIata("ATHENS")?.iata, "ATH");
    assert.equal(inferAirportIata("DXB")?.iata, "DXB");
  });

  it("lit une confirmation Transavia « Numéro de réservation » sans en faire le prix de vente", () => {
    const parsed = parsedItemsFromText(TRANSAVIA_MAIL);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0]?.confirmation_ref, "NHN3QN");
    assert.equal(parsed.items[0]?.amount, null);
    assert.equal(parsed.items[1]?.amount, null);
    assert.equal(String(parsed.items[0]?.details?.flight_number || "").replace(/\s/g, ""), "TO3458");
    assert.equal(parsed.items[0]?.details?.from, "ORY");
    assert.equal(parsed.items[0]?.details?.to, "TLV");
    assert.equal(parsed.items[0]?.start_at, "2027-04-15T12:10:00");
    assert.equal(parsed.items[0]?.end_at, "2027-04-15T17:45:00");
    assert.equal(parsed.items[0]?.details?.document_amount, 2391.01);
    assert.equal(parsed.items[0]?.details?.document_currency, "EUR");
    assert.equal(parsed.items[1]?.details?.document_amount, undefined);
    assert.equal(String(parsed.items[1]?.details?.flight_number || "").replace(/\s/g, ""), "TO3451");
    assert.equal(parsed.items[1]?.details?.from, "TLV");
    assert.equal(parsed.items[1]?.details?.to, "ORY");
    assert.equal(parsed.items[1]?.start_at, "2027-04-30T13:35:00");
    assert.equal(parsed.items[1]?.end_at, "2027-04-30T17:40:00");
    assert.equal(parsed.items[1]?.confirmation_ref, "NHN3QN");
    assert.deepEqual(
      parsed.travelers.map((row) => `${row.first_name} ${row.last_name}`),
      ["Lea Martin", "Paul Martin", "Anne Martin", "Noah Martin", "Lucie Martin"]
    );
    const pairs = roundTripPairs(
      parsed.items.map((item, index) => ({ ...item, id: `leg-${index}`, kind: "flight" }))
    );
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0]?.outbound.details?.from, "ORY");
    assert.equal(pairs[0]?.inbound.details?.to, "ORY");
  });
});

/** Structure d’une confirmation Transavia, noms et dates de naissance fictifs. */
const TRANSAVIA_MAIL = `
Confirmation de réservation Transavia
Numéro de réservation: NHN3QN
Données de votre vol
15-04-2027
TO 3458
12:10
Paris (Orly) (ORY)
17:45
Tel Aviv
30-04-2027
TO 3451
13:35
Tel Aviv (TLV)
17:40
Paris (Orly)
Les heures de vol sont indiquées en heures locales
Passagers
LEA MARTIN | Basic
Sexe
Female
Date de naissance
01/02/1990
PAUL MARTIN | Basic
Sexe
Male
Date de naissance
03/04/1991
ANNE MARTIN | Basic
Sexe
Female
Date de naissance
05/06/2018
NOAH MARTIN | Basic
Sexe
Male
Date de naissance
07/08/2020
LUCIE MARTIN | Basic
Sexe
Female
Date de naissance
09/10/2022
Total des services additionnels
Total
2391.01 €
`;

describe("e-billet SNCF", () => {
  const text = `
VOTRE E-BILLET
Nom : TEST
Prénom : PAX
DOSSIER VOYAGE : RA00AA
Départ / Arrivée
PARIS GARE DE LYON
LAUSANNE
Date / Heure
20/12 à 07h54
20/12 à 11h41
TGV LYRIA
TRAIN N° 9261
VOITURE 13 - PLACE 320
VOTRE E-BILLET
Nom : TEST
Prénom : PAX
DOSSIER VOYAGE : RA00AA
Départ / Arrivée
LAUSANNE
PARIS GARE DE LYON
Date / Heure
27/12 à 16h19
27/12 à 20h06
TGV LYRIA
TRAIN N° 9270
VOITURE 11 - PLACE 310
`;

  it("ventile l’aller et le retour, et garde la place au schéma", () => {
    const parsed = parsedItemsFromText(text, "Billet-SNCF-Lyria-RA00AA-20-12-2026.pdf");
    assert.equal(parsed.items.length, 2);
    assert.equal(parserItemsComplete("unknown", parsed.items, []), true);
    assert.equal(parsed.items[0]?.details?.train_number, "9261");
    assert.equal(parsed.items[1]?.details?.train_number, "9270");
    const kept = bookingExtractSchema.safeParse({
      document_status: "confirmed",
      currency: "EUR",
      items: parsed.items,
      travelers: parsed.travelers,
    });
    assert.equal(kept.success, true);
    const outbound = kept.success ? kept.data.items.find((item) => item.details?.train_number === "9261") : null;
    const inbound = kept.success ? kept.data.items.find((item) => item.details?.train_number === "9270") : null;
    assert.equal(outbound?.details?.passengers?.[0]?.seat, "320");
    assert.equal(outbound?.details?.passengers?.[0]?.voiture, "13");
    assert.equal(inbound?.details?.passengers?.[0]?.seat, "310");
    assert.equal(inbound?.details?.passengers?.[0]?.voiture, "11");
    assert.equal(outbound?.amount, null);
  });
});

const VUELING = `
Confirmation Vueling — réservation AB12CD
Code de réservation : AB12CD
Aller — vendredi 25 décembre 2026
Paris (Orly) → Ibiza
ORY 17:35 → IBZ 19:40
Vol VY3563
Retour — dimanche 3 janvier 2027
Ibiza → Paris (Orly)
IBZ 20:10 → ORY 22:15
Vol VY3562
Passagers et services :
- Alex Martin : siège 30B ; 1 bagage à main sous le siège (max 40x30x20 cm) ; 1 valise enregistrée 20 kg ; 1 bagage compartiment supérieur (max 10 kg et 55x40x20 cm)
- Camille Martin : siège 30D ; 1 bagage à main sous le siège ; 1 valise enregistrée 20 kg
- Nora Benali : siège 30E ; 1 bagage à main sous le siège ; 1 valise enregistrée 20 kg
- Louis Martin : siège 30A ; 1 bagage à main sous le siège
- Adam Martin : siège 30C ; 1 bagage à main sous le siège
`;

describe("parseVuelingConfirmation", () => {
  it("lit les deux vols et la franchise de chaque passager", () => {
    assert.equal(classifyIngestFamily(VUELING, "confirmation.txt"), "vueling");
    const parsed = parsedItemsFromText(VUELING);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0]?.details?.flight_number, "VY3563");
    assert.equal(parsed.items[0]?.details?.from, "ORY");
    assert.equal(parsed.items[0]?.details?.to, "IBZ");
    assert.equal(parsed.items[0]?.start_at, "2026-12-25T17:35:00");
    assert.equal(parsed.items[1]?.details?.flight_number, "VY3562");
    assert.equal(parsed.items[1]?.start_at, "2027-01-03T20:10:00");
    assert.match(String(parsed.items[0]?.details?.baggage), /3 valises en soute \(20 kg\)/);
    assert.match(String(parsed.items[0]?.details?.baggage), /1 bagage cabine \(10 kg\)/);
    assert.match(String(parsed.items[0]?.details?.baggage), /5 sacs sous le siège/);
    const people = parsed.items[0]?.details?.passengers as { baggage?: string }[];
    assert.equal(people.length, 5);
    assert.match(String(people[0]?.baggage), /bagage cabine/);
    assert.equal(people[4]?.baggage, "1 sac sous le siège");
  });
});

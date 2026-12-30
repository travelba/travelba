import assert from "node:assert/strict";
import { test } from "node:test";
import { hotelOptionsFromOffers, hotelOfferText, hotelPhotosFromOptions } from "./concierge-hotel-search";
import { offersFromLeAvailability } from "./little-emperors-availability";
import { formatWhatsappText, isShortAck, lastOutboundAskedConfirm, withUniqueChatSignature } from "./concierge-whatsapp-format";
import { withConciergeSignature } from "./whatsapp";
import { packBubbles } from "../concierge/bubbles";
import { planPhase2 } from "./concierge-phase2";
import { runConciergeEngine } from "./concierge-engine";
import { buildConciergeDossier, conciergeContextText } from "./whatsapp-concierge";
import { fixtureWebProvider } from "./concierge-engine-web";
import type { HotelStaySearchFn } from "./concierge-hotel-search";
import { liveWhatsappImage } from "./concierge-notices";
import { formatEngineHotel, normalizeDossier } from "./concierge-engine-dossier";
import { decodePlainDocumentBytes } from "./concierge-agent-live";
import { usableSources } from "./concierge-guard";
import { scrubAdvisorNames } from "./concierge-whatsapp-format";
import { VERIFY_SENTENCE } from "./whatsapp-concierge";

const NOW = new Date("2026-12-27T10:00:00Z");
const PHONE = "+33601020304";

const LE_PAYLOAD = [
  {
    hotel_id: 42,
    hotel_name: "Hôtel Barrière Le Normandy",
    is_available: true,
    hotel_info: {
      location: "Deauville, France",
      description: "Face à la mer.",
      images: [{ url: "https://cdn.example/normandy-facade.jpg" }],
      benefits: ["Daily breakfast", "Hotel credit"],
    },
    room_types: [
      {
        name: "Chambre Deluxe Vue Mer",
        description: "Chambre lumineuse avec vue mer.",
        interior_size: 38,
        bed_type: "King",
        view: "Sea",
        images: [{ url: "https://cdn.example/deluxe-sea.jpg" }, { url: "https://cdn.example/deluxe-bath.jpg" }],
        rates: [
          {
            total_to_book: 890,
            currency_code: "EUR",
            can_cancel: true,
            cancellation_policy: "Free cancellation",
            benefits: ["Daily breakfast for two guests", "Hotel credit", "Early check in", "Late check out"],
          },
        ],
      },
      {
        name: "Suite Prestige",
        interior_size: 62,
        bed_type: "King",
        view: "Sea",
        images: [{ url: "https://cdn.example/suite.jpg" }],
        rates: [
          {
            total_to_book: 1450,
            currency_code: "EUR",
            can_cancel: true,
            cancellation_policy: "Free cancellation",
            benefits: ["Daily breakfast"],
          },
        ],
      },
    ],
  },
];

test("l’API Little Emperors expose descriptions et photos de chambres", () => {
  const offers = offersFromLeAvailability(LE_PAYLOAD, "Deauville");
  const hotels = hotelOptionsFromOffers(offers, "2027-01-18", "2027-01-19");
  assert.equal(hotels.length >= 2, true);
  const deluxe = hotels.find((row) => /deluxe/i.test(row.roomLabel || ""));
  assert.ok(deluxe);
  assert.match(deluxe?.roomArea || "", /38/);
  assert.match(deluxe?.roomBed || "", /king/i);
  assert.match(deluxe?.roomOutlook || "", /mer|sea/i);
  assert.match(deluxe?.description || "", /lumineuse|vue mer/i);
  assert.equal(deluxe?.photos?.[0], "https://cdn.example/deluxe-sea.jpg");
  assert.equal(deluxe?.hotelPhotos?.includes("https://cdn.example/normandy-facade.jpg"), true);
  const photos = hotelPhotosFromOptions(hotels, 4);
  assert.equal(photos.length >= 1 && photos.length <= 4, true);
  assert.equal(photos.every((url) => url.startsWith("https://")), true);
  const text = hotelOfferText({
    destination: "Deauville",
    checkIn: "2027-01-18",
    checkOut: "2027-01-19",
    hotels,
    lang: "fr",
    rooms: 1,
    adults: 2,
    defaultOccupancy: true,
  });
  assert.match(text, /\*Hôtel Barrière Le Normandy\* — Deauville/);
  assert.match(text, /Du 18 au 19 janvier 2027 · 1 chambre, 2 adultes/);
  assert.match(text, /\*1\. Chambre Deluxe Vue Mer/);
  assert.match(text, /\n\n/);
  assert.equal(text.includes(" ·  · "), false);
  assert.match(text, /_Inclus avec Travel BA :_\n• /);
  assert.match(text, /Petit-déjeuner|petit-déjeuner/i);
  assert.match(text, /Quelle catégorie souhaitez-vous retenir/);
  assert.equal(/cloudfront\.net|\.jpg/i.test(text), false);
});

test("le gras Markdown devient le gras WhatsApp et les retours à la ligne restent", () => {
  const formatted = formatWhatsappText("**Deluxe**\n38 m2, vue mer\n# Titre\n[Site](https://www.hotelsbarriere.com/fr/deauville)");
  assert.equal(formatted.includes("**"), false);
  assert.match(formatted, /\*Deluxe\*/);
  assert.match(formatted, /\n38 m2, vue mer\n/);
  assert.equal(formatted.includes("# Titre"), false);
  assert.match(formatted, /https:\/\/www\.hotelsbarriere\.com\/fr\/deauville/);
  const packed = packBubbles({
    text: "**Suite Prestige**\n62 m2",
    opening: false,
    firstName: "Camille",
    lang: "fr",
  });
  assert.match(packed[0], /\*Suite Prestige\*\n62 m2/);
});

test("la signature collée à une URL n’est ajoutée qu’une fois", () => {
  const glued = withConciergeSignature(
    "Voici le site https://www.hotelsbarriere.com/fr/deauville/le-normandy/hebergements Le Concierge - Travel BA\n\nLe Concierge - Travel BA"
  );
  assert.equal(glued.match(/Le Concierge - Travel BA/g)?.length, 1);
  assert.match(glued, /hebergements\n\nLe Concierge - Travel BA$/);
  const unique = withUniqueChatSignature("Texte\nLe Concierge - Travel BA");
  assert.equal(unique.match(/Le Concierge - Travel BA/g)?.length, 1);
});

test("Ok merci après une question de confirmation n’est pas ignoré", async () => {
  assert.equal(isShortAck("Ok merci"), true);
  assert.equal(
    lastOutboundAskedConfirm([
      {
        direction: "outbound",
        body: "Je peux organiser un chauffeur privé. Souhaitez-vous que je transmette cette demande à l’agence ?",
      },
    ]),
    true
  );
  const engine = await runConciergeEngine({
    message: "Ok merci",
    dossier: buildConciergeDossier({ firstName: "Camille", bookings: [] }),
    history: [
      { direction: "inbound", body: "Tu peux me commander un transfert ?", at: NOW.toISOString() },
      {
        direction: "outbound",
        body: "Je peux organiser un chauffeur privé. Quelle heure de prise en charge souhaitez-vous ? Rien n’est commandé.\nSouhaitez-vous que je transmette cette demande à l’agence ?",
        at: NOW.toISOString(),
      },
    ],
    now: NOW,
    generate: async () => ({ text: "" }),
    web: fixtureWebProvider(),
  });
  assert.match(engine.reply, /C’est noté/);
  assert.match(engine.reply, /Rien n’est réservé/);
  assert.equal(engine.handoff, "question");
  assert.doesNotMatch(engine.reply, /Je confirme/);
});

test("un tarif d’hôtel sans occupation cherche 1 chambre et 2 adultes", async () => {
  let seen: { adults: number; rooms: number } | null = null;
  const searchHotels: HotelStaySearchFn = async (query) => {
    seen = { adults: query.rooms[0]?.adults || 0, rooms: query.rooms.length };
    return {
      ok: true,
      source: "inject",
      hotels: [
        {
          id: "normandy",
          hotelName: "Hôtel Barrière Le Normandy",
          city: "Deauville",
          roomLabel: "Chambre Deluxe Vue Mer",
          currency: "EUR",
          total: 890,
          perNight: 890,
          nights: 1,
          benefits: ["Petit-déjeuner quotidien pour deux personnes", "Crédit hôtel"],
          cancellation: "Annulation gratuite",
          freeCancellation: true,
          roomArea: "38 m2",
          roomBed: "lit king",
          roomOutlook: "vue mer",
          photos: ["https://cdn.example/deluxe-sea.jpg"],
          hotelPhotos: ["https://cdn.example/normandy-facade.jpg"],
        },
      ],
    };
  };
  const engine = await runConciergeEngine({
    message: "Combien la nuit à l’hôtel Barrière Le Normandy du 18 au 19 janvier ?",
    dossier: buildConciergeDossier({ firstName: "Camille", bookings: [] }),
    now: NOW,
    searchHotels,
    generate: async ({ tools }) => {
      const found = await tools.recherche_hotels({
        hotel: "Barrière Le Normandy",
        ville: "Deauville",
        arrivee: "2027-01-18",
        depart: "2027-01-19",
      });
      return { text: found.dit };
    },
    web: fixtureWebProvider(),
  });
  assert.deepEqual(seen, { adults: 2, rooms: 1 });
  assert.match(engine.reply, /1 chambre, 2 adultes/);
  assert.match(engine.reply, /Hôtel Barrière Le Normandy/);
  assert.match(engine.corpus, /\*Hôtel Barrière Le Normandy\*|Chambre Deluxe Vue Mer/);
  assert.equal(/https:\/\/cdn\.example\/deluxe-sea\.jpg/.test(engine.reply), false);

  const photos = await planPhase2({
    phone: PHONE,
    message: "Tu as les photos des chambres ?",
    dossier: buildConciergeDossier({ firstName: "Camille", bookings: [] }),
    now: NOW,
    brief: {
      phone: PHONE,
      destination: "Deauville",
      start: "2027-01-18",
      end: "2027-01-19",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: [
        {
          id: "normandy",
          hotelName: "Hôtel Barrière Le Normandy",
          city: "Deauville",
          roomLabel: "Chambre Deluxe Vue Mer",
          currency: "EUR",
          total: 890,
          perNight: 890,
          nights: 1,
          benefits: ["Petit-déjeuner"],
          cancellation: "Annulation gratuite",
          freeCancellation: true,
          photos: ["https://cdn.example/deluxe-sea.jpg"],
          hotelPhotos: ["https://cdn.example/normandy-facade.jpg"],
        },
      ],
    },
    engineGenerate: async ({ tools }) => {
      const sent = tools.envoyer_photos_hotel();
      return { text: sent.photos.length ? "Voici les photos des chambres." : "Je n’ai pas de photo." };
    },
    web: fixtureWebProvider(),
  });
  assert.equal((photos.turn.mediaUrls || []).includes("https://cdn.example/deluxe-sea.jpg"), true);
  assert.match(photos.turn.text, /photos des chambres/);
});

test("une photo https publique peut partir en média, une URL signée non", async () => {
  const ok = await liveWhatsappImage("https://cdn.example/deluxe-sea.jpg", async () => {
    return new Response("img", { status: 200, headers: { "content-type": "image/jpeg" } });
  });
  assert.equal(ok, "https://cdn.example/deluxe-sea.jpg");
  const refused = await liveWhatsappImage("https://xyz.supabase.co/storage/v1/object/sign/crm-files/x.jpg?token=abc", async () => {
    return new Response("img", { status: 200, headers: { "content-type": "image/jpeg" } });
  });
  assert.equal(refused, null);
});

function montpellierDossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mpl",
        reference: "TB-2026-0110",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-29",
        end_date: "2027-03-30",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
    ],
    items: [
      {
        id: "hotel-mpl",
        booking_id: "stay-mpl",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00+00:00",
        end_at: "2027-03-30T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        confirmation_ref: "30175SH004043",
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          board: "Meilleur tarif disponible",
          rooms: [{ room: "Chambre Classique", guests: "2", confirmation_ref: "30175SH004043" }],
          guests: "2",
          included: ["Petit-déjeuner quotidien pour deux personnes"],
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

test("la catégorie Chambre Classique est dans le contexte du Concierge", async () => {
  const file = montpellierDossier();
  const hotel = file.stays[0]?.items.find((item) => item.kind === "hotel");
  assert.equal(hotel?.room, "Chambre Classique");
  assert.match(conciergeContextText(file), /Chambre Classique/);
  const view = normalizeDossier({ dossier: file, message: "J’avais pris laquelle ?", now: NOW });
  assert.equal(view.sejours[0]?.hotels[0]?.categorie_chambre, "Chambre Classique");
  assert.match(formatEngineHotel(view.sejours[0]!.hotels[0]!, "TB-2026-0110"), /Chambre Classique/);
  assert.match(formatEngineHotel(view.sejours[0]!.hotels[0]!, "TB-2026-0110"), /Petit-déjeuner/);
  assert.match(formatEngineHotel(view.sejours[0]!.hotels[0]!, "TB-2026-0110"), /305/);

  let prompt = "";
  const engine = await runConciergeEngine({
    message: "J’avais pris laquelle ?",
    dossier: file,
    now: NOW,
    generate: async (input) => {
      prompt = input.prompt;
      const stay = input.tools.lire_sejour();
      return { text: stay.dit.includes("Chambre Classique") ? "Vous avez la Chambre Classique à l’Hôtel Richer de Belleval." : "catégorie absente" };
    },
    web: fixtureWebProvider(),
  });
  assert.match(prompt, /Chambre Classique/);
  assert.match(engine.reply, /Chambre Classique/);
  assert.equal(engine.tools.includes("lire_sejour"), true);
});

test("une nuit en plus cite la catégorie et cote tout de suite", async () => {
  const file = montpellierDossier();
  const searched = { hotel: "", arrivee: "", depart: "" };
  const engine = await runConciergeEngine({
    message: "Pour mon voyage à Montpellier je dois rajouter une nuit avant",
    dossier: file,
    now: NOW,
    searchHotels: async (query) => {
      searched.hotel = query.destination;
      searched.arrivee = query.checkIn;
      searched.depart = query.checkOut;
      return {
        ok: true,
        source: "inject",
        hotels: [
          {
            id: "classique",
            hotelName: "Hôtel Richer de Belleval",
            city: "Montpellier",
            roomLabel: "Chambre Classique",
            currency: "EUR",
            total: 305,
            perNight: 305,
            nights: 1,
            benefits: ["Petit-déjeuner quotidien pour deux personnes"],
            cancellation: "Annulation gratuite",
            freeCancellation: true,
          },
        ],
      };
    },
    generate: async ({ tools }) => {
      const stay = tools.lire_sejour();
      const found = await tools.recherche_hotels({
        hotel: "Hôtel Richer de Belleval",
        ville: "Montpellier",
        arrivee: "2027-03-28",
        depart: "2027-03-29",
        adultes: 2,
        chambres: 1,
      });
      return {
        text: `${stay.dit.includes("Chambre Classique") ? "Vous avez déjà la Chambre Classique." : ""}\n${found.dit}`,
      };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(searched?.arrivee, "2027-03-28");
  assert.equal(searched?.depart, "2027-03-29");
  assert.match(engine.reply, /Chambre Classique/);
  assert.match(engine.reply, /305/);
  assert.equal(engine.tools.includes("recherche_hotels"), true);
});

test("une confirmation hôtel masquée se lit en interne, sans nom de fichier ni fournisseur", async () => {
  const raw = [
    "Booking confirmation for Hotel Richer de Belleval",
    "Room: Classic Room",
    "Board: breakfast included",
    "Supplier: Little Emperors",
    "Net rate: 240 EUR",
  ].join("\n");
  const decoded = decodePlainDocumentBytes(new TextEncoder().encode(raw));
  assert.match(decoded, /Classic Room/);
  const sources = usableSources([
    {
      id: "doc-hidden",
      source: "pdf",
      kind: "confirmation_interne",
      fileName: "confirmation interne",
      text: decoded,
      bookingId: "stay-mpl",
    },
  ]);
  assert.equal(sources.length, 1);
  assert.equal(sources[0]?.text.includes("Little Emperors"), false);
  assert.equal(/net rate/i.test(sources[0]?.text || ""), false);

  const file = montpellierDossier();
  const engine = await runConciergeEngine({
    message: "J’avais pris laquelle ?",
    dossier: file,
    now: NOW,
    pieces: [
      {
        id: "doc-hidden",
        source: "pdf",
        kind: "confirmation_interne",
        fileName: "Booking confirmation for Hotel Richer de Belleval.txt",
        text: decoded,
        bookingId: "stay-mpl",
      },
    ],
    generate: async ({ tools }) => {
      const pieces = tools.lire_pieces("chambre");
      return { text: pieces.dit.includes("Classic Room") ? "Vous avez la Classic Room, petit-déjeuner inclus." : pieces.dit };
    },
    web: fixtureWebProvider(),
  });
  assert.match(engine.corpus, /Classic Room/);
  assert.equal(engine.corpus.includes("Booking confirmation for Hotel Richer de Belleval.txt"), false);
  assert.equal(/little emperors|net rate/i.test(engine.corpus), false);
  assert.match(engine.reply, /Classic Room/);
  assert.equal(engine.reply.includes(".txt"), false);
  assert.equal(/little emperors|fournisseur|prix net/i.test(engine.reply), false);
  assert.equal(engine.tools.includes("lire_pieces"), true);
});

test("le Concierge ne nomme jamais un conseiller par son prénom", async () => {
  assert.equal(VERIFY_SENTENCE.includes("Benjamin"), false);
  assert.match(VERIFY_SENTENCE, /conseiller Travel BA/);
  assert.equal(scrubAdvisorNames("Je vérifie ce point avec Benjamin.").includes("Benjamin"), false);
  assert.match(scrubAdvisorNames("Je vérifie ce point avec Benjamin."), /conseiller Travel BA/);
  assert.match(scrubAdvisorNames("Je transmets à Benjamin."), /équipe Travel BA/);
  const engine = await runConciergeEngine({
    message: "J’avais pris laquelle ?",
    dossier: montpellierDossier(),
    now: NOW,
    generate: async () => ({ text: "Je vérifie ce point avec Benjamin." }),
    web: fixtureWebProvider(),
  });
  assert.equal(engine.reply.includes("Benjamin"), false);
  assert.match(engine.reply, /conseiller Travel BA|Chambre Classique|équipe Travel BA/);
});

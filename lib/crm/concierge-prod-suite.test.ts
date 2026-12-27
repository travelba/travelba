import assert from "node:assert/strict";
import { test } from "node:test";
import { packBubbles } from "../concierge/bubbles";
import { CONCIERGE_SKILL_MD } from "../concierge/skill/text";
import { inferFlightAsk } from "./concierge-flight-context";
import { hotelOfferText, hotelOptionsFromOffers, hotelPhotoCaption } from "./concierge-hotel-search";
import { offersFromLeAvailability } from "./little-emperors-availability";
import { formatWhatsappText, stripHotelImageUrls } from "./concierge-whatsapp-format";
import { acquirePhoneTurn, receiveWhatsappWebhook, replyRepeatsPrevious, type WhatsappStore } from "./whatsapp-inbound";
import { twilioRequestSignature } from "./twilio-signature";
import {
  aeroLocalDayWindow,
  fetchAeroDaySchedules,
  searchConciergeFlights,
  selectFlightOptions,
  type FlightOption,
} from "./concierge-flight-search";
import { formatFlightOfferText, laterDepartMin } from "./concierge-flight-pick";
import { filterEngineReply, runConciergeEngine } from "./concierge-engine";
import { planPhase2 } from "./concierge-phase2";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { withConciergeSignature } from "./whatsapp";

const NOW = new Date("2026-12-26T10:00:00Z");

function flight(
  partial: Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal" | "arriveLocal"> & Partial<FlightOption>
): FlightOption {
  const row: FlightOption = {
    id: "",
    airline: partial.airline || "Air France",
    airlineIata: partial.airlineIata || "AF",
    flightNumber: partial.flightNumber,
    from: partial.from,
    to: partial.to,
    departLocal: partial.departLocal,
    arriveLocal: partial.arriveLocal,
    departDate: partial.departLocal.slice(0, 10),
    arriveDate: partial.arriveLocal.slice(0, 10),
    stops: partial.stops ?? 0,
    stopAirports: partial.stopAirports || [],
    cabin: "economy",
    fare: partial.fare ?? null,
    currency: "EUR",
    offerRef: partial.flightNumber,
  };
  row.id = `${row.flightNumber}|${row.from}|${row.to}|${row.departLocal}`;
  return row;
}

const DAY = [
  flight({ flightNumber: "AF7489", from: "MPL", to: "ORY", departLocal: "2027-03-30T06:00", arriveLocal: "2027-03-30T07:20" }),
  flight({ flightNumber: "AF7589", from: "MPL", to: "ORY", departLocal: "2027-03-30T06:55", arriveLocal: "2027-03-30T08:15" }),
  flight({ flightNumber: "AF7689", from: "MPL", to: "CDG", departLocal: "2027-03-30T09:50", arriveLocal: "2027-03-30T11:15" }),
  flight({ flightNumber: "AF7789", from: "MPL", to: "ORY", departLocal: "2027-03-30T10:45", arriveLocal: "2027-03-30T12:05" }),
  flight({ flightNumber: "AF7889", from: "MPL", to: "ORY", departLocal: "2027-03-30T13:20", arriveLocal: "2027-03-30T14:40" }),
  flight({ flightNumber: "AF7989", from: "MPL", to: "CDG", departLocal: "2027-03-30T16:10", arriveLocal: "2027-03-30T17:35" }),
  flight({ flightNumber: "AF8089", from: "MPL", to: "ORY", departLocal: "2027-03-30T19:05", arriveLocal: "2027-03-30T20:25" }),
  flight({ flightNumber: "AF8189", from: "MPL", to: "CDG", departLocal: "2027-03-30T21:15", arriveLocal: "2027-03-30T22:40" }),
];

function montpellierDossier() {
  return buildConciergeDossier({
    firstName: "Camille",
    homeCity: "Paris",
    bookings: [
      {
        id: "stay-0110",
        reference: "TB-2026-0110",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-28",
        end_date: "2027-03-30",
        currency: "EUR",
        total_amount: 0,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
        share_code: null,
      },
    ],
    items: [
      {
        id: "hotel-mpl",
        booking_id: "stay-0110",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-28T00:00:00",
        end_at: "2027-03-30T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "MPL1",
        details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier" },
      },
    ],
    travelers: [{ id: "t1", bookingId: "stay-0110", firstName: "Camille", lastName: "Martin" }],
  });
}

test("recherche_vols panache matin, après-midi et soir, et heure_depart_min garde les vols plus tardifs", async () => {
  const mixed = selectFlightOptions(DAY, { date: "2027-03-30" });
  assert.equal(mixed.length, 6);
  assert.equal(mixed.some((row) => row.departLocal.includes("T06:") || row.departLocal.includes("T09:") || row.departLocal.includes("T10:")), true);
  assert.equal(mixed.some((row) => Number(row.departLocal.slice(11, 13)) >= 12 && Number(row.departLocal.slice(11, 13)) < 18), true);
  assert.equal(mixed.some((row) => Number(row.departLocal.slice(11, 13)) >= 18), true);
  assert.equal(mixed.every((row) => Number(row.departLocal.slice(11, 13)) < 12), false);

  const later = selectFlightOptions(DAY, { date: "2027-03-30", departMin: "12:00" });
  assert.ok(later.length >= 2);
  assert.equal(later.every((row) => row.departLocal.slice(11, 16) >= "12:00"), true);
  assert.equal(later.some((row) => row.departLocal.includes("T06:")), false);

  const morningOnly = selectFlightOptions(DAY.slice(0, 4), { date: "2027-03-30" });
  assert.equal(morningOnly.length, 4);

  const found = await searchConciergeFlights(
    { origin: "Montpellier", destination: "Paris", date: "2027-03-30", departMin: "11:00" },
    {
      search: async () => ({ ok: true, flights: DAY, source: "inject" }),
    }
  );
  assert.equal(found.flights.every((row) => row.departLocal.slice(11, 16) >= "11:00"), true);
  assert.equal(laterDepartMin("Tu as pas des vols après ?", DAY.slice(0, 4)), "10:46");
});

test("la journée locale AeroAPI et la pagination ramènent les vols de l’après-midi", async () => {
  const window = aeroLocalDayWindow("2027-03-30", "MPL");
  assert.equal(window.start, "2027-03-29T22:00:00Z");
  assert.equal(window.end, "2027-03-30T22:00:00Z");

  const pages = [
    {
      scheduled: [
        {
          ident_iata: "AF7489",
          operator_iata: "AF",
          origin_iata: "MPL",
          destination_iata: "ORY",
          scheduled_out: "2027-03-30T04:00:00Z",
          scheduled_in: "2027-03-30T05:20:00Z",
        },
      ],
      links: { next: "/schedules/next?cursor=page2" },
    },
    {
      scheduled: [
        {
          ident_iata: "AF7889",
          operator_iata: "AF",
          origin_iata: "MPL",
          destination_iata: "ORY",
          scheduled_out: "2027-03-30T11:20:00Z",
          scheduled_in: "2027-03-30T12:40:00Z",
        },
        {
          ident_iata: "AF7489",
          operator_iata: "AF",
          origin_iata: "MPL",
          destination_iata: "ORY",
          scheduled_out: "2027-03-30T04:00:00Z",
          scheduled_in: "2027-03-30T05:20:00Z",
        },
      ],
      links: { next: null },
    },
  ];
  let calls = 0;
  const flights = await fetchAeroDaySchedules({
    date: "2027-03-30",
    origin: "MPL",
    destination: "ORY",
    cabin: "economy",
    key: "test",
    fetchImpl: (async () => {
      const payload = pages[Math.min(calls, pages.length - 1)];
      calls += 1;
      return { ok: true, json: async () => payload } as Response;
    }) as typeof fetch,
  });
  assert.equal(calls, 2);
  assert.equal(flights.some((row) => row.flightNumber === "AF7889"), true);
  assert.equal(flights.filter((row) => row.flightNumber === "AF7489").length, 2);
  const unique = selectFlightOptions(flights, { date: "2027-03-30" });
  assert.equal(unique.filter((row) => row.flightNumber === "AF7489").length, 1);
});

test("« J’ai besoin d’un vol aller et retour » reprend Montpellier, les dates et Paris", async () => {
  const dossier = montpellierDossier();
  const history = [
    {
      direction: "inbound" as const,
      body: "Une nuit de plus à l’Hôtel Richer de Belleval à Montpellier du 28 au 30 mars 2027",
      at: NOW.toISOString(),
    },
    {
      direction: "outbound" as const,
      body: "Je regarde la nuit supplémentaire à Montpellier.\nLe Concierge - Travel BA",
      at: NOW.toISOString(),
    },
  ];
  const inferred = inferFlightAsk({
    message: "J’ai besoin d’un vol aller et retour",
    history,
    dossier,
    now: NOW,
  });
  assert.equal(inferred?.origin, "Paris");
  assert.equal(inferred?.destination, "Montpellier");
  assert.equal(inferred?.start, "2027-03-28");
  assert.equal(inferred?.end, "2027-03-30");
  assert.equal(inferred?.roundTrip, true);

  const asked: { origine: string; destination: string; date: string }[] = [];
  const engine = await runConciergeEngine({
    message: "J’ai besoin d’un vol aller et retour",
    dossier,
    history,
    now: NOW,
    searchFlights: async (query) => {
      asked.push({ origine: query.origin, destination: query.destination, date: query.date });
      return {
        ok: true,
        source: "inject",
        flights: DAY.map((row) =>
          flight({
            ...row,
            departLocal: row.departLocal.replace("2027-03-30", query.date),
            arriveLocal: row.arriveLocal.replace("2027-03-30", query.date),
          })
        ),
      };
    },
    generate: async ({ prompt, tools }) => {
      assert.match(prompt, /Paris → Montpellier/);
      assert.match(prompt, /2027-03-28/);
      assert.match(prompt, /Ne demande pas le trajet/);
      const vols = await tools.recherche_vols({
        origine: "",
        destination: "",
        date: "",
      });
      return { text: vols.dit };
    },
  });
  assert.equal(asked[0]?.origine, "Paris");
  assert.equal(asked[0]?.destination, "Montpellier");
  assert.equal(asked[0]?.date, "2027-03-28");
  assert.match(engine.reply, /\*Vols directs Paris → Montpellier\*/);
  assert.equal(/Quel trajet souhaitez-vous/.test(engine.reply), false);

  const phase = await planPhase2({
    phone: "+33601020304",
    message: "J’ai besoin d’un vol aller et retour",
    dossier,
    history,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    searchFlights: async () => ({ ok: true, flights: DAY, source: "inject" }),
  });
  assert.match(phase.turn.text, /Paris → Montpellier|Montpellier/);
  assert.match(phase.turn.text, /28 mars 2027/);
  assert.equal(/Quel trajet souhaitez-vous, à quelles dates, et pour combien de voyageurs/.test(phase.turn.text), false);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
});

test("la signature unique ferme chaque réponse, sans tournure technique", () => {
  const short = packBubbles({
    text: "Oui, le Grand Lounge Elite dispose de douches.",
    opening: false,
    firstName: "Camille",
    lang: "fr",
  });
  assert.equal(short.length, 1);
  assert.match(short[0], /douches\.\nLe Concierge - Travel BA$/);
  assert.equal((short[0].match(/Le Concierge/g) || []).length, 1);

  const resigned = withConciergeSignature("Oui, le Grand Lounge Elite dispose de douches.\nLe Concierge - Travel BA");
  assert.equal(resigned, "Oui, le Grand Lounge Elite dispose de douches.\n\nLe Concierge - Travel BA");
  assert.equal((resigned.match(/Le Concierge/g) || []).length, 1);

  const blocked = filterEngineReply({
    text: "Les horaires ne remontent pas pour le moment.",
    dossier: montpellierDossier(),
    history: [],
    corpus: "",
  });
  assert.equal(blocked.blocked, true);
  assert.equal(/remontent|salon partenaire|moins spectaculaire/i.test(blocked.text), false);

  const salon = filterEngineReply({
    text: "Le salon partenaire est moins spectaculaire qu’un grand salon.",
    dossier: montpellierDossier(),
    history: [],
    corpus: "",
  });
  assert.equal(salon.blocked, true);

  assert.match(CONCIERGE_SKILL_MD, /heure_depart_min/);
  assert.match(CONCIERGE_SKILL_MD, /aéroport international de Mexico/);
  assert.match(CONCIERGE_SKILL_MD, /J’ai besoin d’un vol aller et retour/);
  assert.match(CONCIERGE_SKILL_MD, /\*Vols directs Ville départ → Ville arrivée\*/);
  assert.match(CONCIERGE_SKILL_MD, /\*Nom de l’hôtel\* — Ville/);
});

test("les photos d’hôtel partent en média, sans URL brute ni légende orpheline", async () => {
  const hotels = hotelOptionsFromOffers(
    offersFromLeAvailability(
      [
        {
          hotel_id: 7,
          hotel_name: "Hôtel Richer de Belleval",
          is_available: true,
          hotel_info: { location: "Montpellier, France", images: [] },
          room_types: [
            {
              name: "Chambre Classique",
              description: "Chambre calme sur cour.",
              interior_size: 28,
              bed_type: "Queen",
              images: [{ url: "https://d13bre0qp8legl.cloudfront.net/classique.jpg" }],
              rates: [{ total_to_book: 305, currency_code: "EUR", can_cancel: true, cancellation_policy: "Free cancellation" }],
            },
            {
              name: "Chambre Supérieure",
              description: "Chambre plus spacieuse, vue jardin.",
              interior_size: 39,
              bed_type: "King",
              view: "Garden",
              amenities: ["Baignoire"],
              images: [{ url: "https://d13bre0qp8legl.cloudfront.net/superieure.jpg" }],
              rates: [{ total_to_book: 390, currency_code: "EUR", can_cancel: true, cancellation_policy: "Free cancellation" }],
            },
          ],
        },
      ],
      "Montpellier"
    ),
    "2027-03-28",
    "2027-03-30"
  );
  const classic = hotels.find((row) => /classique/i.test(row.roomLabel || ""));
  const superior = hotels.find((row) => /supérieure|superieure/i.test(row.roomLabel || ""));
  assert.match(classic?.description || "", /calme|cour/i);
  assert.match(superior?.description || "", /39/);
  assert.match(superior?.description || "", /spacieuse|jardin|baignoire/i);
  assert.equal(
    hotelPhotoCaption("https://d13bre0qp8legl.cloudfront.net/superieure.jpg", hotels),
    "*Chambre Supérieure (39 m²)* — Hôtel Richer de Belleval"
  );
  assert.equal(
    stripHotelImageUrls("Voici les photos.\nhttps://d13bre0qp8legl.cloudfront.net/classique.jpg"),
    "Voici les photos."
  );
  assert.equal(formatWhatsappText("Photo https://cdn.example/room.webp").includes("http"), false);

  const inserted: { body: string; media_url?: string | null }[] = [];
  const sent: { body: string; mediaUrl?: string | null }[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-photo", first_name: "Camille", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Camille", bookings: [], items: [] };
    },
    async insertMessage(row) {
      inserted.push({ body: row.body, media_url: row.media_url });
      return { id: `m${inserted.length}` };
    },
    async insertRequest() {},
  };
  const params = {
    MessageSid: "SM-photo",
    From: "whatsapp:+33600000000",
    To: "whatsapp:+33756841315",
    Body: "Tu as les photos des chambres ?",
  };
  await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    now: NOW,
    bubbleDelayMs: 0,
    burstWaitMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "live" },
    fetchImpl: async () => new Response("img", { status: 200, headers: { "content-type": "image/jpeg" } }),
    store,
    send: async (message) => {
      sent.push({ body: message.body, mediaUrl: message.mediaUrl });
      if (message.mediaUrl?.includes("superieure")) return { ok: false, detail: "media rejected" };
      return { ok: true, sid: `SMout${sent.length}` };
    },
  });
  assert.equal(sent.some((row) => /cloudfront\.net|\.jpg/i.test(row.body)), false);
  assert.equal(sent.some((row) => row.body.includes("Photo de l’hôtel.") && !row.mediaUrl), false);
  assert.equal(inserted.some((row) => row.body.includes("Photo de l’hôtel.") && !row.media_url), false);
});

test("deux messages à 11 s ne renvoient pas la réponse déjà partie", async () => {
  const history: { direction: "inbound" | "outbound"; body: string; twilio_sid: string | null; created_at: string }[] = [];
  const sent: string[] = [];
  const store: WhatsappStore = {
    async findBySid(sid) {
      return history.some((row) => row.twilio_sid === sid);
    },
    async customersByPhone() {
      return [{ id: "cust-burst", first_name: "Camille", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Camille", bookings: [], items: [] };
    },
    async insertMessage(row) {
      history.push({
        direction: row.direction,
        body: row.body,
        twilio_sid: row.twilio_sid,
        created_at: new Date().toISOString(),
      });
      return { id: `m${history.length}` };
    },
    async insertRequest() {},
    async conversationHistory() {
      return history;
    },
  };
  const post = async (sid: string, body: string, reply: string) => {
    const params = {
      MessageSid: sid,
      From: "whatsapp:+33600000000",
      To: "whatsapp:+33756841315",
      Body: body,
    };
    await receiveWhatsappWebhook({
      url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
      signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
      params,
      authToken: "twilio-test-token",
      now: NOW,
      bubbleDelayMs: 0,
      burstWaitMs: 0,
      autoreply: true,
      env: { CONCIERGE_ENGINE: "live" },
      store,
      send: async (message) => {
        sent.push(message.body);
        return { ok: true, sid: `SMout${sent.length}` };
      },
    });
    void reply;
  };
  const first = post("SM-douche", "Je peux prendre une douche ?", "Oui, le salon dispose de douches.");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = post("SM-salon", "Le salon est à proximité de l’embarquement ?", "Oui, le salon dispose de douches.");
  await Promise.all([first, second]);
  const showerReplies = sent.filter((body) => /douche/i.test(body));
  assert.ok(showerReplies.length <= 1, sent.join(" | "));
  assert.equal(replyRepeatsPrevious("Oui, le salon dispose de douches.\nLe Concierge - Travel BA", "Oui, le salon dispose de douches.\n\nLe Concierge - Travel BA"), true);
  const release = await acquirePhoneTurn("+33600000000");
  release();
});

test("les gabarits hôtel et vol restent aérés, sans URL ni backtick", () => {
  const hotel = hotelOfferText({
    destination: "Montpellier",
    checkIn: "2027-03-28",
    checkOut: "2027-03-30",
    hotels: [
      {
        id: "classic",
        hotelName: "Hôtel Richer de Belleval",
        city: "Montpellier",
        roomLabel: "Chambre Classique",
        currency: "EUR",
        total: 390,
        perNight: 195,
        nights: 2,
        benefits: ["Petit-déjeuner pour deux", "Surclassement prioritaire"],
        cancellation: "Annulation gratuite jusqu’au 20 mars 2027",
        freeCancellation: true,
        roomArea: "28 m2",
        roomBed: "Lit queen size",
        roomOutlook: "Vue cour",
        description: "Chambre calme.",
      },
      {
        id: "superior",
        hotelName: "Hôtel Richer de Belleval",
        city: "Montpellier",
        roomLabel: "Chambre Supérieure",
        currency: "EUR",
        total: 520,
        perNight: 260,
        nights: 2,
        benefits: ["Petit-déjeuner pour deux"],
        cancellation: "Annulation gratuite jusqu’au 20 mars 2027",
        freeCancellation: true,
        roomArea: "39 m2",
        roomBed: "Lit king size",
        roomOutlook: "Vue jardin",
        description: "Chambre spacieuse.",
      },
    ],
    lang: "fr",
    rooms: 1,
    adults: 2,
  });
  assert.match(hotel, /^\*Hôtel Richer de Belleval\* — Montpellier\nDu 28 au 30 mars 2027 · 1 chambre, 2 adultes\n\n\*1\. Chambre Classique \(28 m²\) — /);
  assert.match(hotel, /\*2\. Chambre Supérieure \(39 m²\) — /);
  assert.match(hotel, /Lit queen size · Vue cour · Chambre calme\./);
  assert.match(hotel, /_Inclus avec Travel BA :_ Petit-déjeuner pour deux, Surclassement prioritaire\./);
  assert.match(hotel, /_Conditions :_ Annulation gratuite jusqu’au 20 mars 2027/);
  assert.match(hotel, /Souhaitez-vous que je demande la disponibilité sur l’une de ces catégories \?/);
  assert.match(hotel, /\n\n\*2\./);
  assert.equal(/cloudfront\.net|https?:\/\//i.test(hotel), false);

  const flights = formatFlightOfferText({
    origin: "Paris",
    destination: "Montpellier",
    date: "2027-03-28",
    returnDate: "2027-03-30",
    sens: "aller",
    lang: "fr",
    flights: [
      flight({ flightNumber: "AF7460", from: "CDG", to: "MPL", departLocal: "2027-03-28T07:30", arriveLocal: "2027-03-28T08:55" }),
      flight({ flightNumber: "AF7462", from: "CDG", to: "MPL", departLocal: "2027-03-28T08:50", arriveLocal: "2027-03-28T10:10" }),
      flight({ flightNumber: "AF7464", from: "CDG", to: "MPL", departLocal: "2027-03-28T13:15", arriveLocal: "2027-03-28T14:40" }),
      flight({ flightNumber: "AF7468", from: "CDG", to: "MPL", departLocal: "2027-03-28T20:15", arriveLocal: "2027-03-28T21:40" }),
    ],
  });
  assert.match(flights, /^\*Vols directs Paris → Montpellier\*\n/);
  assert.match(flights, /\*Matin\*\n• 07h30 → 08h55 · Air France AF7460 \(CDG\)\n• 08h50 → 10h10 · Air France AF7462 \(CDG\)/);
  assert.match(flights, /\*Après-midi\*\n• 13h15 → 14h40 · Air France AF7464 \(CDG\)/);
  assert.match(flights, /\*Soir\*\n• 20h15 → 21h40 · Air France AF7468 \(CDG\)/);
  assert.match(flights, /Quel horaire préférez-vous pour l’aller \? Je vous propose ensuite le retour du /);
  assert.match(flights, /\n\n\*Matin\*/);
  assert.equal(flights.includes("`"), false);

  const packed = packBubbles({ text: `${hotel}\n\n${flights}`, opening: false, firstName: "Camille", lang: "fr" });
  assert.match(packed[0], /\n\n\*Matin\*/);
  assert.match(packed[0], /\nLe Concierge - Travel BA$/);

  const formatted = formatWhatsappText("*Vols directs Paris → Montpellier*\n\n*Matin*\n• 07h30 → 08h55 · Air France `AF7460` (CDG)\n\nhttps://d13bre0qp8legl.cloudfront.net/room.jpg");
  assert.match(formatted, /\n\n\*Matin\*/);
  assert.match(formatted, /AF7460/);
  assert.equal(formatted.includes("`"), false);
  assert.equal(formatted.includes("cloudfront.net"), false);

  const kept = filterEngineReply({
    text: flights,
    dossier: montpellierDossier(),
    history: [],
    corpus: flights,
  });
  assert.equal(kept.blocked, false);
  assert.match(kept.text, /\n\n\*Après-midi\*/);
});


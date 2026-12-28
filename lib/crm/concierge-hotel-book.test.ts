import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { buildConciergeDossier } from "./whatsapp-concierge";
import {
  asksHotelBook,
  asksHotelBookFollowup,
  asksSameBookedCategory,
  hotelBookConfirmCopy,
  hotelBookErrorCopy,
  hotelBookIdempotencyKey,
  hotelBookRecap,
  hotelBookResumeAsk,
  isHotelBookNudge,
  parseHotelPayChoice,
  planHotelBookTurn,
  isHotelDemonstrative,
  matchQuotedHotelRoom,
} from "./concierge-hotel-book";
import { runConciergeHotelBook } from "./concierge-hotel-book-run";
import type { HotelStayOption } from "./concierge-hotel-search";
import type { HotelStaySearchFn } from "./concierge-hotel-search";

const NOW = new Date("2026-12-27T10:00:00Z");
const ACCESS = {
  hotel_booking_enabled: true,
  hotel_demo: false,
  hotel_direct_live: true,
  hotel_le_api_booking: true,
};

const ROOM: HotelStayOption = {
  id: "classique",
  hotelName: "Hôtel Richer de Belleval",
  city: "Montpellier",
  roomLabel: "Chambre Classique",
  currency: "EUR",
  total: 420,
  perNight: 420,
  nights: 1,
  benefits: ["Petit-déjeuner quotidien pour deux personnes"],
  cancellation: "Annulation gratuite jusqu’au 26 mars 2027",
  freeCancellation: true,
};

const SUPERIOR: HotelStayOption = {
  ...ROOM,
  id: "superieure",
  roomLabel: "Chambre Supérieure",
  total: 510,
};

function dossier() {
  return buildConciergeDossier({ firstName: "Benjamin", bookings: [] });
}

function brief() {
  return {
    phone: "+33601020304",
    destination: "Montpellier",
    start: "2027-03-28",
    end: "2027-03-29",
    travellers: 2,
    budget: null,
    wishes: null,
    stage: "ready" as const,
    hotelPick: [ROOM, SUPERIOR],
  };
}

test("le choix d’une chambre demande le règlement, sans réserver", () => {
  assert.equal(asksHotelBook("Prends-moi la Chambre Classique le 28 mars"), true);
  assert.equal(asksHotelBook("Réserve la Supérieure"), true);
  assert.equal(asksHotelBook("Quel tarif pour le Bristol à Paris ?"), false);
  const plan = planHotelBookTurn({
    message: "Prends-moi la Chambre Classique le 28 mars",
    hotels: [ROOM, SUPERIOR],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(plan.kind, "recap");
  if (plan.kind !== "recap") return;
  assert.match(plan.reply, /Hôtel Richer de Belleval/);
  assert.match(plan.reply, /Chambre Classique/);
  assert.match(plan.reply, /420 €/);
  assert.equal(plan.reply.includes("420,00"), false);
  assert.match(plan.reply, /_Inclus avec Travel BA :_\n• Petit-déjeuner/);
  assert.match(plan.reply, /Annulation/);
  assert.match(plan.reply, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(plan.reply.includes("cloudfront"), false);
  assert.equal(/little emperors|myler|expedia|ratehawk/i.test(plan.reply), false);
});

test("sans confirmation du règlement, rien n’est exécuté", () => {
  const recap = planHotelBookTurn({
    message: "Réserve la Supérieure",
    hotels: [ROOM, SUPERIOR],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(recap.kind, "recap");
  if (recap.kind !== "recap") return;
  const again = planHotelBookTurn({
    message: "oui",
    hotels: [ROOM, SUPERIOR],
    pending: recap.pending,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(again.kind, "ask-pay");
});

test("le compte agence et la carte sont reconnus, un numéro de carte est refusé", () => {
  assert.equal(parseHotelPayChoice("sur mon compte"), "agency");
  assert.equal(parseHotelPayChoice("par l’agence"), "agency");
  assert.equal(parseHotelPayChoice("compte agence"), "agency");
  assert.equal(parseHotelPayChoice("Agence"), "agency");
  assert.equal(parseHotelPayChoice("par carte bancaire"), "card");
  assert.equal(parseHotelPayChoice("CB"), "card");
  const pending = planHotelBookTurn({
    message: "Réserve la Supérieure",
    hotels: [ROOM, SUPERIOR],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(pending.kind, "recap");
  if (pending.kind !== "recap") return;
  const agency = planHotelBookTurn({
    message: "sur mon compte",
    hotels: [ROOM, SUPERIOR],
    pending: pending.pending,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(agency.kind, "execute");
  if (agency.kind === "execute") assert.equal(agency.pay, "agency");
  const card = planHotelBookTurn({
    message: "par CB",
    hotels: [ROOM, SUPERIOR],
    pending: pending.pending,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(card.kind, "execute");
  if (card.kind === "execute") assert.equal(card.pay, "card");
  const pan = planHotelBookTurn({
    message: "4242424242424242",
    hotels: [ROOM, SUPERIOR],
    pending: pending.pending,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(pan.kind, "refuse-card");
  if (pan.kind === "refuse-card") {
    assert.match(pan.reply, /Aucun numéro de carte/);
    assert.equal(pan.reply.includes("4242"), false);
  }
});

test("la faute eclassique retient la Chambre Classique, sans catalogue", () => {
  const plan = planHotelBookTurn({
    message: "Prend moi chambre eclassique le 28 mars ausssi refait une réservation",
    hotels: [ROOM, SUPERIOR],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
    bookedRoom: "Chambre Classique",
    bookedWhen: "du 29 au 30 mars 2027",
  });
  assert.equal(plan.kind, "recap");
  if (plan.kind !== "recap") return;
  assert.match(plan.reply, /Chambre Classique/);
  assert.match(plan.reply, /Pour la nuit déjà réservée du 29 au 30 mars 2027, vous avez une Chambre Classique/);
  assert.match(plan.reply, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
});

test("sans accès autonome, la demande part à l’équipe", () => {
  const plan = planHotelBookTurn({
    message: "Réserve la Chambre Classique",
    hotels: [ROOM],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: { hotel_booking_enabled: false },
    now: NOW,
  });
  assert.equal(plan.kind, "handoff");
  if (plan.kind === "handoff") assert.match(plan.reply, /équipe Travel BA/);
});

test("hors euros, seul le règlement autorisé est proposé", () => {
  const usd = { ...ROOM, currency: "USD" };
  const text = hotelBookRecap({
    hotel: usd,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    methods: ["card"],
  });
  assert.match(text, /carte bancaire/);
  assert.equal(/agence sur votre compte/.test(text), false);
});

test("l’erreur fournisseur sort sans jargon", () => {
  const text = hotelBookErrorCopy("Little Emperors: rate expired");
  assert.equal(/little emperors|myler|expedia|ratehawk|api/i.test(text), false);
  assert.match(text, /n’est plus disponible|n’a pas abouti/);
});

test("la clé d’idempotence reste stable dans la fenêtre courte", () => {
  const a = hotelBookIdempotencyKey({
    customerId: "c1",
    hotelName: "Hôtel Richer de Belleval",
    roomLabel: "Chambre Classique",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    nowMs: NOW.getTime(),
  });
  const b = hotelBookIdempotencyKey({
    customerId: "c1",
    hotelName: "Hôtel Richer de Belleval",
    roomLabel: "Chambre Classique",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    nowMs: NOW.getTime() + 60_000,
  });
  const c = hotelBookIdempotencyKey({
    customerId: "c1",
    hotelName: "Hôtel Richer de Belleval",
    roomLabel: "Chambre Classique",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    nowMs: NOW.getTime() + 16 * 60_000,
  });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("le Concierge récapitule puis réserve sur le compte, sans catalogue", async () => {
  let booked = 0;
  const searchHotels: HotelStaySearchFn = async () => ({ ok: true, hotels: [ROOM, SUPERIOR], source: "inject" });
  const first = await planPhase2({
    phone: "+33601020304",
    message: "Quel tarif pour l’hôtel Richer à Montpellier du 28 au 29 mars, 2 adultes ?",
    dossier: dossier(),
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    searchHotels,
    hotelAccess: ACCESS,
  });
  const second = await planPhase2({
    phone: "+33601020304",
    message: "Prends-moi la Chambre Classique le 28 mars",
    dossier: dossier(),
    history: [
      { direction: "inbound", body: "Quel tarif pour l’hôtel Richer à Montpellier du 28 au 29 mars, 2 adultes ?", at: NOW.toISOString() },
      { direction: "outbound", body: first.turn.text, at: NOW.toISOString() },
    ],
    brief: first.brief,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    searchHotels,
    hotelAccess: ACCESS,
    bookHotel: async () => {
      booked += 1;
      return { ok: true, reply: "réservé", booked: true, confirmation: "ABC" };
    },
  });
  assert.equal(booked, 0);
  assert.match(second.turn.text, /Chambre Classique/);
  assert.match(second.turn.text, /carte bancaire \(CB\)/);
  assert.equal(second.turn.hotelCatalog, undefined);
  assert.equal((second.turn.mediaUrls || []).length, 0);
  assert.equal(second.brief?.hotelBook?.awaitingPay, true);

  const third = await planPhase2({
    phone: "+33601020304",
    message: "sur mon compte",
    dossier: dossier(),
    brief: second.brief,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    hotelAccess: ACCESS,
    bookHotel: async ({ pay }) => {
      booked += 1;
      assert.equal(pay, "agency");
      return {
        ok: true,
        booked: true,
        confirmation: "TB-HOTEL-1",
        reply: "Votre réservation est confirmée.\nConfirmation TB-HOTEL-1.",
      };
    },
  });
  assert.equal(booked, 1);
  assert.match(third.turn.text, /confirmée/);
  assert.match(third.turn.text, /TB-HOTEL-1/);
});

test("le parcours carte envoie le lien, sans numéro", async () => {
  const recap = await planPhase2({
    phone: "+33601020304",
    message: "Réserve la Chambre Classique",
    dossier: dossier(),
    brief: brief(),
    now: NOW,
    hotelAccess: ACCESS,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  const card = await planPhase2({
    phone: "+33601020304",
    message: "par carte bancaire",
    dossier: dossier(),
    brief: recap.brief,
    now: NOW,
    hotelAccess: ACCESS,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    bookHotel: async ({ pay }) => {
      assert.equal(pay, "card");
      return {
        ok: true,
        booked: false,
        confirmation: null,
        reply: "Pour régler par carte bancaire, ouvrez ce lien sécurisé. Aucun numéro de carte n’est demandé dans cet échange.\nhttps://travelba.fr/e/c/TESTCODE",
      };
    },
  });
  assert.match(card.turn.text, /lien sécurisé/);
  assert.match(card.turn.text, /Aucun numéro de carte/);
  assert.equal(/\d{13,19}/.test(card.turn.text.replace(/\s/g, "")), false);
});

test("un second appel identique ne réserve pas deux fois", async () => {
  let opens = 0;
  const stays: { phase: string; state: { hotelName: string; confirmation: string }; created_at: string }[] = [];
  const admin = {
    from(table: string) {
      const api = {
        select() {
          return api;
        },
        eq() {
          return api;
        },
        gte() {
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return Promise.resolve({ data: table === "crm_hotel_direct_stays" ? stays : [], error: null });
        },
      };
      return api;
    },
  };
  const customer = {
    id: "07b9dde3-de59-4b1a-88b7-03a6e23e98a6",
    first_name: "Benjamin",
    last_name: "Boukris",
    email: "benjamin@example.com",
    ...ACCESS,
  };
  const pending = {
    hotelName: ROOM.hotelName,
    city: ROOM.city,
    roomLabel: ROOM.roomLabel || "",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    total: ROOM.total,
    currency: "EUR",
    benefits: ROOM.benefits,
    cancellation: ROOM.cancellation,
    askedAt: NOW.toISOString(),
    awaitingPay: true,
  };
  const deps = {
    admin: admin as never,
    nowMs: NOW.getTime(),
    loadOffers: async () => [
      {
        account: "little_emperors" as const,
        hotelName: ROOM.hotelName,
        city: ROOM.city,
        roomLabel: ROOM.roomLabel,
        proposed: 420,
        currency: "EUR",
        benefits: ROOM.benefits,
        freeCancellation: true,
        cancellation: ROOM.cancellation,
      },
    ],
    saveOffer: async () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    openStay: async () => {
      opens += 1;
      stays.push({
        phase: "confirmed",
        state: { hotelName: ROOM.hotelName, confirmation: "ONCE" },
        created_at: NOW.toISOString(),
      });
      return {
        ok: true as const,
        view: {
          id: "stay",
          label: "Confirmée",
          hotelName: ROOM.hotelName,
          city: ROOM.city,
          dates: "Du 28 au 29 mars 2027",
          room: ROOM.roomLabel || "",
          amount: "420 €",
          confirmation: "ONCE",
          cancel: "cancel" as const,
          conditions: "",
          reason: "",
          dossier: "TB-2027-0001",
        },
      };
    },
  };
  const first = await runConciergeHotelBook({ customer, pending, pay: "agency", deps });
  const second = await runConciergeHotelBook({ customer, pending, pay: "agency", deps });
  assert.equal(first.booked, true);
  assert.equal(second.booked, true);
  assert.equal(opens, 1);
  assert.match(second.reply, /ONCE/);
});

test("un client non éligible n’appelle pas la réservation", async () => {
  let opens = 0;
  const result = await runConciergeHotelBook({
    customer: {
      id: "c1",
      first_name: "Camille",
      last_name: "Martin",
      email: "camille@example.com",
      hotel_booking_enabled: false,
    },
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: ROOM.roomLabel || "",
      checkIn: "2027-03-28",
      checkOut: "2027-03-29",
      total: 420,
      currency: "EUR",
      benefits: [],
      cancellation: "",
      askedAt: NOW.toISOString(),
      awaitingPay: true,
    },
    pay: "agency",
    deps: {
      openStay: async () => {
        opens += 1;
        return { ok: false as const, message: "non" };
      },
    },
  });
  assert.equal(opens, 0);
  assert.equal(result.booked, false);
  assert.match(result.reply, /équipe Travel BA/);
});

test("un démonstratif sans citation ne reprend pas la chambre déjà choisie", () => {
  assert.equal(isHotelDemonstrative("Celle ci"), true);
  const plan = planHotelBookTurn({
    message: "Celle ci",
    hotels: [ROOM, SUPERIOR],
    chosen: ROOM,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(plan.kind, "need-room");
  const quoted = planHotelBookTurn({
    message: "Celle ci",
    hotels: [ROOM, SUPERIOR],
    chosen: ROOM,
    quoted: "*2. Chambre Supérieure — 510 €*",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(quoted.kind, "recap");
  if (quoted.kind === "recap") assert.match(quoted.reply, /Chambre Supérieure/);
  assert.equal(matchQuotedHotelRoom("*2. Chambre Supérieure — 510 €*", [ROOM, SUPERIOR])?.id, "superieure");
});

const LIVE_ROOMS: HotelStayOption[] = [
  { ...ROOM, id: "classic", roomLabel: "Chambre Classique", total: 305, perNight: 305, photos: ["https://cdn.example/classique.jpg"] },
  { ...ROOM, id: "superior", roomLabel: "Chambre Supérieure", total: 350, perNight: 350, photos: ["https://cdn.example/superieure.jpg"] },
  { ...ROOM, id: "executive", roomLabel: "Chambre Exécutive", total: 405, perNight: 405, photos: ["https://cdn.example/executive.jpg"] },
  { ...ROOM, id: "junior", roomLabel: "Suite Junior", total: 615, perNight: 615, photos: ["https://cdn.example/junior.jpg"] },
];

function benjaminDossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mx",
        reference: "TB-2026-0075",
        title: "Mayakoba · Isla Holbox · Acapulco",
        destination: "Nice",
        start_date: "2026-12-15",
        end_date: "2026-12-29",
        currency: "EUR",
        total_amount: 1000,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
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
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

function signatureCount(text: string) {
  return (text.match(/Le Concierge - Travel BA/g) || []).length;
}

test("Benjamin : Celle ci récapitule, Agence réserve vraiment", async () => {
  const searchHotels: HotelStaySearchFn = async () => ({ ok: true, hotels: LIVE_ROOMS, source: "inject" });
  const brief = {
    phone: "+33601020304",
    destination: "Montpellier",
    start: "2027-03-28",
    end: "2027-03-29",
    travellers: 2,
    budget: null,
    wishes: null,
    stage: "ready" as const,
    hotelPick: LIVE_ROOMS,
  };
  const history = [
    { direction: "inbound" as const, body: "Prend moi chambre eclassique le 28 mars ausssi refait une réservation", at: NOW.toISOString() },
    { direction: "outbound" as const, body: "Quelle catégorie souhaitez-vous retenir pour la nuit supplémentaire ?", at: NOW.toISOString() },
  ];
  const catalog = await planPhase2({
    phone: "+33601020304",
    message: "Refait moi la proposition",
    dossier: benjaminDossier(),
    history,
    brief,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => ({ text: "Voici les catégories." }),
    searchHotels,
    hotelAccess: ACCESS,
  });
  assert.match(catalog.turn.text, /Chambre Classique/);
  const recap = await planPhase2({
    phone: "+33601020304",
    message: "Celle ci",
    quoted: "*1. Chambre Classique — 305 €*",
    dossier: benjaminDossier(),
    history: [
      ...history,
      { direction: "inbound", body: "Refait moi la proposition", at: NOW.toISOString() },
      { direction: "outbound", body: catalog.turn.text, at: NOW.toISOString() },
    ],
    brief: catalog.brief || brief,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("Celle ci doit récapituler sans le moteur");
    },
    hotelAccess: ACCESS,
  });
  assert.match(recap.turn.text, /Chambre Classique/);
  assert.match(recap.turn.text, /305 €/);
  assert.match(recap.turn.text, /Pour la nuit déjà réservée du 29 au 30 mars 2027, vous avez une Chambre Classique/);
  assert.match(recap.turn.text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(signatureCount(recap.turn.text), 1);
  assert.match(recap.turn.text, /\nLe Concierge - Travel BA$/);
  assert.equal(recap.brief?.hotelBook?.awaitingPay, true);
  assert.match(recap.brief?.hotelBook?.roomLabel || "", /Classique/i);
  assert.equal(recap.brief?.hotelBook?.checkIn, "2027-03-28");
  assert.equal(recap.brief?.hotelBook?.checkOut, "2027-03-29");

  let opened: { payMethod?: string; hotel?: string; room?: string; checkIn?: string; checkOut?: string } = {};
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "Agence",
    dossier: benjaminDossier(),
    history: [
      ...history,
      { direction: "inbound", body: "Celle ci", at: NOW.toISOString() },
      { direction: "outbound", body: recap.turn.text, at: NOW.toISOString() },
    ],
    brief: recap.brief,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("Agence doit réserver sans le moteur");
    },
    hotelAccess: ACCESS,
    bookHotel: async ({ pending, pay }) => {
      opened = {
        payMethod: pay,
        hotel: pending.hotelName,
        room: pending.roomLabel,
        checkIn: pending.checkIn,
        checkOut: pending.checkOut,
      };
      return {
        ok: true,
        booked: true,
        confirmation: "MPL-305",
        reply: "Votre réservation est confirmée.\n*Hôtel Richer de Belleval*\nChambre Classique\nDu 28 au 29 mars 2027\n305 €\nConfirmation MPL-305.",
      };
    },
  });
  assert.equal(opened.payMethod, "agency");
  assert.match(opened.hotel || "", /Richer de Belleval/);
  assert.match(opened.room || "", /Classique/i);
  assert.equal(opened.checkIn, "2027-03-28");
  assert.equal(opened.checkOut, "2027-03-29");
  assert.match(booked.turn.text, /confirmée/);
  assert.match(booked.turn.text, /MPL-305/);
  assert.equal(signatureCount(booked.turn.text), 1);
  assert.match(booked.turn.text, /\nLe Concierge - Travel BA$/);
  assert.equal(/Rien n’est réservé|Souhaitez-vous que je transmette|équipe Travel BA finalise/i.test(booked.turn.text), false);
  assert.equal(booked.turn.handoff, null);
});

test("Agence sans hotelBook persisté recote l’offre du récapitulatif", async () => {
  let pay: string | null = null;
  const recapText =
    "*Hôtel Richer de Belleval* — Montpellier\nChambre Classique\nDu 28 au 29 mars 2027\n305 €\n\nSouhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?\n\nLe Concierge - Travel BA";
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "Agence",
    dossier: benjaminDossier(),
    history: [{ direction: "outbound", body: recapText, at: NOW.toISOString() }],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
      hotelBook: null,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    hotelAccess: ACCESS,
    bookHotel: async (input) => {
      pay = input.pay;
      assert.equal(input.pending.checkIn, "2027-03-28");
      assert.equal(input.pending.checkOut, "2027-03-29");
      assert.match(input.pending.roomLabel, /Classique/i);
      return {
        ok: true,
        booked: true,
        confirmation: "RECUP",
        reply: "Votre réservation est confirmée.\nConfirmation RECUP.",
      };
    },
  });
  assert.equal(pay, "agency");
  assert.match(booked.turn.text, /RECUP/);
  assert.equal(signatureCount(booked.turn.text), 1);
});

test("Celle ci cité retient la bulle, persiste hotelBook et rappelle la nuit déjà réservée", async () => {
  const recap = await planPhase2({
    phone: "+33601020304",
    message: "Celle ci",
    quoted: "*3. Chambre Exécutive — 405 €*",
    dossier: benjaminDossier(),
    history: [
      { direction: "inbound", body: "Prend moi chambre eclassique le 28 mars", at: NOW.toISOString() },
      { direction: "outbound", body: "*1. Chambre Classique — 305 €*", at: NOW.toISOString() },
      { direction: "outbound", body: "*3. Chambre Exécutive — 405 €*", at: NOW.toISOString() },
    ],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
      hotelChosen: LIVE_ROOMS[0],
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("une citation de chambre ne doit pas relancer le moteur");
    },
    hotelAccess: ACCESS,
  });
  assert.match(recap.turn.text, /Chambre Exécutive/);
  assert.match(recap.turn.text, /405 €/);
  assert.match(recap.turn.text, /Pour la nuit déjà réservée du 29 au 30 mars 2027, vous avez une Chambre Classique/);
  assert.equal(recap.brief?.hotelChosen?.roomLabel || "", LIVE_ROOMS[2]?.roomLabel);
  assert.equal(recap.brief?.hotelBook?.awaitingPay, true);
  assert.match(recap.brief?.hotelBook?.roomLabel || "", /Exécutive|executive/i);
  assert.equal(signatureCount(recap.turn.text), 1);
});

test("Celle ci sans citation demande la catégorie au lieu de reprendre une ancienne chambre", async () => {
  const asked = await planPhase2({
    phone: "+33601020304",
    message: "Celle ci",
    dossier: benjaminDossier(),
    history: [{ direction: "inbound", body: "Prend moi chambre eclassique le 28 mars", at: NOW.toISOString() }],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
      hotelChosen: LIVE_ROOMS[0],
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("Celle ci sans citation ne doit pas relancer le moteur");
    },
    hotelAccess: ACCESS,
  });
  assert.match(asked.turn.text, /quelle catégorie parmi les options proposées souhaitez-vous retenir/i);
  assert.equal(/par l’agence sur votre compte/.test(asked.turn.text), false);
  assert.equal(asked.brief?.hotelBook ?? null, null);
});

test("Agence relit le récapitulatif même si une autre chambre avait été citée plus tôt", async () => {
  let room = "";
  const recapText =
    "*Hôtel Richer de Belleval* — Montpellier\nChambre Exécutive\nDu 28 au 29 mars 2027\n405 €\n\nSouhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?\n\nLe Concierge - Travel BA";
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "Agence",
    dossier: benjaminDossier(),
    history: [
      { direction: "inbound", body: "Prend moi chambre eclassique le 28 mars", at: NOW.toISOString() },
      { direction: "outbound", body: recapText, at: NOW.toISOString() },
    ],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
      hotelChosen: LIVE_ROOMS[0],
      hotelBook: null,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    hotelAccess: ACCESS,
    bookHotel: async (input) => {
      room = input.pending.roomLabel;
      assert.equal(input.pay, "agency");
      return {
        ok: true,
        booked: true,
        confirmation: "EXE-405",
        reply: "Votre réservation est confirmée.\nConfirmation EXE-405.",
      };
    },
  });
  assert.match(room, /Exécutive|executive/i);
  assert.match(booked.turn.text, /EXE-405/);
});

test("une erreur de réservation reste une seule réponse, sans double signature", async () => {
  const recap = await planPhase2({
    phone: "+33601020304",
    message: "Réserve la Chambre Classique",
    dossier: benjaminDossier(),
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
    },
    now: NOW,
    hotelAccess: ACCESS,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  const failed = await planPhase2({
    phone: "+33601020304",
    message: "Agence",
    dossier: benjaminDossier(),
    brief: recap.brief,
    now: NOW,
    hotelAccess: ACCESS,
    engineEnv: { CONCIERGE_ENGINE: "off" },
    bookHotel: async () => ({
      ok: false,
      booked: false,
      confirmation: null,
      reply: "Ce tarif n’est plus disponible. Je peux relancer la recherche, ou l’équipe Travel BA peut prendre le relais.",
    }),
  });
  assert.match(failed.turn.text, /n’est plus disponible/);
  assert.equal(/Rien n’est réservé|Souhaitez-vous que je transmette|finalise la réservation/i.test(failed.turn.text), false);
  assert.equal(signatureCount(failed.turn.text), 1);
  assert.equal(/Le Concierge - Travel BA\.\s*Rien n’est réservé/.test(failed.turn.text), false);
  assert.match(failed.turn.text, /\nLe Concierge - Travel BA$/);
});

const RECAP_305 =
  "*Hôtel Richer de Belleval* — Chambre Classique\nDu 28 au 29 mars 2027 · 1 chambre, 2 adultes · 305 €\n\nSouhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?\n\nLe Concierge - Travel BA";
const FAIL_AGENCE =
  "Le règlement par l’agence sur votre compte est bien demandé. L’équipe Travel BA finalise la réservation et vous adressera la confirmation.\n\nLe Concierge - Travel BA. Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?\n\nLe Concierge - Travel BA";
const LATER = new Date(NOW.getTime() + 9 * 60 * 60 * 1000 + 27 * 60 * 1000);

function stayBrief() {
  return {
    phone: "+33601020304",
    destination: "Montpellier",
    start: "2027-03-28",
    end: "2027-03-29",
    travellers: 2,
    budget: null,
    wishes: null,
    stage: "ready" as const,
    hotelPick: LIVE_ROOMS,
    hotelChosen: null,
    hotelBook: null,
  };
}

test("les relances de réservation sont reconnues sans nommer la chambre", () => {
  assert.equal(asksHotelBookFollowup("Tu peux me réserver ?"), true);
  assert.equal(asksHotelBookFollowup("Tu peux réserver ?"), true);
  assert.equal(asksHotelBookFollowup("Réserve-la"), true);
  assert.equal(asksHotelBookFollowup("Réserve"), true);
  assert.equal(asksHotelBookFollowup("Go réserve"), true);
  assert.equal(asksHotelBookFollowup("Tu confirmes la réservation ?"), true);
  assert.equal(asksHotelBook("Tu peux me réserver ?"), true);
  assert.equal(asksHotelBookFollowup("Tu peux me réserver une table ?"), false);
});

test("Tu peux me réserver ? 9 h après Agence recote et réserve au même tarif", async () => {
  let searches = 0;
  let opened: { payMethod?: string; hotel?: string; room?: string; total?: number } = {};
  const searchHotels: HotelStaySearchFn = async () => {
    searches += 1;
    return { ok: true, hotels: LIVE_ROOMS, source: "inject" };
  };
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux me réserver ?",
    dossier: benjaminDossier(),
    history: [
      { direction: "inbound", body: "Celle ci", at: NOW.toISOString() },
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
      { direction: "outbound", body: FAIL_AGENCE, at: NOW.toISOString() },
    ],
    brief: stayBrief(),
    now: LATER,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("la relance doit réserver sans le moteur");
    },
    searchHotels,
    hotelAccess: ACCESS,
    bookHotel: async ({ pending, pay }) => {
      opened = {
        payMethod: pay,
        hotel: pending.hotelName,
        room: pending.roomLabel,
        total: pending.total,
      };
      return {
        ok: true,
        booked: true,
        confirmation: "MPL-305",
        reply: "Votre réservation est confirmée.\nConfirmation MPL-305.",
      };
    },
  });
  assert.equal(searches, 1);
  assert.equal(opened.payMethod, "agency");
  assert.match(opened.hotel || "", /Richer de Belleval/);
  assert.match(opened.room || "", /Classique/i);
  assert.equal(opened.total, 305);
  assert.match(booked.turn.text, /confirmée/);
  assert.match(booked.turn.text, /MPL-305/);
  assert.equal((booked.turn.tools || []).includes("reserver_hotel"), true);
  assert.equal(/Je ne peux pas encore finaliser|Rien n’est encore réservé/i.test(booked.turn.text), false);
});

test("Tu peux me réserver ? après un tarif changé demande validation avant de réserver", async () => {
  let bookedCount = 0;
  const dearer = LIVE_ROOMS.map((room) =>
    /classique/i.test(room.roomLabel || "") ? { ...room, total: 320, perNight: 320 } : room
  );
  const asked = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux me réserver ?",
    dossier: benjaminDossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
      { direction: "outbound", body: FAIL_AGENCE, at: NOW.toISOString() },
    ],
    brief: stayBrief(),
    now: LATER,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("un tarif changé ne doit pas passer par le moteur");
    },
    searchHotels: async () => ({ ok: true, hotels: dearer, source: "inject" }),
    hotelAccess: ACCESS,
    bookHotel: async () => {
      bookedCount += 1;
      return { ok: true, booked: true, confirmation: "NO", reply: "ne doit pas réserver" };
    },
  });
  assert.equal(bookedCount, 0);
  assert.match(asked.turn.text, /Le tarif a changé/);
  assert.match(asked.turn.text, /320 €/);
  assert.match(asked.turn.text, /305 €/);
  assert.match(asked.turn.text, /Confirmez-vous ce nouveau tarif/);
  assert.equal(asked.brief?.hotelBook?.awaitingPriceConfirm, true);
  assert.equal(asked.brief?.hotelBook?.total, 320);
  assert.equal(asked.brief?.hotelBook?.payChosen, "agency");

  let confirmedPay = "";
  const confirmed = await planPhase2({
    phone: "+33601020304",
    message: "oui",
    dossier: benjaminDossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
      { direction: "outbound", body: FAIL_AGENCE, at: NOW.toISOString() },
      { direction: "inbound", body: "Tu peux me réserver ?", at: LATER.toISOString() },
      { direction: "outbound", body: asked.turn.text, at: LATER.toISOString() },
    ],
    brief: asked.brief,
    now: new Date(LATER.getTime() + 60_000),
    engineEnv: { CONCIERGE_ENGINE: "off" },
    searchHotels: async () => ({ ok: true, hotels: dearer, source: "inject" }),
    hotelAccess: ACCESS,
    bookHotel: async ({ pending, pay }) => {
      confirmedPay = pay;
      assert.equal(pending.total, 320);
      return {
        ok: true,
        booked: true,
        confirmation: "MPL-320",
        reply: "Votre réservation est confirmée.\nConfirmation MPL-320.",
      };
    },
  });
  assert.equal(confirmedPay, "agency");
  assert.match(confirmed.turn.text, /MPL-320/);
});

test("Tu peux me réserver ? après le récapitulatif sans règlement redemande agence ou CB", async () => {
  let bookedCount = 0;
  const asked = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux me réserver ?",
    dossier: benjaminDossier(),
    history: [
      { direction: "inbound", body: "Celle ci", at: NOW.toISOString() },
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
    ],
    brief: stayBrief(),
    now: LATER,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("sans règlement, la relance récapitule sans le moteur");
    },
    searchHotels: async () => ({ ok: true, hotels: LIVE_ROOMS, source: "inject" }),
    hotelAccess: ACCESS,
    bookHotel: async () => {
      bookedCount += 1;
      return { ok: true, booked: true, confirmation: "NO", reply: "ne doit pas réserver" };
    },
  });
  assert.equal(bookedCount, 0);
  assert.match(asked.turn.text, /Chambre Classique/);
  assert.match(asked.turn.text, /305 €/);
  assert.match(asked.turn.text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(asked.brief?.hotelBook?.awaitingPay, true);
});

test("un ancien échec dans le fil ne bloque pas reserver_hotel", async () => {
  const plan = planHotelBookTurn({
    message: "Tu peux me réserver ?",
    hotels: LIVE_ROOMS,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: LATER,
    history: [
      { direction: "outbound", body: RECAP_305 },
      { direction: "inbound", body: "Agence" },
      { direction: "outbound", body: FAIL_AGENCE },
    ],
  });
  assert.equal(plan.kind, "execute");
  if (plan.kind === "execute") assert.equal(plan.pay, "agency");
});

test("la re-cotation refuse de réserver si le tarif live a changé", async () => {
  let opens = 0;
  const result = await runConciergeHotelBook({
    customer: {
      id: "07b9dde3-de59-4b1a-88b7-03a6e23e98a6",
      first_name: "Benjamin",
      last_name: "Boukris",
      email: "benjamin@example.com",
      ...ACCESS,
    },
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: "Chambre Classique",
      checkIn: "2027-03-28",
      checkOut: "2027-03-29",
      total: 305,
      currency: "EUR",
      benefits: ROOM.benefits,
      cancellation: ROOM.cancellation,
      askedAt: NOW.toISOString(),
      awaitingPay: true,
    },
    pay: "agency",
    deps: {
      admin: {
        from() {
          const api = {
            select() {
              return api;
            },
            eq() {
              return api;
            },
            gte() {
              return api;
            },
            order() {
              return api;
            },
            limit() {
              return Promise.resolve({ data: [], error: null });
            },
          };
          return api;
        },
      } as never,
      nowMs: LATER.getTime(),
      loadOffers: async () => [
        {
          account: "little_emperors" as const,
          hotelName: ROOM.hotelName,
          city: ROOM.city,
          roomLabel: "Chambre Classique",
          proposed: 320,
          currency: "EUR",
          benefits: ROOM.benefits,
          freeCancellation: true,
          cancellation: ROOM.cancellation,
        },
      ],
      saveOffer: async () => "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      openStay: async () => {
        opens += 1;
        return { ok: false as const, message: "ne doit pas ouvrir" };
      },
    },
  });
  assert.equal(opens, 0);
  assert.equal(result.booked, false);
  assert.equal(result.priceChanged, true);
  assert.match(result.reply, /Le tarif a changé/);
  assert.match(result.reply, /320 €/);
  assert.equal(result.pending?.awaitingPriceConfirm, true);
});

const EXTRA_NIGHT_ROOMS: HotelStayOption[] = [
  {
    ...ROOM,
    id: "superior",
    roomLabel: "Chambre Supérieure",
    total: 380,
    perNight: 380,
    roomArea: "39 m²",
    photos: ["https://cdn.example/superieure.jpg"],
  },
  {
    ...ROOM,
    id: "executive",
    roomLabel: "Chambre Exécutive",
    total: 435,
    perNight: 435,
    roomArea: "65 m²",
    photos: ["https://cdn.example/executive.jpg"],
  },
  {
    ...ROOM,
    id: "junior",
    roomLabel: "Suite Junior",
    total: 645,
    perNight: 645,
    roomArea: "52 m²",
    photos: ["https://cdn.example/junior.jpg"],
  },
];

function extraNightDossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mpl-28",
        reference: "TB-2026-0390",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-28",
        end_date: "2027-03-29",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
      {
        id: "stay-mpl-29",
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
        id: "hotel-mpl-28",
        booking_id: "stay-mpl-28",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-28T00:00:00+00:00",
        end_at: "2027-03-29T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
      {
        id: "hotel-mpl-29",
        booking_id: "stay-mpl-29",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00+00:00",
        end_at: "2027-03-30T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

test("« la même catégorie » est reconnue sans nommer la chambre", () => {
  assert.equal(asksSameBookedCategory("Prend moi la même catégorie que la réservation déjà faite"), true);
  assert.equal(asksSameBookedCategory("Ok donc prend la même"), true);
  assert.equal(asksSameBookedCategory("prends la même"), true);
  assert.equal(asksSameBookedCategory("identique à ma réservation"), true);
  assert.equal(asksHotelBook("Ok donc prend la même"), true);
  assert.equal(asksSameBookedCategory("Regarde ma réservation du 29 mars"), false);
});

test("« la même catégorie » indisponible explique sans question générique", () => {
  const plan = planHotelBookTurn({
    message: "Prend moi la même catégorie que la réservation déjà faite",
    hotels: EXTRA_NIGHT_ROOMS,
    checkIn: "2027-03-27",
    checkOut: "2027-03-28",
    access: ACCESS,
    now: NOW,
    bookedRoom: "Chambre Classique",
    bookedWhen: "du 28 au 29 mars 2027",
  });
  assert.equal(plan.kind, "need-room");
  if (plan.kind !== "need-room") return;
  assert.match(plan.reply, /Chambre Classique n’est malheureusement plus disponible pour la nuit du 27 au 28 mars 2027/);
  assert.match(plan.reply, /\*Chambre Supérieure \(39 m²\) à 380 €\*/);
  assert.match(plan.reply, /\*Chambre Exécutive \(65 m²\) à 435 €\*/);
  assert.match(plan.reply, /\*Suite Junior \(52 m²\) à 645 €\*/);
  assert.match(plan.reply, /Souhaitez-vous retenir la Chambre Supérieure \?/);
  assert.equal(/Quelle catégorie parmi les options proposées/.test(plan.reply), false);
});

test("« Ok donc prend la même » indisponible ne relance pas le catalogue", async () => {
  let searches = 0;
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok donc prend la même",
    dossier: extraNightDossier(),
    history: [
      {
        direction: "outbound",
        body: "Pour la nuit déjà réservée du 28 au 29 mars 2027, vous avez une Chambre Classique.",
        at: NOW.toISOString(),
      },
    ],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-27",
      end: "2027-03-28",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: EXTRA_NIGHT_ROOMS,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("la même catégorie indisponible ne doit pas relancer le moteur");
    },
    searchHotels: async () => {
      searches += 1;
      return { ok: true, hotels: EXTRA_NIGHT_ROOMS, source: "inject" };
    },
    hotelAccess: ACCESS,
  });
  assert.equal(searches, 0);
  assert.equal(phase.turn.hotelCatalog ?? null, null);
  assert.equal((phase.turn.mediaUrls || []).length, 0);
  assert.match(phase.turn.text, /Chambre Classique n’est malheureusement plus disponible/);
  assert.match(phase.turn.text, /Chambre Supérieure \(39 m²\) à 380 €/);
  assert.equal(/Quelle catégorie parmi les options proposées/.test(phase.turn.text), false);
  assert.equal(/\*1\. /.test(phase.turn.text), false);
  assert.equal(signatureCount(phase.turn.text), 1);
  assert.match(phase.turn.text, /\nLe Concierge - Travel BA$/);
});

test("« Ok donc prend la même » disponible récapitule et demande le règlement", async () => {
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok donc prend la même",
    dossier: extraNightDossier(),
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: LIVE_ROOMS,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("la même catégorie disponible doit récapituler sans le moteur");
    },
    hotelAccess: ACCESS,
  });
  assert.equal(phase.turn.hotelCatalog ?? null, null);
  assert.equal((phase.turn.mediaUrls || []).length, 0);
  assert.match(phase.turn.text, /Chambre Classique/);
  assert.match(phase.turn.text, /305 €/);
  assert.match(phase.turn.text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(phase.brief?.hotelBook?.awaitingPay, true);
  assert.match(phase.brief?.hotelBook?.roomLabel || "", /Classique/i);
  assert.equal(signatureCount(phase.turn.text), 1);
});

const LAST_SUPERIOR_OFFER =
  "La Chambre Classique n’est pas disponible pour la nuit du 27 au 28 mars 2027. La première catégorie disponible est la Chambre Supérieure à 380 €.\n\nLe Concierge - Travel BA";

test("« Ok prend celle la » retient l’unique catégorie proposée, pas le catalogue plus haut", () => {
  assert.equal(isHotelDemonstrative("Ok prend celle la"), true);
  const plan = planHotelBookTurn({
    message: "Ok prend celle la",
    hotels: EXTRA_NIGHT_ROOMS,
    checkIn: "2027-03-27",
    checkOut: "2027-03-28",
    access: ACCESS,
    now: NOW,
    bookedRoom: "Chambre Classique",
    bookedWhen: "du 28 au 29 mars 2027",
    history: [{ direction: "outbound", body: LAST_SUPERIOR_OFFER }],
  });
  assert.equal(plan.kind, "recap");
  if (plan.kind !== "recap") return;
  assert.match(plan.reply, /Chambre Supérieure/);
  assert.match(plan.reply, /380 €/);
  assert.match(plan.reply, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(/Quelle catégorie parmi les options proposées/.test(plan.reply), false);
  assert.equal(/Chambre Exécutive|Suite Junior/.test(plan.reply), false);
});

test("« Ok prend celle la » après la proposition unique passe au récapitulatif sans catalogue", async () => {
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok prend celle la",
    dossier: extraNightDossier(),
    history: [{ direction: "outbound", body: LAST_SUPERIOR_OFFER, at: NOW.toISOString() }],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-27",
      end: "2027-03-28",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: EXTRA_NIGHT_ROOMS,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("celle la après une seule catégorie ne doit pas relancer le moteur");
    },
    hotelAccess: ACCESS,
  });
  assert.equal(phase.turn.hotelCatalog ?? null, null);
  assert.equal((phase.turn.mediaUrls || []).length, 0);
  assert.match(phase.turn.text, /Chambre Supérieure/);
  assert.match(phase.turn.text, /380 €/);
  assert.match(phase.turn.text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(/Quelle catégorie parmi les options proposées/.test(phase.turn.text), false);
  assert.equal(phase.brief?.hotelBook?.awaitingPay, true);
  assert.match(phase.brief?.hotelBook?.roomLabel || "", /Supérieure|Superieure/i);
  assert.equal(signatureCount(phase.turn.text), 1);
});

test("« Tu comprends rien » ne renvoie jamais le garde-fou de règlement", async () => {
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Tu comprends rien",
    dossier: extraNightDossier(),
    history: [
      { direction: "outbound", body: LAST_SUPERIOR_OFFER, at: NOW.toISOString() },
      { direction: "inbound", body: "Ok prend celle la", at: NOW.toISOString() },
      {
        direction: "outbound",
        body: "Quelle catégorie parmi les options proposées souhaitez-vous retenir ?\n\nLe Concierge - Travel BA",
        at: NOW.toISOString(),
      },
    ],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-27",
      end: "2027-03-28",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: EXTRA_NIGHT_ROOMS,
    },
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      await tools.reserver_hotel({});
      return { text: "Le règlement doit être confirmé avant toute réservation. Aucune chambre n’est réservée." };
    },
    hotelAccess: ACCESS,
  });
  assert.equal(/Le règlement doit être confirmé avant toute réservation/.test(phase.turn.text), false);
  assert.equal(/Aucune chambre n’est réservée/.test(phase.turn.text), false);
  assert.match(phase.turn.text, /Pardon, je reprends/);
  assert.match(phase.turn.text, /Chambre Supérieure/);
  assert.match(phase.turn.text, /380 €/);
  assert.match(phase.turn.text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(signatureCount(phase.turn.text), 1);
  assert.match(phase.turn.text, /\nLe Concierge - Travel BA$/);
});

const FAIL_TU_PEUX =
  "Je ne peux pas encore finaliser la réservation depuis cet échange. L’équipe Travel BA doit reprendre la demande pour confirmer la Chambre Classique du 28 au 29 mars, avec règlement sur votre compte agence. Rien n’est encore réservé.\n\nLe Concierge - Travel BA";

function bookedMarch28Dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mpl-28",
        reference: "TB-2026-0390",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-28",
        end_date: "2027-03-29",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
    ],
    items: [
      {
        id: "hotel-mpl-28",
        booking_id: "stay-mpl-28",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-28T00:00:00+00:00",
        end_at: "2027-03-29T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        confirmation_ref: "30175SH004788",
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

test("Tu peux ? est une relance courte de réservation hôtel", () => {
  assert.equal(isHotelBookNudge("Tu peux ?"), true);
  assert.equal(isHotelBookNudge("Vas-y"), true);
  assert.equal(hotelBookResumeAsk("Tu peux ?"), true);
  assert.equal(asksHotelBookFollowup("Tu peux ?"), false);
  assert.equal(isHotelBookNudge("Tu peux me réserver une table ?"), false);
  const plan = planHotelBookTurn({
    message: "Tu peux ?",
    hotels: LIVE_ROOMS,
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: LATER,
    history: [
      { direction: "outbound", body: RECAP_305 },
      { direction: "inbound", body: "Agence" },
      { direction: "outbound", body: FAIL_AGENCE },
      { direction: "inbound", body: "Tu peux me réserver ?" },
      { direction: "outbound", body: FAIL_TU_PEUX },
    ],
  });
  assert.equal(plan.kind, "execute");
  if (plan.kind === "execute") assert.equal(plan.pay, "agency");
});

test("Tu peux ? après Agence recote et réserve sans le moteur", async () => {
  let opened: { payMethod?: string; room?: string } = {};
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux ?",
    dossier: benjaminDossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
      { direction: "outbound", body: FAIL_AGENCE, at: NOW.toISOString() },
      { direction: "inbound", body: "Tu peux me réserver ?", at: "2026-12-27T21:47:22.000Z" },
      { direction: "outbound", body: FAIL_TU_PEUX, at: "2026-12-27T21:47:38.000Z" },
    ],
    brief: stayBrief(),
    now: new Date("2026-12-27T22:24:13.000Z"),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("Tu peux ? doit réserver sans le moteur");
    },
    searchHotels: async () => ({ ok: true, hotels: LIVE_ROOMS, source: "inject" }),
    hotelAccess: ACCESS,
    bookHotel: async ({ pending, pay }) => {
      opened = { payMethod: pay, room: pending.roomLabel };
      return {
        ok: true,
        booked: true,
        confirmation: "30175SH004788",
        reply: hotelBookConfirmCopy({
          hotelName: pending.hotelName,
          room: pending.roomLabel,
          dates: "Du 28 au 29 mars 2027",
          amount: "305 €",
          confirmation: "30175SH004788",
          reference: "TB-2026-0390",
          payMethod: "agency",
        }),
      };
    },
  });
  assert.equal(opened.payMethod, "agency");
  assert.match(opened.room || "", /Classique/i);
  assert.match(booked.turn.text, /Votre réservation est confirmée/);
  assert.match(booked.turn.text, /TB-2026-0390/);
  assert.match(booked.turn.text, /Hôtel Richer de Belleval/);
  assert.match(booked.turn.text, /Chambre Classique/);
  assert.match(booked.turn.text, /Règlement par l’agence sur votre compte/);
  assert.equal(signatureCount(booked.turn.text), 1);
  assert.match(booked.turn.text, /\nLe Concierge - Travel BA$/);
  assert.equal(/Je n’ai pas cette information/i.test(booked.turn.text), false);
  assert.equal((booked.turn.tools || []).includes("web:perplexity"), false);
});

test("Tu peux ? après un séjour déjà confirmé renvoie la confirmation, sans fallback", async () => {
  let bookedCount = 0;
  const confirmed = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux ?",
    dossier: bookedMarch28Dossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
      { direction: "outbound", body: FAIL_AGENCE, at: NOW.toISOString() },
    ],
    brief: stayBrief(),
    now: new Date("2026-12-27T22:24:50.000Z"),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("un séjour déjà confirmé ne passe pas par le moteur");
    },
    searchHotels: async () => ({ ok: true, hotels: LIVE_ROOMS, source: "inject" }),
    hotelAccess: ACCESS,
    bookHotel: async () => {
      bookedCount += 1;
      return { ok: true, booked: true, confirmation: "NO", reply: "ne doit pas réserver une seconde fois" };
    },
  });
  assert.equal(bookedCount, 0);
  assert.match(confirmed.turn.text, /Votre réservation est confirmée/);
  assert.match(confirmed.turn.text, /TB-2026-0390/);
  assert.match(confirmed.turn.text, /Hôtel Richer de Belleval/);
  assert.match(confirmed.turn.text, /Chambre Classique/);
  assert.match(confirmed.turn.text, /Du 28 au 29 mars 2027/);
  assert.match(confirmed.turn.text, /Règlement par l’agence sur votre compte/);
  assert.equal(signatureCount(confirmed.turn.text), 1);
  assert.equal(/Je n’ai pas cette information/i.test(confirmed.turn.text), false);
});

test("un timeout moteur après openDirectStay garde la confirmation", async () => {
  const booked = await planPhase2({
    phone: "+33601020304",
    message: "finalise s’il vous plaît",
    dossier: benjaminDossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: NOW.toISOString() },
      { direction: "inbound", body: "Agence", at: NOW.toISOString() },
    ],
    brief: stayBrief(),
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      await tools.reserver_hotel({ chambre: "Chambre Classique", paiement: "Agence" });
      throw new Error("timeout");
    },
    hotelAccess: ACCESS,
    bookHotel: async ({ pending }) => ({
      ok: true,
      booked: true,
      confirmation: "30175SH004788",
      reply: hotelBookConfirmCopy({
        hotelName: pending.hotelName,
        room: pending.roomLabel,
        dates: "Du 28 au 29 mars 2027",
        amount: "305 €",
        confirmation: "30175SH004788",
        reference: "TB-2026-0390",
        payMethod: "agency",
      }),
    }),
  });
  assert.match(booked.turn.text, /Votre réservation est confirmée/);
  assert.match(booked.turn.text, /TB-2026-0390/);
  assert.equal(/Je n’ai pas cette information/i.test(booked.turn.text), false);
  assert.equal((booked.turn.tools || []).includes("reserver_hotel"), true);
  assert.equal(signatureCount(booked.turn.text), 1);
});

test("la confirmation cite le dossier, l’hôtel, la catégorie, les dates et le règlement agence", () => {
  const text = hotelBookConfirmCopy({
    hotelName: "Hôtel Richer de Belleval",
    room: "Chambre Classique",
    dates: "Du 28 au 29 mars 2027",
    amount: "305 €",
    confirmation: "30175SH004788",
    reference: "TB-2026-0390",
    payMethod: "agency",
  });
  assert.match(text, /Dossier TB-2026-0390/);
  assert.match(text, /Règlement par l’agence sur votre compte/);
  assert.equal(/Je n’ai pas cette information/i.test(text), false);
});

test("la confirmation live garde 380 € et Chambre Supérieure", () => {
  const text = hotelBookConfirmCopy({
    hotelName: "Hôtel Richer de Belleval",
    room: "Chambre supérieure",
    dates: "Du 27 au 28 mars 2027",
    amount: "380,00 €",
    confirmation: "30175SH004789",
    reference: "TB-2026-0391",
    payMethod: "agency",
  });
  assert.match(text, /Chambre Supérieure/);
  assert.equal(/Chambre supérieure/.test(text), false);
  assert.match(text, /380 €/);
  assert.equal(text.includes("380,00"), false);
  assert.match(text, /Dossier TB-2026-0391/);
});

test("un séjour déjà confirmé dans les 15 minutes ne rouvre pas openDirectStay", async () => {
  let opens = 0;
  const result = await runConciergeHotelBook({
    customer: {
      id: "07b9dde3-de59-4b1a-88b7-03a6e23e98a6",
      first_name: "Benjamin",
      last_name: "Boukris",
      email: "benjamin@example.com",
      ...ACCESS,
    },
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: "Chambre Classique",
      checkIn: "2027-03-28",
      checkOut: "2027-03-29",
      total: 305,
      currency: "EUR",
      benefits: ROOM.benefits,
      cancellation: ROOM.cancellation,
      askedAt: NOW.toISOString(),
      awaitingPay: true,
    },
    pay: "agency",
    deps: {
      admin: {
        from() {
          const api = {
            select() {
              return api;
            },
            eq() {
              return api;
            },
            gte() {
              return api;
            },
            order() {
              return api;
            },
            limit() {
              return Promise.resolve({
                data: [
                  {
                    id: "a6caa520-0e7b-4a8f-800f-5e7046d13e5e",
                    phase: "confirmed",
                    created_at: NOW.toISOString(),
                    offer_id: "24fca8d4-e521-4e62-8a74-b615ed5037fd",
                    state: {
                      hotelName: ROOM.hotelName,
                      confirmation: "30175SH004788",
                      reference: "TB-2026-0390",
                      room: "Chambre Classique",
                    },
                  },
                ],
                error: null,
              });
            },
          };
          return api;
        },
      } as never,
      nowMs: NOW.getTime() + 20_000,
      openStay: async () => {
        opens += 1;
        return { ok: false as const, message: "ne doit pas ouvrir" };
      },
    },
  });
  assert.equal(opens, 0);
  assert.equal(result.booked, true);
  assert.match(result.reply, /TB-2026-0390/);
  assert.match(result.reply, /Règlement par l’agence sur votre compte/);
  assert.equal(/Je n’ai pas cette information/i.test(result.reply), false);
});

function classicRoomDossier() {
  const dossier = extraNightDossier();
  for (const stay of dossier.stays) {
    for (const item of stay.items) {
      if (item.kind === "hotel") item.room = "Classic Room";
    }
  }
  return dossier;
}

test("la nuit du 28 mars déjà au dossier n’est pas remplacée par l’offre du 27", async () => {
  let searches = 0;
  let bookedCount = 0;
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Tu peux me réserver la nuit du 28 mars à Montpellier à rajouter à ma réservation",
    dossier: classicRoomDossier(),
    history: [
      { direction: "outbound", body: RECAP_305, at: "2026-12-27T21:40:00.000Z" },
      { direction: "inbound", body: "Agence", at: "2026-12-27T21:41:00.000Z" },
      {
        direction: "outbound",
        body: "La Chambre Classique n’est pas disponible pour la nuit du 27 au 28 mars 2027. La première catégorie disponible est la Chambre Supérieure à 380 €.\n\nLe Concierge - Travel BA",
        at: "2026-12-27T22:31:00.000Z",
      },
    ],
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-27",
      end: "2027-03-28",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: EXTRA_NIGHT_ROOMS,
      hotelChosen: EXTRA_NIGHT_ROOMS[0],
      hotelBook: {
        hotelName: "Hôtel Richer de Belleval",
        city: "Montpellier",
        roomLabel: "Chambre Supérieure",
        checkIn: "2027-03-27",
        checkOut: "2027-03-28",
        total: 380,
        currency: "EUR",
        benefits: ROOM.benefits,
        cancellation: ROOM.cancellation,
        askedAt: "2026-12-27T22:31:22.000Z",
        awaitingPay: true,
      },
    },
    now: new Date("2026-12-27T23:44:48.000Z"),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => {
      throw new Error("une nuit déjà réservée ne doit pas relancer le moteur");
    },
    searchHotels: async () => {
      searches += 1;
      return { ok: true, hotels: EXTRA_NIGHT_ROOMS, source: "inject" };
    },
    hotelAccess: ACCESS,
    bookHotel: async () => {
      bookedCount += 1;
      return { ok: true, booked: true, confirmation: "NO", reply: "ne doit pas réserver" };
    },
  });
  assert.equal(searches, 0);
  assert.equal(bookedCount, 0);
  assert.match(phase.turn.text, /déjà réservée/);
  assert.match(phase.turn.text, /TB-2026-0390/);
  assert.match(phase.turn.text, /Hôtel Richer de Belleval/);
  assert.match(phase.turn.text, /Chambre Classique/);
  assert.match(phase.turn.text, /Du 28 au 29 mars 2027/);
  assert.match(phase.turn.text, /nuit du 27 au 28 mars 2027/);
  assert.equal(/Le tarif a changé/.test(phase.turn.text), false);
  assert.equal(/Classic Room/.test(phase.turn.text), false);
  assert.equal(/Du 27 au 28 mars 2027\n380/.test(phase.turn.text), false);
  assert.equal(phase.turn.interactive?.kind, "quick-reply");
  if (phase.turn.interactive?.kind === "quick-reply") {
    assert.equal(phase.turn.interactive.actions.length >= 2, true);
    assert.deepEqual(
      phase.turn.interactive.actions.map((action) => action.title),
      ["Nuit du 27", "Autre date"]
    );
    assert.match(phase.turn.interactive.body, /Le Concierge - Travel BA$/);
  }
  assert.equal(signatureCount(phase.turn.text), 1);
});

test("un écart de tarif ne compare que la même catégorie", () => {
  const cheaperClassic = { ...ROOM, total: 305, perNight: 305 };
  const dearerClassic = { ...ROOM, total: 320, perNight: 320 };
  const same = planHotelBookTurn({
    message: "Tu peux me réserver ?",
    hotels: [dearerClassic, SUPERIOR],
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: "Chambre Classique",
      checkIn: "2027-03-28",
      checkOut: "2027-03-29",
      total: 305,
      currency: "EUR",
      benefits: ROOM.benefits,
      cancellation: ROOM.cancellation,
      askedAt: NOW.toISOString(),
      awaitingPay: true,
      quotedTotal: 305,
      payChosen: "agency",
    },
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(same.kind, "price-changed");
  if (same.kind === "price-changed") {
    assert.match(same.reply, /Le tarif a changé : 320 € au lieu de 305 €/);
    assert.match(same.reply, /Chambre Classique/);
  }

  const other = planHotelBookTurn({
    message: "Tu peux me réserver ?",
    hotels: EXTRA_NIGHT_ROOMS,
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: "Chambre Classique",
      checkIn: "2027-03-27",
      checkOut: "2027-03-28",
      total: 305,
      currency: "EUR",
      benefits: ROOM.benefits,
      cancellation: ROOM.cancellation,
      askedAt: NOW.toISOString(),
      awaitingPay: true,
      quotedTotal: 305,
      payChosen: "agency",
    },
    checkIn: "2027-03-27",
    checkOut: "2027-03-28",
    access: ACCESS,
    now: NOW,
    bookedRoom: "Classic Room",
    bookedWhen: "du 28 au 29 mars 2027",
  });
  assert.notEqual(other.kind, "price-changed");
  if (other.kind === "recap" || other.kind === "need-room" || other.kind === "price-changed") {
    assert.equal(/Le tarif a changé/.test(other.reply), false);
    assert.equal(/380 € au lieu de 305/.test(other.reply), false);
  }
  if (other.kind === "recap") {
    assert.match(other.reply, /n’est plus proposée|Chambre Supérieure/);
    assert.match(other.reply, /Chambre Classique/);
    assert.match(other.reply, /_Inclus avec Travel BA :_\n• /);
  }
  void cheaperClassic;
});

test("Autre choix après un tarif changé ne réserve pas", () => {
  const plan = planHotelBookTurn({
    message: "Autre choix",
    hotels: LIVE_ROOMS,
    pending: {
      hotelName: ROOM.hotelName,
      city: ROOM.city,
      roomLabel: "Chambre Classique",
      checkIn: "2027-03-28",
      checkOut: "2027-03-29",
      total: 320,
      currency: "EUR",
      benefits: ROOM.benefits,
      cancellation: ROOM.cancellation,
      askedAt: NOW.toISOString(),
      awaitingPay: true,
      awaitingPriceConfirm: true,
      quotedTotal: 305,
      payChosen: "agency",
    },
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(plan.kind, "price-declined");
  if (plan.kind === "price-declined") {
    assert.match(plan.reply, /autre catégorie|autre date/);
  }
});

test("le récapitulatif rappelle Classic Room en Chambre Classique, en puces", () => {
  const text = hotelBookRecap({
    hotel: {
      ...ROOM,
      benefits: [
        "Petit-déjeuner quotidien pour deux personnes",
        "Surclassement prioritaire à l'enregistrement",
        "Enregistrement anticipé et départ tardif",
      ],
    },
    checkIn: "2027-03-27",
    checkOut: "2027-03-28",
    methods: ["agency", "card"],
    bookedRoom: "Classic Room",
    bookedWhen: "du 28 au 29 mars 2027",
  });
  assert.match(text, /vous avez une Chambre Classique/);
  assert.equal(/Classic Room/.test(text), false);
  assert.match(text, /_Inclus avec Travel BA :_\n• Petit-déjeuner quotidien pour deux personnes\n• Surclassement prioritaire/);
  assert.equal(/Petit-déjeuner quotidien pour deux personnes, Surclassement/.test(text), false);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { buildConciergeDossier } from "./whatsapp-concierge";
import {
  asksHotelBook,
  hotelBookErrorCopy,
  hotelBookIdempotencyKey,
  hotelBookRecap,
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
  assert.match(plan.reply, /Petit-déjeuner/);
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

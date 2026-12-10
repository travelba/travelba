import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  decideLittleEmperorsAuto,
  leBookingExtract,
  leHotelStampPatch,
  leItemsForHotelStamp,
  suggestLittleEmperorsBooking,
} from "./little-emperors-match";
import { suggestBookingByReference } from "./email-match";
import { emptyBookingExtract } from "./ingest-types";
import {
  LITTLE_EMPERORS_STAGING_ORIGIN,
  applyHotelPublicFields,
  canRemoteCancel,
  createLittleEmperorsBooking,
  hotelPublicFields,
  isLeCancelled,
  leCreatedDossierStatus,
  leDateOnly,
  littleEmperorsActionAllowed,
  littleEmperorsApiKey,
  littleEmperorsProductionBlocked,
  listLittleEmperorsBookings,
  littleEmperorsOrigin,
  LITTLE_EMPERORS_PRODUCTION_ORIGIN,
  littleEmperorsWebhookAuthorized,
  littleEmperorsWebhookConfigured,
  parseLeBooking,
  parseLeWebhook,
  splitGuestName,
  webhookKeyMatches,
  LittleEmperorsError,
} from "./little-emperors";
import { createServiceClient } from "../supabase/admin";
import { PRODUCTION_SUPABASE_REF, STAGING_SUPABASE_REF } from "./preview-secrets";

const sample = {
  id: 88,
  hotel_id: 9626,
  hotel_name: "Nobu Hotel London Portman Square",
  city: "London",
  address: "22 Portman Square, London W1H 7BG, UK",
  phone: "+44 20 0000 0000",
  email: "hotel@example.com",
  check_in: "2026-11-02",
  check_out: "2026-11-05",
  state: "booked",
  confirmation_number: "LECONF88",
  total_cost: "243.83",
  currency: "GBP",
  is_cancellable: true,
  cancellation_deadline: "2026-10-01 12:00:00",
  rooms: [
    {
      guest_name: "Nico Santos",
      room_type: "Superior Double-Double",
      cancellation_policy: "Free cancellation before 16:00 on 1 Oct",
      benefits: ["Complimentary breakfast"],
      guest_email: "guest@example.com",
    },
  ],
};

describe("little emperors staging client", () => {
  it("appelle l’API de production sur Vercel Production, le staging ailleurs", () => {
    const previousBase = process.env.LITTLE_EMPERORS_API_BASE;
    const previousEnv = process.env.VERCEL_ENV;
    const previousKey = process.env.LITTLE_EMPERORS_API_KEY;
    delete process.env.VERCEL_ENV;
    delete process.env.LITTLE_EMPERORS_API_BASE;
    assert.equal(littleEmperorsProductionBlocked(), false);
    assert.equal(littleEmperorsOrigin(), LITTLE_EMPERORS_STAGING_ORIGIN);
    process.env.LITTLE_EMPERORS_API_BASE = "https://api.littleemperors.com/v2";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "production_refused";
    });
    process.env.LITTLE_EMPERORS_API_BASE = "https://evil.example/v2";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "staging_only";
    });
    process.env.VERCEL_ENV = "preview";
    delete process.env.LITTLE_EMPERORS_API_BASE;
    assert.equal(littleEmperorsOrigin(), LITTLE_EMPERORS_STAGING_ORIGIN);
    process.env.VERCEL_ENV = "production";
    process.env.LITTLE_EMPERORS_API_KEY = "prod-key";
    delete process.env.LITTLE_EMPERORS_API_BASE;
    assert.equal(littleEmperorsProductionBlocked(), false);
    assert.equal(littleEmperorsApiKey(), "prod-key");
    assert.equal(littleEmperorsOrigin(), LITTLE_EMPERORS_PRODUCTION_ORIGIN);
    process.env.LITTLE_EMPERORS_API_BASE = "https://api.littleemperors.com/v2";
    assert.equal(littleEmperorsOrigin(), LITTLE_EMPERORS_PRODUCTION_ORIGIN);
    process.env.LITTLE_EMPERORS_API_BASE = "https://api-staging.littleemperors.com";
    assert.equal(littleEmperorsOrigin(), LITTLE_EMPERORS_STAGING_ORIGIN);
    process.env.LITTLE_EMPERORS_API_BASE = "https://evil.example";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "host_refused";
    });
    process.env.LITTLE_EMPERORS_API_BASE = "https://api.littleemperors.com.evil.com";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "host_refused";
    });
    process.env.LITTLE_EMPERORS_API_BASE = "http://api.littleemperors.com";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "bad_base";
    });
    process.env.LITTLE_EMPERORS_API_BASE = "https://user:secret@api.littleemperors.com";
    assert.throws(() => littleEmperorsOrigin(), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "bad_base";
    });
    if (previousBase === undefined) delete process.env.LITTLE_EMPERORS_API_BASE;
    else process.env.LITTLE_EMPERORS_API_BASE = previousBase;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    if (previousKey === undefined) delete process.env.LITTLE_EMPERORS_API_KEY;
    else process.env.LITTLE_EMPERORS_API_KEY = previousKey;
  });

  it("en production, la lecture est un GET /v2/hotels/bookings", async () => {
    const previousBase = process.env.LITTLE_EMPERORS_API_BASE;
    const previousEnv = process.env.VERCEL_ENV;
    const previousKey = process.env.LITTLE_EMPERORS_API_KEY;
    process.env.VERCEL_ENV = "production";
    process.env.LITTLE_EMPERORS_API_KEY = "prod-key";
    delete process.env.LITTLE_EMPERORS_API_BASE;
    let called = "";
    let method = "";
    let auth = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      called = String(input);
      method = init?.method || "";
      auth = new Headers(init?.headers).get("authorization") || "";
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    };
    const rows = await listLittleEmperorsBookings(fetchImpl);
    assert.deepEqual(rows, []);
    assert.equal(called, "https://api.littleemperors.com/v2/hotels/bookings");
    assert.equal(method, "GET");
    assert.equal(auth, "Bearer prod-key");
    if (previousBase === undefined) delete process.env.LITTLE_EMPERORS_API_BASE;
    else process.env.LITTLE_EMPERORS_API_BASE = previousBase;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    if (previousKey === undefined) delete process.env.LITTLE_EMPERORS_API_KEY;
    else process.env.LITTLE_EMPERORS_API_KEY = previousKey;
  });

  it("la création est un POST et un numéro dans l’erreur est retiré", async () => {
    const previousEnv = process.env.VERCEL_ENV;
    const previousKey = process.env.LITTLE_EMPERORS_API_KEY;
    const previousBase = process.env.LITTLE_EMPERORS_API_BASE;
    delete process.env.VERCEL_ENV;
    process.env.LITTLE_EMPERORS_API_KEY = "test-key";
    process.env.LITTLE_EMPERORS_API_BASE = "https://api-staging.littleemperors.com";
    let method = "";
    let path = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      path = String(input);
      method = init?.method || "";
      return new Response(JSON.stringify({ message: "refused 4242424242424242" }), { status: 422 });
    };
    await assert.rejects(() => createLittleEmperorsBooking({ session_id: "S", rooms: [] }, fetchImpl), (err: unknown) => {
      return err instanceof LittleEmperorsError && !err.message.includes("4242") && err.message.includes("••••");
    });
    const detailed: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "The given data was invalid.", errors: { guest_name: ["The surname must be at least 2 characters."] } }), { status: 422 });
    await assert.rejects(() => createLittleEmperorsBooking({ session_id: "S", rooms: [] }, detailed), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.status === 422 && err.message.includes("guest_name") && err.message.includes("surname");
    });
    assert.equal(method, "POST");
    assert.equal(path, "https://api-staging.littleemperors.com/v2/hotels/bookings");
    if (previousBase === undefined) delete process.env.LITTLE_EMPERORS_API_BASE;
    else process.env.LITTLE_EMPERORS_API_BASE = previousBase;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    if (previousKey === undefined) delete process.env.LITTLE_EMPERORS_API_KEY;
    else process.env.LITTLE_EMPERORS_API_KEY = previousKey;
  });

  it("ne garde ni téléphone ni e-mail d’hôtel", () => {
    const booking = parseLeBooking(sample);
    assert.ok(booking);
    assert.equal(booking.hotel_name, "Nobu Hotel London Portman Square");
    assert.equal(booking.address, "22 Portman Square, London W1H 7BG, UK");
    assert.equal(booking.city, "London");
    assert.equal(booking.website, null);
    assert.equal(JSON.stringify(booking).includes("hotel@example.com"), false);
    assert.equal(JSON.stringify(booking).includes("+44"), false);
    assert.equal(JSON.stringify(booking).includes("guest@example.com"), false);
    assert.deepEqual(booking.guest_names, ["Nico Santos"]);
    assert.equal(booking.check_in, "2026-11-02");
    assert.equal(booking.booked_at, null);
    const dated = parseLeBooking({ ...sample, created_at: "2026-10-04T16:05:00Z", booking_date: "2026-01-01" });
    assert.equal(dated?.booked_at, "2026-10-04T16:05:00.000Z");
    assert.equal(leDateOnly("2026-11-02T00:00:00"), "2026-11-02");
    const hotel = hotelPublicFields({
      name: "Nobu Hotel London Portman Square",
      address: "22 Portman Square",
      location: "London, United Kingdom",
      website: "https://www.nobuhotels.com",
      phone: "+44 20 0000 0000",
      email: "stay@example.com",
    });
    assert.equal(hotel.website, "https://www.nobuhotels.com");
    assert.equal(hotel.location, "London, United Kingdom");
    assert.equal(JSON.stringify(hotel).includes("stay@example.com"), false);
    assert.equal(JSON.stringify(hotel).includes("+44"), false);
    const merged = applyHotelPublicFields(booking, hotel);
    assert.equal(merged.website, "https://www.nobuhotels.com");
    assert.equal(merged.city, "London");
  });

  it("garde le régime, le prix public et la confirmation hôtel, pas le numéro Little Emperors en double", () => {
    const booking = parseLeBooking({
      id: 90,
      hotel_name: "La Mamounia",
      currency: "MAD",
      total_cost: 12000,
      public_price: 15000,
      confirmation_number: "64570",
      state: "booked",
      phone: "+212 5 24 00 00 00",
      email: "stay@example.com",
      rooms: [
        {
          guest_name: "Camille Martin",
          room_type: "Suite",
          board: "Petit-déjeuner",
          hotel_confirmation: "H998877",
          confirmation: "64570SH046795",
          cancellation_policy: "Free cancellation before 1 Oct",
          benefits: ["Complimentary breakfast"],
          guest_email: "guest@example.com",
        },
      ],
    });
    assert.ok(booking);
    assert.equal(booking.board, "Petit-déjeuner");
    assert.equal(booking.public_price, "15000");
    assert.equal(booking.public_currency, "MAD");
    assert.equal(booking.total_cost, "12000");
    assert.deepEqual(booking.hotel_confirmations, ["H998877"]);
    assert.equal(booking.rooms?.[0]?.hotel_confirmation, "H998877");
    assert.equal(JSON.stringify(booking).includes("guest@example.com"), false);
    assert.equal(JSON.stringify(booking).includes("+212"), false);
    assert.equal(JSON.stringify(booking).includes("stay@example.com"), false);
  });

  it("ne fabrique pas de réservation quand la liste répond 400", async () => {
    const previous = process.env.LITTLE_EMPERORS_API_KEY;
    const previousEnv = process.env.VERCEL_ENV;
    delete process.env.VERCEL_ENV;
    const previousBase = process.env.LITTLE_EMPERORS_API_BASE;
    process.env.LITTLE_EMPERORS_API_KEY = "test-key";
    process.env.LITTLE_EMPERORS_API_BASE = LITTLE_EMPERORS_STAGING_ORIGIN;
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "error", message: "Call to a member function bookings() on null" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    await assert.rejects(() => listLittleEmperorsBookings(fetchImpl), (err: unknown) => {
      return err instanceof LittleEmperorsError && err.code === "bookings_null";
    });
    if (previous === undefined) delete process.env.LITTLE_EMPERORS_API_KEY;
    else process.env.LITTLE_EMPERORS_API_KEY = previous;
    if (previousBase === undefined) delete process.env.LITTLE_EMPERORS_API_BASE;
    else process.env.LITTLE_EMPERORS_API_BASE = previousBase;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
  });

  it("rapproche par référence unique et n’annule pas en créant un dossier", () => {
    const booking = parseLeBooking(sample);
    assert.ok(booking);
    const suggestion = suggestLittleEmperorsBooking(
      booking,
      [
        {
          id: "b1",
          reference: "TB1",
          title: "Londres",
          destination: "London",
          customer_id: "c1",
          status: "confirmed",
          start_date: "2026-11-02",
          end_date: "2026-11-05",
        },
        {
          id: "b2",
          reference: "TB2",
          title: "Autre",
          destination: "Rome",
          customer_id: "c2",
          status: "confirmed",
          start_date: "2026-11-02",
          end_date: "2026-11-05",
        },
      ],
      new Map([
        ["b1", [{ confirmation_ref: "LECONF88" }]],
        ["b2", [{ confirmation_ref: "AUTRE99" }]],
      ]),
      [
        { id: "c1", first_name: "Nico", last_name: "Santos", company_name: null, email: "nico@example.com" },
        { id: "c2", first_name: "Ada", last_name: "Lovelace", company_name: null, email: "ada@example.com" },
      ]
    );
    assert.equal(suggestion.autoBookingId, "b1");
    const tied = suggestLittleEmperorsBooking(
      booking,
      [
        {
          id: "b1",
          reference: "TB1",
          title: "Londres",
          destination: "London",
          customer_id: "c1",
          status: "confirmed",
          start_date: "2026-11-02",
          end_date: "2026-11-05",
        },
        {
          id: "b2",
          reference: "TB2",
          title: "Londres 2",
          destination: "London",
          customer_id: "c1",
          status: "confirmed",
          start_date: "2026-11-02",
          end_date: "2026-11-05",
        },
      ],
      new Map([
        ["b1", [{ confirmation_ref: "LECONF88" }]],
        ["b2", [{ confirmation_ref: "LECONF88" }]],
      ]),
      [{ id: "c1", first_name: "Nico", last_name: "Santos", company_name: null, email: "nico@example.com" }]
    );
    assert.equal(tied.autoBookingId, null);
    const cancelled = parseLeBooking({ ...sample, state: "cancelled" });
    assert.ok(cancelled);
    assert.equal(isLeCancelled(cancelled.state), true);
    assert.equal(isLeCancelled("Annulée"), true);
    assert.equal(isLeCancelled("annulee"), true);
    assert.equal(isLeCancelled("booked", "hotel_booking_cancel"), true);
    assert.equal(leBookingExtract(cancelled).document_status, "cancelled");
    const withSite = leBookingExtract({ ...cancelled, website: "https://www.maison-test.example/hotel" });
    assert.equal(withSite.items[0]?.details?.website, "https://www.maison-test.example/hotel");
    assert.equal(withSite.items[0]?.details?.le_hotel_id, cancelled.hotel_id);
    assert.deepEqual(withSite.items[0]?.details?.included, ["Petit-déjeuner offert"]);
    assert.deepEqual(withSite.items[0]?.details?.conditions, ["Free cancellation before 16:00 on 1 Oct"]);
    assert.equal(withSite.items[0]?.details?.rooms?.[0]?.guests, "Nico Santos");
    assert.equal(withSite.items[0]?.details?.rooms?.[0]?.type, "Superior Double-Double");
    assert.equal(JSON.stringify(withSite.items[0]).includes("243.83"), false);
    assert.equal(withSite.items[0]?.details?.phone, undefined);
    assert.equal(withSite.items[0]?.details?.email, undefined);
    assert.equal(canRemoteCancel({ is_cancellable: false }), false);
    assert.equal(canRemoteCancel({ is_cancellable: null }), false);
    assert.equal(splitGuestName("Nico Santos")?.last_name, "Santos");
    assert.equal(splitGuestName("Madonna"), null);
  });

  it("crée le dossier pour une fiche unique et laisse le doute en attente", () => {
    const booking = parseLeBooking(sample);
    assert.ok(booking);
    const nico = {
      id: "c1",
      first_name: "Nico",
      last_name: "Santos",
      company_name: null,
      email: "nico@example.com",
    };
    const unique = decideLittleEmperorsAuto({
      booking,
      suggestion: { autoBookingId: null, candidates: [] },
      customers: [nico],
    });
    assert.deepEqual(unique, { kind: "create", customerId: "c1" });

    const homonyms = decideLittleEmperorsAuto({
      booking,
      suggestion: { autoBookingId: null, candidates: [] },
      customers: [nico, { ...nico, id: "c2", email: "autre@example.com" }],
    });
    assert.equal(homonyms.kind, "wait");

    const nobody = decideLittleEmperorsAuto({
      booking,
      suggestion: { autoBookingId: null, candidates: [] },
      customers: [],
    });
    assert.equal(nobody.kind, "wait");

    const fuzzy = decideLittleEmperorsAuto({
      booking,
      suggestion: { autoBookingId: null, candidates: [] },
      customers: [
        { id: "c9", first_name: "Zoé", last_name: "Santoz", company_name: null, email: "zoe@example.com" },
      ],
    });
    assert.equal(fuzzy.kind, "wait");

    const failed = parseLeBooking({ ...sample, state: "failed" });
    assert.ok(failed);
    assert.equal(
      decideLittleEmperorsAuto({
        booking: failed,
        suggestion: { autoBookingId: null, candidates: [] },
        customers: [nico],
      }).kind,
      "wait"
    );

    const cancelled = parseLeBooking({ ...sample, state: "cancelled" });
    assert.ok(cancelled);
    assert.equal(
      decideLittleEmperorsAuto({
        booking: cancelled,
        suggestion: { autoBookingId: null, candidates: [] },
        customers: [nico],
      }).kind,
      "wait"
    );
    assert.equal(
      decideLittleEmperorsAuto({
        booking: cancelled,
        suggestion: { autoBookingId: "b-hotel", candidates: [] },
        customers: [nico],
      }).kind,
      "wait"
    );
    assert.deepEqual(
      decideLittleEmperorsAuto({
        booking: cancelled,
        suggestion: { autoBookingId: null, candidates: [] },
        customers: [nico],
        linkedBookingId: "b-deja",
      }),
      { kind: "link", bookingId: "b-deja" }
    );

    const tied = decideLittleEmperorsAuto({
      booking,
      suggestion: {
        autoBookingId: null,
        candidates: [
          { booking_id: "b1", customer_id: "c1", label: "TB1", reason: "Référence fournisseur", score: 90 },
          { booking_id: "b2", customer_id: "c1", label: "TB2", reason: "Référence fournisseur", score: 90 },
        ],
      },
      customers: [nico],
    });
    assert.equal(tied.kind, "wait");

    assert.deepEqual(
      decideLittleEmperorsAuto({
        booking,
        suggestion: { autoBookingId: "b-mail", candidates: [] },
        customers: [nico],
      }),
      { kind: "link", bookingId: "b-mail" }
    );
    assert.equal(
      decideLittleEmperorsAuto({
        booking,
        suggestion: { autoBookingId: null, candidates: [] },
        customers: [nico],
        ignored: true,
      }).kind,
      "wait"
    );
    assert.equal(leBookingExtract(booking).customer_email, "");
    assert.equal(leBookingExtract(booking).title, "London");
    assert.equal(leBookingExtract(booking).items[0]?.title, "Nobu Hotel London Portman Square");
  });

  it("relie la confirmation du mail et celle de l’API, puis pose l’hôtel", () => {
    const booking = parseLeBooking({ ...sample, confirmation_number: "64570" });
    assert.ok(booking);
    const suggestion = suggestLittleEmperorsBooking(
      booking,
      [
        {
          id: "b-mail",
          reference: "TB9",
          title: "Londres",
          destination: "London",
          customer_id: "c1",
          status: "draft",
          start_date: "2026-11-02",
          end_date: "2026-11-05",
        },
      ],
      new Map([["b-mail", [{ confirmation_ref: "64570SH046795" }]]]),
      [{ id: "c1", first_name: "Nico", last_name: "Santos", company_name: null, email: "nico@example.com" }]
    );
    assert.equal(suggestion.autoBookingId, "b-mail");
    assert.equal(
      decideLittleEmperorsAuto({
        booking,
        suggestion,
        customers: [{ id: "c1", first_name: "Nico", last_name: "Santos", company_name: null, email: "" }],
      }).kind,
      "link"
    );

    const extract = emptyBookingExtract();
    extract.items = [
      {
        kind: "hotel",
        title: "Nobu Hotel London Portman Square",
        supplier: "Little Emperors",
        confirmation_ref: "64570SH046795",
        start_at: "2026-11-02",
        end_at: "2026-11-05",
        amount: null,
        details: {},
      },
    ];
    const fromMail = suggestBookingByReference(
      extract,
      [{ id: "b-api", reference: "TB8", title: "Londres", destination: "London", customer_id: "c1" }],
      new Map([["b-api", [{ confirmation_ref: "64570" }]]])
    );
    assert.equal(fromMail.autoBookingId, "b-api");

    const ids = leItemsForHotelStamp(
      [
        { id: "room", title: "Nobu", confirmation_ref: "64570SH046795", details: { hotel_name: "Nobu Hotel London Portman Square" } },
        { id: "other", title: "Autre hôtel", confirmation_ref: "99999", details: { hotel_name: "Autre hôtel" } },
        { id: "named", title: "Nobu Hotel London Portman Square", confirmation_ref: null, details: {} },
        { id: "wrong", title: "Nobu Hotel London Portman Square", confirmation_ref: null, details: { le_hotel_id: 4 } },
      ],
      { confirmation_number: "64570", hotel_name: "Nobu Hotel London Portman Square", hotel_id: 9626 }
    );
    assert.deepEqual(ids, ["room", "named"]);

    const hotelNumber = {
      id: "hotel-conf",
      title: "Nobu",
      confirmation_ref: "HTL99881",
      start_at: "2026-11-02",
      end_at: "2026-11-05",
      details: { hotel_name: "Nobu Hotel London Portman Square", le_hotel_id: 9626 },
    };
    const byStay = leItemsForHotelStamp(
      [hotelNumber],
      {
        confirmation_number: "LECONF88",
        hotel_name: "Nobu Hotel London Portman Square",
        hotel_id: 9626,
        check_in: "2026-11-02",
        check_out: "2026-11-05",
      }
    );
    assert.deepEqual(byStay, []);
    const otherNight = leItemsForHotelStamp(
      [{ ...hotelNumber, end_at: "2026-11-06" }],
      {
        confirmation_number: "LECONF88",
        hotel_name: "Nobu Hotel London Portman Square",
        hotel_id: 9626,
        check_in: "2026-11-02",
        check_out: "2026-11-05",
      }
    );
    assert.deepEqual(otherNight, []);
    const one = leHotelStampPatch(hotelNumber, { confirmation_number: "LECONF88", hotel_id: 9626 }, 1);
    assert.equal(one.confirmation_ref, "HTL99881;LECONF88");
    assert.equal(one.details.le_hotel_id, 9626);
    const many = leHotelStampPatch(hotelNumber, { confirmation_number: "LECONF88", hotel_id: 9626 }, 2);
    assert.equal(many.confirmation_ref, undefined);
    assert.equal(many.details.le_hotel_id, 9626);
  });

  it("relie par hôtel, dates et voyageur quand les numéros diffèrent, et n’en crée pas un second", () => {
    const booking = parseLeBooking(sample);
    assert.ok(booking);
    const nico = {
      id: "c1",
      first_name: "Nico",
      last_name: "Santos",
      company_name: null,
      email: "nico@example.com",
    };
    const dossier = {
      id: "b-mail",
      reference: "TB9",
      title: "Londres",
      destination: "London",
      customer_id: "c1",
      status: "draft",
      start_date: "2026-11-02",
      end_date: "2026-11-05",
    };
    const card = {
      kind: "hotel" as const,
      title: "Nobu Hotel London Portman Square",
      confirmation_ref: "HTL99881",
      start_at: "2026-11-02",
      end_at: "2026-11-05",
      details: { hotel_name: "Nobu Hotel London Portman Square", le_hotel_id: booking.hotel_id },
    };
    const suggestion = suggestLittleEmperorsBooking(
      booking,
      [dossier],
      new Map([["b-mail", [card]]]),
      [nico]
    );
    assert.equal(suggestion.autoBookingId, "b-mail");
    assert.equal(suggestion.candidates[0]?.reason, "Nom, destination et dates");
    assert.equal(
      decideLittleEmperorsAuto({ booking, suggestion, customers: [nico] }).kind,
      "link"
    );

    const second = { ...dossier, id: "b2", reference: "TB2" };
    const tied = suggestLittleEmperorsBooking(
      booking,
      [dossier, second],
      new Map([
        ["b-mail", [card]],
        ["b2", [{ ...card }]],
      ]),
      [nico]
    );
    assert.equal(tied.autoBookingId, null);
    assert.equal(decideLittleEmperorsAuto({ booking, suggestion: tied, customers: [nico] }).kind, "wait");

    const otherGuest = suggestLittleEmperorsBooking(
      booking,
      [dossier],
      new Map([["b-mail", [card]]]),
      [{ ...nico, first_name: "Ada", last_name: "Lovelace" }]
    );
    assert.equal(otherGuest.candidates.length, 0);
    assert.equal(
      decideLittleEmperorsAuto({
        booking,
        suggestion: otherGuest,
        customers: [{ ...nico, first_name: "Ada", last_name: "Lovelace" }],
      }).kind,
      "wait"
    );
  });

  it("la preview enregistre la lecture MyLER, pas les autres secrets", () => {
    const previousEnv = process.env.VERCEL_ENV;
    const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.VERCEL_ENV = "preview";
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${PRODUCTION_SUPABASE_REF}.supabase.co`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "preview-service-role";
    assert.throws(() => createServiceClient(), /SUPABASE_SERVICE_ROLE_KEY manquant/);
    assert.doesNotThrow(() => createServiceClient({ allowPreview: true }));
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${STAGING_SUPABASE_REF}.supabase.co`;
    assert.doesNotThrow(() => createServiceClient());
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    assert.throws(() => createServiceClient(), /SUPABASE_SERVICE_ROLE_KEY manquant/);
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
  });

  it("laisse le partenaire actualiser, pas rattacher ni annuler", () => {
    assert.equal(littleEmperorsActionAllowed("partner", "sync"), true);
    assert.equal(littleEmperorsActionAllowed("partner", "attach"), false);
    assert.equal(littleEmperorsActionAllowed("partner", "cancel"), false);
    assert.equal(littleEmperorsActionAllowed("partner", "init"), false);
    assert.equal(littleEmperorsActionAllowed("ratehawk_cert", "sync"), false);
    assert.equal(littleEmperorsActionAllowed("ratehawk_cert", "attach"), false);
    assert.equal(littleEmperorsActionAllowed("ratehawk_cert", "cancel"), false);
    assert.equal(littleEmperorsActionAllowed("agent", "attach"), true);
    assert.equal(littleEmperorsActionAllowed("agent", "import"), true);
    assert.equal(littleEmperorsActionAllowed("agent", "reattach"), true);
    assert.equal(littleEmperorsActionAllowed("partner", "reattach"), false);
    assert.equal(littleEmperorsActionAllowed("lecture", "reattach"), false);
    assert.equal(littleEmperorsActionAllowed("partner", "import"), false);
    assert.equal(littleEmperorsActionAllowed("admin", "cancel"), true);
  });

  it("un prénom et un nom inversés désignent la fiche", () => {
    const booking = {
      id: 1,
      hotel_id: 9,
      hotel_name: "La Mamounia",
      city: "Marrakech",
      address: null,
      website: null,
      check_in: "2026-12-01",
      check_out: "2026-12-04",
      state: "booked",
      confirmation_number: "LEBENA",
      total_cost: "1000",
      currency: "EUR",
      is_cancellable: true,
      cancellation_deadline: null,
      guest_names: ["Benamara Yannick"],
      cancellation_policies: [],
      room_types: ["Suite"],
      benefits: [],
    };
    const customers = [
      { id: "y", first_name: "Yannick", last_name: "Benamara", company_name: null, email: "y@example.com" },
    ];
    const decision = decideLittleEmperorsAuto({
      booking,
      suggestion: { autoBookingId: null, candidates: [] },
      customers,
    });
    assert.deepEqual(decision, { kind: "create", customerId: "y" });
  });

  it("lit le webhook d’annulation sans inventer de contact", () => {
    const parsed = parseLeWebhook({ event: "hotel_booking_cancel", data: { ...sample, state: "canceled" } });
    assert.equal(parsed?.event, "hotel_booking_cancel");
    assert.equal(parsed?.booking?.state, "canceled");
    assert.equal(parsed?.booking?.website, null);
    assert.equal(webhookKeyMatches("secret", "secret"), true);
    assert.equal(webhookKeyMatches("secret", "autre"), false);
    const headers = new Headers({ "x-access-key": "secret" });
    const previous = process.env.LITTLE_EMPERORS_WEBHOOK_KEY;
    process.env.LITTLE_EMPERORS_WEBHOOK_KEY = "secret";
    assert.equal(littleEmperorsWebhookConfigured(), true);
    assert.equal(littleEmperorsWebhookAuthorized(headers), true);
    process.env.LITTLE_EMPERORS_WEBHOOK_KEY = "autre";
    assert.equal(littleEmperorsWebhookAuthorized(headers), false);
    if (previous === undefined) delete process.env.LITTLE_EMPERORS_WEBHOOK_KEY;
    else process.env.LITTLE_EMPERORS_WEBHOOK_KEY = previous;
    assert.equal(littleEmperorsWebhookConfigured(), Boolean(previous && previous.trim()));
  });
});

describe("dossier créé depuis Little Emperors", () => {
  it("réservé ou confirmé ouvre un dossier Non visible, sans message", () => {
    assert.equal(leCreatedDossierStatus("booked"), "draft");
    assert.equal(leCreatedDossierStatus("confirmed"), "draft");
    assert.equal(leCreatedDossierStatus("BOOKED"), "draft");
    assert.equal(leCreatedDossierStatus("pending"), "draft");
    assert.equal(leCreatedDossierStatus(null), "draft");
    const src = readFileSync(new URL("./little-emperors-sync.ts", import.meta.url), "utf8");
    const start = src.indexOf("export async function attachLittleEmperorsBooking");
    const end = src.indexOf("export async function cancelLittleEmperorsFromCrm");
    const fn = src.slice(start, end);
    assert.match(fn, /leCreatedDossierStatus\(booking\.state\)/);
    assert.match(fn, /visibleToClient:\s*false/);
    assert.match(fn, /visible_to_client:\s*false/);
    assert.doesNotMatch(fn, /notifyStayPublished/);
    assert.doesNotMatch(fn, /visibleToClient = dossierStatus === "confirmed"/);
  });
});

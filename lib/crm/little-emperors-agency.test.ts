import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyAgencyRoute } from "./agency-routes";
import type { NormalizedRate } from "./hotel-providers/types";
import { searchUnifiedHotels, type UnifiedProviderRunner } from "./hotel-providers/unified-search";
import {
  LE_AGENCY_BOOKING_CLOSED,
  LE_AGENCY_QUOTE_TTL_MS,
  bookLeAgencyStay,
  leAgencyBookingEnabled,
  leAgencyRequestDecision,
  leAgencySearchReservation,
  parseAgencySellPrice,
  readLeAgencyQuote,
  verifyLeAgencyRate,
  withoutCard,
} from "./little-emperors-agency";

const root = process.cwd();
const PAN = "4242424242424242";
const DOSSIER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = Date.parse("2026-12-21T12:00:00.000Z");

type Row = Record<string, unknown>;

function stay() {
  return { checkIn: "2027-11-27", checkOut: "2027-11-28", rooms: [{ adults: 2, children: [] as { age: number }[] }] };
}

function leRate(patch: Partial<NormalizedRate> = {}): NormalizedRate {
  return {
    provider: "little_emperors",
    canonicalId: null,
    providerHotelId: "15",
    providerRateToken: { sessionId: "SESS-1", rateIndex: "RATE-1", rateKey: "RATE-1", hotelId: 15 },
    roomName: "1 Queen Standard",
    board: { code: "RO", label: "Chambre seule" },
    cancellation: { refundable: true, freeUntil: null, penalties: [], text: "Annulation gratuite avant le 26 novembre 2027." },
    netCents: 14274,
    currency: "EUR",
    taxesIncludedCents: null,
    taxesExcludedCents: null,
    dueAtPropertyCents: null,
    commission: null,
    paymentMode: "supplier_collect",
    rapidProfile: null,
    rateType: null,
    hotel: { name: "Hotel Indigo Bordeaux", city: "Bordeaux" },
    room: { label: "1 Queen Standard" },
    price: {
      totalInclusiveCents: 14274,
      currency: "EUR",
      baseRateCents: null,
      taxesAndServiceFeesCents: null,
      dueAtPropertyCents: null,
      strikethroughCents: null,
      payNowCents: 14274,
      payLaterCents: 0,
    },
    agency: { commissionPct: null, commissionCents: null },
    payment: { collect: "supplier", merchantOfRecord: "supplier", needsCard: false },
    perks: [],
    legalLines: [],
    expiresAt: "2028-01-01T00:00:00.000Z",
    ...patch,
  };
}

function availability(amount: number, requiresCvc = false) {
  return [
    {
      hotel_id: 15,
      hotel_name: "Hotel Indigo Bordeaux",
      session_id: "SESS-FRESH",
      is_available: true,
      room_types: [
        {
          name: "1 Queen Standard",
          rates: [
            {
              rate_index: "RATE-1",
              total_to_book: amount,
              total_to_book_in_requested_currency: amount,
              currency_code: "EUR",
              requested_currency_code: "EUR",
              requires_cvc: requiresCvc,
              can_cancel: true,
              cancellation_policy: "Annulation gratuite avant le 26 novembre 2027.",
            },
          ],
        },
      ],
    },
  ];
}

function bookingPayload() {
  return {
    id: 9001,
    confirmation_number: "STG9001",
    hotel_id: 15,
    hotel_name: "Hotel Indigo Bordeaux",
    city: "Bordeaux",
    address: "1 quai des Chartrons",
    check_in: "2027-11-27",
    check_out: "2027-11-28",
    state: "confirmed",
    currency: "EUR",
    total_cost: "142.74",
    is_cancellable: true,
    cancellation_deadline: "2027-11-26T18:00:00.000000Z",
    guest_names: ["Camille Martin"],
    cancellation_policies: [],
    room_types: ["1 Queen Standard"],
    rooms: [{ guest_name: "Camille Martin", room_type: "1 Queen Standard" }],
  };
}

function memory() {
  const tables: Record<string, Row[]> = {
    crm_bookings: [{ id: DOSSIER, reference: "TB-2026-0042" }],
    crm_booking_items: [],
    crm_le_bookings: [],
    crm_audit_events: [],
  };
  function from(table: string) {
    const state = { op: "select" as "select" | "insert" | "upsert", payload: {} as Row, filters: [] as { col: string; val: unknown }[] };
    const api = {
      select() {
        return api;
      },
      insert(payload: Row) {
        state.op = "insert";
        state.payload = payload;
        return api;
      },
      upsert(payload: Row) {
        state.op = "upsert";
        state.payload = payload;
        return api;
      },
      eq(col: string, val: unknown) {
        state.filters.push({ col, val });
        return api;
      },
      maybeSingle() {
        return Promise.resolve(run(true));
      },
      single() {
        return Promise.resolve(run(true));
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(run(false)).then(resolve, reject);
      },
    };
    function run(single: boolean) {
      const bucket = tables[table] || (tables[table] = []);
      if (state.op === "insert") {
        const row = { id: `${table}-${bucket.length + 1}`, ...state.payload };
        bucket.push(row);
        return { data: single ? row : [row], error: null };
      }
      if (state.op === "upsert") {
        const found = bucket.find((row) => row.le_booking_id === state.payload.le_booking_id);
        if (found) Object.assign(found, state.payload);
        else bucket.push({ id: `${table}-${bucket.length + 1}`, ...state.payload });
        return { data: null, error: null };
      }
      const hits = bucket.filter((row) => state.filters.every((filter) => row[filter.col] === filter.val));
      return { data: single ? hits[0] || null : hits, error: null };
    }
    return api;
  }
  return { client: { from } as unknown as SupabaseClient, tables };
}

function callsOf() {
  const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method: init?.method || "GET", body });
    if (url.includes("/v2/hotels/availability")) return Response.json(availability(142.74));
    if (url.includes("/v2/hotels/bookings")) return Response.json(bookingPayload());
    return new Response("absent", { status: 404 });
  };
  return { calls, fetchImpl };
}

const saved = {
  key: process.env.LITTLE_EMPERORS_API_KEY,
  base: process.env.LITTLE_EMPERORS_API_BASE,
  flag: process.env.LE_AGENCY_BOOKING_ENABLED,
  vercel: process.env.VERCEL_ENV,
};

function openLe() {
  process.env.VERCEL_ENV = "preview";
  process.env.LITTLE_EMPERORS_API_KEY = "test-le-key";
  process.env.LITTLE_EMPERORS_API_BASE = "https://api-staging.littleemperors.com";
  process.env.LE_AGENCY_BOOKING_ENABLED = "1";
}

function restore() {
  const put = (key: "LITTLE_EMPERORS_API_KEY" | "LITTLE_EMPERORS_API_BASE" | "LE_AGENCY_BOOKING_ENABLED" | "VERCEL_ENV", value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  put("LITTLE_EMPERORS_API_KEY", saved.key);
  put("LITTLE_EMPERORS_API_BASE", saved.base);
  put("LE_AGENCY_BOOKING_ENABLED", saved.flag);
  put("VERCEL_ENV", saved.vercel);
}

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

test("l’interrupteur agence est fermé par défaut et la décision HTTP suit la session", () => {
  assert.equal(leAgencyBookingEnabled({}), false);
  assert.equal(leAgencyBookingEnabled({ LE_AGENCY_BOOKING_ENABLED: "0" }), false);
  assert.equal(leAgencyBookingEnabled({ LE_AGENCY_BOOKING_ENABLED: "true" }), true);
  assert.deepEqual(leAgencyRequestDecision({ session: false, enabled: false }), { status: 401, error: "Non authentifié" });
  assert.deepEqual(leAgencyRequestDecision({ session: false, enabled: true }), { status: 401, error: "Non authentifié" });
  assert.deepEqual(leAgencyRequestDecision({ session: true, enabled: false }), { status: 404, error: "Introuvable" });
  assert.equal(leAgencyRequestDecision({ session: true, enabled: true }), null);
  assert.equal(parseAgencySellPrice("180,5"), 180.5);
  assert.equal(parseAgencySellPrice("142.74"), 142.74);
  assert.equal(parseAgencySellPrice(""), null);
  assert.equal(parseAgencySellPrice(0), null);
  assert.equal(parseAgencySellPrice("142.749"), null);
  const stripped = withoutCard({ jeton: "a", credit_card: { number: PAN, cvc: "123" }, carte: { numero: PAN } }) as Record<string, unknown>;
  assert.equal("credit_card" in stripped, false);
  assert.equal("carte" in stripped, false);
  assert.equal(JSON.stringify(stripped).includes(PAN), false);
});

test("un tarif Little Emperors reçoit un jeton de 15 minutes, ou un motif explicite", () => {
  openLe();
  try {
    delete process.env.LE_AGENCY_BOOKING_ENABLED;
    const closed = leAgencySearchReservation(leRate(), stay());
    assert.equal(closed.jeton, null);
    assert.equal(closed.reservable, false);
    assert.equal(closed.motif, LE_AGENCY_BOOKING_CLOSED);
    process.env.LE_AGENCY_BOOKING_ENABLED = "1";
    const foreign = leAgencySearchReservation(leRate({ currency: "USD" }), stay());
    assert.equal(foreign.reservable, false);
    assert.match(foreign.motif || "", /euros/);
    const card = leAgencySearchReservation(leRate({ payment: { collect: "supplier", merchantOfRecord: "supplier", needsCard: true } }), stay());
    assert.match(card.motif || "", /carte/);
    assert.equal(card.jeton, null);
    const signed = leAgencySearchReservation(leRate(), stay(), process.env, NOW);
    assert.equal(signed.reservable, true);
    const quote = readLeAgencyQuote(signed.jeton || "", NOW + 1000);
    assert.equal(quote?.kind, "recherche");
    assert.equal(quote?.netCents, 14274);
    assert.equal(quote?.exp, NOW + LE_AGENCY_QUOTE_TTL_MS);
    assert.equal(readLeAgencyQuote(signed.jeton || "", NOW + LE_AGENCY_QUOTE_TTL_MS + 1), null);
    assert.equal(readLeAgencyQuote(`${signed.jeton}x`, NOW), null);
    const other = leAgencySearchReservation(leRate({ provider: "ratehawk" }), stay());
    assert.equal(other.motif, null);
  } finally {
    restore();
  }
});

test("la recherche unifiée signe le tarif Little Emperors seulement si l’interrupteur est ouvert", async () => {
  openLe();
  try {
    const runner: UnifiedProviderRunner = {
      id: "little_emperors",
      enabled: () => true,
      search: async () => ({ rates: [leRate()] }),
    };
    delete process.env.LE_AGENCY_BOOKING_ENABLED;
    const off = await searchUnifiedHotels(stay(), { enabled: () => true, providers: [runner] });
    assert.equal(off.hotels[0]?.rates[0]?.reservable, false);
    assert.equal(off.hotels[0]?.rates[0]?.reservationMotif, LE_AGENCY_BOOKING_CLOSED);
    assert.equal(off.hotels[0]?.rates[0]?.jeton, null);
    process.env.LE_AGENCY_BOOKING_ENABLED = "on";
    const on = await searchUnifiedHotels(stay(), { enabled: () => true, providers: [runner] });
    assert.equal(on.hotels[0]?.rates[0]?.reservable, true);
    assert.equal(typeof on.hotels[0]?.rates[0]?.jeton, "string");
  } finally {
    restore();
  }
});

test("vérifier puis réserver : dossier existant, prix saisi, aucune carte", async () => {
  openLe();
  const seen: string[] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => {
    seen.push(args.map((part) => String(part)).join(" "));
  };
  try {
    const signed = leAgencySearchReservation(leRate(), stay(), process.env, NOW);
    delete process.env.LE_AGENCY_BOOKING_ENABLED;
    const refused = await verifyLeAgencyRate(signed.jeton || "", undefined, NOW);
    assert.equal(refused.status, 404);
    process.env.LE_AGENCY_BOOKING_ENABLED = "1";

    const http = callsOf();
    const checked = await verifyLeAgencyRate(signed.jeton || "", http.fetchImpl, NOW);
    assert.equal(checked.ok, true);
    if (!checked.ok) return;
    assert.equal(checked.body.prix_change, false);
    assert.equal(checked.body.prix_net, "142.74");
    assert.equal(http.calls.some((call) => call.url.includes("/bookings")), false);

    const db = memory();
    const booked = await bookLeAgencyStay(
      {
        raw: {
          jeton: checked.body.jeton,
          dossier: "TB-2026-0042",
          prenom: "Camille",
          nom: "Martin",
          prix: "210,00",
          credit_card: { number: PAN, cvc: "123", name: "Camille Martin" },
          carte: { numero: PAN, cvc: "123" },
        },
        guestEmail: "agent@travelba.fr",
        actorId: "staff-1",
        supabase: db.client,
        fetchImpl: http.fetchImpl,
      },
      NOW
    );
    assert.equal(booked.ok, true);
    if (!booked.ok) return;
    assert.equal(booked.body.confirmation, "STG9001");
    assert.equal(booked.body.prix_vente, 210);
    assert.equal(booked.body.net, "142.74");
    assert.equal(booked.body.dossier_id, DOSSIER);
    const item = db.tables.crm_booking_items[0];
    assert.equal(item.amount, 210);
    assert.equal(item.visible_to_client, false);
    assert.equal(item.include_in_ledger, false);
    const details = item.details as { prix_vente: number; net_amount: string; client_hidden: boolean; le_booking_id: number };
    assert.equal(details.prix_vente, 210);
    assert.equal(details.net_amount, "142.74");
    assert.equal(details.client_hidden, true);
    assert.equal(details.le_booking_id, 9001);
    assert.equal(db.tables.crm_le_bookings[0]?.status, "linked");
    assert.equal(db.tables.crm_le_bookings[0]?.crm_booking_id, DOSSIER);
    assert.equal(db.tables.crm_audit_events.length, 1);
    const posted = http.calls.find((call) => call.url.includes("/bookings") && call.method === "POST");
    assert.ok(posted);
    assert.equal("credit_card" in (posted.body || {}), false);
    assert.equal(posted.body?.guest_name, "Camille Martin");
    const stored = JSON.stringify({ tables: db.tables, response: booked.body, logs: seen });
    assert.equal(stored.includes(PAN), false);
    assert.equal(stored.includes("123"), false);
    assert.equal(stored.toLowerCase().includes("cvc"), false);
    assert.equal(JSON.stringify(db.tables).includes("agent@travelba.fr"), false);
    assert.equal(db.tables.crm_hotel_direct_stays, undefined);

    const missing = await bookLeAgencyStay(
      {
        raw: { jeton: checked.body.jeton, dossier: "TB-2099-0001", prenom: "Camille", nom: "Martin", prix: "210" },
        guestEmail: "agent@travelba.fr",
        actorId: null,
        supabase: db.client,
        fetchImpl: http.fetchImpl,
      },
      NOW
    );
    assert.equal(missing.status, 404);
    assert.equal(http.calls.filter((call) => call.url.includes("/bookings") && call.method === "POST").length, 1);
  } finally {
    console.error = error;
    restore();
  }
});

test("un prix net qui bouge attend une confirmation, et une carte exigée arrête avant l’achat", async () => {
  openLe();
  try {
    const signed = leAgencySearchReservation(leRate(), stay(), process.env, NOW);
    const http = callsOf();
    http.fetchImpl = async (input, _init) => {
      const url = String(input);
      if (url.includes("/availability")) return Response.json(availability(150));
      throw new Error("pas de réservation");
    };
    const moved = await verifyLeAgencyRate(signed.jeton || "", http.fetchImpl, NOW);
    assert.equal(moved.ok, true);
    if (!moved.ok) return;
    assert.equal(moved.body.prix_change, true);
    assert.equal(moved.body.prix_net, "150.00");
    const db = memory();
    const held = await bookLeAgencyStay(
      {
        raw: { jeton: moved.body.jeton, dossier: DOSSIER, prenom: "Camille", nom: "Martin", prix: "220" },
        guestEmail: "agent@travelba.fr",
        actorId: null,
        supabase: db.client,
        fetchImpl: http.fetchImpl,
      },
      NOW
    );
    assert.equal(held.ok, false);
    if (held.ok) return;
    assert.equal(held.status, 409);
    assert.match(held.body.error, /prix net/);
    assert.equal(db.tables.crm_booking_items.length, 0);

    const cardFetch: typeof fetch = async (input) => {
      if (String(input).includes("/availability")) return Response.json(availability(142.74, true));
      throw new Error("pas de réservation");
    };
    const card = await verifyLeAgencyRate(signed.jeton || "", cardFetch, NOW);
    assert.equal(card.ok, false);
    if (card.ok) return;
    assert.equal(card.status, 409);
    assert.match(card.body.error, /carte/);
  } finally {
    restore();
  }
});

test("les routes agence sont classées, et le parcours client ne les connaît pas", () => {
  const verifier = readFileSync(join(root, "app/api/admin/hotels/little-emperors/verifier/route.ts"), "utf8");
  const book = readFileSync(join(root, "app/api/admin/hotels/little-emperors/reserver/route.ts"), "utf8");
  const panel = readFileSync(join(root, "components/admin/LittleEmperorsBookingPanel.tsx"), "utf8");
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  for (const src of [verifier, book]) {
    assert.ok(src.indexOf("requireStaff") < src.indexOf("leAgencyBookingEnabled"));
    assert.match(src, /requireStaff/);
    assert.match(src, /404|leAgencyRequestDecision/);
  }
  assert.match(book, /withoutCard/);
  assert.doesNotMatch(panel, /credit_card|cvc|cvv|cryptogramme/i);
  assert.match(panel, /Réserver/);
  assert.match(panel, /Prix de vente/);
  assert.match(search, /LittleEmperorsBookingPanel/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  const verified = classifyAgencyRoute("POST", "/api/admin/hotels/little-emperors/verifier");
  const reserved = classifyAgencyRoute("POST", "/api/admin/hotels/little-emperors/reserver");
  assert.equal(verified?.permission, "edit_dossiers");
  assert.equal(verified?.journal, true);
  assert.equal(reserved?.permission, "edit_dossiers");
  assert.equal(reserved?.journal, true);
  assert.match(reserved?.summary || "", /Little Emperors/);
  const clientRoots = ["app/mon-compte", "app/api/client", "app/hotels", "components/account"].filter((dir) => {
    try {
      return statSync(join(root, dir)).isDirectory();
    } catch {
      return false;
    }
  });
  for (const dir of clientRoots) {
    for (const file of walk(join(root, dir))) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const src = readFileSync(file, "utf8");
      assert.equal(src.includes("little-emperors/verifier"), false, file);
      assert.equal(src.includes("little-emperors/reserver"), false, file);
      assert.equal(src.includes("LE_AGENCY_BOOKING_ENABLED"), false, file);
      assert.equal(src.includes("LittleEmperorsBookingPanel"), false, file);
    }
  }
  for (const file of ["lib/crm/hotel-direct-run.ts", "lib/crm/le-direct-book.ts", "lib/crm/le-self-book.ts", "lib/crm/hotel-search.ts"]) {
    assert.equal(readFileSync(join(root, file), "utf8").includes("little-emperors-agency"), false, file);
  }
});

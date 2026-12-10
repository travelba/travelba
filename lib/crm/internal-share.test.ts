import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PublicTripView } from "../../components/crm/PublicTripView";
import { publicTripItems } from "./trip-share";
import {
  createInternalShare,
  internalShareCarnet,
  internalShareDays,
  internalShareDecision,
  internalShareHash,
  internalShareToken,
  isInternalShareToken,
  readInternalShare,
  revokeInternalShare,
  shareCreatedSummary,
  shareRevokedSummary,
  type ShareItemInput,
} from "./internal-share";

const BOOKING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HOTEL = "11111111-1111-4111-8111-111111111111";
const FLIGHT = "22222222-2222-4222-8222-222222222222";
const HIDDEN_PRICE = "12AB34567";
const NOTE = "note secrete du dossier";
const PAY_URL = "https://pay.example/secret-lien";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  const writes: { table: string; op: "insert" | "update"; payload: Row }[] = [];
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    let inserted: Row | null = null;
    const run = () => {
      if (op === "insert" && inserted) {
        tables[table].push(inserted);
        writes.push({ table, op, payload: inserted });
        return [inserted];
      }
      const matched = tables[table].filter((row) => filters.every((filter) => filter(row)));
      if (op === "update") {
        writes.push({ table, op, payload });
        for (const row of matched) Object.assign(row, payload);
      }
      return matched;
    };
    const api = {
      select() {
        return api;
      },
      insert(value: Row) {
        op = "insert";
        inserted = { id: crypto.randomUUID(), ...value };
        return api;
      },
      update(value: Row) {
        op = "update";
        payload = value;
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      limit() {
        return api;
      },
      maybeSingle() {
        const rows = run();
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      single() {
        const rows = run();
        return Promise.resolve({ data: rows[0] ?? null, error: rows[0] ? null : { message: "missing" } });
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void) {
        return Promise.resolve({ data: run(), error: null }).then(resolve);
      },
    };
    return api;
  }
  return { from, tables, writes };
}

function stay() {
  return {
    id: BOOKING,
    reference: "TB-2026-9001",
    title: "Tel Aviv · Haifa",
    destination: "Tel Aviv",
    start_date: "2026-06-02",
    end_date: "2026-06-08",
    currency: "EUR",
    status: "draft",
    visible_to_client: false,
    price_mode: "cartes",
    notes_internal: NOTE,
    total_amount: 0,
  };
}

function hotel(): ShareItemInput {
  return {
    id: HOTEL,
    booking_id: BOOKING,
    kind: "hotel",
    title: "The Norman",
    supplier: "Little Emperors",
    start_at: "2026-06-02T00:00:00",
    end_at: "2026-06-06T00:00:00",
    amount: 1000,
    sort_order: 2,
    visible_to_client: false,
    lifecycle: "active",
    details: {
      hotel_name: "The Norman",
      city: "Tel Aviv",
      supplier_net_eur: 800,
      passport_number: HIDDEN_PRICE,
      payment_url: PAY_URL,
      notes_internal: NOTE,
    },
  };
}

function flight(): ShareItemInput {
  return {
    id: FLIGHT,
    booking_id: BOOKING,
    kind: "flight",
    title: "Tel Aviv → Paris",
    start_at: "2026-06-06T14:30:00",
    end_at: "2026-06-06T18:05:00",
    amount: 400,
    sort_order: 1,
    visible_to_client: false,
    lifecycle: "active",
    details: {
      city_from: "Tel Aviv",
      city_to: "Paris",
      from: "TLV",
      to: "CDG",
      flight_number: "LY 325",
      passengers: [{ first_name: "Camille", last_name: "Martin", passport_number: HIDDEN_PRICE }],
    },
  };
}

function db() {
  return memoryAdmin({
    crm_bookings: [stay()],
    crm_booking_items: [hotel() as Row, flight() as Row, { ...hotel(), id: "33333333-3333-4333-8333-333333333333", lifecycle: "cancelled", title: "Annulé" }],
    crm_booking_travelers: [{ booking_id: BOOKING, first_name: "Camille", last_name: "Martin" }],
    crm_trip_costs: [],
  });
}

test("le jeton est imprévisible et seule son empreinte se compare", () => {
  const token = internalShareToken();
  assert.equal(isInternalShareToken(token), true);
  assert.equal(isInternalShareToken("court"), false);
  const hash = internalShareHash(token);
  assert.equal(hash.length, 64);
  assert.equal(hash.includes(token), false);
  assert.equal(internalShareDays(undefined), 7);
  assert.equal(internalShareDays(14), 14);
  assert.equal(internalShareDays(0), null);
  assert.equal(internalShareDays(31), null);
});

test("un lien valide, expiré ou révoqué se distingue", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  const expires = "2026-06-08T12:00:00.000Z";
  assert.equal(internalShareDecision({ expires_at: expires, revoked_at: null }, now), "valid");
  assert.equal(internalShareDecision({ expires_at: expires, revoked_at: null }, new Date(expires)), "valid");
  assert.equal(internalShareDecision({ expires_at: expires, revoked_at: null }, new Date("2026-06-08T12:00:00.001Z")), "expired");
  assert.equal(internalShareDecision({ expires_at: "2020-01-01T00:00:00Z", revoked_at: "2026-01-01T00:00:00Z" }, now), "revoked");
  assert.equal(internalShareDecision(null, now), "unknown");
});

test("les cartes cachées apparaissent, les coûts seulement avec le lien, la visibilité ne change pas", async () => {
  const admin = db();
  const created = await createInternalShare(admin as unknown as SupabaseClient, {
    bookingId: BOOKING,
    includeCosts: false,
    days: 7,
    staffId: null,
    origin: "https://travelba.fr",
    now: new Date("2026-06-01T12:00:00Z"),
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.match(created.url, /^https:\/\/travelba\.fr\/i\/[A-Za-z0-9_-]{43,}$/);
  assert.equal(created.visible_to_client, false);
  assert.equal(created.avec_couts, false);
  const stored = admin.tables.crm_internal_shares[0];
  const token = created.url.split("/i/")[1];
  assert.equal(stored.token_hash, internalShareHash(token));
  assert.equal(JSON.stringify(stored).includes(token), false);
  assert.equal(admin.tables.crm_bookings[0].visible_to_client, false);
  assert.equal(admin.writes.some((row) => row.table === "crm_bookings"), false);
  assert.equal(admin.writes.some((row) => row.table === "crm_transactions"), false);

  const plain = await readInternalShare(admin as unknown as SupabaseClient, token, new Date("2026-06-02T12:00:00Z"));
  assert.equal(plain.state, "valid");
  const carnet = plain.carnet;
  assert.ok(carnet);
  if (!carnet) return;
  assert.deepEqual(carnet.items.map((item) => item.title).sort(), ["Tel Aviv → Paris", "The Norman"]);
  assert.equal(carnet.items.every((item) => item.visible_to_client), true);
  assert.equal(carnet.items.some((item) => item.title === "Annulé"), false);
  assert.equal(Object.keys(carnet.footnotes).length, 0);
  const html = renderToStaticMarkup(
    createElement(PublicTripView, {
      booking: carnet.booking,
      items: carnet.items,
      docs: [],
      calendarBase: null,
      notice: "Aperçu interne – non visible par le client",
      cardFootnotes: carnet.footnotes,
      showSalePrices: true,
      moneySummary: carnet.money,
    })
  );
  assert.match(html, /Aperçu interne – non visible par le client/);
  assert.match(html, /Itinéraire/);
  assert.match(html, /Page du voyage, sans connexion/);
  assert.match(html, /The Norman/);
  assert.match(html, /Tel Aviv → Paris/);
  assert.match(html, /14h30/);
  assert.match(html, /18h05/);
  assert.match(html, /400/);
  assert.match(html, /Total du voyage/);
  assert.equal(html.includes("Caché au client"), false);
  assert.equal(html.includes("Coût"), false);
  assert.equal(html.includes("Marge"), false);
  assert.equal(html.includes("800"), false);
  assert.equal(html.includes(HIDDEN_PRICE), false);
  assert.equal(html.includes(NOTE), false);
  assert.equal(html.includes(PAY_URL), false);
  assert.equal(html.includes("/agenda"), false);
  assert.equal(admin.writes.some((row) => row.op === "update"), false);

  const clientOnly = publicTripItems([flight(), hotel()].map((item) => ({ ...item, visible_to_client: item.id === HOTEL ? false : true })));
  const clientHtml = renderToStaticMarkup(
    createElement(PublicTripView, {
      booking: carnet.booking,
      items: carnet.items.filter((item) => clientOnly.some((row) => row.id === item.id)),
      docs: [],
      partage: "23456789",
    })
  );
  assert.equal(clientHtml.includes("Aperçu interne"), false);
  assert.equal(clientHtml.includes("The Norman"), false);
  assert.equal(clientHtml.includes("Total du voyage"), false);
  assert.equal(clientHtml.includes("€"), false);
  assert.match(clientHtml, /Tel Aviv → Paris/);
  assert.match(clientHtml, /Page du voyage, sans connexion/);

  const withCosts = internalShareCarnet({
    booking: stay(),
    items: [hotel(), flight()],
    costs: [],
    includeCosts: true,
    hidePrices: false,
  });
  assert.match(withCosts.footnotes[HOTEL] || "", /800/);
  assert.match(withCosts.footnotes[HOTEL] || "", /200/);
  assert.match(withCosts.footnotes[FLIGHT] || "", /Coût/);
  const costHtml = renderToStaticMarkup(
    createElement(PublicTripView, {
      booking: withCosts.booking,
      items: withCosts.items,
      docs: [],
      calendarBase: null,
      notice: "Aperçu interne – non visible par le client",
      cardFootnotes: withCosts.footnotes,
      showSalePrices: true,
      moneySummary: withCosts.money,
    })
  );
  assert.match(costHtml, /Coût/);
  assert.match(costHtml, /800/);
  assert.match(costHtml, /Marge/);
  assert.match(costHtml, /%/);
  assert.match(costHtml, /Récapitulatif/);
  assert.match(costHtml, new RegExp(NOTE));
  assert.equal(costHtml.includes(HIDDEN_PRICE), false);
  assert.equal(costHtml.includes("pour le client"), false);

  const hiddenPrices = internalShareCarnet({
    booking: { ...stay(), notes_client: "pour le client" },
    items: [hotel(), flight()],
    costs: [],
    includeCosts: false,
    hidePrices: true,
  });
  assert.equal(hiddenPrices.items.find((item) => item.kind === "hotel")?.amount, 1000);
  assert.equal(hiddenPrices.booking.notes_client, null);
  assert.equal(JSON.stringify(hiddenPrices.footnotes), "{}");
  assert.equal(hiddenPrices.money.cost, undefined);
});

test("un lien expiré ou révoqué ne s’ouvre plus et ne touche pas au dossier", async () => {
  const admin = db();
  const created = await createInternalShare(admin as unknown as SupabaseClient, {
    bookingId: BOOKING,
    includeCosts: false,
    days: 7,
    staffId: null,
    origin: "https://travelba.fr",
    now: new Date("2020-01-01T00:00:00Z"),
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const token = created.url.split("/i/")[1];
  const expired = await readInternalShare(admin as unknown as SupabaseClient, token, new Date("2026-06-01T00:00:00Z"));
  assert.equal(expired.state, "expired");
  assert.equal(expired.carnet, undefined);

  const fresh = await createInternalShare(admin as unknown as SupabaseClient, {
    bookingId: BOOKING,
    includeCosts: true,
    days: 7,
    staffId: null,
    origin: "https://travelba.fr",
    now: new Date("2026-06-01T00:00:00Z"),
  });
  assert.equal(fresh.ok, true);
  if (!fresh.ok) return;
  const revoked = await revokeInternalShare(admin as unknown as SupabaseClient, { shareId: fresh.partage_id, bookingId: BOOKING });
  assert.equal(revoked.ok, true);
  if (!revoked.ok) return;
  assert.equal(revoked.revoque, 1);
  const again = await readInternalShare(admin as unknown as SupabaseClient, fresh.url.split("/i/")[1], new Date("2026-06-02T00:00:00Z"));
  assert.equal(again.state, "revoked");
  assert.equal(admin.tables.crm_bookings[0].visible_to_client, false);
  assert.equal(admin.tables.crm_bookings[0].status, "draft");
  assert.equal(admin.tables.crm_bookings[0].total_amount, 0);
  assert.equal(admin.writes.every((row) => row.table === "crm_internal_shares"), true);
  assert.match(shareCreatedSummary({ reference: "TB-2026-9001", days: 7, includeCosts: false }), /sans|7 jours/);
  assert.equal(shareCreatedSummary({ reference: "TB-2026-9001", days: 7, includeCosts: false }).includes("http"), false);
  assert.match(shareRevokedSummary("TB-2026-9001"), /révoqué/);
});

test("l’écran, le menu et les outils ne publient pas le dossier", () => {
  const page = readFileSync(new URL("../../app/i/[token]/page.tsx", import.meta.url), "utf8");
  const shared = readFileSync(new URL("../../components/crm/PublicTripView.tsx", import.meta.url), "utf8");
  const menu = readFileSync(new URL("../../components/admin/BookingEditor.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../../app/api/admin/bookings/[id]/partage-interne/route.ts", import.meta.url), "utf8");
  const mcp = readFileSync(new URL("./mcp-internal-share.ts", import.meta.url), "utf8");
  assert.match(page, /noindex|index: false/);
  assert.match(page, /PublicTripView/);
  assert.match(page, /Aperçu interne – non visible par le client/);
  assert.match(shared, /amount: null/);
  assert.equal(page.includes("InternalShareView"), false);
  assert.match(menu, /Partager en interne/);
  assert.match(route, /recordAgencyJournal/);
  assert.match(route, /Partage interne créé|shareCreatedSummary/);
  assert.match(route, /shareRevokedSummary/);
  assert.equal(route.includes("visible_to_client: true"), false);
  assert.match(mcp, /recordAgencyJournal/);
  assert.equal(mcp.includes("visible_to_client: true"), false);
  assert.match(shareCreatedSummary({ reference: "TB-2026-9001", days: 1, includeCosts: true }), /coûts et marges/);
});

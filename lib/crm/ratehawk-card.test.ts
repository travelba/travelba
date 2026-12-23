import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { startBooking, pollBooking } from "./ratehawk/book";
import type { EtgCall } from "./ratehawk/client";
import { loadRatehawkConfig, RATEHAWK_BOOKING_CLOSED, ratehawkBookingEnabled } from "./ratehawk/config";
import { decideBookingStatus } from "./ratehawk/machine";
import { PAYOTA_INIT_URL, initPartnerCard } from "./ratehawk/payota";
import { signQuote } from "./ratehawk/quote";
import { redact } from "./ratehawk/redact";
import {
  cardItemId,
  payotaLogRow,
  prepareCard,
  publicCardError,
  ratehawkThreeDsReturnUrl,
  readThreeDs,
  scrubCardText,
} from "./ratehawk/three-ds";

const PAN = "4242424242424242";
const CVC = "737";
const INIT = "11111111-1111-4111-8111-111111111111";
const PAY = "22222222-2222-4222-8222-222222222222";
const HASH = "p-64bf9aa1-e848-48f5-a23c-f7732b90b3c8";

function baseConfig(environment: "sandbox" | "production" = "production") {
  const loaded = loadRatehawkConfig({
    RATEHAWK_ENV: "sandbox",
    RATEHAWK_KEY_ID: "101003426",
    RATEHAWK_API_KEY: "secret-key",
    RATEHAWK_AGENCY_EMAIL: "reservations@travelba.fr",
  });
  return { ...loaded, environment };
}

function quoteFor(config: ReturnType<typeof baseConfig>, payment = "deposit") {
  return signQuote(
    {
      book_hash: HASH,
      hid: 10004834,
      amount: "100.00",
      currency_code: "EUR",
      show_amount: "100.00",
      show_currency_code: "EUR",
      payment_type: payment,
      price_increased: false,
    },
    config
  );
}

function card() {
  return { number: ` ${PAN} `, month: "12", year: "2028", holder: "Ada Lovelace", cvc: CVC };
}

function bookingInput(token: string, extra: Record<string, unknown> = {}) {
  return {
    quoteToken: token,
    hid: 10004834,
    hotelName: "Hôtel test",
    checkin: "2026-12-24",
    checkout: "2026-12-26",
    residency: "fr",
    searched: [{ adults: 1, children: [] }],
    rooms: [{ guests: [{ first_name: "Ada", last_name: "Lovelace" }] }],
    priceAccepted: true,
    acceptFormPrice: false,
    scenario: null,
    dossier: "TB-2026-0099",
    userIp: "203.0.113.8",
    phone: "33601020304",
    ...extra,
  };
}

type Row = Record<string, unknown>;

function memoryDb(seed: Row[] = []) {
  const tables = new Map<string, Row[]>([["crm_ratehawk_bookings", seed.map((row) => ({ ...row }))]]);
  function rowsOf(name: string) {
    let rows = tables.get(name);
    if (!rows) {
      rows = [];
      tables.set(name, rows);
    }
    return rows;
  }
  return {
    tables,
    from(name: string) {
      const rows = rowsOf(name);
      const query: { filters: [string, unknown][]; inn: [string, unknown[]] | null; patch: Row | null; inserted: Row | null } = {
        filters: [],
        inn: null,
        patch: null,
        inserted: null,
      };
      const matches = () =>
        rows.filter((row) => {
          if (query.filters.some(([key, value]) => row[key] !== value)) return false;
          if (query.inn && !query.inn[1].includes(row[query.inn[0]])) return false;
          return true;
        });
      const chain = {
        select() {
          return chain;
        },
        insert(row: Row) {
          const saved = { id: `id-${rows.length + 1}`, ...row };
          rows.push(saved);
          query.inserted = saved;
          return chain;
        },
        update(patch: Row) {
          query.patch = patch;
          return chain;
        },
        eq(key: string, value: unknown) {
          query.filters.push([key, value]);
          return chain;
        },
        in(key: string, value: unknown[]) {
          query.inn = [key, value];
          return chain;
        },
        limit() {
          return chain;
        },
        async maybeSingle() {
          return { data: matches()[0] ?? null, error: null };
        },
        async single() {
          const data = query.inserted ?? matches()[0] ?? null;
          return { data, error: data ? null : { message: "missing" } };
        },
        then(resolve: (value: { data: Row[]; error: null }) => void) {
          if (query.patch) {
            for (const row of matches()) Object.assign(row, query.patch);
          }
          resolve({ data: query.inserted ? [query.inserted] : matches(), error: null });
        },
      };
      return chain;
    },
  };
}

function formData(nowCurrency = "EUR") {
  return {
    order_id: 9,
    item_id: "item-1",
    payment_types: [
      { type: "deposit", amount: "100.00", currency_code: "EUR" },
      { type: "now", amount: "100.00", currency_code: nowCurrency, is_need_credit_card_data: true, is_need_cvc: true },
    ],
  };
}

function clean(value: unknown) {
  return JSON.stringify(value);
}

function etg(partial: Pick<EtgCall, "httpStatus" | "status" | "error" | "data">): EtgCall {
  return { durationMs: 1, ...partial };
}

test("l’URL de retour, l’identifiant et le texte de carte", () => {
  assert.equal(ratehawkThreeDsReturnUrl({}), "https://travelba.fr/admin/hotels/recherche/retour-3ds");
  assert.equal(
    ratehawkThreeDsReturnUrl({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }),
    "https://travelba.fr/admin/hotels/recherche/retour-3ds"
  );
  assert.equal(
    ratehawkThreeDsReturnUrl({ NEXT_PUBLIC_SITE_URL: "https://travelba.fr" }),
    "https://travelba.fr/admin/hotels/recherche/retour-3ds"
  );
  assert.equal(
    ratehawkThreeDsReturnUrl({ RATEHAWK_3DS_RETURN_URL: "https://travelba.fr/admin/hotels/recherche/retour-3ds" }),
    "https://travelba.fr/admin/hotels/recherche/retour-3ds"
  );
  assert.equal(cardItemId("item-1"), "item-1");
  assert.equal(cardItemId(42), "42");
  assert.equal(cardItemId(""), null);
  assert.equal(cardItemId("123456789012345678901"), null);
  assert.equal(cardItemId(PAN), null);
  const prepared = prepareCard(card(), { first_name: "Ada", last_name: "Lovelace" });
  assert.equal(prepared.ok, true);
  if (prepared.ok) {
    assert.equal(prepared.card.number, PAN);
    assert.equal(prepared.card.month, "12");
    assert.equal(prepared.card.year, "28");
  }
  const broken = prepareCard({ ...card(), number: "12" }, { first_name: "Ada", last_name: "Lovelace" });
  assert.equal(broken.ok, false);
  if (!broken.ok) {
    assert.equal(broken.error.includes(PAN), false);
    assert.equal(broken.error.includes("12"), false);
  }
  assert.equal(scrubCardText(`refusé ${PAN} cvc ${CVC}`, [PAN, CVC]).includes(PAN), false);
  assert.equal(scrubCardText(`refusé ${PAN} cvc ${CVC}`, [PAN, CVC]).includes(CVC), false);
  assert.equal(publicCardError().includes(PAN), false);
  const redacted = redact(
    { credit_card_data_core: { card_number: PAN, cvc: CVC }, data_3ds: { PaReq: "secret" }, note: "ok" },
    [PAN]
  ) as { credit_card_data_core: string; data_3ds: string; note: string };
  assert.equal(redacted.credit_card_data_core, "[redacted]");
  assert.equal(redacted.data_3ds, "[redacted]");
  assert.equal(redacted.note, "ok");
  const logged = payotaLogRow({ httpStatus: 200, objectId: "item-1", error: null });
  assert.equal(clean(logged).includes(PAN), false);
  assert.equal(clean(logged).includes("card_number"), false);
});

test("Payota reçoit la carte une fois, et ni le journal ni l’erreur ne la répètent", async () => {
  const seen: { url?: string; headers?: Record<string, string>; body?: Record<string, unknown> } = {};
  const notes: unknown[] = [];
  const prepared = prepareCard(card(), { first_name: "Ada", last_name: "Lovelace" });
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  const ok = await initPartnerCard({
    config: { keyId: "101003426", apiKey: "secret-key", proxy: null },
    objectId: "item-1",
    initUuid: INIT,
    payUuid: PAY,
    card: prepared.card,
    note: (row) => notes.push(row),
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.headers = init.headers;
      seen.body = JSON.parse(init.body) as Record<string, unknown>;
      return { status: 200, text: async () => JSON.stringify({ status: "ok" }) };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(seen.url, PAYOTA_INIT_URL);
  assert.equal(seen.headers?.authorization, `Basic ${Buffer.from("101003426:secret-key").toString("base64")}`);
  assert.equal((seen.body?.credit_card_data_core as { card_number?: string }).card_number, PAN);
  assert.equal(seen.body?.object_id, "item-1");
  assert.equal(seen.body?.init_uuid, INIT);
  assert.equal(seen.body?.pay_uuid, PAY);
  assert.equal(clean(notes).includes(PAN), false);
  assert.equal(clean(notes).includes(CVC), false);

  const echoed = await initPartnerCard({
    config: { keyId: "101003426", apiKey: "secret-key", proxy: null },
    objectId: "item-1",
    initUuid: INIT,
    payUuid: PAY,
    card: prepared.card,
    note: (row) => notes.push(row),
    fetchImpl: async () => ({
      status: 400,
      text: async () => JSON.stringify({ status: "error", error: `carte ${PAN} cvc ${CVC}` }),
    }),
  });
  assert.equal(echoed.ok, false);
  if (!echoed.ok) {
    assert.equal(echoed.error.includes(PAN), false);
    assert.equal(echoed.error.includes(CVC), false);
  }
  assert.equal(clean(notes).includes(PAN), false);
  assert.equal(clean(notes).includes(CVC), false);
  const source = readFileSync(new URL("./ratehawk/payota.ts", import.meta.url), "utf8");
  assert.equal(source.includes("console."), false);
});

test("le dépôt reste sans carte, et la carte now part avec le retour 3DS", async () => {
  const previous = process.env.RATEHAWK_BOOKING_ENABLED;
  process.env.RATEHAWK_BOOKING_ENABLED = "1";
  const config = baseConfig("production");
  const token = quoteFor(config);
  try {
    assert.equal(ratehawkBookingEnabled(), true);
    const depositCalls: { path: string; body: unknown }[] = [];
    const depositDb = memoryDb();
    const deposit = await startBooking(bookingInput(token), depositDb as never, config, {
      post: async (path, body) => {
        depositCalls.push({ path, body });
        if (path.includes("/booking/form/")) return etg({ httpStatus: 200, status: "ok", error: null, data: formData() });
        return etg({ httpStatus: 200, status: "ok", error: null, data: {} });
      },
      pay: async () => {
        throw new Error("dépôt");
      },
    });
    assert.equal(deposit.ok, true);
    if (deposit.ok) assert.equal(deposit.status, "in_progress");
    const finish = depositCalls.find((call) => call.path.includes("/booking/finish/"));
    const payment = (finish?.body as { payment_type?: { type?: string }; return_path?: string }).payment_type;
    assert.equal(payment?.type, "deposit");
    assert.equal("return_path" in ((finish?.body as object) || {}), false);
    assert.equal(clean(depositDb.tables).includes(PAN), false);
    assert.equal((finish?.body as { user?: { email?: string } }).user?.email, "reservations@travelba.fr");

    const nowCalls: { path: string; body: unknown }[] = [];
    const paid: unknown[] = [];
    const nowDb = memoryDb();
    const booked = await startBooking(bookingInput(token, { paiement: "now", carte: card() }), nowDb as never, config, {
      uuids: () => ({ init: INIT, pay: PAY }),
      sleep: async () => {},
      pay: async (input) => {
        paid.push({ objectId: input.objectId, number: input.card.number, cvc: input.card.cvc });
        return { ok: true as const };
      },
      post: async (path, body) => {
        nowCalls.push({ path, body });
        if (path.includes("/booking/form/")) return etg({ httpStatus: 200, status: "ok", error: null, data: formData() });
        if (path.includes("/finish/status/")) {
          return etg({
            httpStatus: 200,
            status: "3ds",
            error: null,
            data: {
              data_3ds: { action_url: "https://bank.example/3ds", method: "post", data: { MD: "md", PaReq: "pareq" } },
            },
          });
        }
        return etg({ httpStatus: 200, status: "ok", error: null, data: {} });
      },
    });
    assert.equal(booked.ok, true);
    if (booked.ok) {
      assert.equal(booked.status, "3ds");
      assert.equal("three_ds" in booked && booked.three_ds?.action_url, "https://bank.example/3ds");
      assert.equal(clean(booked).includes(PAN), false);
      assert.equal(clean(booked).includes(CVC), false);
    }
    const nowFinish = nowCalls.find((call) => call.path.includes("/booking/finish/") && !call.path.includes("status"));
    const nowBody = nowFinish?.body as {
      payment_type?: { type?: string; init_uuid?: string; pay_uuid?: string };
      return_path?: string;
      user?: { email?: string };
    };
    assert.equal(nowBody.payment_type?.type, "now");
    assert.equal(nowBody.payment_type?.init_uuid, INIT);
    assert.equal(nowBody.payment_type?.pay_uuid, PAY);
    assert.equal(nowBody.return_path, "https://travelba.fr/admin/hotels/recherche/retour-3ds");
    assert.equal(nowBody.user?.email, "reservations@travelba.fr");
    assert.equal(clean(nowFinish?.body).includes(PAN), false);
    assert.equal(clean(nowFinish?.body).includes(CVC), false);
    assert.equal(clean(nowDb.tables).includes(PAN), false);
    assert.equal(clean(nowDb.tables).includes(CVC), false);
    assert.equal((paid[0] as { objectId?: string }).objectId, "item-1");
    const stored = [...nowDb.tables.values()].flat();
    assert.equal(stored.some((row) => row.status === "failed"), false);
    assert.equal(stored.some((row) => row.status_reason === "3ds"), true);

    const sandbox = await startBooking(bookingInput(quoteFor(baseConfig("sandbox")), { paiement: "now", carte: card() }), memoryDb() as never, baseConfig("sandbox"), {
      post: async () => {
        throw new Error("sandbox");
      },
    });
    assert.equal(sandbox.ok, false);
    if (!sandbox.ok) assert.match(sandbox.error, /bac à sable/);

    const dollars = await startBooking(bookingInput(token, { paiement: "now", carte: card() }), memoryDb() as never, config, {
      pay: async () => {
        throw new Error("devise");
      },
      post: async (path) => {
        if (path.includes("/booking/form/")) return etg({ httpStatus: 200, status: "ok", error: null, data: formData("USD") });
        return etg({ httpStatus: 200, status: "ok", error: null, data: {} });
      },
    });
    assert.equal(dollars.ok, false);
    if (!dollars.ok) assert.match(dollars.error, /euros/);

    const againDb = memoryDb([
      { partner_order_id: "deja", environment: "production", status: "in_progress", book_hash: HASH, dossier_ref: "TB-2026-0099" },
    ]);
    let paidAgain = false;
    const duplicate = await startBooking(bookingInput(token, { paiement: "now", carte: card() }), againDb as never, config, {
      pay: async () => {
        paidAgain = true;
        return { ok: true as const };
      },
    });
    assert.equal(duplicate.ok, true);
    if (duplicate.ok) assert.equal("idempotent" in duplicate && duplicate.idempotent, true);
    assert.equal(paidAgain, false);
  } finally {
    if (previous === undefined) delete process.env.RATEHAWK_BOOKING_ENABLED;
    else process.env.RATEHAWK_BOOKING_ENABLED = previous;
  }
});

test("le retour 3DS relit le statut sans enregistrer le défi, et une erreur 3DS échoue", async () => {
  const config = baseConfig("production");
  const challenge = {
    data_3ds: {
      action_url: "https://bank.example/acs",
      method: "POST",
      data: { PaReq: "abc", MD: "md", card_number: PAN },
    },
  };
  const read = readThreeDs(challenge);
  assert.equal(read?.method, "post");
  assert.equal(read?.data.card_number, undefined);
  assert.equal(readThreeDs({ data_3ds: { action_url: "http://bank.example/acs", method: "post", data: {} } }), null);
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "3ds", error: null }).action, "challenge");
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "error", error: "3ds" }).action, "fail");

  const row = {
    id: "id-1",
    partner_order_id: "commande-1",
    environment: "production",
    status: "in_progress",
    status_reason: null,
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
    last_polled_at: null,
    form_payment: { itemId: "item-1" },
    dossier_ref: null,
  };
  let step = 0;
  const db = memoryDb([row]);
  const first = await pollBooking("commande-1", db as never, config, {
    force: true,
    linkCrm: false,
    post: async () => {
      step += 1;
      if (step === 1) return etg({ httpStatus: 200, status: "3ds", error: null, data: challenge });
      return etg({ httpStatus: 200, status: "ok", error: null, data: {} });
    },
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.status, "3ds");
    assert.equal("three_ds" in first && first.three_ds?.action_url, "https://bank.example/acs");
    assert.equal(clean(first).includes(PAN), false);
  }
  const stored = db.tables.get("crm_ratehawk_bookings")?.[0];
  assert.equal(stored?.status, "in_progress");
  assert.equal(stored?.status_reason, "3ds");
  assert.equal(clean(stored).includes(PAN), false);
  assert.equal(clean(stored).includes("PaReq"), false);

  const second = await pollBooking("commande-1", db as never, config, {
    force: true,
    linkCrm: false,
    post: async () => etg({ httpStatus: 200, status: "ok", error: null, data: {} }),
  });
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.status, "success");
  assert.equal(db.tables.get("crm_ratehawk_bookings")?.[0]?.status, "success");

  const failedDb = memoryDb([{ ...row, id: "id-2", partner_order_id: "commande-2" }]);
  const failed = await pollBooking("commande-2", failedDb as never, config, {
    force: true,
    linkCrm: false,
    post: async () => etg({ httpStatus: 200, status: "error", error: "3ds", data: { error: `cvc ${CVC} ${PAN}` } }),
  });
  assert.equal(failed.ok, true);
  if (failed.ok) assert.equal(failed.status, "failed");
  assert.equal(failedDb.tables.get("crm_ratehawk_bookings")?.[0]?.status, "failed");
  assert.equal(clean(failed).includes(PAN), false);
  assert.equal(clean(failedDb.tables).includes(PAN), false);
});

test("la réservation carte reste coupée tant que le drapeau n’est pas ouvert", async () => {
  const previous = process.env.RATEHAWK_BOOKING_ENABLED;
  delete process.env.RATEHAWK_BOOKING_ENABLED;
  try {
    const booked = await startBooking(
      bookingInput("devis", { paiement: "now", carte: card() }) as never,
      memoryDb() as never,
      baseConfig()
    );
    assert.equal(booked.ok, false);
    if (!booked.ok) assert.equal(booked.error, RATEHAWK_BOOKING_CLOSED);
    const proxy = readFileSync(new URL("../../proxy.ts", import.meta.url), "utf8");
    assert.match(proxy, /retour-3ds/);
    assert.match(proxy, /303/);
    const bookRoute = readFileSync(new URL("../../app/api/admin/hotels/recherche/book/route.ts", import.meta.url), "utf8");
    assert.equal(bookRoute.includes("console."), false);
    assert.match(bookRoute, /readAgencyCard/);
  } finally {
    if (previous === undefined) delete process.env.RATEHAWK_BOOKING_ENABLED;
    else process.env.RATEHAWK_BOOKING_ENABLED = previous;
  }
});

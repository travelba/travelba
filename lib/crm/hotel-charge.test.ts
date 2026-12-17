import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chargeStayInBrowser, localChargeChrome, probeHotelChromium } from "./hotel-charge-browser";
import {
  accorLinkHtml,
  adyenCheckoutHtml,
  heraAccorHtml,
  heraChallengeHtml,
  heraDeclinedHtml,
  heraFrameHtml,
  heraPaidHtml,
  paidHtml,
  stripeCheckoutHtml,
  threeDsHtml,
  worldpayCheckoutHtml,
} from "./hotel-charge-fixtures";
import { readCheckoutHtml } from "./hotel-charge-page";
import { runChargeSession, type ChargeFill } from "./hotel-auto";
import { requeueHotelCharge, runDueHotelCharge } from "./hotel-charge-run";

const PAN = "4242424242424242";
const STAY = 73190;

function fillFrom(html: string, url: string): ChargeFill & { filled: boolean } {
  const state = { html, filled: false };
  const page: ChargeFill & { filled: boolean } = {
    filled: false,
    async url() {
      return url;
    },
    async text() {
      return readCheckoutHtml(state.html, url).text;
    },
    async amount() {
      const view = readCheckoutHtml(state.html, url);
      return { cents: view.amountCents, currency: view.currency };
    },
    async hasCardFields() {
      return readCheckoutHtml(state.html, url).hasCardFields;
    },
    async fill() {
      state.filled = true;
      page.filled = true;
    },
    async submit() {
      state.html = paidHtml();
    },
    async clearSecrets() {},
    async screenshot() {
      return new Uint8Array([1]);
    },
  };
  return page;
}

test("Stripe, Adyen et Worldpay : le montant juste est payé, l’écart et la 3DS non", async () => {
  for (const html of [stripeCheckoutHtml("731,90 EUR"), adyenCheckoutHtml("€731.90"), worldpayCheckoutHtml("731,90 EUR")]) {
    const page = fillFrom(html, "https://pay.hotel.test/checkout");
    const result = await runChargeSession(page, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: STAY, ceilingCents: STAY });
    assert.equal(result.status, "submitted");
    assert.equal(page.filled, true);
    assert.equal(JSON.stringify(result).includes(PAN), false);
  }
  const wrong = fillFrom(stripeCheckoutHtml("100,00 EUR"), "https://pay.hotel.test/checkout");
  const mismatch = await runChargeSession(wrong, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: STAY, ceilingCents: STAY });
  assert.equal(mismatch.status, "needs_agent");
  assert.equal(mismatch.reason, "montant");
  assert.equal(wrong.filled, false);
  const secure = fillFrom(threeDsHtml(), "https://pay.hotel.test/3ds");
  const stopped = await runChargeSession(secure, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: STAY, ceilingCents: STAY });
  assert.equal(stopped.reason, "montant");
  assert.equal(secure.filled, false);
});

test("un débit déjà là ne rouvre pas la page, une page inconnue reprend", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "job-1",
      booking_id: "booking-1",
      arrival_id: "arrival-1",
      payment_url: "https://pay.hotel.test/1",
      amount_cents: STAY,
      card_limit_cents: STAY,
      pliant_card_id: "card-1",
      attempts: 0,
      status: "queued",
      claimed_at: null,
      next_attempt_at: null,
    },
  ];
  let opened = 0;
  const admin = memory(jobs);
  const paid = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [{ cardId: "card-1", status: "CONFIRMED", billingCents: STAY, billingCurrency: "EUR" }],
    charge: async () => {
      opened += 1;
      return { status: "submitted", reason: null, note: "", screenshot: null };
    },
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    lock: async () => undefined,
  });
  assert.equal(paid.status, "paid");
  assert.equal(opened, 0);

  jobs[0] = { ...jobs[0], id: "job-1", status: "queued", attempts: 0, pliant_card_id: "card-1" };
  const again = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [],
    charge: async () => ({ status: "needs_agent", reason: "page", note: "La confirmation n’est pas apparue.", screenshot: null }),
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
  });
  assert.equal(again.status, "queued");
  assert.equal(String(jobs[0]?.status), "queued");
  assert.equal(JSON.stringify(jobs).includes(PAN), false);
});

test("page CMI simulée : le formulaire part puis la carte est saisie", { skip: localChargeChrome().length === 0 && !existsSync("/usr/bin/google-chrome") }, async () => {
  const form = `<form method="post" action="/est3Dgate">
    <input type="hidden" name="amount" value="7128.40">
    <input type="hidden" name="currency" value="504">
    <input type="hidden" name="storetype" value="3D_PAY_HOSTING">
    <input type="hidden" name="islemtipi" value="PreAuth">
    <input type="hidden" name="oid" value="RESA-EXAMPLE">
    <script>document.forms[0].submit()</script>
  </form>`;
  const card = `<form method="post" action="/cmi-done">
    <input autocomplete="cc-number" name="pan">
    <input autocomplete="cc-exp" name="exp">
    <input autocomplete="cc-csc" name="cv2">
    <button type="submit">Payer</button>
  </form>`;
  const server = createServer((req, res) => {
    const path = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const html = req.method === "POST" && path === "/est3Dgate" ? card : req.method === "POST" ? "<p>Thank you for your payment</p>" : form;
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  try {
    const paid = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/cmi`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123" },
      stayCents: 66300,
      ceilingCents: 66300,
      unitsPerEur: 718560 / 66300,
      stayLocalCents: 718560,
    });
    assert.equal(paid.status, "succeeded", paid.note);
    assert.equal(JSON.stringify({ status: paid.status, note: paid.note }).includes(PAN), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Chromium local ouvre la sonde", { skip: localChargeChrome().length === 0 && !existsSync("/usr/bin/google-chrome") }, async () => {
  const probe = await probeHotelChromium();
  assert.equal(probe.ok, true);
  assert.equal(probe.chromium, true);
});

test("maquettes ouvertes dans Chrome, sans prestataire", { skip: localChargeChrome().length === 0 && !existsSync("/usr/bin/google-chrome") }, async () => {
  const pages = new Map<string, string>([
    ["/stripe", stripeCheckoutHtml("731,90 EUR")],
    ["/adyen", adyenCheckoutHtml("731,90 EUR")],
    ["/worldpay", worldpayCheckoutHtml("731,90 EUR")],
    ["/3ds", threeDsHtml()],
    ["/hera", heraAccorHtml("663,00 EUR", "/hera-result")],
    ["/hera-bad", heraAccorHtml("900,00 EUR", "/hera-bad-result")],
    ["/hera-refus", heraAccorHtml("663,00 EUR", "/hera-declined")],
    ["/hera-3ds", heraAccorHtml("663,00 EUR", "/hera-3ds-result")],
    ["/hera-expire", heraAccorHtml("663,00 EUR", "/hera-expire-result")],
    ["/hera-login", readFileSync(join(process.cwd(), "lib/crm/fixtures/hera-advisor-login.html"), "utf8")],
    ["/psp/numero", heraFrameHtml("numero")],
    ["/psp/expiration", heraFrameHtml("expiration")],
    ["/psp/cvc", heraFrameHtml("cvc")],
  ]);
  const posts = new Map<string, string>([
    ["/hera-result", heraPaidHtml()],
    ["/hera-declined", heraDeclinedHtml()],
    ["/hera-3ds-result", heraChallengeHtml(true)],
    ["/hera-expire-result", heraChallengeHtml(false)],
  ]);
  const posted: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const html = req.method === "POST" ? posts.get(path) || paidHtml() : pages.get(path) || paidHtml();
    if (req.method === "POST") posted[path] = (posted[path] || 0) + 1;
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  try {
    const ok = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/stripe`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123" },
      stayCents: STAY,
      ceilingCents: STAY,
    });
    assert.equal(ok.status, "submitted");
    assert.equal(JSON.stringify(ok).includes(PAN), false);
    const secure = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/3ds`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123" },
      stayCents: STAY,
      ceilingCents: STAY,
    });
    assert.equal(secure.reason, "montant");
    assert.equal(JSON.stringify(secure).includes(PAN), false);
    const unknown = `<form method="post"><p>Total to pay 663,00 EUR</p>
      <input name="card" /><input name="exp" /><input name="cvc" />
      <button type="submit">Pay</button></form>`;
    pages.set("/inconnu", unknown);
    const ai = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/inconnu`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123" },
      stayCents: 66300,
      ceilingCents: 66300,
      askUnknown: async () => ({
        doute: false,
        montant: "663,00",
        devise: "EUR",
        date: "2026-12-18",
        numero: 'input[name="card"]',
        expiration: 'input[name="exp"]',
        cvc: 'input[name="cvc"]',
        valider: 'button[type="submit"]',
      }),
    });
    assert.equal(ai.status, "submitted", ai.note);
    assert.equal(JSON.stringify(ai).includes(PAN), false);
    const hera = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
      stayCents: 66300,
      ceilingCents: 66300,
    });
    assert.equal(hera.status, "succeeded", hera.note);
    assert.ok((hera.screenshot?.length || 0) > 10);
    assert.equal(posted["/hera-result"], 1);
    assert.equal(JSON.stringify({ status: hera.status, reason: hera.reason, note: hera.note }).includes(PAN), false);
    const gap = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera-bad?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
      stayCents: 66300,
      ceilingCents: 66300,
    });
    assert.equal(gap.reason, "montant");
    assert.equal(posted["/hera-bad-result"] || 0, 0);
    const refused = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera-refus?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
      stayCents: 66300,
      ceilingCents: 66300,
    });
    assert.equal(refused.status, "failed");
    assert.equal(refused.reason, "refus");
    let pending = 0;
    const three = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera-3ds?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
      stayCents: 66300,
      ceilingCents: 66300,
      waitMs: 4000,
      pollMs: 100,
      on3ds: async () => {
        pending += 1;
      },
    });
    assert.equal(three.status, "succeeded", three.note);
    assert.equal(pending, 1);
    assert.equal(posted["/hera-3ds-result"], 1);
    const stuck = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera-expire?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
      stayCents: 66300,
      ceilingCents: 66300,
      waitMs: 500,
      pollMs: 100,
    });
    assert.equal(stuck.status, "failed");
    assert.equal(stuck.reason, "3ds_expired");
    assert.equal(posted["/hera-expire-result"], 1);
    assert.equal(JSON.stringify({ a: hera.note, b: three.note, c: stuck.note }).includes("http"), false);
    const portal = await chargeStayInBrowser({
      url: `http://127.0.0.1:${port}/hera-login?simulate=hera`,
      secrets: { pan: PAN, expiry: "12/30", cvc: "123" },
      stayCents: 66300,
      ceilingCents: 66300,
    });
    assert.equal(portal.reason, "montant");
    assert.match(portal.note, /connexion HERA/);
    assert.equal(posted["/hera-login"] || 0, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("lien Accor simulé : MAD et EUR jusqu’au justificatif, 3DS et écart alertent", async () => {
  const rate = 718560 / 66300;
  const madPage = fillFrom(accorLinkHtml("7 185,60 MAD"), "https://link.all.com/pay/sofitel");
  const mad = await runChargeSession(
    madPage,
    { pan: PAN, expiry: "12/30", cvc: "123" },
    { stayCents: 66300, ceilingCents: 66300, unitsPerEur: rate }
  );
  assert.equal(mad.status, "submitted");
  assert.equal(madPage.filled, true);
  assert.equal(JSON.stringify(mad).includes(PAN), false);

  const eurPage = fillFrom(accorLinkHtml("663,00 EUR"), "https://link.all.com/pay/sofitel-eur");
  const eur = await runChargeSession(
    eurPage,
    { pan: PAN, expiry: "12/30", cvc: "123" },
    { stayCents: 66300, ceilingCents: 66300 }
  );
  assert.equal(eur.status, "submitted");
  assert.equal(eurPage.filled, true);

  const gap = fillFrom(accorLinkHtml("9 000,00 MAD"), "https://link.all.com/pay/autre");
  const refused = await runChargeSession(
    gap,
    { pan: PAN, expiry: "12/30", cvc: "123" },
    { stayCents: 66300, ceilingCents: 66300, unitsPerEur: rate }
  );
  assert.equal(refused.status, "needs_agent");
  assert.equal(refused.reason, "montant");
  assert.equal(gap.filled, false);

  const blank = fillFrom("<main><p>Bonjour</p></main>", "https://link.all.com/pay/vide");
  const unread = await runChargeSession(blank, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 66300, ceilingCents: 66300 });
  assert.equal(unread.status, "needs_agent");
  assert.equal(blank.filled, false);

  const jobs: Record<string, unknown>[] = [
    {
      id: "job-mad",
      booking_id: "booking-mad",
      booking_item_id: "item-mad",
      arrival_id: "arrival-mad",
      payment_url: "https://link.all.com/pay/sofitel",
      amount_cents: 66300,
      card_limit_cents: 66300,
      pliant_card_id: "card-mad",
      attempts: 0,
      status: "queued",
      claimed_at: null,
      next_attempt_at: null,
    },
  ];
  const admin = memory(jobs);
  admin.tables.crm_le_bookings = [{ crm_booking_id: "booking-mad", total_cost: "7185.60", currency: "MAD" }];
  const paid = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [],
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    storeProof: async () => "bookings/booking-mad/hotel-charge/job-mad.jpg",
    charge: async (input) =>
      runChargeSession(fillFrom(accorLinkHtml("7 185,60 MAD"), input.url), { pan: PAN, expiry: "12/30", cvc: "123" }, input),
  });
  assert.equal(paid.status, "submitted");
  const proof = admin.tables.crm_booking_documents?.[0];
  assert.equal(proof?.visible_to_client, false);
  assert.equal(proof?.booking_item_id, "item-mad");
  assert.equal(proof?.kind, "justificatif");
  assert.equal(JSON.stringify(admin.tables).includes(PAN), false);

  const secureJobs: Record<string, unknown>[] = [
    {
      id: "job-3ds",
      booking_id: "booking-3ds",
      booking_item_id: "item-3ds",
      arrival_id: "arrival-3ds",
      payment_url: "https://link.all.com/pay/3ds",
      amount_cents: 66300,
      card_limit_cents: 66300,
      pliant_card_id: "card-3ds",
      attempts: 0,
      status: "queued",
      claimed_at: null,
      next_attempt_at: null,
    },
  ];
  const secureAdmin = memory(secureJobs);
  const stopped = await runDueHotelCharge(secureAdmin, {
    workerEnabled: true,
    debits: async () => [],
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    charge: async (input) =>
      runChargeSession(fillFrom(threeDsHtml(), input.url), { pan: PAN, expiry: "12/30", cvc: "123" }, input),
  });
  assert.equal(stopped.status, "needs_agent");
  assert.match(String(secureAdmin.tables.crm_agency_alerts?.[0]?.summary || ""), /Paiement hôtel à la main/);
  assert.equal(secureAdmin.tables.crm_booking_documents?.length || 0, 0);
});

test("Hera confirmée pose la capture, une 3DS expirée ne repart pas, la relance remet la file", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "job-hera",
      booking_id: "booking-hera",
      booking_item_id: "item-hera",
      arrival_id: "arrival-hera",
      payment_url: "https://hera.accor.com/pay/secret-token",
      amount_cents: 66300,
      card_limit_cents: 66300,
      pliant_card_id: "card-hera",
      attempts: 0,
      status: "queued",
      claimed_at: null,
      next_attempt_at: null,
      client_name: "Ada Martin",
    },
  ];
  const admin = memory(jobs);
  const paid = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [],
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    storeProof: async () => "bookings/booking-hera/hotel-charge/job-hera.jpg",
    charge: async (input) => {
      assert.equal(input.secrets.holder, "Ada Martin");
      await input.on3ds?.("3DS en attente. Validez le paiement dans l’application bancaire. La page reste ouverte.");
      assert.equal(jobs[0]?.status, "3ds_pending");
      return {
        status: "succeeded",
        reason: null,
        note: "Page de confirmation. Le débit Pliant n’est pas encore rapproché.",
        screenshot: new Uint8Array([9]),
      };
    },
  });
  assert.equal(paid.status, "succeeded");
  assert.equal(jobs[0]?.status, "succeeded");
  assert.equal(jobs[0]?.screenshot_path, "bookings/booking-hera/hotel-charge/job-hera.jpg");
  assert.equal(admin.tables.crm_booking_documents?.[0]?.visible_to_client, false);
  assert.equal(JSON.stringify(paid).includes(PAN), false);
  assert.equal(JSON.stringify(paid).includes("secret-token"), false);

  jobs[0] = { ...jobs[0], status: "queued", attempts: 0, screenshot_path: null };
  const expired = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [],
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    charge: async (input) => {
      await input.on3ds?.("3DS en attente. Validez le paiement dans l’application bancaire. La page reste ouverte.");
      return { status: "failed", reason: "3ds_expired", note: "3DS expirée. Aucune nouvelle soumission.", screenshot: null };
    },
  });
  assert.equal(expired.status, "failed");
  assert.equal(jobs[0]?.status, "failed");
  assert.equal(jobs[0]?.next_attempt_at ?? null, null);
  assert.equal(String(jobs[0]?.reason).includes("http"), false);

  const preview = await requeueHotelCharge(admin, { bookingId: "booking-hera", reference: "TB-2026-0350", confirmer: false });
  assert.equal(preview.reprise, false);
  assert.equal(jobs[0]?.status, "failed");
  const again = await requeueHotelCharge(admin, {
    bookingId: "booking-hera",
    reference: "TB-2026-0350",
    carteId: "item-hera",
    confirmer: true,
  });
  assert.equal(again.reprise, true);
  assert.equal(jobs[0]?.status, "queued");
  assert.equal(JSON.stringify(again).includes("secret-token"), false);
  jobs[0] = { ...jobs[0], status: "3ds_pending", claimed_at: new Date().toISOString() };
  const live = await requeueHotelCharge(admin, { bookingId: "booking-hera", reference: "TB-2026-0350", confirmer: true });
  assert.equal(live.reprise, false);
  assert.match(live.effet, /3DS/);
  assert.equal(jobs[0]?.status, "3ds_pending");

  jobs[0] = {
    ...jobs[0],
    status: "needs_agent",
    reason: "Le montant en euros n’est pas lu sur la page.",
    payment_url: "https://hera.accor.com/login",
    claimed_at: null,
  };
  admin.tables.crm_hotel_thread_messages = [
    {
      booking_id: "booking-hera",
      link: "https://link.edgepilot.com/x/example?u=https://link.all.com/v1/emailclick?q=secret-token",
      received_at: "2026-12-15T19:40:36.000Z",
    },
  ];
  const manual = await requeueHotelCharge(admin, {
    bookingId: "booking-hera",
    reference: "TB-2026-0350",
    confirmer: true,
  });
  assert.equal(manual.reprise, true);
  assert.equal(jobs[0]?.status, "queued");
  let opened = "";
  const followed = await runDueHotelCharge(admin, {
    workerEnabled: true,
    debits: async () => [],
    readCard: async () => ({ pan: PAN, expiry: "12/30", cvc: "123" }),
    charge: async (input) => {
      opened = input.url;
      return { status: "needs_agent", reason: "montant", note: "La page Accor demande un numéro de réservation. Aucun montant n’est affiché.", screenshot: null };
    },
  });
  assert.equal(opened, "https://link.all.com/v1/emailclick?q=secret-token");
  assert.equal(JSON.stringify(followed).includes("secret-token"), false);
});

function memory(jobs: Record<string, unknown>[]) {
  const tables: Record<string, Record<string, unknown>[]> = {
    crm_hotel_charge_jobs: jobs,
    crm_hotel_arrivals: [],
    crm_agency_alerts: [],
    crm_agency_journal: [],
    crm_booking_documents: [],
    crm_le_bookings: [],
  };
  const client = {
    from(table: string) {
      const state = { op: "select" as "select" | "update", payload: {} as Record<string, unknown>, filters: [] as { col: string; val: unknown }[] };
      const api = {
        select() {
          return api;
        },
        update(payload: Record<string, unknown>) {
          state.op = "update";
          state.payload = payload;
          return api;
        },
        insert(payload: Record<string, unknown>) {
          (tables[table] ||= []).push(payload);
          return api;
        },
        eq(col: string, val: unknown) {
          state.filters.push({ col, val });
          return api;
        },
        in() {
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        selectAfter() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve(run(true));
        },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(run(false)).then(resolve);
        },
      };
      function run(single: boolean) {
        const bucket = tables[table] || [];
        const hits = bucket.filter((row) => state.filters.every((filter) => row[filter.col] === filter.val));
        if (state.op === "update") {
          for (const row of hits) Object.assign(row, state.payload);
          return { data: single ? hits[0] || null : hits, error: null };
        }
        return { data: single ? hits[0] || null : hits, error: null };
      }
      return api;
    },
  };
  return Object.assign(client, { tables });
}

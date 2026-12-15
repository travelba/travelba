import assert from "node:assert/strict";
import test from "node:test";
import { sendAutonomousPayRequest } from "./hotel-auto-run";
import { GROSS_PAYMENT_LINK_PS } from "./hotel-arrival";
import { MYLER_COPY_ADDRESSES } from "./mail-reply";
import {
  autonomousArrivalChannel,
  autonomousDeskLines,
  buildHotelAutoNotice,
  chargeBrowserPlan,
  isBufferCeiling,
  nextChargeStep,
  chargeMayStart,
  chargeResultHasPan,
  chargeWorkerAllowed,
  decideHotelCharge,
  hotelAutoSettingsPatch,
  hotelPayReadiness,
  latestKnownInstant,
  passageInstant,
  hotelPayRequestTarget,
  isAutonomousStay,
  matchHotelChargeDebit,
  mayDeliverHotelPayRequest,
  thawLockedStayCards,
  noticeRetry,
  readChargePage,
  readHotelAutoSettings,
  runChargeSession,
  type ChargeFill,
} from "./hotel-auto";
import { exactStayCeiling, itemStayChannel, planHotelArrival, type ArrivalTick } from "./hotel-arrival";

const PAN = "4242424242424242";

function tick(overrides: Partial<ArrivalTick> = {}): ArrivalTick {
  return {
    status: "pending",
    channel: "direct",
    parisToday: "2026-11-02",
    nowMs: Date.parse("2026-11-02T08:00:00.000Z"),
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    holidays: [],
    emails: ["reservations@hotel.test"],
    amountCents: 120000,
    passportCount: 1,
    travelerCount: 1,
    requestedAtMs: null,
    relanceCount: 0,
    lastRelanceAtMs: null,
    paymentUrl: null,
    bookingStatus: "confirmed",
    cardId: null,
    cardClosed: false,
    blockedReason: null,
    ...overrides,
  };
}

test("les interrupteurs naissent éteints et le plafond est 2 000 €", () => {
  const settings = readHotelAutoSettings(null);
  assert.equal(settings.payRequest, false);
  assert.equal(settings.chargeEnabled, false);
  assert.equal(settings.chargeMaxCents, 200_000);
  assert.equal(hotelAutoSettingsPatch({ payRequest: true, chargeEnabled: false, maxEuros: 2000 }).ok, true);
  assert.equal(hotelAutoSettingsPatch({ payRequest: false, chargeEnabled: false, maxEuros: 0 }).ok, false);
});

test("le canal API Little Emperors reste little_emperors, l’e-mail du catalogue est direct", () => {
  assert.equal(autonomousArrivalChannel({ placed: "api", account: "little_emperors" }), "little_emperors");
  assert.equal(autonomousArrivalChannel({ placed: "email", account: "little_emperors" }), "direct");
  assert.equal(
    itemStayChannel({
      supplier: null,
      details: { source_family: "little_emperors", le_hotel_id: 15, arrival_channel: "direct", direct_stay_id: "stay-1" },
    }),
    "direct"
  );
  assert.equal(isAutonomousStay({ direct_stay_id: "stay-1" }), true);
  assert.equal(isAutonomousStay({ source_family: "little_emperors" } as { autonomous?: unknown }), false);
});

test("l’avis agence porte les quatre derniers chiffres et refuse un numéro complet", () => {
  const notice = buildHotelAutoNotice({
    kind: "confirmed",
    stayId: "stay-1",
    bookingId: "booking-1",
    reference: "TB-2026-0253",
    client: "Camille Martin",
    hotel: "Hotel Indigo",
    city: "Bordeaux",
    checkIn: "2026-11-27",
    checkOut: "2026-11-28",
    room: "Queen",
    rate: "Flexible",
    amountCents: 14274,
    currency: "EUR",
    payMethod: "agency",
    supplier: "Little Emperors",
    confirmation: "LE-1",
    cancellable: true,
    cancelDeadline: "2026-11-26T18:00:00",
    cardLast4: "4242",
    reason: null,
    origin: "https://travelba.fr",
  });
  assert.ok(notice);
  assert.match(notice.text, /Camille Martin/);
  assert.match(notice.text, /•••• 4242/);
  assert.match(notice.text, /Little Emperors/);
  assert.match(notice.text, /Annulable/);
  assert.match(notice.text, /\/admin\/reservations\/booking-1/);
  assert.equal(notice.text.includes(PAN), false);
  assert.equal(
    buildHotelAutoNotice({
      kind: "failed",
      stayId: "stay-1",
      bookingId: null,
      reference: null,
      client: "Camille",
      hotel: "Hotel",
      city: null,
      checkIn: null,
      checkOut: null,
      room: null,
      rate: PAN,
      amountCents: null,
      currency: "EUR",
      payMethod: null,
      supplier: null,
      confirmation: null,
      cancellable: null,
      cancelDeadline: null,
      cardLast4: PAN,
      reason: null,
      origin: "https://travelba.fr",
    }),
    null
  );
});

test("l’avis échoue définitivement au cinquième essai", () => {
  assert.equal(noticeRetry(4, 0).status, "pending");
  assert.equal(noticeRetry(5, 0).status, "failed");
});

test("la demande de lien ne part à l’hôtel que si le mode réel est ouvert", () => {
  assert.equal(planHotelArrival(tick()).action, "task");
  const asked = planHotelArrival(tick({ autonomous: true, autoPayRequest: true }));
  assert.equal(asked.action, "request");
  if (asked.action === "request") assert.equal(asked.relance, false);
  assert.equal(planHotelArrival(tick({ autonomous: true, autoPayRequest: true, channel: "expedia" })).action, "task");
  assert.equal(planHotelArrival(tick({ status: "paid", autonomous: true, autoPayRequest: true })).action, "task");
  assert.equal(planHotelArrival(tick({ autonomous: true, autoPayRequest: true, amountCents: null })).action, "task");
  assert.equal(
    planHotelArrival(tick({ autonomous: true, autoPayRequest: true, parisToday: "2026-11-03" })).action,
    "request"
  );
  assert.equal(
    planHotelArrival(
      tick({ status: "blocked", blockedReason: "pliant", autonomous: true, autoPayRequest: true, parisToday: "2026-11-03" })
    ).action,
    "request"
  );
  const target = hotelPayRequestTarget({ live: false, hotelEmail: "stay@hotel.test", testInbox: "essai@travelba.fr" });
  assert.equal(target.to, "essai@travelba.fr");
  assert.equal(target.redirected, true);
  assert.equal(mayDeliverHotelPayRequest({ to: "stay@hotel.test", live: false, testInbox: "essai@travelba.fr" }), false);
  assert.equal(hotelPayRequestTarget({ live: false, hotelEmail: "stay@hotel.test", testInbox: "" }).to, null);
});

test("le paiement exige le même montant en euros, sinon il s’arrête", () => {
  assert.equal(
    chargeMayStart({ enabled: true, amountCents: 250_000, currency: "EUR", cardLimitCents: 250_000, maxCents: 200_000, already: false }).ok,
    false
  );
  const page = readChargePage({
    url: "https://pay.hotel.test/3dsecure",
    text: "Verified by Visa",
    amountCents: 10000,
    currency: "EUR",
    hasCardFields: true,
  });
  assert.equal(decideHotelCharge({ page, stayCents: 10000, ceilingCents: 10000 }).pay, false);
  const ok = readChargePage({
    url: "https://pay.hotel.test/form",
    text: "Montant 100,00 EUR",
    amountCents: 10000,
    currency: "eur",
    hasCardFields: true,
  });
  assert.deepEqual(decideHotelCharge({ page: ok, stayCents: 10000, ceilingCents: 10000 }), { pay: true });
  assert.equal(decideHotelCharge({ page: ok, stayCents: 10000, ceilingCents: 13000 }).pay, false);
  const mad = readChargePage({
    url: "https://pay.hotel.test/form",
    text: "7185,60 MAD",
    amountCents: 718560,
    currency: "MAD",
    hasCardFields: true,
  });
  const rate = 718560 / 66300;
  assert.equal(decideHotelCharge({ page: mad, stayCents: 66300, ceilingCents: 66300, unitsPerEur: rate }).pay, true);
  assert.equal(decideHotelCharge({ page: mad, stayCents: 66300, ceilingCents: 10000, unitsPerEur: rate }).pay, false);
  const challenge = readChargePage({
    url: "https://pay.hotel.test/3dsecure",
    text: "3D Secure",
    amountCents: 718560,
    currency: "MAD",
    hasCardFields: true,
  });
  const stopped = decideHotelCharge({ page: challenge, stayCents: 66300, ceilingCents: 66300, unitsPerEur: rate });
  assert.equal(stopped.pay, false);
  if (!stopped.pay) assert.equal(stopped.reason, "3ds");
  assert.equal(exactStayCeiling({ baseCents: 10000, marginCents: 3000, ceilingCents: 13000, currency: "EUR" }).ceilingCents, 10000);
  assert.equal(matchHotelChargeDebit({ pliantCardId: "card", amountCents: 10000, status: "submitted" }, [
    { cardId: "card", status: "CONFIRMED", billingCents: 10000, billingCurrency: "EUR" },
  ]), "paid");
  assert.equal(matchHotelChargeDebit({ pliantCardId: "card", amountCents: 10000, status: "submitted" }, [
    { cardId: "card", status: "DECLINED", billingCents: 10000, billingCurrency: "EUR" },
  ]), "declined");
});

test("la session de paiement ne renvoie pas le numéro et ne saisit pas une page 3DS", async () => {
  let filled = false;
  const blocked: ChargeFill = {
    async url() {
      return "https://pay.hotel.test/3ds";
    },
    async text() {
      return "3D Secure challenge";
    },
    async amount() {
      return { cents: 10000, currency: "EUR" };
    },
    async hasCardFields() {
      return true;
    },
    async fill() {
      filled = true;
    },
    async submit() {},
    async clearSecrets() {},
    async screenshot() {
      return new Uint8Array();
    },
  };
  const stopped = await runChargeSession(blocked, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 10000, ceilingCents: 10000 });
  assert.equal(stopped.status, "needs_agent");
  assert.equal(stopped.reason, "3ds");
  assert.equal(filled, false);
  assert.equal(chargeResultHasPan(stopped, PAN), false);

  const paid: ChargeFill = {
    async url() {
      return "https://pay.hotel.test/form";
    },
    async text() {
      return calls.text;
    },
    async amount() {
      return { cents: 10000, currency: "EUR" };
    },
    async hasCardFields() {
      return true;
    },
    async fill() {
      calls.filled = true;
    },
    async submit() {
      calls.text = "Thank you for your payment";
    },
    async clearSecrets() {
      calls.clearedAt = calls.shots;
    },
    async screenshot() {
      calls.shots += 1;
      return new Uint8Array([1, 2, 3]);
    },
  };
  const calls = { text: "Montant 100,00 EUR", filled: false, shots: 0, clearedAt: -1 };
  const done = await runChargeSession(paid, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 10000, ceilingCents: 10000 });
  assert.equal(done.status, "submitted");
  assert.equal(calls.filled, true);
  assert.equal(calls.clearedAt, 0);
  assert.equal(chargeResultHasPan(done, PAN), false);
  assert.equal(JSON.stringify(done).includes(PAN), false);
  assert.equal(JSON.stringify(done).includes("123"), false);
});

test("le paiement hôtel prend Chrome local ou Chromium empaqueté", () => {
  assert.equal(chargeWorkerAllowed(undefined), false);
  assert.equal(chargeWorkerAllowed("1"), true);
  const refused = chargeBrowserPlan({ localPaths: [], packagedBin: null });
  assert.equal(refused.mode, "refuse");
  assert.equal(chargeBrowserPlan({ localPaths: ["/usr/bin/google-chrome"], packagedBin: null }).mode, "local");
  assert.equal(chargeBrowserPlan({ localPaths: [], packagedBin: "/var/task/vendor/chromium" }).mode, "packaged");
});

test("l’accueil montre l’état du paiement et le bouton manuel", () => {
  const lines = autonomousDeskLines({
    jobs: [
      {
        id: "job-1",
        bookingId: "booking-1",
        reference: "TB-2026-0253",
        client: "Camille",
        hotel: "Indigo",
        dates: "2026-11-27 → 2026-11-28",
        status: "needs_agent",
        seen: false,
      },
    ],
    notices: [
      {
        id: "note-1",
        bookingId: "booking-1",
        reference: "TB-2026-0253",
        client: "Camille",
        hotel: "Indigo",
        dates: "",
        kind: "confirmed",
        seen: false,
      },
    ],
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].manual, true);
  assert.equal(lines[0].payment, "À payer à la main");
  assert.equal(lines[0].href, "/admin/reservations/booking-1");
});

test("sans les tables, l’accueil et les réglages restent vides et la réservation continue", async () => {
  const absent = { code: "42P01", message: "relation does not exist" };
  const admin = {
    from(table: string) {
      const missing = table.startsWith("crm_hotel_auto") || table.startsWith("crm_hotel_notice") || table.startsWith("crm_hotel_charge");
      const api = {
        select() {
          return api;
        },
        insert() {
          return api;
        },
        eq() {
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
        maybeSingle: async () => (missing ? { data: null, error: absent } : { data: null, error: null }),
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(missing ? { data: null, error: absent } : { data: [], error: null }).then(resolve);
        },
      };
      return api;
    },
  };
  const { loadAutonomousDesk, loadHotelAutoSettings, queueHotelAutoNotice } = await import("./hotel-auto-run");
  const settings = await loadHotelAutoSettings(admin);
  assert.equal(settings.payRequest, false);
  assert.equal(settings.chargeEnabled, false);
  assert.deepEqual(await loadAutonomousDesk(admin), []);
  const queued = await queueHotelAutoNotice(admin, {
    kind: "failed",
    stayId: "stay-1",
    bookingId: null,
    reference: "TB-2026-0253",
    client: "Camille Martin",
    hotel: "Indigo",
    city: "Bordeaux",
    checkIn: "2026-11-27",
    checkOut: "2026-11-28",
    room: "Queen",
    rate: "Flexible",
    amountCents: 14274,
    currency: "EUR",
    payMethod: "agency",
    supplier: "Little Emperors",
    confirmation: null,
    cancellable: true,
    cancelDeadline: null,
    cardLast4: "4242",
    reason: "Refus",
    origin: "https://travelba.fr",
  });
  assert.equal(queued, false);
});

test("seules la 3DS et l’écart de montant arrêtent le paiement", () => {
  assert.equal(nextChargeStep({ submitted: false, reason: "3ds", attempts: 1, nowMs: 0 }).status, "needs_agent");
  assert.equal(nextChargeStep({ submitted: false, reason: "montant", attempts: 1, nowMs: 0 }).status, "needs_agent");
  assert.equal(nextChargeStep({ submitted: false, reason: "devise", attempts: 1, nowMs: 0 }).status, "needs_agent");
  const retry = nextChargeStep({ submitted: false, reason: "page", attempts: 2, nowMs: 0 });
  assert.equal(retry.status, "queued");
  assert.equal(retry.alert, false);
  assert.ok((retry.nextAttemptMs || 0) > 0);
  assert.equal(nextChargeStep({ submitted: false, reason: "erreur", attempts: 8, nowMs: 0 }).alert, true);
  assert.equal(nextChargeStep({ submitted: true, reason: null, attempts: 1, nowMs: 0 }).status, "submitted");
  assert.equal(isBufferCeiling(73190, 95147), true);
  assert.equal(isBufferCeiling(73190, 73190), false);
});

test("une réservation autonome relance encore après deux silences", () => {
  const again = planHotelArrival(
    tick({
      autonomous: true,
      autoPayRequest: true,
      status: "link_requested",
      relanceCount: 3,
      requestedAtMs: Date.parse("2026-11-02T08:00:00.000Z"),
      lastRelanceAtMs: Date.parse("2026-11-02T08:00:00.000Z"),
      parisToday: "2026-11-04",
    })
  );
  assert.equal(again.action, "request");
  const stopped = planHotelArrival(
    tick({
      status: "link_requested",
      relanceCount: 3,
      requestedAtMs: Date.parse("2026-11-02T08:00:00.000Z"),
      lastRelanceAtMs: Date.parse("2026-11-02T08:00:00.000Z"),
      parisToday: "2026-11-04",
    })
  );
  assert.equal(stopped.action, "task");
});

test("le cron hôtel embarque Chromium et ne journalise pas la carte", async () => {
  const { readFileSync } = await import("node:fs");
  const browser = readFileSync(new URL("./hotel-charge-browser.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("../../scripts/hotel-charge-worker.ts", import.meta.url), "utf8");
  assert.match(browser, /@sparticuz\/chromium/);
  assert.match(browser, /chooseBrowserLaunch/);
  assert.match(worker, /HOTEL_CHARGE_WORKER/);
  assert.equal(worker.includes("console.log(secrets"), false);
});

test("un passage de cron n’est pas caché par une date vide", () => {
  assert.equal(latestKnownInstant(null, undefined, ""), null);
  assert.equal(latestKnownInstant(null, "2026-11-23T18:33:55.073Z"), "2026-11-23T18:33:55.073Z");
  assert.equal(
    latestKnownInstant("2026-11-23T18:33:55.073Z", "2026-12-15T15:11:00.000Z"),
    "2026-12-15T15:11:00.000Z"
  );
  assert.equal(passageInstant({ at: "2026-12-15T15:11:00.000Z" }), "2026-12-15T15:11:00.000Z");
  assert.equal(passageInstant({ at: "pas une date" }), null);
  assert.equal(passageInstant(null), null);
});

test("la lecture de production ne recopie aucun secret", () => {
  const closed = hotelPayReadiness({ chargeWorker: "0", autoPayLive: "0", testInboxSet: false, chromium: false });
  assert.equal(closed.operationnel, false);
  assert.match(closed.garantie, /n’est pas armé/);
  const armed = hotelPayReadiness({
    chargeWorker: "1",
    autoPayLive: "1",
    testInboxSet: true,
    chromium: true,
    lastChargeAt: "2026-12-15T09:00:00.000Z",
  });
  assert.equal(armed.operationnel, true);
  assert.equal(armed.demande_lien, "hôtel");
  assert.equal(armed.cron_paiement, "9,24,39,54 * * * *");
  assert.equal(JSON.stringify(armed).includes("sk_"), false);
  assert.equal(JSON.stringify(armed).includes("@"), false);
});

test("le lien Little Emperors part avec le PS, le titulaire et les copies, même hors mode réel", async () => {
  const previousLive = process.env.HOTEL_AUTO_PAY_LIVE;
  const previousInbox = process.env.HOTEL_DIRECT_TEST_TO;
  process.env.HOTEL_AUTO_PAY_LIVE = "0";
  process.env.HOTEL_DIRECT_TEST_TO = "essai@travelba.fr";
  const sent: { subject: string; text: string; cc?: string[] }[] = [];
  const terminal = Promise.resolve({ data: [{ id: "arr" }], error: null });
  const api = {
    update() {
      return api;
    },
    insert() {
      return terminal;
    },
    eq() {
      return api;
    },
    in() {
      return api;
    },
    select() {
      return terminal;
    },
    maybeSingle() {
      return Promise.resolve({ data: null, error: null });
    },
  };
  try {
    for (const relance of [false, true]) {
      const result = await sendAutonomousPayRequest(
        { from: () => api } as never,
        {
          arrivalId: "arr",
          bookingId: "booking",
          hotel: "Sofitel Marrakech Palais Imperial",
          reference: "3569ALH0636",
          checkIn: "2026-12-18",
          checkOut: "2026-12-21",
          amountCents: 66300,
          currency: "EUR",
          emails: ["reservations@sofitel.example"],
          country: "MA",
          guest: "Jeremy Lellouche",
          relance,
          status: relance ? "link_requested" : "pending",
          requestedAt: relance ? "2026-12-14T08:00:00.000Z" : null,
          lastRelanceAt: null,
          relanceCount: 0,
          now: new Date("2026-12-16T10:00:00.000Z"),
          littleEmperors: true,
          deliver: async (mail) => {
            sent.push(mail);
            return true;
          },
        }
      );
      assert.equal(result.sent, true);
    }
  } finally {
    if (previousLive == null) delete process.env.HOTEL_AUTO_PAY_LIVE;
    else process.env.HOTEL_AUTO_PAY_LIVE = previousLive;
    if (previousInbox == null) delete process.env.HOTEL_DIRECT_TEST_TO;
    else process.env.HOTEL_DIRECT_TEST_TO = previousInbox;
  }
  assert.equal(sent.length, 2);
  for (const mail of sent) {
    assert.match(mail.subject, /Jeremy Lellouche/);
    assert.match(mail.text, /Jeremy Lellouche/);
    assert.equal(mail.text.trimEnd().endsWith(GROSS_PAYMENT_LINK_PS), true);
    assert.deepEqual(mail.cc, [...MYLER_COPY_ADDRESSES]);
  }
  assert.match(sent[1].subject, /^Follow-up — /);
});

test("une carte gelée est dégelée, pas remplacée", async () => {
  const unlocked: string[] = [];
  const updates: { table: string; status: string; card: string }[] = [];
  const admin = {
    from(table: string) {
      return {
        select() {
          return this;
        },
        eq(_column: string, value: string) {
          if (this.patch) updates.push({ table, status: this.patch.status, card: value });
          return this;
        },
        update(patch: { status: string }) {
          this.patch = patch;
          return this;
        },
        maybeSingle() {
          const status = table === "crm_booking_cards" ? "locked" : "active";
          return Promise.resolve({ data: { status }, error: null });
        },
        patch: null as { status: string } | null,
      };
    },
  };
  const thawed = await thawLockedStayCards(admin, ["card-6656", "card-6656", ""], async (id) => {
    unlocked.push(id);
  });
  assert.deepEqual(unlocked, ["card-6656"]);
  assert.deepEqual(thawed, ["card-6656"]);
  assert.equal(updates.every((row) => row.status === "active" && row.card === "card-6656"), true);
  assert.equal(updates.some((row) => row.table === "crm_booking_cards"), true);
  assert.equal(updates.some((row) => row.table === "crm_pliant_cards"), true);
});

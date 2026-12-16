import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { siteConfig } from "../site";
import { sendAutonomousPayRequest } from "./hotel-auto-run";
import { formatArrivalAmount, GROSS_PAYMENT_LINK_PS, linkRequestMail } from "./hotel-arrival";
import { HOTEL_DESK_FROM, hotelSignatoryName, signHotelLetter } from "./hotel-desk";
import { hotelDeskSendPayload, type HotelDeskMailPayload } from "./hotel-desk-mail";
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
  assert.equal(decideHotelCharge({ page, stayCents: 10000, ceilingCents: 10000 }).pay, true);
  const acs = readChargePage({
    url: "https://pay.hotel.test/3dsecure",
    text: "Verified by Visa",
    amountCents: 10000,
    currency: "EUR",
    hasCardFields: false,
  });
  const acsStop = decideHotelCharge({ page: acs, stayCents: 10000, ceilingCents: 10000 });
  assert.equal(acsStop.pay, false);
  if (!acsStop.pay) assert.equal(acsStop.reason, "3ds");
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
  assert.equal(stopped.pay, true);
  const bare = readChargePage({
    url: "https://pay.hotel.test/3dsecure",
    text: "3D Secure",
    amountCents: 718560,
    currency: "MAD",
    hasCardFields: false,
  });
  const waiting = decideHotelCharge({ page: bare, stayCents: 66300, ceilingCents: 66300, unitsPerEur: rate });
  assert.equal(waiting.pay, false);
  if (!waiting.pay) assert.equal(waiting.reason, "3ds");
  assert.equal(exactStayCeiling({ baseCents: 10000, marginCents: 3000, ceilingCents: 13000, currency: "EUR" }).ceilingCents, 10000);
  assert.equal(matchHotelChargeDebit({ pliantCardId: "card", amountCents: 10000, status: "submitted" }, [
    { cardId: "card", status: "CONFIRMED", billingCents: 10000, billingCurrency: "EUR" },
  ]), "paid");
  assert.equal(matchHotelChargeDebit({ pliantCardId: "card", amountCents: 10000, status: "submitted" }, [
    { cardId: "card", status: "DECLINED", billingCents: 10000, billingCurrency: "EUR" },
  ]), "declined");
});

test("la session de paiement ne renvoie pas le numéro et attend la 3DS sans second envoi", async () => {
  let filled = false;
  let submits = 0;
  let now = 0;
  let phase = "form";
  const blocked: ChargeFill = {
    async url() {
      return "https://pay.hotel.test/3ds";
    },
    async text() {
      return phase === "form" ? "Montant 100,00 EUR" : phase === "paid" ? "Thank you for your payment" : "3D Secure Authentication required";
    },
    async amount() {
      return { cents: 10000, currency: "EUR" };
    },
    async hasCardFields() {
      return phase === "form";
    },
    async fill() {
      filled = true;
    },
    async submit() {
      submits += 1;
      phase = "3ds";
    },
    async clearSecrets() {},
    async screenshot() {
      return new Uint8Array([1]);
    },
  };
  const clock = {
    waitMs: 180_000,
    pollMs: 60_000,
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
  };
  const expired = await runChargeSession(blocked, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 10000, ceilingCents: 10000 }, clock);
  assert.equal(expired.status, "failed");
  assert.equal(expired.reason, "3ds_expired");
  assert.equal(filled, true);
  assert.equal(submits, 1);
  assert.equal(chargeResultHasPan(expired, PAN), false);

  filled = false;
  submits = 0;
  now = 0;
  phase = "form";
  let pending = 0;
  const validated = await runChargeSession(
    blocked,
    { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
    { stayCents: 10000, ceilingCents: 10000 },
    {
      ...clock,
      on3ds: async () => {
        pending += 1;
      },
      sleep: async (ms: number) => {
        now += ms;
        if (now >= 60_000) phase = "paid";
      },
    }
  );
  assert.equal(validated.status, "succeeded");
  assert.equal(validated.screenshot?.length, 1);
  assert.equal(pending, 1);
  assert.equal(submits, 1);
  assert.equal(JSON.stringify(validated).includes(PAN), false);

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
  assert.equal(nextChargeStep({ submitted: false, reason: "3ds", attempts: 1, nowMs: 0 }).status, "failed");
  assert.equal(nextChargeStep({ submitted: false, reason: "3ds_expired", attempts: 1, nowMs: 0 }).nextAttemptMs, null);
  assert.equal(nextChargeStep({ submitted: false, reason: "refus", attempts: 1, nowMs: 0 }).status, "failed");
  assert.equal(nextChargeStep({ submitted: true, reason: null, attempts: 1, nowMs: 0, terminal: "succeeded" }).status, "succeeded");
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

function signatureBlock(text: string) {
  const marker = text.includes("Avec nos remerciements,") ? "Avec nos remerciements," : "With our thanks,";
  const at = text.lastIndexOf(marker);
  return text.slice(at).replace(GROSS_PAYMENT_LINK_PS, "").trim();
}

function manualPaymentLink(input: {
  lang: "fr" | "en";
  hotel: string;
  reference: string;
  guest: string;
  relance: boolean;
  littleEmperors: boolean;
}) {
  const signatory = hotelSignatoryName(null);
  const letter = linkRequestMail({
    lang: input.lang,
    hotel: input.hotel,
    reference: input.reference,
    checkIn: "2026-12-18",
    checkOut: "2026-12-21",
    amount: formatArrivalAmount(66300, "EUR"),
    guest: input.guest,
    relance: input.relance,
    charge: false,
    signatory,
    littleEmperors: input.littleEmperors,
  });
  return { subject: letter.subject, text: signHotelLetter(letter.text, signatory) };
}

function payDesk(input: { littleEmperors: boolean; seeded: boolean }) {
  const calls: { table: string; op: string; row: Record<string, unknown> | null }[] = [];
  let request: Record<string, unknown> | null = input.seeded
    ? {
        id: "req-1",
        booking_id: "booking",
        booking_item_id: "item-1",
        kind: "payment_link",
        status: "waiting",
        recipients: [],
        subject: "",
        body: "",
        card_choice: "pliant",
        sent_at: null,
        last_follow_up_at: null,
        follow_up_count: 0,
        sent_subjects: [],
        identity_picked: false,
        updated_at: "2026-01-01T00:00:00.000Z",
      }
    : null;
  const item = {
    id: "item-1",
    booking_id: "booking",
    kind: "hotel",
    title: "Hôtel",
    confirmation_ref: input.littleEmperors ? "3569ALH0636" : "DIR-1",
    supplier: input.littleEmperors ? "Little Emperors" : "Sofitel",
    start_at: "2026-12-18",
    end_at: "2026-12-21",
    details: input.littleEmperors ? { source_family: "little emperors" } : { arrival_channel: "direct" },
  };
  function from(table: string) {
    const q = {
      op: "select" as "select" | "update" | "insert" | "upsert",
      columns: "*",
      row: null as Record<string, unknown> | null,
    };
    const api = {
      select(columns = "*") {
        q.columns = columns;
        return api;
      },
      update(patch: Record<string, unknown>) {
        q.op = "update";
        q.row = patch;
        calls.push({ table, op: "update", row: patch });
        return api;
      },
      insert(row: Record<string, unknown>) {
        q.op = "insert";
        q.row = row;
        calls.push({ table, op: "insert", row });
        if (table === "crm_hotel_requests") {
          request = {
            id: "req-1",
            status: "waiting",
            recipients: [],
            subject: "",
            body: "",
            card_choice: null,
            sent_at: null,
            last_follow_up_at: null,
            follow_up_count: 0,
            sent_subjects: [],
            identity_picked: false,
            updated_at: "2026-01-01T00:00:00.000Z",
            ...row,
          };
        }
        return api;
      },
      upsert(row: Record<string, unknown>) {
        q.op = "upsert";
        q.row = row;
        calls.push({ table, op: "upsert", row });
        return api;
      },
      eq() {
        return api;
      },
      in() {
        return api;
      },
      maybeSingle() {
        if (q.op === "insert" && table === "crm_hotel_requests") {
          return Promise.resolve({ data: { id: "req-1" }, error: null });
        }
        if (table === "crm_hotel_requests") return Promise.resolve({ data: request, error: null });
        if (table === "crm_booking_items") return Promise.resolve({ data: item, error: null });
        if (table === "crm_bookings") {
          const data = q.columns.includes("reference") ? { reference: "TB", customer_id: null } : { customer_id: "cust-1" };
          return Promise.resolve({ data, error: null });
        }
        if (table === "crm_customers") {
          return Promise.resolve({ data: { first_name: "Ada", last_name: "Lovelace" }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        const data = q.op === "update" ? [{ id: table === "crm_hotel_arrivals" ? "arr" : "req-1" }] : [];
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return api;
  }
  return { admin: { from } as never, calls };
}

async function sendPay(input: {
  littleEmperors: boolean;
  live: boolean;
  relance: boolean;
  seeded: boolean;
  country: string;
  guest: string;
  hotel: string;
  reference: string;
  email: string;
}) {
  const previousLive = process.env.HOTEL_AUTO_PAY_LIVE;
  const previousInbox = process.env.HOTEL_DIRECT_TEST_TO;
  process.env.HOTEL_AUTO_PAY_LIVE = input.live ? "1" : "0";
  process.env.HOTEL_DIRECT_TEST_TO = "essai@travelba.fr";
  const sent: HotelDeskMailPayload[] = [];
  const desk = payDesk({ littleEmperors: input.littleEmperors, seeded: input.seeded });
  try {
    const result = await sendAutonomousPayRequest(desk.admin, {
      arrivalId: "arr",
      bookingId: "booking",
      itemId: "item-1",
      hotel: input.hotel,
      reference: input.reference,
      checkIn: "2026-12-18",
      checkOut: "2026-12-21",
      amountCents: 66300,
      currency: "EUR",
      emails: [input.email],
      country: input.country,
      guest: input.guest,
      relance: input.relance,
      status: input.relance ? "link_requested" : "pending",
      requestedAt: input.relance ? "2026-12-14T08:00:00.000Z" : null,
      lastRelanceAt: null,
      relanceCount: 0,
      now: new Date("2026-12-16T10:00:00.000Z"),
      littleEmperors: input.littleEmperors,
      mailer: async (mail) => {
        sent.push(mail);
      },
    });
    return { result, sent, calls: desk.calls };
  } finally {
    if (previousLive == null) delete process.env.HOTEL_AUTO_PAY_LIVE;
    else process.env.HOTEL_AUTO_PAY_LIVE = previousLive;
    if (previousInbox == null) delete process.env.HOTEL_DIRECT_TEST_TO;
    else process.env.HOTEL_DIRECT_TEST_TO = previousInbox;
  }
}

test("la demande autonome reprend l’enveloppe et la signature du courrier manuel", async () => {
  const sent: HotelDeskMailPayload[] = [];
  for (const relance of [false, true]) {
    const run = await sendPay({
      littleEmperors: true,
      live: false,
      relance,
      seeded: true,
      country: "MA",
      guest: "Jeremy Lellouche",
      hotel: "Sofitel Marrakech Palais Imperial",
      reference: "3569ALH0636",
      email: "reservations@sofitel.example",
    });
    assert.equal(run.result.sent, true);
    sent.push(...run.sent);
    const manual = manualPaymentLink({
      lang: "en",
      hotel: "Sofitel Marrakech Palais Imperial",
      reference: "3569ALH0636",
      guest: "Jeremy Lellouche",
      relance,
      littleEmperors: true,
    });
    const mail = run.sent[0];
    const envelope = hotelDeskSendPayload({
      to: mail.to,
      cc: [...MYLER_COPY_ADDRESSES],
      subject: mail.subject,
      text: mail.text,
      attachments: [],
    });
    assert.equal(mail.from, envelope.from);
    assert.equal(mail.replyTo, envelope.replyTo);
    assert.deepEqual(mail.cc, envelope.cc);
    assert.equal(mail.from, `${siteConfig.name} <${HOTEL_DESK_FROM}>`);
    assert.equal(mail.replyTo, HOTEL_DESK_FROM);
    assert.equal(HOTEL_DESK_FROM, siteConfig.contactEmail);
    assert.deepEqual(mail.cc, [...MYLER_COPY_ADDRESSES, siteConfig.contactEmail]);
    assert.equal(mail.to[0], "essai@travelba.fr");
    assert.equal(mail.subject, manual.subject);
    assert.equal(signatureBlock(mail.text), signatureBlock(manual.text));
    assert.equal(mail.text.trimEnd().endsWith(GROSS_PAYMENT_LINK_PS), true);
    assert.match(mail.subject, /Jeremy Lellouche/);
    const step = run.calls.find((call) => call.table === "crm_hotel_requests" && call.row?.status === "sent");
    assert.equal(step?.row?.card_choice, "pliant");
    assert.equal(mail.text.includes("/k/"), false);
    const turn = run.calls.find((call) => call.table === "crm_hotel_thread_messages" && call.op === "upsert");
    assert.equal(turn?.row?.from_email, HOTEL_DESK_FROM);
    assert.match(String(turn?.row?.body || ""), /Travel Business Agency/);
    const chain = run.calls.find((call) => call.table === "crm_customer_activity" && call.op === "insert");
    assert.match(String(chain?.row?.summary || ""), relance ? /Relance de la demande de lien/ : /Demande de lien de paiement/);
  }
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /^Follow-up — /);
});

test("un hôtel en direct n’a pas les copies myLER, et le mode réel écrit à l’hôtel", async () => {
  const direct = await sendPay({
    littleEmperors: false,
    live: false,
    relance: false,
    seeded: false,
    country: "FR",
    guest: "Camille Martin",
    hotel: "Ritz Paris",
    reference: "DIR-1",
    email: "reservations@ritz.example",
  });
  assert.equal(direct.result.sent, true);
  const mail = direct.sent[0];
  const manual = manualPaymentLink({
    lang: "fr",
    hotel: "Ritz Paris",
    reference: "DIR-1",
    guest: "Camille Martin",
    relance: false,
    littleEmperors: false,
  });
  assert.equal(mail.from, `${siteConfig.name} <${HOTEL_DESK_FROM}>`);
  assert.equal(mail.replyTo, HOTEL_DESK_FROM);
  assert.deepEqual(mail.cc, [siteConfig.contactEmail]);
  assert.equal(mail.text.includes(GROSS_PAYMENT_LINK_PS), false);
  assert.equal(mail.text.toLowerCase().includes("myler"), false);
  assert.equal(signatureBlock(mail.text), signatureBlock(manual.text));
  assert.match(mail.subject, /Camille Martin/);
  assert.equal(mail.subject, manual.subject);
  assert.ok(direct.calls.some((call) => call.table === "crm_hotel_requests" && call.op === "insert"));
  const live = await sendPay({
    littleEmperors: true,
    live: true,
    relance: false,
    seeded: true,
    country: "MA",
    guest: "Jeremy Lellouche",
    hotel: "Sofitel Marrakech Palais Imperial",
    reference: "3569ALH0636",
    email: "Reservations@Sofitel.example",
  });
  assert.equal(live.result.sent, true);
  assert.deepEqual(live.sent[0].to, ["reservations@sofitel.example"]);
  assert.deepEqual(live.sent[0].cc, [...MYLER_COPY_ADDRESSES, siteConfig.contactEmail]);
  assert.equal(live.sent[0].replyTo, HOTEL_DESK_FROM);
});

test("une demande trop récente ne repart pas", async () => {
  const now = new Date("2026-12-16T10:00:00.000Z");
  const sent: HotelDeskMailPayload[] = [];
  const result = await sendAutonomousPayRequest(
    {
      from() {
        throw new Error("rien à lire");
      },
    } as never,
    {
      arrivalId: "arr",
      bookingId: "booking",
      hotel: "Ritz Paris",
      reference: "DIR-1",
      checkIn: "2026-12-18",
      checkOut: "2026-12-21",
      amountCents: 100,
      currency: "EUR",
      emails: ["reservations@ritz.example"],
      country: "FR",
      guest: "Camille Martin",
      relance: false,
      status: "link_requested",
      requestedAt: now.toISOString(),
      lastRelanceAt: null,
      relanceCount: 0,
      now,
      mailer: async (mail) => {
        sent.push(mail);
      },
    }
  );
  assert.equal(result.sent, false);
  assert.match(result.note, /vient d’être envoyée/);
  assert.equal(sent.length, 0);
});

test("la demande autonome appelle le courrier manuel, pas l’avis Resend", () => {
  const src = readFileSync(new URL("./hotel-auto-run.ts", import.meta.url), "utf8");
  const start = src.indexOf("export async function sendAutonomousPayRequest");
  const end = src.indexOf("async function resolveArrivalItemId");
  const fn = src.slice(start, end);
  assert.match(fn, /sendHotelRequest/);
  assert.match(fn, /signHotelLetter/);
  assert.match(fn, /noteHotelChain/);
  assert.equal(fn.includes("deliverAgencyNotice"), false);
  const desk = readFileSync(new URL("./hotel-desk-run.ts", import.meta.url), "utf8");
  assert.match(desk, /hotelDeskSendPayload/);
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

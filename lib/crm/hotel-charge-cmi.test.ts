import assert from "node:assert/strict";
import test from "node:test";
import { applyPaymentLinkReplacement } from "./hotel-charge-run";
import { decideCmiAmount, readCmiForm } from "./hotel-charge-cmi";
import { planPaymentReread } from "./hotel-payment-link";
import { paymentUrlFromText } from "./hotel-arrival";

const FORM = `<form method="post" action="https://damanecash-payment.cmi.co.ma/est3Dgate">
  <input type="hidden" name="clientid" value="600000000">
  <input type="hidden" name="amount" value="7128.40">
  <input type="hidden" name="currency" value="504">
  <input type="hidden" name="islemtipi" value="PreAuth">
  <input type="hidden" name="oid" value="RESA-EXAMPLE">
  <input type="hidden" name="storetype" value="3D_PAY_HOSTING">
  <input type="hidden" name="HASH" value="example-hash">
  <input type="submit" name="submit" value="Payer">
</form>`;

const STAY = 66300;
const LOCAL = 718560;
const RATE = LOCAL / STAY;

test("le formulaire CMI lit 7128,40 MAD, un montant plus bas passe, un montant plus haut bloque", () => {
  const form = readCmiForm(FORM);
  assert.equal(form?.amountCents, 712840);
  assert.equal(form?.currency, "MAD");
  assert.equal(form?.currencyCode, "504");
  assert.equal(form?.islemtipi, "PreAuth");
  assert.equal(form?.storetype, "3D_PAY_HOSTING");
  assert.equal(JSON.stringify(form).includes("example-hash"), false);
  const lower = decideCmiAmount({ form: form!, stayCents: STAY, ceilingCents: STAY, stayLocalCents: LOCAL, unitsPerEur: RATE });
  assert.equal(lower.pay, true);
  if (lower.pay) assert.ok(lower.eurCents <= STAY);
  const higher = readCmiForm(FORM.replace("7128.40", "7200.00"));
  const overStay = decideCmiAmount({
    form: higher!,
    stayCents: STAY,
    ceilingCents: 80_000,
    stayLocalCents: LOCAL,
    unitsPerEur: RATE,
  });
  assert.equal(overStay.pay, false);
  if (!overStay.pay) assert.equal(overStay.reason, "montant");
  const overCardFirst = decideCmiAmount({
    form: higher!,
    stayCents: STAY,
    ceilingCents: STAY,
    stayLocalCents: LOCAL,
    unitsPerEur: RATE,
  });
  assert.equal(overCardFirst.pay, false);
  if (!overCardFirst.pay) assert.equal(overCardFirst.reason, "plafond");
  const overCard = decideCmiAmount({
    form: { ...form!, amountCents: 800000, amount: "8000.00" },
    stayCents: STAY,
    ceilingCents: STAY,
    stayLocalCents: 900000,
    unitsPerEur: RATE,
  });
  assert.equal(overCard.pay, false);
  if (!overCard.pay) assert.equal(overCard.reason, "plafond");
  const noRate = decideCmiAmount({
    form: form!,
    stayCents: STAY,
    ceilingCents: STAY,
    stayLocalCents: LOCAL,
    unitsPerEur: null,
  });
  assert.equal(noRate.pay, false);
  if (!noRate.pay) assert.equal(noRate.reason, "devise");
});

test("remplacer retire le lien HERA et remet le paiement en file", async () => {
  const wrapped = "https://link.edgepilot.com/x/example?u=https://damanecash-payment.cmi.co.ma/fim/paymentLinkService?token=secret-token";
  const source = `Bonjour ${wrapped}`;
  const found = paymentUrlFromText(source);
  assert.equal(found, "https://damanecash-payment.cmi.co.ma/fim/paymentLinkService?token=secret-token");
  const kept = planPaymentReread({
    storedLink: "https://hera.accor.com/login",
    storedBody: "ancien",
    source,
    apercu: false,
  });
  assert.equal(kept.statut, "déjà enregistré");
  assert.equal(kept.write, false);
  const replaced = planPaymentReread({
    storedLink: "https://hera.accor.com/login",
    storedBody: "ancien",
    source,
    apercu: false,
    remplacer: true,
  });
  assert.equal(replaced.statut, "remplacé");
  assert.equal(replaced.write, true);
  assert.equal(replaced.link, found);
  assert.equal(replaced.lienMasque?.includes("secret-token"), false);
  const jobs = [
    {
      id: "job-1",
      booking_id: "booking-1",
      booking_item_id: "carte-1",
      status: "needs_agent",
      payment_url: "https://hera.accor.com/login",
      claimed_at: null,
    },
  ];
  const arrivals = [{ id: "arr-1", booking_id: "booking-1", booking_item_id: "carte-1", payment_url: "https://hera.accor.com/login", status: "blocked" }];
  const admin = memory({ crm_hotel_charge_jobs: jobs, crm_hotel_arrivals: arrivals });
  const preview = await applyPaymentLinkReplacement(admin, {
    bookingId: "booking-1",
    reference: "TB-2026-0350",
    link: found!,
    apercu: true,
  });
  assert.equal(preview.ok && preview.statut, "serait remplacé");
  assert.equal(jobs[0]?.status, "needs_agent");
  const written = await applyPaymentLinkReplacement(admin, {
    bookingId: "booking-1",
    reference: "TB-2026-0350",
    carteId: "carte-1",
    link: found!,
    apercu: false,
  });
  assert.equal(written.ok && written.reprise, true);
  assert.equal(jobs[0]?.status, "queued");
  assert.equal(jobs[0]?.payment_url, found);
  assert.equal(arrivals[0]?.status, "paying");
  assert.equal(JSON.stringify(written).includes("secret-token"), false);
});

function memory(tables: Record<string, Record<string, unknown>[]>) {
  return {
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
        eq(col: string, val: unknown) {
          state.filters.push({ col, val });
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        then(resolve: (value: unknown) => unknown) {
          const bucket = tables[table] || [];
          const hits = bucket.filter((row) => state.filters.every((filter) => row[filter.col] === filter.val));
          if (state.op === "update") {
            for (const row of hits) Object.assign(row, state.payload);
          }
          return Promise.resolve({ data: hits, error: null }).then(resolve);
        },
      };
      return api;
    },
  };
}

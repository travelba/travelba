import assert from "node:assert/strict";
import test from "node:test";
import { runChargeSession, type ChargeFill } from "./hotel-auto";
import {
  accorFieldsReady,
  accorFrameRole,
  accorNeedsCookie,
  chargeHolderName,
  isHeraAccorHost,
  isHeraAccorTarget,
  planAccorFields,
  readAccorAmount,
} from "./hotel-charge-accor";
import { heraAccorHtml, heraDeclinedHtml, heraFrameHtml, heraPaidHtml } from "./hotel-charge-fixtures";
import { visibleCheckoutText } from "./hotel-charge-page";

const PAN = "4242424242424242";
const FRAMES = [
  { url: "https://checkoutshopper-live.adyen.com/numero", name: "card-number", title: "Iframe for card number", html: heraFrameHtml("numero") },
  { url: "https://checkoutshopper-live.adyen.com/expiry", name: "expiry-date", title: "Iframe for expiry date", html: heraFrameHtml("expiration") },
  { url: "https://checkoutshopper-live.adyen.com/cvc", name: "security-code", title: "Iframe for security code", html: heraFrameHtml("cvc") },
];

test("Hera se reconnaît, les iframes portent les champs, le jeton ne sort pas", () => {
  assert.equal(isHeraAccorHost("https://hera.accor.com/pay/secret-token"), true);
  assert.equal(isHeraAccorHost("https://link.all.com/SL/secret-token"), false);
  assert.equal(isHeraAccorTarget("http://127.0.0.1:9/hera?simulate=hera"), true);
  assert.equal(isHeraAccorTarget("https://evil.test/hera?simulate=hera"), false);
  const html = heraAccorHtml("663,00 EUR");
  assert.equal(accorNeedsCookie(html), true);
  assert.equal(readAccorAmount(visibleCheckoutText(html)).cents, 66300);
  assert.equal(readAccorAmount(visibleCheckoutText(html)).currency, "EUR");
  const fields = planAccorFields(html, FRAMES);
  assert.equal(accorFieldsReady(fields), true);
  assert.equal(fields.find((field) => field.role === "numero")?.target, "frame");
  assert.equal(accorFrameRole(FRAMES[2]), "cvc");
  assert.equal(JSON.stringify(fields).includes(PAN), false);
  assert.equal(JSON.stringify(fields).includes("secret-token"), false);
  assert.equal(chargeHolderName("Ada Martin"), "Ada Martin");
  assert.equal(chargeHolderName(PAN), "");
});

test("Hera paie 663 EUR, refuse un autre montant, un refus et une devise", async () => {
  const page = session(heraAccorHtml("663,00 EUR"), heraPaidHtml());
  const paid = await runChargeSession(
    page,
    { pan: PAN, expiry: "12/30", cvc: "123", holder: "Ada Martin" },
    { stayCents: 66300, ceilingCents: 66300 },
    { successStatus: "succeeded" }
  );
  assert.equal(paid.status, "succeeded");
  assert.equal(page.filled, "Ada Martin");
  assert.equal(page.submits, 1);
  assert.equal(JSON.stringify(paid).includes(PAN), false);

  const gap = session(heraAccorHtml("900,00 EUR"), heraPaidHtml());
  const mismatch = await runChargeSession(gap, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 66300, ceilingCents: 66300 });
  assert.equal(mismatch.reason, "montant");
  assert.equal(gap.submits, 0);

  const mad = session(heraAccorHtml("7 185,60 MAD"), heraPaidHtml());
  const currency = await runChargeSession(mad, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 66300, ceilingCents: 66300 });
  assert.equal(currency.reason, "devise");
  assert.equal(mad.submits, 0);

  const over = session(heraAccorHtml("663,00 EUR"), heraPaidHtml());
  const ceiling = await runChargeSession(over, { pan: PAN, expiry: "12/30", cvc: "123" }, { stayCents: 66300, ceilingCents: 10000 });
  assert.equal(ceiling.reason, "montant");
  assert.equal(over.submits, 0);

  const refusedPage = session(heraAccorHtml("663,00 EUR"), heraDeclinedHtml());
  const refused = await runChargeSession(
    refusedPage,
    { pan: PAN, expiry: "12/30", cvc: "123" },
    { stayCents: 66300, ceilingCents: 66300 },
    { successStatus: "succeeded" }
  );
  assert.equal(refused.status, "failed");
  assert.equal(refused.reason, "refus");
  assert.equal(refusedPage.submits, 1);
});

function session(start: string, after: string) {
  const state = { html: start, filled: "", submits: 0 };
  const page: ChargeFill & { filled: string; submits: number } = {
    filled: "",
    submits: 0,
    async url() {
      return "https://hera.accor.com/pay/secret-token";
    },
    async text() {
      return visibleCheckoutText(state.html);
    },
    async amount() {
      return readAccorAmount(visibleCheckoutText(state.html));
    },
    async hasCardFields() {
      return accorFieldsReady(planAccorFields(state.html, state.html === start ? FRAMES : []));
    },
    async fill(secrets) {
      state.filled = secrets.holder || "";
      page.filled = state.filled;
    },
    async submit() {
      state.submits += 1;
      page.submits = state.submits;
      state.html = after;
    },
    async clearSecrets() {},
    async screenshot() {
      return new Uint8Array([4]);
    },
  };
  return page;
}

import assert from "node:assert/strict";
import test from "node:test";
import { decideHotelCharge, readChargePage } from "./hotel-auto";
import {
  acceptUnknownReading,
  chargeHostOnly,
  cleanChargeDom,
  codedCheckout,
  safeChargeSelector,
} from "./hotel-charge-ai";

const FIELDS = `<form method="post">
  <input autocomplete="cc-number" />
  <input autocomplete="cc-exp" />
  <input autocomplete="cc-csc" />
  <button type="submit">Payer</button>
</form>`;

test("une page Accor connue reste au code, le lien complet ne part pas", () => {
  const html = `<main><p>Amount due 7 185,60 MAD</p>${FIELDS}</main>`;
  const coded = codedCheckout(html, "Amount due 7 185,60 MAD");
  assert.equal(coded?.source, "code");
  assert.equal(coded?.cents, 718560);
  assert.equal(coded?.currency, "MAD");
  assert.equal(chargeHostOnly("https://link.all.com/pay/secret-token?pan=1"), "link.all.com");
  assert.equal(cleanChargeDom(`<input value="4242424242424242" name="card">`).includes("4242"), false);
});

test("une page inconnue n’est acceptée que si le montant est sur la page", () => {
  const text = "Total to pay 663,00 EUR";
  const ok = acceptUnknownReading(text, {
    doute: false,
    montant: "663,00",
    devise: "EUR",
    date: "2026-12-18",
    numero: 'input[name="card"]',
    expiration: 'input[name="exp"]',
    cvc: 'input[name="cvc"]',
    valider: 'button[type="submit"]',
  });
  assert.equal("doute" in ok, false);
  if ("doute" in ok) return;
  assert.equal(ok.source, "ia");
  const page = readChargePage({
    url: "https://pay.hotel.example/checkout",
    text,
    amountCents: ok.cents,
    currency: ok.currency,
    hasCardFields: true,
  });
  assert.equal(decideHotelCharge({ page, stayCents: 66300, ceilingCents: 66300 }).pay, true);
  const invented = acceptUnknownReading(text, {
    montant: "999,00",
    devise: "EUR",
    numero: "input[name=card]",
    expiration: "input[name=exp]",
    cvc: "input[name=cvc]",
    valider: "button",
  });
  assert.equal("doute" in invented, true);
  assert.equal(safeChargeSelector("javascript:alert(1)"), null);
  const doubt = acceptUnknownReading(text, { doute: true });
  assert.equal("doute" in doubt, true);
});

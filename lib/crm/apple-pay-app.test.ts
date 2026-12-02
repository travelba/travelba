import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { APPLE_PAY_MERCHANT_ID, applePayAssociationBody, applePayTravelAllowed, withoutApplePay } from "./apple-pay-app";

test("Apple Pay du voyage reste hors achat intégré, marchand fixé", () => {
  assert.equal(applePayTravelAllowed(), true);
  assert.equal(APPLE_PAY_MERCHANT_ID, "merchant.fr.travelba.client");
  assert.equal(applePayAssociationBody(""), null);
  assert.equal(applePayAssociationBody("-----BEGIN PRIVATE KEY-----\nabc"), null);
  assert.equal(applePayAssociationBody("a".repeat(40))?.length, 40);
  const entitlements = readFileSync(new URL("../../mobile/ios/App/App/App.entitlements", import.meta.url), "utf8");
  // L’application n’embarque pas Apple Pay natif : la webview ne l’ouvre pas (App Review, 1.5).
  assert.doesNotMatch(entitlements, /com\.apple\.developer\.in-app-payments/);
  const route = readFileSync(
    new URL("../../app/.well-known/apple-developer-merchantid-domain-association/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(route, /APPLE_PAY_DOMAIN_ASSOCIATION/);
  const pay = readFileSync(new URL("../../components/account/StayPayment.tsx", import.meta.url), "utf8");
  assert.match(pay, /ExpressCheckoutElement/);
  assert.match(pay, /applePay: "always"/);
});

test("Application iOS : les phrases de paiement perdent Apple Pay", () => {
  assert.equal(withoutApplePay("Carte, Apple Pay, prélèvement ou virement."), "Carte, prélèvement ou virement.");
  assert.equal(withoutApplePay("À régler par carte, Apple Pay ou virement."), "À régler par carte ou virement.");
  assert.equal(withoutApplePay("Carte ou Apple Pay. Ce règlement ne recharge pas le crédit."), "Carte. Ce règlement ne recharge pas le crédit.");
  assert.equal(withoutApplePay("Virement."), "Virement.");
  const pay = readFileSync(new URL("../../components/account/StayPayment.tsx", import.meta.url), "utf8");
  assert.match(pay, /useIosNativeApp/);
  const wallet = readFileSync(new URL("../../components/account/AddToAppleWallet.tsx", import.meta.url), "utf8");
  assert.match(wallet, /isIosNativeApp\(\)/);
});

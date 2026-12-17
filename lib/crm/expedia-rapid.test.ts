import assert from "node:assert/strict";
import test from "node:test";
import { ExpediaConfigError, loadExpediaConfig, resolveExpediaSalesChannel } from "./expedia/config";
import { parseExpediaContent, parseExpediaRegions } from "./expedia/content-parse";
import { EXPEDIA_TAX_LEGAL_FR } from "./expedia/legal";
import { decimalStringToCents } from "./expedia/money";
import { normalizeExpediaProperty } from "./expedia/normalize";
import { expediaFailureCode, expediaFailureText, ExpediaError } from "./expedia/client";
import { chunkPropertyIds, EXPEDIA_PROPERTY_BATCH } from "./expedia/search";
import { agentDeskProfile, agentMayBook, applyExpediaProfile, EXPEDIA_PROFILES, profileForSearch } from "./expedia/profiles";
import { redactExpedia } from "./expedia/redact";
import { eanAuthorization, eanSignature } from "./expedia/signature";

const SIGNATURE = "9dc8a27898ae68fd3b0eeb8bf32cc5d43b2de7da0e82ec0039b4d475703fe24194a45b983b3b97d1a4d64f115bd3e37ee371677cddd5627d1d148a223047cae3";

test("signature Expedia : SHA-512 de clé, secret et timestamp", () => {
  assert.equal(eanSignature("key", "secret", 1600000000), SIGNATURE);
  const header = eanAuthorization("key", "secret", 1_600_000_000_000);
  assert.equal(header.timestamp, 1600000000);
  assert.equal(header.authorization, `EAN APIKey=key,Signature=${SIGNATURE},timestamp=1600000000`);
  assert.equal(header.authorization.includes("secret"), false);
});

test("canal de vente : mobile, site client, outil agent, ou valeur forcée", () => {
  assert.equal(resolveExpediaSalesChannel({ mode: "auto", audience: "client", mobile: true }), "mobile_web");
  assert.equal(resolveExpediaSalesChannel({ mode: "auto", audience: "client", mobile: false }), "website");
  assert.equal(resolveExpediaSalesChannel({ mode: "auto", audience: "agent", mobile: false }), "agent_tool");
  assert.equal(resolveExpediaSalesChannel({ mode: "auto", audience: "agent", mobile: true }), "mobile_web");
  assert.equal(resolveExpediaSalesChannel({ mode: "agent_tool", audience: "client", mobile: true }), "agent_tool");
});

test("la configuration refuse la production en preview et une URL qui ne correspond pas", () => {
  assert.throws(
    () => loadExpediaConfig({ EXPEDIA_RAPID_ENV: "production", VERCEL_ENV: "preview", EXPEDIA_RAPID_BASE_URL: "https://api.ean.com/v3" }),
    ExpediaConfigError
  );
  assert.throws(
    () => loadExpediaConfig({ EXPEDIA_RAPID_ENV: "test", EXPEDIA_RAPID_BASE_URL: "https://api.ean.com/v3" }),
    ExpediaConfigError
  );
  const testEnv = loadExpediaConfig({ EXPEDIA_RAPID_ENV: "test", EXPEDIA_RAPID_API_KEY: "key", EXPEDIA_RAPID_SHARED_SECRET: "secret" });
  assert.equal(testEnv.baseUrl, "https://test.ean.com/v3");
  assert.equal(testEnv.testHeader, "standard");
});

test("le journal d’échec Expedia ne porte ni clé ni URL", () => {
  assert.equal(expediaFailureCode(new ExpediaError("http_403_request_unauthorized", 403)), "http_403_request_unauthorized");
  assert.equal(expediaFailureCode(new Error("timeout")), "timeout");
  assert.equal(expediaFailureText("timeout"), "Expedia n’a pas répondu à temps.");
  assert.equal(expediaFailureText("dns"), "Expedia est injoignable depuis le serveur.");
  assert.equal(expediaFailureText("http_401_request_unauthorized"), "Expedia a refusé l’accès de test.");
  const text = expediaFailureText("http_400_invalid_input");
  assert.equal(text.includes("secret"), false);
  assert.equal(text.includes("http"), false);
  const ids = Array.from({ length: EXPEDIA_PROPERTY_BATCH + 3 }, (_, index) => String(index + 1));
  ids.push("1");
  const chunks = chunkPropertyIds(ids);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, EXPEDIA_PROPERTY_BATCH);
  assert.equal(chunks[1].length, 3);
  assert.equal(chunks[0][0], "1");
});

test("une région Expedia expose ses property_id", () => {
  const regions = parseExpediaRegions({
    regions: [{ id: "1", name: "Paris", type: "city", property_ids: ["10", 11] }],
  });
  assert.deepEqual(regions[0].propertyIds, ["10", "11"]);
  const mapped = parseExpediaRegions({ "1": { id: "1", name: "Paris", property_id: { "12": true } } });
  assert.deepEqual(mapped[0].propertyIds, ["12"]);
  const objects = parseExpediaRegions({ id: "2734", property_ids: ["123456789"] });
  assert.deepEqual(objects[0].propertyIds, ["123456789"]);
});

test("les cinq profils Expedia posent les paramètres du mail", () => {
  const leisure = EXPEDIA_PROFILES["616819"];
  const query = new URLSearchParams();
  applyExpediaProfile(query, leisure);
  assert.equal(query.get("partner_point_of_sale"), "B2B_HC_SA_MOD_LEISURE");
  assert.equal(query.get("payment_terms"), "B2B_VCC");
  assert.equal(query.get("sales_channel"), "agent_tool");
  assert.equal(query.get("rate_option"), "member");
  assert.equal(query.get("filter"), "property_collect");
  assert.equal(query.get("travel_purpose"), "leisure");
  assert.deepEqual(EXPEDIA_PROFILES["616820"].salesEnvironments, ["hotel_package", "hotel_only"]);
  assert.equal(EXPEDIA_PROFILES["616820"].paymentTerms, "PREPAY_VCC");
  assert.equal(EXPEDIA_PROFILES["616820"].filter, "expedia_collect");
  assert.equal(EXPEDIA_PROFILES["616820"].paymentType, "virtual_card");
  assert.equal(EXPEDIA_PROFILES["616820"].pending, null);
  const corporate = new URLSearchParams();
  applyExpediaProfile(corporate, EXPEDIA_PROFILES["616820"], { corporate: true });
  assert.equal(corporate.get("travel_purpose"), "business");
  const leisureStay = new URLSearchParams();
  applyExpediaProfile(leisureStay, EXPEDIA_PROFILES["616820"]);
  assert.equal(leisureStay.get("travel_purpose"), "leisure");
  assert.equal(EXPEDIA_PROFILES["616822"].partnerPointOfSale, "B2C_HC_SA_MOD_MOB_LEISURE");
  assert.equal(EXPEDIA_PROFILES["616822"].paymentTerms, "B2C_CC");
  assert.equal(EXPEDIA_PROFILES["616822"].paymentType, "customer_card");
  assert.equal(EXPEDIA_PROFILES["616822"].pending, null);
  assert.equal(profileForSearch({ audience: "client", mobile: true }).salesChannel, "mobile_web");
  assert.equal(agentDeskProfile({ purpose: "affaires", payment: "hotel", packaged: false }).id, "616818");
  assert.equal(agentDeskProfile({ purpose: "loisirs", payment: "hotel", packaged: false }).id, "616819");
  assert.equal(agentDeskProfile({ purpose: "loisirs", payment: "prepaye", packaged: false }).id, "616820");
  assert.equal(agentDeskProfile({ purpose: "affaires", payment: "hotel", packaged: true }).salesEnvironment, "hotel_package");
  assert.equal(agentMayBook("616821"), false);
  assert.equal(agentMayBook("616822"), false);
  assert.equal(agentMayBook("616819"), true);
  assert.equal(EXPEDIA_PROFILES["616818"].paymentType, "virtual_card");
  assert.equal(EXPEDIA_PROFILES["616821"].paymentType, "customer_card");
  const pan = ["4111", "1111", "1111", "1111"].join("");
  const secret = redactExpedia({ authorization: "EAN APIKey=abc,Signature=deadbeef", number: pan });
  assert.equal(JSON.stringify(secret).includes("deadbeef"), false);
  assert.equal(JSON.stringify(secret).includes(pan), false);
});

test("un montant à plus de deux décimales n’est pas arrondi", () => {
  assert.equal(decimalStringToCents("240.00"), 24000);
  assert.equal(decimalStringToCents("10.5"), 1050);
  assert.equal(decimalStringToCents("10.129"), null);
});

test("normalisation Expedia : total exact, taxes groupées, annulation, sans majoration", () => {
  const content = parseExpediaContent({
    "4242": {
      property_id: "4242",
      name: "Hôtel Ritz Paris",
      address: { line_1: "15 Place Vendôme", city: "Paris", country_code: "FR" },
      ratings: { property: { rating: "5.0", type: "Star" } },
      location: { coordinates: { latitude: 48.86801, longitude: 2.32815 } },
      images: [{ links: { "350px": { href: "https://images.example/ritz.jpg" } } }],
    },
  })[0];
  const rate = normalizeExpediaProperty({
    now: new Date("2026-06-01T12:00:00Z"),
    rooms: [{ adults: 2, children: [] }],
    content,
    property: {
      property_id: "4242",
      rooms: [
        {
          id: "room",
          room_name: "Chambre supérieure",
          rates: [
            {
              id: "rate-a",
              status: "available",
              refundable: true,
              merchant_of_record: "expedia",
              cancel_penalties: [
                { start: "2026-11-01T18:00:00.000+01:00", end: "2026-12-01T18:00:00.000+01:00", currency: "EUR", amount: "100.00" },
              ],
              occupancy_pricing: {
                "2": {
                  nightly: [[{ type: "base_rate", value: "200.00", currency: "EUR" }, { type: "tax_and_service_fee", value: "20.00", currency: "EUR" }, { type: "property_fee", value: "5.00", currency: "EUR" }]],
                  totals: {
                    inclusive: { request_currency: { value: "240.00", currency: "EUR" } },
                    exclusive: { request_currency: { value: "200.00", currency: "EUR" } },
                    inclusive_strikethrough: { request_currency: { value: "260.00", currency: "EUR" } },
                  },
                  fees: { mandatory_tax: { request_currency: { value: "10.00", currency: "EUR" } } },
                },
              },
            },
          ],
        },
      ],
    },
  });
  assert.ok(rate);
  assert.equal(rate.price.totalInclusiveCents, 24000);
  assert.equal(rate.price.totalInclusive, "240.00");
  assert.equal(rate.price.taxesAndServiceFeesCents, 2500);
  assert.equal(rate.price.salesTaxCents, null);
  assert.equal(rate.price.dueAtPropertyCents, 1000);
  assert.equal(rate.price.strikethroughCents, 26000);
  assert.equal(rate.price.payNowCents, 24000);
  assert.equal(rate.agency.markupCents, 0);
  assert.equal(rate.agency.earningKind, "commission");
  assert.equal(rate.cancellation.refundable, true);
  assert.match(rate.cancellation.text, /Remboursable jusqu’au/);
  assert.equal(rate.payment.merchantOfRecord, "supplier");
  assert.deepEqual(rate.legalLines, [EXPEDIA_TAX_LEGAL_FR]);
  assert.equal(rate.hotel.name, "Hôtel Ritz Paris");
  assert.equal(rate.hotel.stars, 5);
  assert.equal(JSON.stringify(rate).includes("secret"), false);
});

test("les instructions d’arrivée du contenu rejoignent la carte", () => {
  const content = parseExpediaContent({
    "7": {
      property_id: "7",
      name: "Hôtel Essai",
      address: { city: "Paris" },
      checkin: { begin_time: "15:00", instructions: "Pièce d’identité exigée.", special_instructions: "Code 12." },
    },
  })[0];
  assert.equal(content.checkInText, "Arrivée à partir de 15:00. Pièce d’identité exigée. Consigne : Code 12.");
});

test("sales_tax est une ligne à part et sort du repli inclusive moins exclusive", () => {
  const content = parseExpediaContent({ "1": { property_id: "1", name: "Hôtel Taxe" } })[0];
  const nightly = [
    { type: "base_rate", value: "200.00", currency: "EUR" },
    { type: "tax_and_service_fee", value: "20.00", currency: "EUR" },
    { type: "property_fee", value: "5.00", currency: "EUR" },
    { type: "sales_tax", value: "4.00", currency: "EUR" },
  ];
  const priced = normalizeExpediaProperty({
    rooms: [{ adults: 2, children: [] }, { adults: 2, children: [] }],
    content,
    property: {
      property_id: "1",
      rooms: [{
        room_name: "Double",
        rates: [{
          status: "available",
          merchant_of_record: "property",
          occupancy_pricing: {
            "2": {
              nightly: [nightly],
              totals: {
                inclusive: { request_currency: { value: "229.00", currency: "EUR" } },
                exclusive: { request_currency: { value: "200.00", currency: "EUR" } },
              },
            },
          },
        }],
      }],
    },
  });
  assert.equal(priced?.price.taxesAndServiceFeesCents, 5000);
  assert.equal(priced?.price.salesTaxCents, 800);

  const fallback = normalizeExpediaProperty({
    rooms: [{ adults: 2, children: [] }],
    content,
    property: {
      property_id: "1",
      rooms: [{
        room_name: "Double",
        rates: [{
          status: "available",
          occupancy_pricing: {
            "2": {
              nightly: [[{ type: "sales_tax", value: "4.00", currency: "EUR" }]],
              totals: {
                inclusive: { request_currency: { value: "229.00", currency: "EUR" } },
                exclusive: { request_currency: { value: "200.00", currency: "EUR" } },
              },
            },
          },
        }],
      }],
    },
  });
  assert.equal(fallback?.price.salesTaxCents, 400);
  assert.equal(fallback?.price.taxesAndServiceFeesCents, 2500);
});

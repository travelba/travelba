import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { agencyBookingAllowed } from "./expedia/agency";
import { attachAgencyBedHolds } from "./expedia/agency-hold";
import { cancelExpediaRooms } from "./expedia/cancel-rooms";
import { expediaConfirmationHtml } from "./expedia/confirmation";
import { parseExpediaContent } from "./expedia/content-parse";
import { agencyProfilesForChoice, isAgencyExpediaProfile } from "./expedia/desk";
import { EXPEDIA_HOTEL_COLLECT_FR, EXPEDIA_TAX_LEGAL_FR } from "./expedia/legal";
import { exactCentsToDecimal, scaleExactDecimal, sumExactDecimals } from "./expedia/money";
import { combinePackageTotal, expediaDeskCore, transportTotalFromItems } from "./expedia/quote";
import { normalizeExpediaProperty } from "./expedia/normalize";
import { signExpediaHold } from "./expedia/hold";

const root = process.cwd();

test("les profils agence suivent le motif et le moment du paiement", () => {
  assert.deepEqual(agencyProfilesForChoice({ purpose: "business", payment: "hotel", includePackage: false }), ["616818"]);
  assert.deepEqual(agencyProfilesForChoice({ purpose: "leisure", payment: "hotel", includePackage: false }), ["616819"]);
  assert.deepEqual(agencyProfilesForChoice({ purpose: "leisure", payment: "hotel", includePackage: true }), ["616819", "616820"]);
  assert.deepEqual(agencyProfilesForChoice({ purpose: "business", payment: "prepaid", includePackage: false }), ["616820"]);
  assert.equal(isAgencyExpediaProfile("616821"), false);
  assert.equal(isAgencyExpediaProfile("616822"), false);
  assert.equal(agencyBookingAllowed({ profileId: "616821", packageRate: false, agentTerms: true, packageAccepted: false }).ok, false);
  assert.equal(agencyBookingAllowed({ profileId: "616819", packageRate: false, agentTerms: false, packageAccepted: false }).ok, false);
  assert.equal(agencyBookingAllowed({ profileId: "616820", packageRate: true, agentTerms: true, packageAccepted: false }).ok, false);
  assert.equal(agencyBookingAllowed({ profileId: "616820", packageRate: true, agentTerms: true, packageAccepted: true }).ok, true);
});

test("le total Rapid reste la chaîne d’origine, taxes et frais d’hôtel dans les deux devises", () => {
  assert.equal(scaleExactDecimal("240.00", 1), "240.00");
  assert.equal(scaleExactDecimal("10.129", 1), null);
  assert.equal(sumExactDecimals(["20.00", "5.00"]), "25.00");
  assert.equal(exactCentsToDecimal(1000), "10.00");
  const content = parseExpediaContent({
    "7": {
      property_id: "7",
      name: "Hôtel Essai",
      address: { city: "Paris", country_code: "FR" },
      checkin: { instructions: "Pièce d’identité exigée.", special_instructions: "Code 12." },
      checkout: { time: "11:00" },
      fees: { mandatory: "Taxe de séjour 5 EUR." },
      policies: { know_before_you_go: "Animaux refusés." },
    },
  })[0];
  assert.equal(content.stay.checkinInstructions, "Pièce d’identité exigée.");
  assert.equal(content.stay.checkinSpecial, "Code 12.");
  assert.match(content.stay.checkout, /11:00/);
  const desk = expediaDeskCore({
    profileId: "616819",
    content,
    merchant: "property",
    refundable: false,
    cancellation: "Non remboursable.",
    rooms: [{ adults: 2, children: [{ age: 8 }] }],
    rate: {
      id: "rate",
      refundable: false,
      merchant_of_record: "property",
      sale_scenario: { package: true },
      bed_groups: {
        a: { id: "a", description: "1 lit queen", links: { price_check: { href: "/v3/properties/7/rooms/1/rates/a?token=a" } } },
        b: { id: "b", description: "2 lits simples", links: { price_check: { href: "/v3/properties/7/rooms/1/rates/b?token=b" } } },
      },
      deposits: [{ value: "40.00", currency: "EUR", due: "2026-12-01" }],
      occupancy_pricing: {
        "2-8": {
          nightly: [[{ type: "tax_and_service_fee", value: "20.00", currency: "EUR" }, { type: "property_fee", value: "5.00", currency: "EUR" }, { type: "sales_tax", value: "3.00", currency: "EUR" }]],
          totals: {
            inclusive: { request_currency: { value: "240.00", currency: "EUR" } },
            exclusive: { request_currency: { value: "200.00", currency: "EUR" } },
            sales_tax: { request_currency: { value: "3.00", currency: "EUR" } },
          },
          fees: {
            mandatory_fee: {
              request_currency: { value: "28.00", currency: "EUR" },
              billable_currency: { value: "30.00", currency: "USD" },
            },
          },
        },
      },
    },
  });
  assert.ok(desk);
  assert.equal(desk?.packageRate, true);
  assert.equal(desk?.totalText, "240.00");
  assert.equal(desk?.roomText, "200.00");
  assert.equal(desk?.taxesText, "25.00");
  assert.equal(desk?.salesTax?.value, "3.00");
  assert.equal(desk?.payNowText, "40.00");
  assert.equal(desk?.payLaterText, "240.00");
  assert.equal(desk?.propertyFees[0]?.request?.value, "28.00");
  assert.equal(desk?.propertyFees[0]?.local?.value, "30.00");
  assert.equal(desk?.propertyFees[0]?.local?.currency, "USD");
  assert.equal(desk?.deposits[0]?.due, "2026-12-01");
  assert.equal(desk?.depositPolicy?.includes("acompte"), true);
  assert.equal(desk?.stay.checkinInstructions, "Pièce d’identité exigée.");
  assert.equal(desk?.stay.checkinSpecial, "Code 12.");
  assert.equal(desk?.merchant, "property");
  const combined = combinePackageTotal({ value: "240.00", currency: "EUR" }, { value: "80.00", currency: "EUR" });
  assert.equal(combined?.total?.value, "320.00");
  const apart = combinePackageTotal({ value: "240.00", currency: "EUR" }, { value: "80.00", currency: "USD" });
  assert.equal(apart?.total, null);
  assert.equal(transportTotalFromItems([{ kind: "flight", amount: 80, currency: "EUR", lifecycle: "active" }, { kind: "hotel", amount: 240, currency: "EUR" }], "EUR", (item) => item.amount ?? null)?.value, "80.00");
  const html = expediaConfirmationHtml({
    itineraryId: "998877",
    hotel: "Hôtel Essai",
    room: "Chambre",
    bed: "1 lit queen",
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    desk: desk!,
    transport: { value: "80.00", currency: "EUR" },
    rooms: [],
  });
  assert.match(html, /998877/);
  assert.match(html, /240\.00 EUR/);
  assert.match(html, /Taxes et frais/);
  assert.match(html, /320\.00 EUR/);
  assert.match(html, /28\.00 EUR/);
  assert.match(html, /30\.00 USD/);
  assert.match(html, /3\.00 EUR/);
  assert.match(html, /40\.00 EUR/);
  assert.match(html, new RegExp(EXPEDIA_TAX_LEGAL_FR.slice(0, 24)));
  assert.match(html, /Pièce d’identité exigée/);
  assert.match(html, /Code 12/);
  assert.match(html, new RegExp(EXPEDIA_HOTEL_COLLECT_FR));
  assert.match(html, /Non remboursable/);
});

test("chaque chambre s’annule par son lien, et le jeton agence refuse la carte client", async () => {
  const calls: string[] = [];
  const result = await cancelExpediaRooms(
    [
      { chambre: "a", href: "https://test.ean.com/v3/itineraries/1/rooms/a?token=secret" },
      { chambre: "b", href: "https://test.ean.com/v3/itineraries/1/rooms/b?token=secret" },
    ],
    async (href) => {
      calls.push(href);
      return { ok: href.includes("/rooms/a"), status: href.includes("/rooms/a") ? 204 : 500 };
    }
  );
  assert.equal(calls.length, 2);
  assert.equal(result.toutes, false);
  assert.equal(result.chambres[0]?.ok, true);
  assert.equal(result.chambres[1]?.ok, false);
  const content = parseExpediaContent({ "7": { property_id: "7", name: "Hôtel Essai", address: { city: "Paris" } } })[0];
  const rate = normalizeExpediaProperty({
    rooms: [{ adults: 2, children: [] }],
    content,
    profileId: "616821",
    property: {
      property_id: "7",
      rooms: [
        {
          id: "room",
          room_name: "Chambre",
          rates: [
            {
              id: "rate",
              status: "available",
              merchant_of_record: "property",
              occupancy_pricing: { "2": { totals: { inclusive: { request_currency: { value: "100.00", currency: "EUR" } } } } },
            },
          ],
        },
      ],
    },
  });
  assert.equal(rate?.expedia, null);
  const signed = attachAgencyBedHolds(rate!, "secret-test", { checkIn: "2026-12-10", checkOut: "2026-12-12" });
  assert.equal(signed.expedia, null);
  assert.equal(
    signExpediaHold(
      {
        kind: "book",
        priceCheck: "https://test.ean.com/v3/properties/1?token=a",
        profileId: "616821",
        hotel: "Hôtel",
        room: "Chambre",
        total: "100.00",
        currency: "EUR",
        checkIn: "2026-12-10",
        checkOut: "2026-12-12",
        cancellation: "Non remboursable.",
      },
      "secret-test"
    ) == null,
    false
  );
});

test("l’écran agence porte les exigences, le parcours client non", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const panel = readFileSync(join(root, "components/admin/ExpediaRatePanel.tsx"), "utf8");
  const legal = readFileSync(join(root, "lib/crm/expedia/legal.ts"), "utf8");
  assert.match(search, /Inclure les tarifs package/);
  assert.match(search, /Adultes par chambre/);
  assert.match(search, /Nombre de chambres/);
  assert.match(search, /package/);
  assert.match(panel, /Taxes et frais/);
  assert.match(panel, /À payer maintenant/);
  assert.match(panel, /À payer à l’hôtel/);
  assert.match(panel, /EXPEDIA_AGENT_ACCEPT_FR/);
  assert.match(panel, /EXPEDIA_PACKAGE_ACCEPT_FR/);
  assert.match(panel, /EXPEDIA_BED_NOTE_FR/);
  assert.match(panel, /EXPEDIA_HOTEL_COLLECT_FR/);
  assert.match(panel, /Annuler toutes les chambres/);
  assert.match(panel, /Confirmation de réservation/);
  assert.match(legal, /J’accepte les conditions agent Expedia/);
  assert.match(legal, /Je confirme que ce tarif package est vendu avec un transport/);
  assert.match(legal, /La préférence de lit est une demande/);
  assert.match(legal, /La réservation est garantie/);
  for (const file of ["components/account/HotelSearch.tsx", "app/mon-compte/hotels/page.tsx", "lib/crm/hotel-search.ts"]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("expedia/reserver"), false, file);
    assert.equal(src.includes("Inclure les tarifs package"), false, file);
    assert.equal(src.includes("616821"), false, file);
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { agencyBookingAllowed } from "./expedia/agency";
import { attachAgencyBedHolds } from "./expedia/agency-hold";
import { cancelExpediaRooms, cancelLinkRoomId } from "./expedia/cancel-rooms";
import { expediaBookParty } from "./expedia/cert";
import { expediaConfirmationHtml } from "./expedia/confirmation";
import { notifyExpediaConfirmation } from "./expedia/confirmation-mail";
import { parseExpediaContent } from "./expedia/content-parse";
import { agencyProfilesForChoice, isAgencyExpediaProfile } from "./expedia/desk";
import { readExpediaHold, signExpediaHold } from "./expedia/hold";
import { expediaCancelLinks } from "./expedia/itinerary";
import { EXPEDIA_HOTEL_COLLECT_FR, EXPEDIA_TAX_LEGAL_FR } from "./expedia/legal";
import { exactCentsToDecimal, scaleExactDecimal, sumExactDecimals } from "./expedia/money";
import { expediaOccupancySummary, guestsForExpediaBooking } from "./expedia/occupancy";
import { parseExpediaRapidPhone } from "./expedia/phone";
import { combinePackageTotal, expediaDeskCore, transportTotalFromItems } from "./expedia/quote";
import { normalizeExpediaProperty } from "./expedia/normalize";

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
      const room = href.includes("/rooms/a");
      return {
        ok: room,
        status: room ? 204 : 500,
        body: {
          itinerary_id: room ? "998877" : "998878",
          number: "4111111111111111",
          security_code: "123",
          links: { cancel: { href } },
        },
      };
    }
  );
  assert.equal(calls.length, 2);
  assert.equal(result.toutes, false);
  assert.equal(result.chambres[0]?.ok, true);
  assert.equal(result.chambres[1]?.ok, false);
  assert.equal(result.journal.length, 2);
  assert.equal(result.journal[0]?.roomId, "a");
  assert.equal(result.journal[1]?.roomId, "b");
  assert.equal(result.journal[0]?.statut, 204);
  assert.equal(result.journal[1]?.statut, 500);
  assert.match(result.journal[0]?.horodatage || "", /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(result.journal[0]?.annulationId, "998877");
  const journal = JSON.stringify(result.journal);
  assert.equal(journal.includes("4111111111111111"), false);
  assert.equal(journal.includes("secret"), false);
  assert.equal(journal.includes("security_code"), true);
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
  assert.match(panel, /Téléphone du voyageur/);
  assert.match(panel, /Occupation/);
  assert.match(panel, /emailSent/);
  assert.match(panel, /Journal d’annulation/);
  const route = readFileSync(join(root, "app/api/admin/hotels/expedia/reserver/route.ts"), "utf8");
  assert.match(route, /notifyExpediaConfirmation/);
  assert.match(route, /emailHtml/);
  assert.match(route, /emailSent/);
  assert.match(route, /emailError/);
  assert.ok(route.indexOf("await notifyExpediaConfirmation") > route.indexOf("await bookFromPriceCheck"));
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

test("deux chambres partent avec deux voyageurs, le téléphone et les âges des enfants", () => {
  const phone = parseExpediaRapidPhone("06 12 34 56 78");
  assert.deepEqual(phone, { country_code: "33", area_code: "6", number: "12345678" });
  const occupancy = [
    { adults: 2, children: [8] },
    { adults: 1, children: [5, 12] },
  ];
  const guests = guestsForExpediaBooking(occupancy, [
    { prenom: "Ada", nom: "Martin" },
    { prenom: "Léa", nom: "Martin" },
  ]);
  assert.equal(guests.ok, true);
  if (!guests.ok) return;
  assert.equal(guestsForExpediaBooking(occupancy, [{ prenom: "Ada", nom: "Martin" }]).ok, false);
  const party = expediaBookParty({ email: "resa@travelba.fr", rooms: guests.rooms, phone: phone! });
  assert.equal(party?.rooms.length, 2);
  assert.deepEqual(party?.phone, phone);
  assert.equal(party?.rooms[0]?.given_name, "Ada");
  assert.equal(party?.rooms[1]?.given_name, "Léa");
  assert.equal(party?.rooms[0]?.smoking, false);
  assert.equal(party && "payments" in party, false);
  const summary = expediaOccupancySummary(occupancy);
  assert.match(summary, /2 chambres/);
  assert.match(summary, /8 ans/);
  assert.match(summary, /5 ans/);
  assert.match(summary, /12 ans/);
  const content = parseExpediaContent({ "7": { property_id: "7", name: "Hôtel Essai", address: { city: "Paris" } } })[0];
  const rate = normalizeExpediaProperty({
    rooms: [{ adults: 2, children: [] }],
    content,
    profileId: "616819",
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
              bed_groups: {
                a: {
                  id: "a",
                  description: "1 lit queen",
                  links: { price_check: { href: "/v3/properties/7/rooms/1/rates/a?token=a" } },
                },
              },
              occupancy_pricing: { "2": { totals: { inclusive: { request_currency: { value: "100.00", currency: "EUR" } } } } },
            },
          ],
        },
      ],
    },
  });
  const signed = attachAgencyBedHolds(rate!, "secret-test", {
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: occupancy.map((room) => ({ adults: room.adults, children: room.children.map((age) => ({ age })) })),
  });
  const holdToken = signed.expedia?.beds[0]?.hold || "";
  const hold = readExpediaHold(holdToken, "secret-test");
  assert.deepEqual(hold?.occupancy, occupancy);
  assert.match(expediaOccupancySummary(signed.expedia?.occupancy || []), /8 ans/);
  const html = expediaConfirmationHtml({
    itineraryId: "998877",
    hotel: "Hôtel Essai",
    room: "Chambre",
    bed: null,
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    desk: signed.expedia!,
    transport: null,
    rooms: [],
    occupancy,
  });
  assert.match(html, /8 ans/);
  assert.match(html, /5 ans/);
  assert.match(html, /12 ans/);
  assert.match(html, /Occupation/);
});

test("la confirmation part vraiment, et un échec d’envoi laisse la réservation", async () => {
  const calls: string[] = [];
  const sent = await notifyExpediaConfirmation({
    email: "resa@travelba.fr",
    subject: "Confirmation 998877",
    html: "<p>Séjour</p>",
    env: { VERCEL_ENV: "production", RESEND_API_KEY: "re_test", CONTACT_FROM_EMAIL: "reservations@travelba.fr" },
    send: async (message) => {
      calls.push(message.to);
      assert.equal(message.subject, "Confirmation 998877");
      return { ok: true, id: "mail_cert" };
    },
  });
  assert.equal(sent.emailSent, true);
  assert.equal(sent.emailError, null);
  assert.deepEqual(calls, ["resa@travelba.fr"]);
  const failed = await notifyExpediaConfirmation({
    email: "resa@travelba.fr",
    subject: "Confirmation",
    html: "<p>Séjour</p>",
    env: { VERCEL_ENV: "production", RESEND_API_KEY: "re_test" },
    send: async () => ({ ok: false, message: "smtp" }),
  });
  assert.equal(failed.emailSent, false);
  assert.match(failed.emailError || "", /n’a pas été envoyé/);
});

test("une réservation à deux chambres donne un jeton d’annulation par chambre", () => {
  const payload = {
    links: { cancel: { method: "DELETE", href: "https://test.ean.com/v3/itineraries/9?token=whole" } },
    rooms: [
      { links: { cancel: { method: "DELETE", href: "https://test.ean.com/v3/itineraries/9/rooms/chambre-a?token=secret-a" } } },
      { links: { cancel: { method: "DELETE", href: "https://test.ean.com/v3/itineraries/9/rooms/chambre-b?token=secret-b" } } },
    ],
  };
  const links = expediaCancelLinks(payload);
  assert.equal(links.length, 2);
  assert.equal(links.every((link) => link.href.includes("/rooms/")), true);
  assert.equal(links.some((link) => link.href.includes("token=whole")), false);
  const tokens = links.flatMap((link) => {
    const chambre = cancelLinkRoomId(link.href) || "";
    const token = signExpediaHold(
      {
        kind: "cancel",
        cancelHref: link.href,
        profileId: "616819",
        hotel: "Hôtel Essai",
        room: chambre,
        total: "100.00",
        currency: "EUR",
        checkIn: "2026-12-10",
        checkOut: "2026-12-12",
        cancellation: "Non remboursable.",
        itineraryId: "9",
      },
      "secret-test"
    );
    return token ? [{ chambre, token }] : [];
  });
  assert.deepEqual(
    tokens.map((row) => row.chambre),
    ["chambre-a", "chambre-b"]
  );
  assert.equal(readExpediaHold(tokens[0]?.token || "", "secret-test")?.kind, "cancel");
  assert.equal(readExpediaHold(tokens[1]?.token || "", "secret-test")?.room, "chambre-b");
  assert.notEqual(tokens[0]?.token, tokens[1]?.token);
});

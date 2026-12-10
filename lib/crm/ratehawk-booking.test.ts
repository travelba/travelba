import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { etgValidationDetail, newPartnerOrderId } from "./ratehawk/client";
import { RATEHAWK_BOOKING_CLOSED, RatehawkConfigError, loadRatehawkConfig, ratehawkBookingEnabled, ratehawkSearchEnabled } from "./ratehawk/config";
import { prebookRate, startBooking } from "./ratehawk/book";
import { collectImageUrls, formatApiDeadline, mealLabel, metapolicyLines, partitionTaxes, penaltyLines, preferHotelImages, publicHotelName, PURCHASE_PRICE_LABEL, rgExtEqual, staffRatePriceLine, taxLabel } from "./ratehawk/display";
import { assembleFinishGuests, bookingUser, bookingUserIp, guestsPayload, validateBookingGuests, validateStay, validateUserPhone, validPersonName } from "./ratehawk/limits";
import {
  applyCutoff,
  decideBookingFinish,
  decideBookingForm,
  decideBookingStatus,
  etgFailureReason,
  decideCancel,
  decideWebhook,
  mergeWebhook,
  nextStatusWaitMs,
  pollPlan,
  reduceStatus,
  type EtgHttp,
} from "./ratehawk/machine";
import { formPriceNeedsAcceptance, marginPercent, RATEHAWK_MARGIN_PERCENT, sellFromNet } from "./ratehawk/pricing";
import { readQuote, signQuote } from "./ratehawk/quote";
import { redact } from "./ratehawk/redact";
import { currentBookingUserIp, requestIp, runWithBookingUserIp } from "./ratehawk/http";
import { searchBody } from "./ratehawk/search";

const today = new Date("2026-10-21T12:00:00Z");

function stay(overrides: Partial<Parameters<typeof validateStay>[0]> = {}) {
  return {
    checkin: "2026-11-20",
    checkout: "2026-11-22",
    residency: "fr",
    guests: [{ adults: 2, children: [] as number[] }],
    ...overrides,
  };
}

test("limites de recherche : chambres, âges, nuits, horizon, résidence, hids", () => {
  assert.equal(validateStay(stay(), today), null);
  assert.match(validateStay(stay({ residency: "" }), today) || "", /nationalité/);
  assert.match(validateStay(stay({ guests: Array.from({ length: 10 }, () => ({ adults: 1, children: [] })) }), today) || "", /Neuf/);
  assert.match(validateStay(stay({ guests: [{ adults: 7, children: [] }] }), today) || "", /6 adultes/);
  assert.match(validateStay(stay({ guests: [{ adults: 2, children: [1, 2, 3, 4, 5] }] }), today) || "", /Quatre enfants/);
  assert.match(validateStay(stay({ guests: [{ adults: 2, children: [18] }] }), today) || "", /17 ans/);
  assert.match(validateStay(stay({ checkin: "2026-11-01", checkout: "2026-12-05" }), today) || "", /30 nuits/);
  assert.match(validateStay(stay({ checkin: "2028-11-01", checkout: "2028-11-03" }), today) || "", /730/);
  assert.match(validateStay(stay({ hids: Array.from({ length: 301 }, (_, index) => index + 1) }), today) || "", /300/);
  assert.equal(validateStay(stay({ hids: [10004834, 8819557] }), today), null);
  assert.equal(validateStay(stay({ guests: [{ adults: 2, children: [0, 17] }] }), today), null);
});

test("user_ip est une adresse, et invalid_params nomme le champ ETG", () => {
  assert.equal(bookingUserIp("mcp"), null);
  assert.equal(bookingUserIp("127.0.0.1"), "127.0.0.1");
  assert.equal(bookingUserIp("256.1.1.1"), null);
  assert.equal(bookingUserIp("01.2.3.4"), null);
  assert.equal(bookingUserIp("::1"), "::1");
  assert.equal(bookingUserIp(" 2001:db8::1 "), "2001:db8::1");
  assert.equal(bookingUserIp("::ffff:203.0.113.8"), "::ffff:203.0.113.8");
  const forwarded = new Request("https://travelba.fr/api/mcp", { headers: { "x-forwarded-for": "203.0.113.8, 10.0.0.1" } });
  assert.equal(requestIp(forwarded), "203.0.113.8");
  assert.equal(requestIp(new Request("https://travelba.fr/api/mcp", { headers: { "x-forwarded-for": "mcp" } })), "127.0.0.1");
  assert.equal(currentBookingUserIp(), "127.0.0.1");
  runWithBookingUserIp("198.51.100.4", () => assert.equal(currentBookingUserIp(), "198.51.100.4"));
  runWithBookingUserIp("mcp", () => assert.equal(currentBookingUserIp(), "127.0.0.1"));
  const parsed = {
    error: "invalid_params",
    debug: { api_key_id: "secret", key_id: "secret", validation_error: "user_ip: value is not a valid IPv4 or IPv6 address" },
  };
  assert.equal(etgValidationDetail(parsed), "user_ip: value is not a valid IPv4 or IPv6 address");
  assert.equal(etgValidationDetail({ debug: { validation_error: { user_ip: "bad", language: "bad" } } }), "user_ip, language");
  assert.equal(etgValidationDetail({ debug: { api_key_id: "secret" } }), null);
  const detail = "user_ip: value is not a valid IPv4 or IPv6 address";
  const reason = etgFailureReason({ httpStatus: 400, status: "error", error: "invalid_params", detail });
  assert.equal(reason, `invalid_params (${detail})`);
  const form = decideBookingForm({ httpStatus: 400, status: "error", error: "invalid_params", detail }, 1);
  assert.equal(form.action, "fail");
  if (form.action === "fail") assert.equal(form.reason, reason);
  const finish = decideBookingFinish({ httpStatus: 400, status: "error", error: "invalid_params", detail });
  if (finish.action === "fail") assert.equal(finish.reason, reason);
  const status = decideBookingStatus({ httpStatus: 400, status: "error", error: "invalid_params", detail });
  if (status.action === "fail") assert.equal(status.reason, reason);
  const booking = readFileSync(new URL("./ratehawk/book.ts", import.meta.url), "utf8");
  assert.match(booking, /bookingUserIp\(input\.userIp\)/);
  assert.match(booking, /user_ip: userIp/);
});

test("le téléphone de réservation part dans user.phone, 5 caractères au moins", () => {
  assert.match(validateUserPhone("") || "", /5 caractères/);
  assert.match(validateUserPhone("1234") || "", /5 caractères/);
  assert.equal(validateUserPhone("12345"), null);
  assert.equal(validateUserPhone("  +33 6 12 34 56 78  "), null);
  assert.match(validateUserPhone("1".repeat(36)) || "", /35/);
  assert.deepEqual(bookingUser("agence@travelba.fr", "  +33123456789 "), { email: "agence@travelba.fr", phone: "+33123456789" });
  assert.deepEqual(
    guestsPayload([{ guests: [{ first_name: "Ada", last_name: "Martin" }, { first_name: "Lina", last_name: "Martin", is_child: true, age: 0 }] }]),
    [{ guests: [{ first_name: "Ada", last_name: "Martin" }, { first_name: "Lina", last_name: "Martin", is_child: true, age: 0 }] }]
  );
});

test("les photos d’hôtel viennent de images ou de images_ext", () => {
  const template = "https://cdn.worldota.net/t/{size}/content/abc.jpeg";
  const sized = "https://cdn.worldota.net/t/640x400/content/abc.jpeg";
  assert.deepEqual(collectImageUrls([template, { url: template }]), [sized]);
  assert.deepEqual(preferHotelImages([], [{ url: template }]), [sized]);
  assert.deepEqual(preferHotelImages([template], [{ url: "https://cdn.worldota.net/t/{size}/other.jpeg" }]), [sized]);
  const body = searchBody(
    { checkin: "2026-11-20", checkout: "2026-11-22", residency: "mc", guests: [{ adults: 2, children: [0, 17] }], currency: "EUR", timeout: 30 },
    { hid: 10004834 },
    "en"
  );
  assert.deepEqual(body.guests, [{ adults: 2, children: [0, 17] }]);
});

test("au moins un adulte réel par chambre, enfants nommés seulement s’ils sont vrais", () => {
  const searched = [{ adults: 2, children: [3] }, { adults: 2, children: [1, 5, 17] }];
  assert.equal(
    validateBookingGuests(
      [
        { guests: [{ first_name: "Martin", last_name: "Martin" }] },
        { guests: [{ first_name: "Olga", last_name: "Martin" }] },
      ],
      searched
    ),
    null
  );
  assert.match(validateBookingGuests([{ guests: [] }], [{ adults: 2, children: [] }]) || "", /adulte/);
  assert.equal(validPersonName("Test"), false);
  assert.equal(validPersonName("Child"), false);
  assert.match(
    validateBookingGuests([{ guests: [{ first_name: "Test", last_name: "User" }] }], [{ adults: 2, children: [] }]) || "",
    /vrai prénom/
  );
  assert.match(
    validateBookingGuests(
      [{ guests: [{ first_name: "Ada", last_name: "Martin" }, { first_name: "Lina", last_name: "Martin", is_child: true, age: 4 }] }],
      [{ adults: 2, children: [3] }]
    ) || "",
    /âge/
  );
});

test("le repas n’est jamais amélioré et les taxes exclues restent à part", () => {
  assert.equal(mealLabel("nomeal").label, "Sans repas");
  assert.equal(mealLabel("mystery-feast").label, "mystery-feast");
  assert.notEqual(mealLabel("nomeal").label, mealLabel("breakfast").label);
  const taxes = partitionTaxes([
    { name: "city_tax", included_by_supplier: false, amount: "10", currency_code: "EUR" },
    { name: "vat", included_by_supplier: true, amount: "2", currency_code: "EUR" },
  ]);
  assert.equal(taxes.excluded.length, 1);
  assert.equal(taxes.included.length, 1);
  assert.equal(RATEHAWK_MARGIN_PERCENT, 0);
  assert.equal(sellFromNet(100), 100);
  assert.equal(sellFromNet(100, 0), 100);
  assert.equal(sellFromNet(100, 12), 112);
  assert.equal(marginPercent(5), 5);
  assert.equal(marginPercent(undefined), 0);
  assert.equal(
    staffRatePriceLine({
      show_amount: "100.00",
      show_currency_code: "EUR",
      amount: "110.00",
      currency_code: "USD",
      sell_amount: "100.00",
    }),
    `${PURCHASE_PRICE_LABEL} 100.00 EUR · Débit 110.00 USD`
  );
  assert.equal(
    staffRatePriceLine({
      show_amount: "100.00",
      show_currency_code: "EUR",
      amount: "100.00",
      currency_code: "EUR",
      sell_amount: "112.00",
    }),
    `${PURCHASE_PRICE_LABEL} 100.00 EUR · Prix agence 112.00 EUR`
  );
  assert.equal(formPriceNeedsAcceptance(100, 110, false), true);
  assert.equal(formPriceNeedsAcceptance(100, 110, true), false);
});

test("les pénalités restent à l’heure renvoyée, en UTC, et les conditions se lisent", () => {
  const lines = penaltyLines(
    [{ start_at: null, end_at: "2025-10-21T08:59:00", amount_show: "0.00", amount_charge: "0.00" }],
    "2025-10-21T08:59:00",
    "EUR",
    "USD"
  );
  assert.match(lines[0].text, /2025-10-21 08:59:00 UTC/);
  assert.doesNotMatch(lines[0].text, /Paris|10:59/);
  assert.equal(formatApiDeadline("2025-10-21T08:59:00"), "2025-10-21 08:59:00 UTC");
  assert.equal(formatApiDeadline("2025-10-21T08:59:00Z"), "2025-10-21 08:59:00 UTC");
  assert.equal(formatApiDeadline("2025-10-21T08:59:00+00:00"), "2025-10-21 08:59:00 +00:00");
  assert.equal(rgExtEqual({ class: 3, quality: 2, bedding: 3 }, { class: 3, quality: 2, bedding: 3 }), true);
  assert.equal(rgExtEqual({ class: 3, quality: 2 }, { class: 3, quality: 1 }), false);
  assert.deepEqual(
    metapolicyLines(
      {
        parking: [{ inclusion: "not_included", price: "10", currency: "USD", price_unit: "per_car_per_night" }],
        internet: [],
        visa: { visa_support: "unspecified" },
      },
      "<ul><li><b>Passeport</b> requis</li></ul>"
    ),
    ["Parking : non inclus, 10 USD par voiture et par nuit.", "Passeport requis"]
  );
  assert.equal(taxLabel("city_tax"), "Taxe de séjour");
  assert.equal(taxLabel("resort_fee"), "Frais de resort");
  assert.equal(publicHotelName(null, "conrad_los_angeles", 10004834), "Hôtel");
  assert.equal(publicHotelName("Conrad Los Angeles", "conrad_los_angeles", 10004834), "Conrad Los Angeles");
});

test("un enfant sans nom ne part pas, un nom incomplet est refusé tout de suite", () => {
  const searched = [{ adults: 2, children: [3, 5] }];
  const names: Record<string, string> = { "0-0-first": "Ada", "0-0-last": "Martin" };
  const read = (room: number, person: number, field: "first" | "last") => names[`${room}-${person}-${field}`] || "";
  const omitted = assembleFinishGuests(searched, read);
  assert.equal(omitted.ok, true);
  if (omitted.ok) assert.deepEqual(omitted.rooms, [{ guests: [{ first_name: "Ada", last_name: "Martin" }] }]);
  names["0-1-first"] = "Lina";
  const partial = assembleFinishGuests(searched, read);
  assert.equal(partial.ok, false);
  names["0-1-last"] = "Martin";
  const named = assembleFinishGuests(searched, read);
  assert.equal(named.ok, true);
  if (named.ok) assert.equal(named.rooms[0].guests.length, 2);
  names["0-0-first"] = "Test";
  const fake = assembleFinishGuests(searched, read);
  assert.equal(fake.ok, false);
});

test("le formulaire régénère l’identifiant puis abandonne au dixième essai", () => {
  const ok: EtgHttp = { httpStatus: 200, status: "ok", error: null };
  assert.equal(decideBookingForm(ok, 1).action, "proceed");
  assert.equal(decideBookingForm(ok, 1).frontend, "in_progress");
  for (const error of ["timeout", "unknown", "double_booking_form", "duplicate_reservation"]) {
    const decision = decideBookingForm({ httpStatus: 200, status: "error", error }, 1);
    assert.equal(decision.action, "retry_new_partner_order_id", error);
    assert.equal(decision.frontend, "in_progress");
  }
  assert.equal(decideBookingForm({ httpStatus: 500, status: null, error: null }, 10).action, "restart_search");
  assert.equal(decideBookingForm({ httpStatus: 0, status: null, error: "timeout" }, 10).frontend, "failed");
  for (const error of ["contract_mismatch", "hotel_not_found", "insufficient_b2b_balance", "reservation_is_not_allowed", "rate_not_found", "sandbox_restriction"]) {
    const decision = decideBookingForm({ httpStatus: 400, status: "error", error }, 1);
    assert.equal(decision.action, "fail", error);
    assert.equal(decision.frontend, "failed");
  }
});

test("finish ok, timeout, unknown et 5xx restent en cours ; les autres erreurs échouent", () => {
  assert.equal(decideBookingFinish({ httpStatus: 200, status: "ok", error: null }).action, "poll");
  assert.equal(decideBookingFinish({ httpStatus: 200, status: "ok", error: null }).frontend, "in_progress");
  assert.equal(decideBookingFinish({ httpStatus: 504, status: null, error: null }).action, "poll");
  assert.equal(decideBookingFinish({ httpStatus: 200, status: "error", error: "timeout" }).frontend, "in_progress");
  assert.equal(decideBookingFinish({ httpStatus: 200, status: "error", error: "unknown" }).action, "poll");
  for (const error of ["booking_form_expired", "rate_not_found", "return_path_required"]) {
    const decision = decideBookingFinish({ httpStatus: 400, status: "error", error });
    assert.equal(decision.action, "fail", error);
    assert.equal(decision.frontend, "failed");
  }
});

test("seul le status ok confirme ; unknown continue ; soldout et book_limit échouent", () => {
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "ok", error: null }).frontend, "success");
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "processing", error: null }).frontend, "in_progress");
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "error", error: "timeout" }).action, "pending");
  assert.equal(decideBookingStatus({ httpStatus: 200, status: "error", error: "unknown" }).action, "pending");
  assert.equal(decideBookingStatus({ httpStatus: 502, status: null, error: null }).action, "pending");
  for (const error of ["block", "charge", "3ds", "soldout", "provider", "book_limit", "not_allowed", "booking_finish_did_not_succeed"]) {
    const decision = decideBookingStatus({ httpStatus: 200, status: "error", error });
    assert.equal(decision.frontend, "failed", error);
    assert.equal("reason" in decision ? decision.reason : "", error);
  }
  const pending = decideBookingStatus({ httpStatus: 200, status: "error", error: "unknown" });
  const cutoff = applyCutoff(pending, 1_000, 1_000);
  assert.equal(cutoff.action, "fail");
  if (cutoff.action === "fail") assert.equal(cutoff.reason, "booking_cutoff");
});

test("les scénarios unknown du bac à sable suivent la machine jusqu’au bout", () => {
  const start = 0;
  const deadline = 30_000;
  const unknown: EtgHttp = { httpStatus: 200, status: "error", error: "unknown" };
  assert.equal(reduceStatus([unknown, { httpStatus: 200, status: "ok", error: null }], start, deadline).frontend, "success");
  assert.equal(reduceStatus([unknown, { httpStatus: 200, status: "error", error: "soldout" }], start, deadline).reason, "soldout");
  assert.equal(reduceStatus([unknown, { httpStatus: 200, status: "error", error: "book_limit" }], start, deadline).reason, "book_limit");
  assert.equal(reduceStatus([unknown], start, 1_000).reason, "booking_cutoff");
});

test("le dernier appel de statut part dans la dernière seconde", () => {
  assert.equal(nextStatusWaitMs(0, 12_000), 5_000);
  assert.equal(nextStatusWaitMs(7_000, 12_000), 4_000);
  assert.equal(pollPlan(0, null, 20_000), "call");
  assert.equal(pollPlan(1_000, 0, 20_000), "wait");
  assert.equal(pollPlan(19_100, 0, 20_000), "call");
  assert.equal(pollPlan(20_000, 19_100, 20_000), "fail_cutoff");
});

test("l’annulation retente une fois sur timeout, le webhook ne confirme pas", () => {
  assert.equal(decideCancel({ httpStatus: 200, status: "ok", error: null }, 1), "ok");
  assert.equal(decideCancel({ httpStatus: 0, status: null, error: "timeout" }, 1), "retry");
  assert.equal(decideCancel({ httpStatus: 200, status: "error", error: "timeout" }, 2), "fail");
  assert.equal(decideCancel({ httpStatus: 200, status: "error", error: "order_not_found" }, 1), "fail");
  const merged = mergeWebhook("in_progress", decideWebhook("confirmed"));
  assert.equal(merged.status, "in_progress");
  assert.equal(merged.webhook_status, "confirmed");
  assert.equal(mergeWebhook("in_progress", decideWebhook("failed")).status, "in_progress");
});

test("l’identifiant de scénario survit à une régénération, les environnements ne se mélangent pas", () => {
  const next = newPartnerOrderId(null, "11111111-1111-1111-1111-111111111111_unknown_soldout");
  assert.match(next, /unknown_soldout$/);
  assert.notEqual(next, "11111111-1111-1111-1111-111111111111_unknown_soldout");
  const sandbox = loadRatehawkConfig({ RATEHAWK_ENV: "sandbox", RATEHAWK_KEY_ID: "key", RATEHAWK_API_KEY: "secret" });
  assert.equal(sandbox.baseUrl, "https://api-sandbox.ratehawk.com");
  assert.equal(sandbox.language, "en");
  const worldota = loadRatehawkConfig({
    RATEHAWK_ENV: "sandbox",
    RATEHAWK_BASE_URL: "https://api-sandbox.worldota.net",
    RATEHAWK_KEY_ID: "key",
    RATEHAWK_API_KEY: "secret",
  });
  assert.equal(worldota.baseUrl, "https://api-sandbox.worldota.net");
  assert.equal(worldota.environment, "sandbox");
  assert.throws(
    () => loadRatehawkConfig({ RATEHAWK_ENV: "sandbox", RATEHAWK_BASE_URL: "https://api.ratehawk.com" }),
    RatehawkConfigError
  );
  assert.throws(
    () => loadRatehawkConfig({ RATEHAWK_ENV: "production", RATEHAWK_BASE_URL: "https://api-sandbox.worldota.net" }),
    RatehawkConfigError
  );
  assert.throws(
    () => loadRatehawkConfig({ RATEHAWK_ENV: "production", VERCEL_ENV: "preview", RATEHAWK_BASE_URL: "https://api.ratehawk.com" }),
    RatehawkConfigError
  );
  const priced = loadRatehawkConfig({ RATEHAWK_MARGIN_PERCENT: "12", RATEHAWK_PRICE_INCREASE_PERCENT: "10" });
  assert.equal(priced.marginPercent, 0);
  assert.equal(ratehawkSearchEnabled({ RATEHAWK_KEY_ID: "key", RATEHAWK_API_KEY: "secret" }), false);
  assert.equal(
    ratehawkSearchEnabled({ RATEHAWK_SEARCH_ENABLED: "1", RATEHAWK_KEY_ID: "key", RATEHAWK_API_KEY: "secret" }),
    true
  );
  assert.equal(priced.priceIncreasePercent, 10);
  const desk = readFileSync(new URL("../../components/admin/RatehawkDesk.tsx", import.meta.url), "utf8");
  assert.match(desk, /staffRatePriceLine/);
  assert.match(desk, /cheapestPurchase/);
  assert.match(desk, /Les tarifs indiquent le prix d’achat/);
  const fixed = loadRatehawkConfig({
    RATEHAWK_ENV: "sandbox",
    RATEHAWK_KEY_ID: "key",
    RATEHAWK_API_KEY: "secret",
    RATEHAWK_PAYMENT_TYPE: "hotel",
    RATEHAWK_SEARCH_TIMEOUT_SECONDS: "5",
    RATEHAWK_BOOKING_CUTOFF_SECONDS: "60",
  });
  assert.equal(fixed.paymentType, "deposit");
  assert.equal(fixed.searchTimeoutSeconds, 30);
  assert.equal(fixed.bookingCutoffSeconds, 180);
});

test("les secrets sortent du journal, hotelpage et prebook ne sont pas un cache", () => {
  const redacted = redact({ authorization: "Basic abc", api_key: "secret-key", note: "secret-key dans le texte" }, ["secret-key"]) as {
    authorization: string;
    note: string;
  };
  assert.equal(redacted.authorization, "[redacted]");
  assert.equal(redacted.note, "[redacted] dans le texte");
  const client = readFileSync(new URL("./ratehawk/client.ts", import.meta.url), "utf8");
  const search = readFileSync(new URL("./ratehawk/search.ts", import.meta.url), "utf8");
  assert.match(client, /no-store/);
  assert.doesNotMatch(search, /content\/v1|region\/dump|hotel\/static/);
  assert.doesNotMatch(search, /match_hash/);
  const body = searchBody(
    { checkin: "2026-11-20", checkout: "2026-11-22", residency: "uz", guests: [{ adults: 2, children: [3] }], currency: "EUR", timeout: 30 },
    { hids: [10004834] },
    "en"
  );
  assert.equal(body.residency, "uz");
  assert.deepEqual(body.guests, [{ adults: 2, children: [3] }]);
  const token = signQuote(
    {
      book_hash: "p-64bf9aa1-e848-48f5-a23c-f7732b90b3c8",
      hid: 10004834,
      amount: "100.00",
      currency_code: "EUR",
      show_amount: "100.00",
      show_currency_code: "EUR",
      payment_type: "deposit",
      price_increased: false,
    },
    { apiKey: "secret", environment: "sandbox" }
  );
  assert.equal(readQuote(token, { apiKey: "secret", environment: "production" }), null);
  assert.equal(readQuote(token, { apiKey: "secret", environment: "sandbox" })?.hid, 10004834);
  assert.equal(readQuote(token, { apiKey: "secret", environment: "sandbox" })?.kind, "prereservation");
  const searchToken = signQuote(
    {
      book_hash: "h-64bf9aa1-e848-48f5-a23c-f7732b90b3c8",
      hid: 10004834,
      amount: "100.00",
      currency_code: "EUR",
      show_amount: "100.00",
      show_currency_code: "EUR",
      payment_type: "deposit",
      price_increased: false,
    },
    { apiKey: "secret", environment: "sandbox" }
  );
  assert.equal(readQuote(searchToken, { apiKey: "secret", environment: "sandbox" })?.kind, "recherche");
  const expired = signQuote(
    {
      book_hash: "p-64bf9aa1-e848-48f5-a23c-f7732b90b3c8",
      hid: 1,
      amount: "10.00",
      currency_code: "EUR",
      show_amount: "10.00",
      show_currency_code: "EUR",
      payment_type: "deposit",
      price_increased: false,
      exp: Date.now() - 1000,
    },
    { apiKey: "secret", environment: "sandbox" }
  );
  assert.equal(readQuote(expired, { apiKey: "secret", environment: "sandbox" }), null);
  const dollars = signQuote(
    {
      book_hash: "h-64bf9aa1-e848-48f5-a23c-f7732b90b3c8",
      hid: 1,
      amount: "10.00",
      currency_code: "USD",
      show_amount: "10.00",
      show_currency_code: "USD",
      payment_type: "deposit",
      price_increased: false,
    },
    { apiKey: "secret", environment: "sandbox" }
  );
  assert.equal(readQuote(dollars, { apiKey: "secret", environment: "sandbox" }), null);
});

test("la réservation RateHawk est coupée tant que le drapeau n’est pas ouvert", async () => {
  const previous = process.env.RATEHAWK_BOOKING_ENABLED;
  delete process.env.RATEHAWK_BOOKING_ENABLED;
  try {
    assert.equal(ratehawkBookingEnabled(), false);
    const prebook = await prebookRate("h-test", 1, 100);
    assert.equal(prebook.ok, false);
    if (!prebook.ok) assert.equal(prebook.error, RATEHAWK_BOOKING_CLOSED);
    const booked = await startBooking({
      quoteToken: "devis",
      hid: 1,
      hotelName: "Hôtel",
      checkin: "2026-12-24",
      checkout: "2026-12-26",
      residency: "fr",
      searched: [{ adults: 2, children: [] }],
      rooms: [{ guests: [] }],
      priceAccepted: false,
      acceptFormPrice: false,
      scenario: null,
      dossier: null,
      userIp: "127.0.0.1",
      phone: "33600000000",
    });
    assert.equal(booked.ok, false);
    if (!booked.ok) assert.equal(booked.error, RATEHAWK_BOOKING_CLOSED);
    process.env.RATEHAWK_BOOKING_ENABLED = "1";
    assert.equal(ratehawkBookingEnabled(), true);
  } finally {
    if (previous === undefined) delete process.env.RATEHAWK_BOOKING_ENABLED;
    else process.env.RATEHAWK_BOOKING_ENABLED = previous;
  }
});

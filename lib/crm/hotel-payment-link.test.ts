import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { classifyHotelMail, hotelReplyLink, hotelStayChecklist } from "./hotel-desk";
import {
  PAYMENT_LINK_MISSING,
  planPaymentReread,
  readHotelPayment,
  textOfAttachedMail,
  textOfOutlookMsg,
} from "./hotel-payment-link";
import { unfoldMail } from "./nested-mail";
import { paymentUrlFromText } from "./hotel-arrival";
import { maskJournalValue } from "./agency-journal";
import { redactPaymentUrl, redactPaymentUrlsInText } from "./payment-url";

const FIXTURE = readFileSync(join(process.cwd(), "lib/crm/fixtures/accor-payment-link.eml"), "utf8");
const TOKEN = "example-token-not-real";
const PAY = `https://link.all.com/SL/${TOKEN}`;
const HOTEL = "Please find the secure link attached.";

test("un .eml Accor joint donne le lien, le montant et la date limite", () => {
  assert.equal(unfoldMail(FIXTURE).texts.join("\n").includes(TOKEN), false);
  const nested = textOfAttachedMail(FIXTURE, "message/rfc822", "reponse.eml");
  assert.match(nested, /link\.all\.com/);
  const facts = readHotelPayment(nested);
  assert.equal(facts.url, PAY);
  assert.equal(facts.amountCents, 125000);
  assert.equal(facts.currency, "EUR");
  assert.equal(facts.holder, "A. EXAMPLE");
  assert.equal(facts.requestNumber, "80001234");
  assert.equal(facts.deadline, "2026-12-20");
  assert.equal(hotelReplyLink(HOTEL), null);
  const classified = classifyHotelMail({
    from: "Reservations <reservation.sotogrande@so-hotels.test>",
    subject: "Re: Lien de paiement — SO Example — B6V6BAF0500",
    body: HOTEL,
    keys: ["Lien de paiement — SO Example — B6V6BAF0500"],
    nestedText: nested,
  });
  assert.equal(classified.link, PAY);
  assert.equal(classified.body.includes(TOKEN), false);
  assert.equal(paymentUrlFromText(`https://www.hotel.test\n${PAY}`), PAY);
});

test("la relecture est idempotente et ne journalise pas le jeton", () => {
  const source = textOfAttachedMail(FIXTURE, "message/rfc822", "reponse.eml");
  const first = planPaymentReread({ storedLink: null, storedBody: HOTEL, source, apercu: false });
  assert.equal(first.write, true);
  assert.equal(first.statut, "enregistré");
  assert.equal(first.link, PAY);
  assert.equal(first.body.includes(TOKEN), false);
  assert.match(first.body, /1[\s\u202f]?250,00 EUR/);
  assert.match(first.body, /demande N° 80001234/);
  assert.match(first.body, /avant le 20 décembre 2026/);
  assert.equal(first.lienMasque?.includes(TOKEN), false);
  assert.equal(redactPaymentUrl(PAY).includes(TOKEN), false);
  assert.equal(redactPaymentUrlsInText(`lien ${PAY} reçu`).includes(TOKEN), false);
  assert.equal(String(maskJournalValue("payment_url", PAY)).includes(TOKEN), false);
  assert.equal(String(maskJournalValue("note", `reçu ${PAY}`)).includes(TOKEN), false);
  const second = planPaymentReread({ storedLink: first.link, storedBody: first.body, source, apercu: false });
  assert.equal(second.write, false);
  assert.equal(second.statut, "déjà enregistré");
  assert.equal(second.link, first.link);
  assert.equal(second.body, first.body);
  const preview = planPaymentReread({ storedLink: null, storedBody: HOTEL, source, apercu: true });
  assert.equal(preview.write, false);
  assert.equal(preview.statut, "serait enregistré");
  assert.equal(preview.link, PAY);
  const kept = planPaymentReread({
    storedLink: "https://pay.hotel.test/deja",
    storedBody: HOTEL,
    source,
    apercu: false,
  });
  assert.equal(kept.write, false);
  assert.equal(kept.link, "https://pay.hotel.test/deja");
});

test("une réponse sans lien est signalée", () => {
  const plan = planPaymentReread({ storedLink: null, storedBody: HOTEL, source: HOTEL, apercu: true });
  assert.equal(plan.statut, "lien introuvable");
  assert.equal(plan.write, false);
  assert.equal(plan.link, null);
  const stay = hotelStayChecklist(
    "h1",
    [{ id: "req", booking_item_id: "h1", kind: "payment_link", status: "replied", reply_body: HOTEL }],
    [{ requestId: "req", direction: "in", link: null, body: HOTEL, countsAsReply: true }]
  );
  assert.equal(stay.lines[0]?.caption, PAYMENT_LINK_MISSING);
  assert.equal(stay.summary, PAYMENT_LINK_MISSING);
  assert.equal(stay.attention, true);
});

test("un .msg simple laisse lire le lien Accor", () => {
  const text = `Amount to be paid: 99.00 EUR\n${PAY}\nConfirmation of your request N° 80009999\nDear Mr A. EXAMPLE,\nPayment deadline: 01/12/2026`;
  const bytes = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.from(text, "utf16le")]);
  const read = textOfOutlookMsg(bytes);
  const facts = readHotelPayment(read);
  assert.equal(facts.url, PAY);
  assert.equal(facts.amountCents, 9900);
  assert.equal(facts.requestNumber, "80009999");
  assert.equal(facts.deadline, "2026-12-01");
});

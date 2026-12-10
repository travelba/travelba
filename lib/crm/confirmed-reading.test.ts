import assert from "node:assert/strict";
import test from "node:test";
import {
  clearConfirmedReview,
  confirmedDocument,
  detailsAfterMailReview,
  missingDocumentReason,
} from "./confirmed-reading";
import { explainReview } from "./review-doubt";

const MAIL = "À vérifier avant de montrer au client.";
const WEB = "Infos hôtel trouvées par recherche web";

test("un e-ticket avec PNR et passager n’est plus douteux, et reste caché", () => {
  const item = {
    kind: "flight",
    title: "Tel Aviv → Addis Abeba",
    confirmation_ref: "YIOY6H",
    start_at: "2026-12-16T00:45:00",
    visible_to_client: true,
    details: {
      needs_review: true,
      review_reason: MAIL,
      pnr: "HPAAQV",
      flight_number: "ET 405",
      passengers: [{ first_name: "Raphael", last_name: "Fettaya" }],
      client_hidden: true,
      review_findings: [{ code: "mail", reason: "Toute carte créée depuis un e-mail reste à vérifier.", action: "Relire." }],
    },
  };
  assert.equal(confirmedDocument(item), true);
  const cleared = clearConfirmedReview(item);
  assert.equal(cleared.cleared, true);
  assert.notEqual(cleared.item.details?.needs_review, true);
  assert.equal(cleared.item.details?.client_hidden, true);
  assert.equal(cleared.item.visible_to_client, true);
  assert.equal(explainReview(item).length, 0);
  const mailed = detailsAfterMailReview(item);
  assert.notEqual(mailed.needs_review, true);
  assert.equal(mailed.client_hidden, true);
});

test("une confirmation d’hôtel retire l’alerte de la recherche web", () => {
  const hotel = {
    kind: "hotel",
    title: "Radisson Blu Anchorage Hotel",
    confirmation_ref: "73591961720402",
    start_at: "2026-12-16",
    end_at: "2026-12-20",
    details: {
      needs_review: true,
      review_reason: WEB,
      hotel_name: "Radisson Blu Anchorage Hotel",
      city: "Lagos",
      client_hidden: false,
    },
  };
  assert.equal(clearConfirmedReview(hotel).cleared, true);
  assert.equal(explainReview(hotel).length, 0);
  assert.equal(clearConfirmedReview(hotel).item.details?.client_hidden, false);
});

test("un devis, un doublon ou un passager absent restent à vérifier", () => {
  const quote = {
    kind: "hotel",
    title: "Park Hyatt",
    confirmation_ref: "97620170",
    start_at: "2026-12-17",
    details: {
      needs_review: true,
      review_reason: "Issue d’un devis, pas d’une confirmation.",
      hotel_name: "Park Hyatt",
      source_file_name: "devis.pdf",
    },
  };
  assert.equal(clearConfirmedReview(quote).cleared, false);
  const duplicate = {
    kind: "flight",
    confirmation_ref: "ABCDE1",
    start_at: "2026-12-16",
    details: {
      needs_review: true,
      review_reason: "Possible doublon de billets.",
      passengers: [{ first_name: "Ada", last_name: "Martin" }],
    },
  };
  assert.equal(clearConfirmedReview(duplicate).cleared, false);
  const bare = {
    kind: "flight",
    title: "Paris → Rome",
    start_at: "2026-12-17T13:20:00",
    details: { flight_number: "AF 258", review_reason: MAIL, needs_review: true },
  };
  assert.equal(confirmedDocument(bare), false);
  assert.match(missingDocumentReason(bare), /PNR/);
  assert.match(missingDocumentReason(bare), /passager/);
  const mailed = detailsAfterMailReview(bare);
  assert.equal(mailed.needs_review, true);
  assert.match(String(mailed.review_reason), /passager/);
  assert.doesNotMatch(String(mailed.review_reason), /e-mail reste à vérifier|montrer au client/);
  assert.equal(mailed.client_hidden, true);
});

test("un hôtel sans numéro de confirmation le dit", () => {
  const hotel = {
    kind: "hotel",
    title: "Park Hyatt",
    start_at: "2026-12-17",
    details: { hotel_name: "Park Hyatt", city: "Rome" },
  };
  assert.match(missingDocumentReason(hotel), /numéro de confirmation/);
  assert.doesNotMatch(missingDocumentReason(hotel), /dates/);
});

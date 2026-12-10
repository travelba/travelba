import assert from "node:assert/strict";
import test from "node:test";
import {
  boardOnOrBefore,
  leRateDay,
  parseEcbHistory,
  parseFrankfurterBoard,
  quoteFromBoard,
  USD_OFFICIAL_PEGS,
} from "./eur-fx";

const BOARD = { date: "2026-03-02", rates: { USD: 1.08, GBP: 0.86, CHF: 0.94 } };

test("un montant en euros n’a pas besoin de cours", () => {
  const quote = quoteFromBoard(1200, "EUR", "2026-03-01", null);
  assert.equal(quote.eur, 1200);
  assert.equal(quote.rate, 1);
  assert.equal(quote.method, "eur");
  assert.equal(quote.warning, null);
});

test("l’AED se convertit par le cours BCE EUR/USD et la parité officielle", () => {
  const amount = 15496.25;
  const quote = quoteFromBoard(amount, "AED", "2026-03-01", BOARD);
  const perEur = 1.08 * USD_OFFICIAL_PEGS.AED.perUsd;
  assert.equal(USD_OFFICIAL_PEGS.AED.perUsd, 3.6725);
  assert.equal(quote.method, "bce_usd_peg");
  assert.equal(quote.eur, Math.round((amount / perEur) * 100) / 100);
  assert.equal(quote.rateDate, "2026-03-02");
  assert.equal(quote.peg, 3.6725);
  assert.equal(quote.usdRate, 1.08);
  assert.match(quote.source || "", /CBUAE/);
  assert.match(quote.source || "", /BCE/);
  assert.equal(quote.warning, null);
});

test("le SAR et le QAR suivent leur parité officielle", () => {
  const sar = quoteFromBoard(3750, "SAR", "2026-03-01", BOARD);
  assert.equal(sar.eur, Math.round((3750 / (1.08 * 3.75)) * 100) / 100);
  assert.match(sar.source || "", /SAMA/);
  const qar = quoteFromBoard(3640, "QAR", "2026-03-01", BOARD);
  assert.equal(qar.method, "bce_usd_peg");
  assert.match(qar.source || "", /Qatar|QCB/);
});

test("une devise du tableau BCE est convertie directement", () => {
  const quote = quoteFromBoard(1080, "USD", "2026-03-01", BOARD);
  assert.equal(quote.method, "bce");
  assert.equal(quote.eur, 1000);
  assert.equal(quote.peg, null);
});

test("sans cours, l’équivalent reste vide", () => {
  const missing = quoteFromBoard(15496.25, "AED", "2026-03-01", null);
  assert.equal(missing.eur, null);
  assert.equal(missing.rate, null);
  assert.match(missing.warning || "", /indisponible/);
  assert.match(missing.warning || "", /AED/);
  const dirham = quoteFromBoard(12000, "MAD", "2026-03-01", BOARD);
  assert.equal(dirham.eur, null);
  assert.match(dirham.warning || "", /MAD/);
  assert.match(dirham.warning || "", /pas de parité/);
});

test("le jour du cours est celui de la réservation, pas une date future", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  assert.equal(leRateDay("2026-03-01T08:00:00Z", now), "2026-03-01");
  assert.equal(leRateDay(null, now), "2026-12-09");
  assert.equal(leRateDay("2027-01-02", now), "2026-12-09");
});

test("Frankfurter et l’historique BCE donnent le dernier jour ouvré", () => {
  const board = parseFrankfurterBoard({ date: "2026-03-02", rates: { USD: 1.08, GBP: 0.86 } });
  assert.equal(board?.date, "2026-03-02");
  assert.equal(board?.rates.USD, 1.08);
  assert.equal(parseFrankfurterBoard({ date: "2026-03-02", rates: { GBP: 0.86 } }), null);
  const history = parseEcbHistory(
    "<Cube time='2026-02-27'><Cube currency='USD' rate='1.05'/></Cube><Cube time='2026-03-02'><Cube currency='USD' rate='1.08'/></Cube>"
  );
  assert.equal(boardOnOrBefore(history, "2026-03-01")?.date, "2026-02-27");
  assert.equal(boardOnOrBefore(history, "2026-03-02")?.rates.USD, 1.08);
  assert.equal(boardOnOrBefore(history, "2026-02-01"), null);
});

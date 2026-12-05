import assert from "node:assert/strict";
import test from "node:test";
import { balanceNoticeBody } from "./balance-notice";
import { presentClientNotices, type ClientNotice } from "./client-notices";

const STAY = "22222222-2222-4222-8222-222222222222";

function notice(patch: Partial<ClientNotice> & Pick<ClientNotice, "id" | "createdAt">): ClientNotice {
  return {
    title: "Reste à régler",
    message: "Il reste 13 315,89 € à régler avant le départ.",
    url: "/mon-compte/transactions",
    idempotencyKey: `travel:balance:11111111-1111-4111-8111-111111111111:${STAY}:1331589`,
    bookingId: STAY,
    ...patch,
  };
}

const stale = notice({
  id: "old",
  createdAt: "2026-11-30T08:08:00.000Z",
  message: "Il reste 13 315,89 € à régler avant le départ.",
  idempotencyKey: `travel:balance:11111111-1111-4111-8111-111111111111:${STAY}:1331589`,
});

const newer = notice({
  id: "new",
  createdAt: "2026-11-30T12:08:00.000Z",
  message: "Il reste 11 215,89 € à régler avant le départ.",
  idempotencyKey: `travel:balance:11111111-1111-4111-8111-111111111111:${STAY}:1121589`,
});

const flight: ClientNotice = {
  id: "flight",
  title: "Départ demain",
  message: "Votre départ est demain.",
  url: "/mon-compte/reservations/TB-2026-0042",
  createdAt: "2026-11-30T10:00:00.000Z",
  idempotencyKey: "travel:depart:stay:2026-12-01",
};

test("deux rappels de solde : une seule carte, au montant actuel", () => {
  const shown = presentClientNotices([stale, flight, newer], {
    balances: [{ currency: "EUR", balance: -11215.89 }],
  });
  const balances = shown.filter((row) => row.title === "Reste à régler");
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.id, "new");
  assert.equal(balances[0]?.message, balanceNoticeBody(11215.89, "EUR"));
  assert.equal(shown.some((row) => row.message.includes("13")), false);
  assert.equal(shown.some((row) => row.id === "flight"), true);
});

test("deux séjours ne donnent qu’une carte, au solde du client", () => {
  const other = notice({
    id: "other-stay",
    createdAt: "2026-11-29T08:08:00.000Z",
    bookingId: "33333333-3333-4333-8333-333333333333",
    idempotencyKey: "travel:balance:11111111-1111-4111-8111-111111111111:33333333-3333-4333-8333-333333333333:900000",
    message: "Il reste 9 000,00 € à régler avant le départ.",
  });
  const shown = presentClientNotices([stale, other, newer], {
    balances: [{ currency: "EUR", balance: -11215.89 }],
  });
  const balances = shown.filter((row) => row.title === "Reste à régler");
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.message, balanceNoticeBody(11215.89, "EUR"));
  assert.equal(shown.some((row) => /9[\s\u00a0\u202f]*000/.test(row.message)), false);
});

test("le solde réglé ou créditeur retire la carte, le rappel de vol reste", () => {
  for (const balance of [0, 240, 0.004]) {
    const shown = presentClientNotices([newer, stale, flight], {
      balances: [{ currency: "eur", balance }],
    });
    assert.equal(
      shown.some((row) => row.title === "Reste à régler"),
      false,
      String(balance)
    );
    assert.deepEqual(
      shown.map((row) => row.id),
      ["flight"]
    );
  }
});

test("sans lecture du solde, seul le rappel le plus récent reste", () => {
  const shown = presentClientNotices([stale, newer], { balances: null });
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.id, "new");
  assert.equal(shown[0]?.message, newer.message);
});

test("une fiche sans prix n’affiche pas le reste à régler", () => {
  const shown = presentClientNotices([newer, flight], {
    balances: [{ currency: "EUR", balance: -11215.89 }],
    hidePrices: true,
  });
  assert.deepEqual(
    shown.map((row) => row.id),
    ["flight"]
  );
});

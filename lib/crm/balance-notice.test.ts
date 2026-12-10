import assert from "node:assert/strict";
import test from "node:test";
import {
  balanceNoticeBody,
  balanceNoticeKey,
  planBalanceNoticeSync,
  reconcileBalanceNotice,
  type BalanceNoticeDb,
  type StoredBalanceNotice,
} from "./balance-notice";

const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const KEY = balanceNoticeKey(CUSTOMER, BOOKING);

function row(patch: Partial<StoredBalanceNotice> & Pick<StoredBalanceNotice, "id" | "createdAt">): StoredBalanceNotice {
  return {
    idempotencyKey: `${KEY}:1331589`,
    title: "Reste à régler",
    message: balanceNoticeBody(13315.89, "EUR"),
    url: "/mon-compte/transactions",
    ...patch,
  };
}

test("deux montants déjà posés : on réécrit le plus récent et on retire l’autre, sans nouvelle ligne", () => {
  const plan = planBalanceNoticeSync(
    [
      row({ id: "old", createdAt: "2026-11-30T08:08:00.000Z", idempotencyKey: `${KEY}:1331589` }),
      row({
        id: "new",
        createdAt: "2026-11-30T12:08:00.000Z",
        idempotencyKey: `${KEY}:1121589`,
        message: balanceNoticeBody(11215.89, "EUR"),
      }),
    ],
    { key: KEY, title: "Reste à régler", body: balanceNoticeBody(10000, "EUR"), url: "/mon-compte/transactions" }
  );
  assert.equal(plan.action, "update");
  assert.equal(plan.action === "update" ? plan.id : "", "new");
  assert.deepEqual(plan.dropIds, ["old"]);
});

test("la clé stable la plus ancienne cède la place au rappel le plus récent", () => {
  const plan = planBalanceNoticeSync(
    [
      row({
        id: "stable",
        createdAt: "2026-11-30T08:08:00.000Z",
        idempotencyKey: KEY,
        message: balanceNoticeBody(13315.89, "EUR"),
      }),
      row({
        id: "new",
        createdAt: "2026-11-30T12:08:00.000Z",
        idempotencyKey: `${KEY}:1121589`,
        message: balanceNoticeBody(11215.89, "EUR"),
      }),
    ],
    { key: KEY, title: "Reste à régler", body: balanceNoticeBody(10000, "EUR"), url: "/mon-compte/transactions" }
  );
  assert.equal(plan.action, "update");
  assert.equal(plan.action === "update" ? plan.id : "", "new");
  assert.deepEqual(plan.dropIds, ["stable"]);
});

test("une notice déjà à jour ne change rien, le premier rappel s’insère", () => {
  const body = balanceNoticeBody(11215.89, "EUR");
  const same = planBalanceNoticeSync(
    [row({ id: "kept", createdAt: "2026-11-30T12:08:00.000Z", idempotencyKey: KEY, message: body })],
    { key: KEY, title: "Reste à régler", body, url: "/mon-compte/transactions" }
  );
  assert.equal(same.action, "keep");
  assert.deepEqual(same.dropIds, []);
  assert.equal(planBalanceNoticeSync([], { key: KEY, title: "Reste à régler", body, url: "/mon-compte/transactions" }).action, "insert");
});

test("le cron remplace le rappel sans second envoi, et envoie seulement le premier", async () => {
  const saved: { id: string; message: string; key: string }[] = [];
  const removed: string[][] = [];
  const rows = [
    row({ id: "old", createdAt: "2026-11-30T08:08:00.000Z" }),
    row({
      id: "new",
      createdAt: "2026-11-30T12:08:00.000Z",
      idempotencyKey: `${KEY}:1121589`,
      message: balanceNoticeBody(11215.89, "EUR"),
    }),
  ];
  const db: BalanceNoticeDb = {
    async list() {
      return rows;
    },
    async save(id, patch) {
      saved.push({ id, message: patch.message, key: patch.key });
    },
    async remove(ids) {
      removed.push(ids);
    },
  };
  const notice = {
    customerId: CUSTOMER,
    bookingId: BOOKING,
    title: "Reste à régler",
    body: balanceNoticeBody(10000, "EUR"),
    url: "/mon-compte/transactions",
    key: KEY,
  };
  assert.equal(await reconcileBalanceNotice(db, notice), "refreshed");
  assert.deepEqual(removed, [["old"]]);
  assert.deepEqual(saved, [{ id: "new", message: notice.body, key: KEY }]);

  const empty: BalanceNoticeDb = {
    async list() {
      return [];
    },
    async save() {
      throw new Error("pas d’écriture");
    },
    async remove() {
      throw new Error("pas de retrait");
    },
  };
  assert.equal(await reconcileBalanceNotice(empty, notice), "insert");
});

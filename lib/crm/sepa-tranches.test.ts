import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SepaEcheancier } from "../../components/account/SepaEcheancier";
import { PAY_COPY, sepaFailureMessage } from "./client-pay";
import { sepaBankFailure } from "./sepa-hold";
import { decideSharedCollection } from "./shared-company";
import {
  SEPA_LIMIT_MESSAGE,
  clientTrancheLines,
  dueTrancheIndexes,
  isSepaLimitCode,
  planSepaTranches,
  rescheduleAfterLimit,
  scheduleTotals,
  sepaCoveredMessage,
  sepaEngagedCovers,
  sepaPlanMessage,
  sepaRemainder,
  sepaScheduleStoppedAlert,
  sepaTrancheClientLine,
  sepaTrancheMaxEur,
  sepaWeeklyMaxEur,
  shouldCancelSepaIntent,
  stopAfterFailure,
  type SepaScheduleView,
} from "./sepa-tranches";

const MENTION = "Encours société JOHN DALIA";

test("22 139,88 € se découpe en 10 000 + 10 000 + 2 139,88", () => {
  const plan = planSepaTranches({
    amount: 22139.88,
    mention: MENTION,
    startOn: "2026-11-30",
    trancheMax: 10000,
    weeklyMax: 10000,
  });
  assert.deepEqual(
    plan.map((tranche) => tranche.amount),
    [10000, 10000, 2139.88]
  );
  assert.deepEqual(
    plan.map((tranche) => tranche.plannedOn),
    ["2026-11-30", "2026-12-07", "2026-12-14"]
  );
  assert.equal(plan[0].reference, "Encours société JOHN DALIA 1/3");
  assert.equal(plan[2].reference, "Encours société JOHN DALIA 3/3");
  assert.equal(
    plan.reduce((sum, tranche) => sum + Math.round(tranche.amount * 100), 0),
    2213988
  );
});

test("25 000 € s’étale selon le plafond hebdomadaire", () => {
  const tight = planSepaTranches({
    amount: 25000,
    mention: MENTION,
    startOn: "2026-11-30",
    trancheMax: 10000,
    weeklyMax: 10000,
  });
  assert.deepEqual(
    tight.map((tranche) => [tranche.amount, tranche.plannedOn]),
    [
      [10000, "2026-11-30"],
      [10000, "2026-12-07"],
      [5000, "2026-12-14"],
    ]
  );
  const wider = planSepaTranches({
    amount: 25000,
    mention: MENTION,
    startOn: "2026-11-30",
    trancheMax: 10000,
    weeklyMax: 20000,
  });
  assert.deepEqual(
    wider.map((tranche) => [tranche.amount, tranche.plannedOn]),
    [
      [10000, "2026-11-30"],
      [10000, "2026-11-30"],
      [5000, "2026-12-07"],
    ]
  );
});

test("le plafond se lit dans l’environnement, avec le défaut à 10 000 €", () => {
  assert.equal(sepaTrancheMaxEur({}), 10000);
  assert.equal(sepaWeeklyMaxEur({ SEPA_WEEKLY_MAX_EUR: "15000" }), 15000);
  assert.equal(sepaTrancheMaxEur({ SEPA_TRANCHE_MAX_EUR: "0" }), 10000);
  assert.equal(sepaWeeklyMaxEur({ SEPA_WEEKLY_MAX_EUR: "nope" }), 10000);
});

test("le verrou ne bloque que la part déjà engagée", () => {
  assert.equal(sepaRemainder(22139.88, 10000), 12139.88);
  assert.equal(sepaEngagedCovers(22139.88, 10000), false);
  assert.equal(sepaEngagedCovers(22139.88, 22139.88), true);
  const decision = decideSharedCollection({
    role: "co_admin",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement: { amount: 22139.88 },
    mandate: "active",
    hold: true,
    engaged: 10000,
    ibanReady: true,
  });
  assert.equal(decision.ok, true);
  if (decision.ok) assert.equal(decision.amount, 12139.88);
  const blocked = decideSharedCollection({
    role: "co_admin",
    method: "card",
    legalName: "JOHN DALIA",
    statement: { amount: 2000 },
    mandate: "active",
    hold: true,
    ibanReady: true,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, 409);
});

test("une tranche en cours n’empêche pas la suivante à sa date", () => {
  const plan = planSepaTranches({
    amount: 22139.88,
    mention: MENTION,
    startOn: "2026-11-30",
  });
  const rows = plan.map((tranche) => ({
    ...tranche,
    status: tranche.index === 1 ? ("en_cours" as const) : ("attente" as const),
  }));
  const tooSoon = dueTrancheIndexes({ tranches: rows, today: "2026-11-30", weeklyMax: 10000 });
  assert.deepEqual(tooSoon.launch, []);
  const onTime = dueTrancheIndexes({ tranches: rows, today: "2026-12-07", weeklyMax: 10000 });
  assert.deepEqual(onTime.launch, [2]);
  const again = dueTrancheIndexes({
    tranches: rows.map((tranche) => (tranche.index === 2 ? { ...tranche, status: "en_cours" as const } : tranche)),
    today: "2026-12-07",
    weeklyMax: 10000,
  });
  assert.deepEqual(again.launch, []);
});

test("un refus de plafond reporte de 7 jours, un autre refus arrête l’échéancier", () => {
  const plan = planSepaTranches({
    amount: 22139.88,
    mention: MENTION,
    startOn: "2026-11-30",
  }).map((tranche) => ({ ...tranche, status: "attente" as const }));
  const moved = rescheduleAfterLimit(
    plan.map((tranche) => (tranche.index === 1 ? { ...tranche, status: "en_cours" as const } : tranche)),
    2,
    "2026-12-07"
  );
  assert.equal(moved.find((tranche) => tranche.index === 1)?.plannedOn, "2026-11-30");
  assert.equal(moved.find((tranche) => tranche.index === 2)?.plannedOn, "2026-12-14");
  assert.equal(moved.find((tranche) => tranche.index === 2)?.status, "attente");
  assert.equal(moved.find((tranche) => tranche.index === 3)?.plannedOn, "2026-12-21");
  const stopped = stopAfterFailure(plan, 2);
  assert.equal(stopped.find((tranche) => tranche.index === 2)?.status, "echouee");
  assert.equal(stopped.find((tranche) => tranche.index === 3)?.status, "annulee");
  assert.equal(stopped.find((tranche) => tranche.index === 1)?.status, "attente");
  const alert = sepaScheduleStoppedAlert({
    mention: MENTION,
    index: 2,
    count: 3,
    message: "La banque refuse cet IBAN.",
  });
  assert.match(alert, /arrêté/);
  assert.match(alert, /tranche 2\/3/);
  assert.equal(alert.includes("FR76"), false);
});

test("le client voit la tranche prévue, pas un réessayez", () => {
  const line = sepaTrancheClientLine({
    index: 2,
    count: 3,
    amount: 10000,
    plannedOn: "2026-12-07",
  });
  assert.equal(line, "Tranche 2/3 de 10 000 € prévue le 07/12");
  for (const code of [
    "charge_exceeds_transaction_limit",
    "charge_exceeds_weekly_limit",
    "charge_exceeds_source_limit",
  ]) {
    assert.equal(isSepaLimitCode(code), true);
    assert.equal(sepaFailureMessage(code), SEPA_LIMIT_MESSAGE);
    assert.equal(sepaFailureMessage(code).includes("Réessayez dans un instant"), false);
    assert.equal(sepaBankFailure(code).message.includes("Réessayez dans un instant"), false);
  }
  assert.equal(sepaFailureMessage("payment_method_invalid_parameter"), PAY_COPY.sepaBadIban);
  assert.equal(shouldCancelSepaIntent("requires_payment_method"), true);
  assert.equal(shouldCancelSepaIntent("processing"), false);
  const message = sepaPlanMessage({
    launched: [{ index: 1, count: 3, amount: 10000 }],
    waiting: [
      { index: 2, count: 3, amount: 10000, plannedOn: "2026-12-07" },
      { index: 3, count: 3, amount: 2139.88, plannedOn: "2026-12-14" },
    ],
  });
  assert.match(message, /tranche 1\/3/);
  assert.match(message, /Tranche 2\/3 de 10 000 € prévue le 07\/12/);
  assert.match(message, /2[\s\u00a0\u202f]?139,88/);
  assert.match(sepaCoveredMessage({
    waiting: { index: 2, count: 3, amount: 10000, plannedOn: "2026-12-07" },
    inflightAmount: 10000,
  }), /Tranche 2\/3/);
});

test("l’échéancier affiche le total encaissé et le reste", () => {
  const schedule: SepaScheduleView = {
    id: "sch-1",
    customerId: "cust",
    companyId: "co",
    payer: "company",
    mention: MENTION,
    currency: "EUR",
    total: 22139.88,
    collected: 10000,
    remaining: 12139.88,
    status: "active",
    stoppedReason: null,
    tranches: [
      { index: 1, count: 3, amount: 10000, plannedOn: "2026-11-30", reference: `${MENTION} 1/3`, status: "encaissee" },
      { index: 2, count: 3, amount: 10000, plannedOn: "2026-12-07", reference: `${MENTION} 2/3`, status: "attente" },
      { index: 3, count: 3, amount: 2139.88, plannedOn: "2026-12-14", reference: `${MENTION} 3/3`, status: "attente" },
    ],
  };
  assert.deepEqual(
    scheduleTotals(schedule.tranches),
    { collected: 10000, remaining: 12139.88 }
  );
  assert.deepEqual(clientTrancheLines(schedule), [
    "Tranche 2/3 de 10 000 € prévue le 07/12",
    "Tranche 3/3 de 2 139,88 € prévue le 14/12",
  ]);
  const admin = renderToStaticMarkup(createElement(SepaEcheancier, { schedules: [schedule], tone: "admin" }));
  assert.match(admin, /Échéancier de prélèvement/);
  assert.match(admin, /Encaissée/);
  assert.match(admin, /En attente/);
  assert.match(admin, /Total encaissé/);
  assert.match(admin, /Reste/);
  assert.equal(admin.includes("payment_method"), false);
  const client = renderToStaticMarkup(createElement(SepaEcheancier, { schedules: [schedule], tone: "client" }));
  assert.match(client, /Tranche 2\/3 de 10 000 € prévue le 07\/12/);
  assert.equal(client.includes("<table"), false);
});

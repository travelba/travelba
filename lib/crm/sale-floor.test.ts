import assert from "node:assert/strict";
import test from "node:test";
import { formSaleFloor, planSaleFloor, saleFloorCardNote, saleFloorMessages } from "./sale-floor";

function hotel(partial: {
  id: string;
  title?: string;
  amount?: number | null;
  cost?: number;
  debits?: number[];
}) {
  return {
    id: partial.id,
    kind: "hotel",
    title: partial.title || "Hôtel",
    amount: partial.amount ?? null,
    details: partial.cost != null ? { document_amount: partial.cost, document_currency: "EUR" } : {},
    debits: partial.debits,
  };
}

test("un hôtel vendu sous le coût est relevé, une vente plus haute reste", () => {
  const plan = planSaleFloor([
    hotel({ id: "jumeirah", title: "Jumeirah Beach Hotel", amount: 3227.9, cost: 3239.87 }),
    hotel({ id: "haut", title: "Déjà au-dessus", amount: 4000, cost: 3239.87 }),
  ]);
  assert.equal(plan.cards.length, 1);
  assert.equal(plan.cards[0]?.id, "jumeirah");
  assert.equal(plan.cards[0]?.amount, 3239.87);
  assert.equal(plan.cards[0]?.apres, 3239.87);
  assert.equal(plan.cards[0]?.details.price_mode, "avec");
  assert.match(saleFloorMessages(plan)[0] || "", /3[\s\u202f]?227,90/);
  assert.match(saleFloorMessages(plan)[0] || "", /3[\s\u202f]?239,87/);
});

test("un accueil VIP sans prix de vente prend le coût", () => {
  const plan = planSaleFloor([
    {
      id: "vip",
      kind: "accueil_vip",
      title: "Accueil VIP Marhaba",
      amount: null,
      details: { supplier_net: 101.06, supplier_currency: "EUR" },
    },
  ]);
  assert.equal(plan.cards[0]?.apres, 101.06);
  assert.equal(plan.cards[0]?.details.price_mode, "avec");
  assert.match(saleFloorMessages(plan)[0] || "", /créé à/);
  assert.match(saleFloorCardNote(plan.cards[0]?.details) || "", /101,06/);
});

test("le retour à 0 € du même PNR reste à 0 si la vente couvre le coût", () => {
  const plan = planSaleFloor([
    flight({ id: "aller", title: "Paris → Dubaï", amount: 800, from: "CDG", to: "DXB", at: "2026-06-01T10:00:00", cost: 400 }),
    flight({ id: "retour", title: "Dubaï → Paris", amount: 0, from: "DXB", to: "CDG", at: "2026-06-08T22:00:00", cost: 250 }),
  ]);
  assert.equal(plan.cards.length, 0);
});

test("le PNR en dessous du coût relève l’aller et laisse le retour à 0", () => {
  const plan = planSaleFloor([
    flight({ id: "aller", title: "Paris → Dubaï", amount: 400, from: "CDG", to: "DXB", at: "2026-06-01T10:00:00", cost: 300 }),
    flight({ id: "retour", title: "Dubaï → Paris", amount: 0, from: "DXB", to: "CDG", at: "2026-06-08T22:00:00", cost: 250 }),
  ]);
  assert.deepEqual(plan.cards.map((row) => row.id), ["aller"]);
  assert.equal(plan.cards[0]?.apres, 550);
  assert.equal(plan.cards[0]?.pnrLaisse, true);
  assert.match(saleFloorMessages(plan)[0] || "", /n’est pas relevé/);
});

test("un aller-retour au même prix reste aligné pour compter une fois", () => {
  const plan = planSaleFloor([
    flight({ id: "aller", amount: 500, from: "CDG", to: "DXB", at: "2026-06-01T10:00:00", cost: 300 }),
    flight({ id: "retour", amount: 500, from: "DXB", to: "CDG", at: "2026-06-08T22:00:00", cost: 250 }),
  ]);
  assert.deepEqual(
    plan.cards.map((row) => [row.id, row.apres]),
    [
      ["aller", 550],
      ["retour", 550],
    ]
  );
});

test("deux prix différents : le complément va sur l’aller, le retour ne baisse pas", () => {
  const plan = planSaleFloor([
    flight({ id: "aller", amount: 400, from: "CDG", to: "DXB", at: "2026-06-01T10:00:00", cost: 350 }),
    flight({ id: "retour", amount: 200, from: "DXB", to: "CDG", at: "2026-06-08T22:00:00", cost: 300 }),
  ]);
  assert.deepEqual(
    plan.cards.map((row) => [row.id, row.apres]),
    [["aller", 450]]
  );
});

test("deux PNR distincts ne se mélangent pas", () => {
  const plan = planSaleFloor([
    flight({ id: "a", amount: 100, pnr: "AAAAA1", from: "CDG", to: "DXB", at: "2026-06-01T10:00:00", cost: 150 }),
    flight({ id: "b", amount: 0, pnr: "BBBBB2", from: "DXB", to: "CDG", at: "2026-06-08T22:00:00", cost: 80 }),
  ]);
  assert.deepEqual(
    plan.cards.map((row) => [row.id, row.apres]).sort(),
    [
      ["a", 150],
      ["b", 80],
    ]
  );
});

test("un débit rattaché remplace le coût de la carte", () => {
  const under = planSaleFloor([
    hotel({ id: "bas", amount: 150, cost: 500, debits: [200] }),
  ]);
  assert.equal(under.cards[0]?.apres, 200);
  const covered = planSaleFloor([
    hotel({ id: "ok", amount: 180, cost: 500, debits: [100] }),
  ]);
  assert.equal(covered.cards.length, 0);
});

test("une devise sans équivalent en euros ne fabrique pas de plancher", () => {
  const plan = planSaleFloor([
    {
      id: "mad",
      kind: "transfer",
      title: "Transfert",
      amount: 0,
      details: { supplier_net: 1200, supplier_currency: "MAD" },
    },
  ]);
  assert.equal(plan.cards.length, 0);
});

test("un vol à plusieurs billets garde le total au centime", () => {
  const even = planSaleFloor([
    flight({ id: "pair", amount: 400, cost: 850, tickets: 2, from: "CDG", to: "JFK", at: "2026-07-01T09:00:00" }),
  ]);
  assert.equal(even.cards[0]?.amount, 425);
  assert.equal(even.cards[0]?.apres, 850);
  assert.equal(even.cards[0]?.details.amount_is_total, undefined);
  const odd = planSaleFloor([
    flight({ id: "trio", amount: 30, cost: 100, tickets: 3, from: "CDG", to: "JFK", at: "2026-07-01T09:00:00" }),
  ]);
  assert.equal(odd.cards[0]?.amount, 100);
  assert.equal(odd.cards[0]?.details.amount_is_total, true);
  assert.equal(odd.cards[0]?.apres, 100);
});

test("le forfait est relevé à la somme des coûts, sans baisser un forfait plus haut", () => {
  const low = planSaleFloor(
    [hotel({ id: "h", amount: 0, cost: 180 })],
    { stayMode: "forfait", forfaitAmount: 100 }
  );
  assert.equal(low.forfait?.apres, 180);
  assert.equal(low.cards[0]?.apres, 180);
  const high = planSaleFloor(
    [hotel({ id: "h", amount: 0, cost: 180 })],
    { stayMode: "forfait", forfaitAmount: 900 }
  );
  assert.equal(high.forfait, null);
});

test("le formulaire relève un hôtel et laisse le vol au PNR", () => {
  const hotelFloor = formSaleFloor({ kind: "hotel", sale: 10, cost: 40 });
  assert.equal(hotelFloor?.sale, 40);
  assert.match(hotelFloor?.message || "", /relevé/);
  assert.equal(formSaleFloor({ kind: "hotel", sale: 50, cost: 40 }), null);
  assert.equal(formSaleFloor({ kind: "flight", sale: 0, cost: 40 }), null);
});

function flight(partial: {
  id: string;
  title?: string;
  amount?: number | null;
  cost?: number;
  from: string;
  to: string;
  at: string;
  pnr?: string;
  tickets?: number;
}) {
  const details: Record<string, unknown> = {
    from: partial.from,
    to: partial.to,
    pnr: partial.pnr || "PNR123",
    document_amount: partial.cost,
    document_currency: "EUR",
  };
  if (partial.tickets) details.ticket_count = partial.tickets;
  return {
    id: partial.id,
    kind: "flight",
    title: partial.title || `${partial.from} → ${partial.to}`,
    amount: partial.amount ?? null,
    confirmation_ref: partial.pnr || "PNR123",
    start_at: partial.at,
    supplier: "Compagnie",
    details,
  };
}

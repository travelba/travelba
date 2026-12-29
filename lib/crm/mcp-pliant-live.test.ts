import assert from "node:assert/strict";
import test from "node:test";
import { runWithMcpAccess } from "./mcp-auth";
import { McpWriteError } from "./mcp-write";
import { listerCartesPliant, modifierPlafondPliantHorsDossier, type PliantLiveEffects } from "./mcp-pliant-live";
import { modifierPlafondPliant } from "./mcp-pliant-ops";
import {
  pliantCardLive,
  pliantGeneralTransactionLimit,
  pliantLimitUpdateBody,
} from "./pliant-tx";

const ACCESS = { actor: "mcp", passport: false, cards: false, cards_create: true, cards_read: true };
const AMADEUS = "f6c4089a-d57e-4e48-ae43-3a4aa71e0223";
const DOSSIER = "a18ca272-fc2d-4e98-b708-badfd736db92";
const HOLDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function monthlyCard(overrides: Record<string, unknown> = {}) {
  return {
    cardId: AMADEUS,
    cardholderId: HOLDER,
    label: "AMADEUS",
    refNum: "8771",
    status: "ACTIVE",
    limit: { value: 500_000, currency: "EUR" },
    transactionLimit: { value: 200_000, currency: "EUR" },
    spendingBalance: { value: 480_000, currency: "EUR" },
    availableBalance: { value: 20_000, currency: "EUR" },
    limitRenewFrequency: "MONTHLY",
    limitPeriodEnd: "2026-12-31",
    limitRenewDate: "2027-01-01",
    maxTransactionCount: 999,
    pan: "4242424242424242",
    expiryDate: "2028-06-01",
    cvv: "123",
    ...overrides,
  };
}

function dossierCard() {
  return {
    cardId: DOSSIER,
    cardholderId: HOLDER,
    label: "KHIARI – hotel – TB-2026-0347",
    refNum: "8771",
    status: "ACTIVE",
    limit: { value: 80_000, currency: "EUR" },
    transactionLimit: { value: 80_000, currency: "EUR" },
    spendingBalance: { value: 0, currency: "EUR" },
    availableBalance: { value: 80_000, currency: "EUR" },
    limitRenewFrequency: "TOTAL",
  };
}

function effects(state: { cards: Record<string, unknown>[]; writes: unknown[]; links?: { pliant_card_id: string; dossier_id: string; reference: string | null }[] }): PliantLiveEffects {
  return {
    configured: () => true,
    directory: async () => ({
      cards: state.cards,
      holders: [{ cardholderId: HOLDER, firstName: "Raphael", lastName: "Zerdoun" }],
    }),
    read: async (cardId) => {
      const card = state.cards.find((row) => row.cardId === cardId);
      if (!card) throw new Error("Carte introuvable.");
      return card;
    },
    links: async () => state.links || [],
    changeLimit: async (cardId, input) => {
      state.writes.push({ cardId, ...input });
      const card = state.cards.find((row) => row.cardId === cardId);
      if (!card) throw new Error("Carte introuvable.");
      card.limit = { value: input.limitCents, currency: input.currency };
      card.transactionLimit = { value: input.transactionLimitCents, currency: input.currency };
      card.limitRenewFrequency = input.frequency;
    },
    remember: async () => undefined,
  };
}

test("la lecture live retire PAN, expiration et CVV, et garde la période mensuelle", () => {
  const live = pliantCardLive(monthlyCard(), "Raphael Zerdoun");
  assert.equal(live.pliant_card_id, AMADEUS);
  assert.equal(live.libelle, "AMADEUS");
  assert.equal(live.fin, "8771");
  assert.equal(live.titulaire, "Raphael Zerdoun");
  assert.equal(live.periode, "MONTHLY");
  assert.equal(live.plafond_euros, 5000);
  assert.equal(live.montant_transaction_euros, 2000);
  assert.equal(live.consomme_euros, 4800);
  assert.equal(live.disponible_euros, 200);
  const dumped = JSON.stringify(live);
  assert.equal(dumped.includes("4242424242424242"), false);
  assert.equal(dumped.includes("2028-06-01"), false);
  assert.equal(dumped.includes("123"), false);
  const body = pliantLimitUpdateBody({
    limit: { value: 600_000, currency: "EUR" },
    transactionLimit: { value: 200_000, currency: "EUR" },
    count: 999,
    frequency: "MONTHLY",
  });
  assert.equal(body.limitRenewFrequency, "MONTHLY");
  assert.equal(pliantGeneralTransactionLimit(500_000, 200_000, 600_000), 200_000);
  assert.equal(pliantGeneralTransactionLimit(500_000, 500_000, 600_000), 600_000);
  assert.equal(pliantGeneralTransactionLimit(500_000, 200_000, 150_000), 150_000);
});

test("lister_cartes_pliant lit AMADEUS hors dossier, avec plafonds live", async () => {
  const state = { cards: [monthlyCard(), dossierCard()], writes: [] as unknown[], links: [{ pliant_card_id: DOSSIER, dossier_id: "dossier-1", reference: "TB-2026-0347" }] };
  const listed = await runWithMcpAccess(ACCESS, () => listerCartesPliant({ last4: "8771", label: "AMADEUS" }, effects(state)));
  assert.equal(listed.nombre, 1);
  const card = listed.cartes[0];
  assert.equal(card?.pliant_card_id, AMADEUS);
  assert.equal(card?.hors_dossier, true);
  assert.equal(card?.titulaire, "Raphael Zerdoun");
  assert.equal(card?.periode, "MONTHLY");
  assert.equal(card?.consomme_euros, 4800);
  assert.equal(card?.disponible_euros, 200);
  assert.equal(JSON.stringify(listed).includes("4242424242424242"), false);
});

test("un last4 partagé refuse le plafond hors dossier", async () => {
  const state = { cards: [monthlyCard(), dossierCard()], writes: [] as unknown[] };
  await assert.rejects(
    () => runWithMcpAccess(ACCESS, () => modifierPlafondPliantHorsDossier({ last4: "8771", plafond: "6000" }, effects(state))),
    (err: unknown) => err instanceof McpWriteError && /Plusieurs cartes/.test(err.message)
  );
  assert.equal(state.writes.length, 0);
});

test("sans confirmer, le plafond hors dossier reste un aperçu", async () => {
  const state = { cards: [monthlyCard()], writes: [] as unknown[] };
  const preview = await runWithMcpAccess(ACCESS, () =>
    modifierPlafondPliantHorsDossier({ pliant_card_id: AMADEUS, plafond: "6000" }, effects(state))
  );
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
  assert.equal(preview.libelle, "AMADEUS");
  assert.equal(preview.fin, "8771");
  assert.equal(preview.titulaire, "Raphael Zerdoun");
  assert.equal(preview.plafond_euros, 5000);
  assert.equal(preview.plafond_nouveau, 6000);
  assert.equal(preview.periode, "MONTHLY");
  assert.equal(preview.montant_transaction_nouveau, 2000);
  assert.equal(state.writes.length, 0);
});

test("confirmer écrit le plafond mensuel, relit, et garde la période", async () => {
  const state = { cards: [monthlyCard()], writes: [] as unknown[] };
  const written = await runWithMcpAccess(ACCESS, () =>
    modifierPlafondPliantHorsDossier({ carte_id: AMADEUS, plafond: 6000, confirmer: true }, effects(state))
  );
  assert.equal(written.ecrit, true);
  assert.equal(written.verifie, true);
  assert.equal(written.plafond_euros, 6000);
  assert.equal(written.periode, "MONTHLY");
  assert.equal(written.montant_transaction, 2000);
  assert.deepEqual(state.writes, [
    {
      cardId: AMADEUS,
      limitCents: 600_000,
      transactionLimitCents: 200_000,
      currency: "EUR",
      frequency: "MONTHLY",
      count: 999,
    },
  ]);
});

test("une relecture à l’ancien plafond n’est pas marquée écrite", async () => {
  const state = { cards: [monthlyCard()], writes: [] as unknown[] };
  const ops = effects(state);
  ops.changeLimit = async () => {
    state.writes.push("noop");
  };
  await assert.rejects(
    () =>
      runWithMcpAccess(ACCESS, () =>
        modifierPlafondPliantHorsDossier({ carte_id: AMADEUS, plafond: "6000", confirmer: true }, ops)
      ),
    (err: unknown) => err instanceof McpWriteError && /n’a pas appliqué/.test(err.message)
  );
});

test("une carte de dossier sans dossier_id est refusée hors du chemin dossier", async () => {
  const state = {
    cards: [dossierCard()],
    writes: [] as unknown[],
    links: [{ pliant_card_id: DOSSIER, dossier_id: "dossier-1", reference: "TB-2026-0347" }],
  };
  await assert.rejects(
    () => runWithMcpAccess(ACCESS, () => modifierPlafondPliantHorsDossier({ carte_id: DOSSIER, plafond: "900" }, effects(state))),
    /rattachée à un dossier/
  );
  assert.equal(state.writes.length, 0);
});

test("le chemin dossier de modifier_plafond_pliant reste inchangé", async () => {
  let limits = 0;
  const preview = await modifierPlafondPliant(
    { dossier_id: "22222222-2222-4222-8222-222222222222", plafond: "1500" },
    {
      load: async () => ({
        dossier_id: "22222222-2222-4222-8222-222222222222",
        reference: "TB-2026-0108",
        carte_id: "11111111-1111-4111-8111-111111111111",
        pliant_card_id: "pli_1",
        libelle: "Hôtel Bristol",
        fin: "4242",
        statut: "active",
        plafond_euros: 500,
        devise: "EUR",
      }),
      changeLimit: async () => {
        limits += 1;
      },
    }
  );
  assert.equal(preview.apercu, true);
  assert.equal(limits, 0);
});

test("un jeton passeport ne liste pas les cartes Pliant", async () => {
  await assert.rejects(
    () =>
      runWithMcpAccess({ actor: "passeport", passport: true, cards: false, cards_create: false, cards_read: false }, () =>
        listerCartesPliant({}, effects({ cards: [monthlyCard()], writes: [] }))
      ),
    /pas autorisé/
  );
});

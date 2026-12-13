import assert from "node:assert/strict";
import test from "node:test";
import { parisIsoDate } from "./hotel-arrival";
import { PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300 } from "./pliant-controls";
import { bookingCardValidity } from "./manual-stay-card";
import { mcpAccessFromAuthorization, resetGeneralCardWarnings, runWithMcpAccess } from "./mcp-auth";
import { blockPliantCard, createPliantCard, readPliantCard, type CardDeps } from "./mcp-pliant-card";
import { McpReadError } from "./mcp-passport";
import { McpWriteError } from "./mcp-write";

const PAN = "4242424242424242";
const CVV = "482";
const CLIENT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const CARDS = { actor: "cartes", passport: false, cards: true, cards_create: true, cards_read: true };

type Row = Record<string, unknown>;

type State = {
  bookings: Row[];
  customers: Row[];
  travelers: Row[];
  cards: Row[];
  stays: Row[];
  items: Row[];
  audits: Row[];
  registry: Row[];
  order: string[];
  issued: unknown[];
  locks: string[];
  unlocks: string[];
  secretCalls: number;
  failAudit: boolean;
  failCardInsert: boolean;
  failCardUpdate: boolean;
};

function baseState(): State {
  return {
    bookings: [
      {
        id: BOOKING,
        reference: "TB-2026-0082",
        title: "Tel-Aviv",
        customer_id: CLIENT,
        end_date: "2026-12-20",
      },
    ],
    customers: [{ id: CLIENT, first_name: "Camille", last_name: "Martin" }],
    travelers: [],
    cards: [],
    stays: [],
    items: [],
    audits: [],
    registry: [],
    order: [],
    issued: [],
    locks: [],
    unlocks: [],
    secretCalls: 0,
    failAudit: false,
    failCardInsert: false,
    failCardUpdate: false,
  };
}

function fakeAdmin(state: State) {
  return {
    from(table: string) {
      const source =
        table === "crm_bookings"
          ? state.bookings
          : table === "crm_customers"
            ? state.customers
            : table === "crm_booking_travelers"
              ? state.travelers
              : table === "crm_booking_cards"
                ? state.cards
                : table === "crm_booking_items"
                  ? state.items
                : table === "crm_pliant_cards"
                  ? state.registry
                  : table === "crm_hotel_direct_stays"
                    ? state.stays
                  : table === "crm_mcp_card_events"
                    ? state.audits
                    : [];
      const filters: { col: string; val: unknown }[] = [];
      const matched = () => source.filter((row) => filters.every((filter) => row[filter.col] === filter.val));
      const api = {
        select() {
          return api;
        },
        eq(col: string, val: unknown) {
          filters.push({ col, val });
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
        insert: async (payload: Row) => {
          if (table === "crm_booking_cards") {
            if (state.failCardInsert) return { error: { code: "23505" } };
            state.cards.push(payload);
            return { error: null };
          }
          if (table === "crm_mcp_card_events") {
            if (state.failAudit) return { error: { code: "XX000" } };
            state.audits.push(payload);
            state.order.push("audit");
            return { error: null };
          }
          return { error: null };
        },
        upsert: async (payload: Row) => {
          state.registry.push(payload);
          return { error: null };
        },
        update(payload: Row) {
          const result = {
            eq(col: string, val: unknown) {
              filters.push({ col, val });
              return result;
            },
            select() {
              return result;
            },
            then(
              onFulfilled: (value: { data: Row[] | null; error: { code: string } | null }) => unknown,
              onRejected?: (reason: unknown) => unknown
            ) {
              const apply = async () => {
                if (table !== "crm_booking_cards") return { data: null, error: null };
                if (state.failCardUpdate) return { data: null, error: { code: "XX000" } };
                const rows = matched();
                for (const row of rows) Object.assign(row, payload);
                return { data: rows, error: null };
              };
              return apply().then(onFulfilled, onRejected);
            },
          };
          return result;
        },
        then(
          onFulfilled: (value: { data: Row[]; error: null }) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) {
          return Promise.resolve({ data: matched(), error: null }).then(onFulfilled, onRejected);
        },
      };
      return api;
    },
  };
}

function deps(state: State): CardDeps {
  return {
    configured: () => true,
    issue: async (body) => {
      state.issued.push(body);
      state.order.push("issue");
      return { cardId: "pliant-visa-1" };
    },
    face: async () => ({ last4: "4242" }),
    secrets: async () => {
      state.secretCalls += 1;
      state.order.push("secrets");
      return { pan: PAN, expiry: "06/28", cvc: CVV };
    },
    lock: async (cardId: string) => {
      state.locks.push(cardId);
      state.order.push("lock");
    },
    unlock: async (cardId: string) => {
      state.unlocks.push(cardId);
      state.order.push("unlock");
    },
  };
}

function card(partial: Row = {}): Row {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    booking_id: BOOKING,
    pliant_card_id: "pliant-visa-1",
    label: "Visa",
    first_name: "Camille",
    last_name: "Martin",
    limit_cents: 1000,
    transaction_limit_cents: 1000,
    max_transaction_count: 1,
    currency: "EUR",
    status: "active",
    last4: "4242",
    ...partial,
  };
}

async function silence<T>(run: () => Promise<T>) {
  const original = console.error;
  const lines: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args);
  };
  try {
    return { value: await run(), lines };
  } finally {
    console.error = original;
  }
}

test("creer_carte_pliant émet une carte à usage unique rattachée au dossier, sans numéro", async () => {
  const state = baseState();
  const { value, lines } = await silence(() =>
    runWithMcpAccess(CARDS, () =>
      createPliantCard({ reference: "TB-2026-0082", nom: "Visa", plafond: "10" }, fakeAdmin(state), deps(state))
    )
  );
  assert.equal("pan" in value, false);
  assert.equal("cvv" in value, false);
  if (!("cree" in value) || !value.cree) assert.fail("carte non créée");
  assert.equal(value.nom, "Martin – Visa – TB-2026-0082");
  assert.equal(value.titulaire, "Camille Martin");
  assert.equal(value.plafond, 10);
  assert.equal(value.devise, "EUR");
  assert.equal("transactions" in value, false);
  assert.equal(value.montant_transaction, 10);
  assert.equal(value.dossier_id, BOOKING);
  assert.equal(value.reference, "TB-2026-0082");
  assert.equal(value.quatre_derniers, "4242");
  assert.equal(value.carte_id, state.cards[0]?.id);
  assert.equal(value.card_config, "PLIANT_SINGLE_USE");

  const body = state.issued[0] as {
    label: string;
    purpose: string;
    customFirstName: string;
    customLastName: string;
    cardConfig: string;
    maxTransactionCount?: number;
    limit: { value: number; currency: string };
    transactionLimit: { value: number; currency: string };
    cardControls?: unknown;
    validTo: string;
  };
  assert.equal(body.label, "Martin – Visa – TB-2026-0082");
  assert.equal(body.purpose, "Martin – Visa – TB-2026-0082");
  assert.equal(body.customFirstName, "Camille");
  assert.equal(body.customLastName, "Martin");
  assert.equal(body.label.includes("Camille"), false);
  assert.equal(body.cardConfig, "PLIANT_SINGLE_USE");
  assert.equal(Object.hasOwn(body, "maxTransactionCount"), false);
  assert.deepEqual(body.limit, { value: 1000, currency: "EUR" });
  assert.deepEqual(body.transactionLimit, { value: 1000, currency: "EUR" });
  assert.equal(Object.hasOwn(body, "cardControls"), false);
  assert.equal(body.validTo, bookingCardValidity(parisIsoDate(new Date()), "2026-12-20").validTo);

  assert.equal(state.cards[0]?.booking_id, BOOKING);
  assert.equal(state.cards[0]?.pliant_card_id, "pliant-visa-1");
  assert.equal(state.registry[0]?.booking_id, BOOKING);
  assert.equal(state.registry[0]?.customer_id, CLIENT);
  assert.equal(state.registry[0]?.limit_manual, true);
  assert.equal(state.registry[0]?.max_transaction_count, null);

  const audit = state.audits.at(-1);
  assert.equal(audit?.kind, "creation");
  assert.equal(audit?.outcome, "ok");
  assert.equal(audit?.actor, "cartes");
  assert.equal(audit?.booking_id, BOOKING);
  assert.equal(audit?.reference, "TB-2026-0082");
  assert.equal(audit?.pliant_card_id, "pliant-visa-1");
  assert.equal(audit?.label, "Martin – Visa – TB-2026-0082");
  assert.equal(audit?.limit_cents, 1000);
  assert.equal(audit?.currency, "EUR");
  const blob = JSON.stringify(state.audits) + JSON.stringify(lines);
  assert.equal(blob.includes(PAN), false);
  assert.equal(blob.includes(CVV), false);
});

test("cinq transactions : carte virtuelle, plafond total et montant par achat, sans blocage", async () => {
  const state = baseState();
  const value = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0082", nom: "Hôtel", plafond: "1500", transactions: "5", montant_transaction: 400 },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("cree" in value) || !value.cree) assert.fail("carte non créée");
  assert.equal(value.transactions, 5);
  assert.equal(value.montant_transaction, 400);
  assert.equal(value.plafond, 1500);
  assert.equal(value.dossier_id, BOOKING);
  const body = state.issued[0] as {
    maxTransactionCount?: number;
    limit: { value: number; currency: string };
    transactionLimit: { value: number; currency: string };
    limitRenewFrequency?: string;
    cardConfig: string;
    currencies?: unknown;
    countries?: unknown;
    merchants?: unknown;
    categories?: unknown;
    acceptanceMethods?: unknown;
    cardControls?: unknown;
  };
  assert.equal(body.maxTransactionCount, 5);
  assert.deepEqual(body.limit, { value: 150_000, currency: "EUR" });
  assert.deepEqual(body.transactionLimit, { value: 40_000, currency: "EUR" });
  assert.equal(body.limitRenewFrequency, "TOTAL");
  assert.equal(body.cardConfig, "PLIANT_VIRTUAL");
  assert.equal(body.currencies, undefined);
  assert.equal(body.countries, undefined);
  assert.equal(body.merchants, undefined);
  assert.equal(body.categories, undefined);
  assert.equal(body.acceptanceMethods, undefined);
  assert.equal(body.cardControls, undefined);
  assert.equal(state.cards[0]?.booking_id, BOOKING);
  assert.equal(state.cards[0]?.max_transaction_count, 5);
  assert.equal(state.cards[0]?.limit_cents, 150_000);
  assert.equal(state.cards[0]?.transaction_limit_cents, 40_000);
  assert.equal(state.registry[0]?.booking_id, BOOKING);
  assert.equal(state.registry[0]?.max_transaction_count, 5);
  assert.equal("pan" in value, false);
  assert.equal("cvv" in value, false);

  const revealed = await runWithMcpAccess(CARDS, () =>
    readPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
  );
  if (!("pan" in revealed)) assert.fail("lecture");
  assert.equal(revealed.transactions, 5);
  assert.equal(revealed.plafond, 1500);
  assert.equal(revealed.carte_id, state.cards[0]?.id);

  const blocked = await runWithMcpAccess(CARDS, () =>
    blockPliantCard({ reference: "TB-2026-0082", debloquer: false }, fakeAdmin(state), deps(state))
  );
  if (!("bloquee" in blocked) || !blocked.bloquee) assert.fail("blocage");
  assert.equal(blocked.transactions, 5);
  assert.equal(blocked.statut, "bloquée");
  assert.equal(state.locks[0], "pliant-visa-1");
  const blob = JSON.stringify(state.audits);
  assert.equal(blob.includes(PAN), false);
  assert.equal(blob.includes(CVV), false);
});

test("une transaction explicite reste une carte à usage unique", async () => {
  const state = baseState();
  const value = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0082", nom: "Visa", plafond: 10, transactions: 1 },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("cree" in value) || !value.cree) assert.fail("carte non créée");
  assert.equal("transactions" in value, false);
  const body = state.issued[0] as { cardConfig: string; maxTransactionCount?: number };
  assert.equal(body.cardConfig, "PLIANT_SINGLE_USE");
  assert.equal(Object.hasOwn(body, "maxTransactionCount"), false);
  assert.equal(state.cards[0]?.max_transaction_count, null);
  assert.equal(state.registry[0]?.max_transaction_count, null);
});

test("un nombre de transactions invalide n’émet pas la carte", async () => {
  const state = baseState();
  const value = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0082", nom: "Hôtel", plafond: 1500, transactions: "5,0" },
      fakeAdmin(state),
      deps(state)
    )
  );
  assert.equal("message" in value && value.message, "Indiquez un nombre entier de transactions, de 1 à 999999999.");
  assert.equal(state.issued.length, 0);
  assert.equal(state.cards.length, 0);
  assert.equal(state.audits[0]?.outcome, "invalide");
});

test("le jeton général et une clé tbk_ autorisée lisent la carte ; sans le droit, refus", async () => {
  const state = baseState();
  await assert.rejects(
    () =>
      runWithMcpAccess({ actor: "amadeus", passport: true, cards: false, cards_create: false, cards_read: false }, () =>
        createPliantCard({ reference: "TB-2026-0082", nom: "Visa", plafond: 10 }, fakeAdmin(state), deps(state))
      ),
    (err: unknown) => err instanceof McpWriteError && /pas autorisé/.test(err.message)
  );
  const created = await runWithMcpAccess(
    { actor: "mcp", passport: false, cards: false, cards_create: true, cards_read: true },
    () => createPliantCard({ dossier_id: BOOKING, nom: "Visa", plafond: 10 }, fakeAdmin(state), deps(state))
  );
  if (!("cree" in created) || !created.cree) assert.fail("carte non créée");
  assert.equal(created.quatre_derniers, "4242");
  assert.equal("pan" in created, false);
  assert.equal("cvv" in created, false);
  assert.equal("cvc" in created, false);
  assert.equal("expiration" in created, false);
  assert.equal(state.issued.length, 1);
  assert.equal(state.audits[0]?.actor, "amadeus");
  assert.equal(state.audits[0]?.outcome, "refuse");
  assert.equal(state.audits.at(-1)?.actor, "mcp");
  assert.equal(state.audits.at(-1)?.outcome, "ok");
  assert.equal(JSON.stringify(state.audits).includes(PAN), false);

  await assert.rejects(
    () =>
      runWithMcpAccess(
        {
          actor: "lea",
          passport: false,
          cards: false,
          cards_create: false,
          cards_read: false,
          staff: { id: CLIENT, role: "lecture", name: "Léa", keyId: BOOKING, allows: { create_pliant_card: false } },
        },
        () => createPliantCard({ dossier_id: BOOKING, nom: "Visa", plafond: 10 }, fakeAdmin(state), deps(state))
      ),
    (err: unknown) => err instanceof McpWriteError && /pas autorisé/.test(err.message)
  );
  assert.equal(state.audits.at(-1)?.actor, "lea");
  assert.equal(state.audits.at(-1)?.outcome, "refuse");
  assert.equal(state.issued.length, 1);

  const revealed = await runWithMcpAccess(
    { actor: "mcp", passport: false, cards: false, cards_create: true, cards_read: true },
    () => readPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))
  );
  if (!("pan" in revealed)) assert.fail("lecture");
  assert.equal(revealed.pan, PAN);
  assert.equal(revealed.expiration, "06/28");
  assert.equal(revealed.cvv, CVV);
  assert.equal(revealed.titulaire, "Camille Martin");
  assert.equal(state.audits.at(-1)?.actor, "mcp");
  assert.equal(state.audits.at(-1)?.kind, "reveal");
  assert.equal(state.audits.at(-1)?.outcome, "ok");
  assert.equal(JSON.stringify(state.audits).includes(PAN), false);
  assert.equal(JSON.stringify(state.audits).includes(CVV), false);

  await assert.rejects(
    () =>
      runWithMcpAccess(
        {
          actor: "lea",
          passport: false,
          cards: false,
          cards_create: false,
          cards_read: false,
          staff: { id: CLIENT, role: "lecture", name: "Léa", keyId: BOOKING, allows: { create_pliant_card: false } },
        },
        () => readPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))
      ),
    (err: unknown) => err instanceof McpReadError && /pas autorisé/.test(err.message)
  );
  assert.equal(state.audits.at(-1)?.actor, "lea");
  assert.equal(state.audits.at(-1)?.kind, "reveal");
  assert.equal(state.audits.at(-1)?.outcome, "refuse");
  assert.equal(state.order.filter((step) => step === "secrets").length, 1);

  const byKey = await runWithMcpAccess(
    {
      actor: "lea",
      passport: false,
      cards: false,
      cards_create: true,
      cards_read: true,
      staff: { id: CLIENT, role: "agent", name: "Léa", keyId: BOOKING, allows: { create_pliant_card: true } },
    },
    () => readPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))
  );
  if (!("pan" in byKey)) assert.fail("lecture clé");
  assert.equal(byKey.pan, PAN);
  assert.equal(byKey.expiration, "06/28");
  assert.equal(byKey.cvv, CVV);
  assert.equal(state.audits.at(-1)?.actor, "lea");
  assert.equal(state.audits.at(-1)?.kind, "reveal");
  assert.equal(state.audits.at(-1)?.outcome, "ok");
  assert.equal(JSON.stringify(state.audits).includes(PAN), false);
  assert.equal(JSON.stringify(state.audits).includes(CVV), false);

  const blocked = await runWithMcpAccess(
    { actor: "mcp", passport: false, cards: false, cards_create: true, cards_read: true },
    () => blockPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))
  );
  if (!("bloquee" in blocked) || !blocked.bloquee) assert.fail("carte non gelée");
  assert.equal("pan" in blocked, false);
  assert.equal("cvv" in blocked, false);
  assert.equal(state.audits.at(-1)?.actor, "mcp");
  assert.equal(state.audits.at(-1)?.kind, "blocage");
});

test("un plafond manquant ou trop large ne crée pas de carte", async () => {
  const missing = baseState();
  const result = await runWithMcpAccess(CARDS, () =>
    createPliantCard({ reference: "TB-2026-0082", nom: "Visa" }, fakeAdmin(missing), deps(missing))
  );
  assert.equal("message" in result && result.message, "Indiquez le plafond.");
  assert.equal(missing.issued.length, 0);
  assert.equal(missing.audits[0]?.outcome, "invalide");

  const wide = baseState();
  const refused = await runWithMcpAccess(CARDS, () =>
    createPliantCard({ reference: "TB-2026-0082", nom: "Visa", plafond: 100001, transactions: 21 }, fakeAdmin(wide), deps(wide))
  );
  assert.equal("message" in refused && refused.message, "Le plafond dépasse 100 000.");
  assert.equal(wide.issued.length, 0);
});

test("lire_carte_pliant ne renvoie que la carte du dossier, après le journal", async () => {
  const state = baseState();
  state.cards.push(card(), card({ id: "55555555-5555-4555-8555-555555555555", pliant_card_id: "pliant-hotel", label: "Hôtel" }));
  const choice = await runWithMcpAccess(CARDS, () =>
    readPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
  );
  assert.equal("choix" in choice, true);
  assert.equal(state.secretCalls, 0);
  assert.equal(JSON.stringify(choice).includes(PAN), false);

  const revealed = await runWithMcpAccess(CARDS, () =>
    readPliantCard(
      { dossier_id: BOOKING, carte_id: "44444444-4444-4444-8444-444444444444" },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("pan" in revealed)) assert.fail("numéro absent");
  assert.equal(revealed.pan, PAN);
  assert.equal(revealed.cvv, CVV);
  assert.equal(revealed.expiration, "06/28");
  assert.equal(revealed.titulaire, "Camille Martin");
  assert.equal(revealed.nom, "Visa");
  assert.equal(revealed.carte_id, "44444444-4444-4444-8444-444444444444");
  assert.equal(state.order.at(-2), "audit");
  assert.equal(state.order.at(-1), "secrets");
  const ok = state.audits.filter((row) => row.kind === "reveal" && row.outcome === "ok");
  assert.equal(ok.length, 1);
  assert.equal(ok[0]?.pliant_card_id, "pliant-visa-1");
  assert.equal(ok[0]?.label, "Visa");
  assert.equal(ok[0]?.limit_cents, 1000);
  assert.equal(JSON.stringify(state.audits).includes(PAN), false);
  assert.equal(JSON.stringify(state.audits).includes(CVV), false);

  const elsewhere = await runWithMcpAccess(CARDS, () =>
    readPliantCard({ dossier_id: BOOKING, carte_id: "99999999-9999-4999-8999-999999999999" }, fakeAdmin(state), deps(state))
  );
  assert.equal("introuvable" in elsewhere && elsewhere.introuvable, true);
  assert.equal(state.secretCalls, 1);
});

test("une carte bloquée ou un journal impossible ne livre pas le numéro", async () => {
  const locked = baseState();
  locked.cards.push(card({ status: "locked" }));
  const blocked = await runWithMcpAccess(CARDS, () =>
    readPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(locked), deps(locked))
  );
  assert.equal("message" in blocked && blocked.message, "Cette carte est bloquée.");
  assert.equal(JSON.stringify(blocked).includes(PAN), false);
  assert.equal(locked.secretCalls, 0);
  assert.equal(locked.audits.at(-1)?.outcome, "invalide");

  const state = baseState();
  state.cards.push(card());
  state.failAudit = true;
  const { lines } = await silence(async () => {
    await assert.rejects(
      () => runWithMcpAccess(CARDS, () => readPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))),
      (err: unknown) => err instanceof McpReadError && err.message === "La consultation n’a pas pu être notée."
    );
  });
  assert.equal(state.secretCalls, 0);
  assert.equal(JSON.stringify(lines).includes(PAN), false);
});

test("le jeton passeport ne lit pas la carte", async () => {
  const state = baseState();
  state.cards.push(card());
  await assert.rejects(
    () =>
      runWithMcpAccess({ actor: "amadeus", passport: true }, () =>
        readPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
      ),
    (err: unknown) => err instanceof McpReadError && /pas autorisé/.test(err.message)
  );
  assert.equal(state.secretCalls, 0);
  assert.equal(state.audits[0]?.outcome, "refuse");
  assert.equal(state.audits[0]?.kind, "reveal");
});

test("un refus Pliant ne laisse pas sortir le numéro", async () => {
  const state = baseState();
  const leaking = deps(state);
  leaking.issue = async () => {
    throw new Error(`refus ${PAN}`);
  };
  const { lines } = await silence(async () => {
    await assert.rejects(
      () =>
        runWithMcpAccess(CARDS, () =>
          createPliantCard({ reference: "TB-2026-0082", nom: "Visa", plafond: 10 }, fakeAdmin(state), leaking)
        ),
      (err: unknown) => {
        assert.ok(err instanceof McpWriteError);
        assert.equal(err.message.includes(PAN), false);
        return true;
      }
    );
  });
  const blob = JSON.stringify(lines) + JSON.stringify(state.audits);
  assert.equal(blob.includes(PAN), false);
  assert.equal(state.audits.at(-1)?.outcome, "erreur");
  assert.equal(state.cards.length, 0);
});

test("le libellé Pliant porte le client, le nom saisi et la référence, pas le titulaire", async () => {
  const state = baseState();
  state.bookings[0] = { ...state.bookings[0], reference: "TB-2026-0088" };
  state.customers[0] = { id: CLIENT, first_name: "Andréa", last_name: "Bensaïd" };
  state.items.push({
    booking_id: BOOKING,
    kind: "hotel",
    title: "Phulay Bay",
    supplier: "Little Emperors",
    details: { hotel_name: "Phulay Bay" },
    lifecycle: "active",
  });
  const created = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0088", nom: "Visa", plafond: 10, prenom: "Andréa", nom_titulaire: "Dupont" },
      fakeAdmin(state),
      deps(state)
    )
  );
  const body = state.issued[0] as { label: string; purpose: string; customFirstName: string; customLastName: string };
  assert.equal(body.customFirstName, "Andrea");
  assert.equal(body.customLastName, "Dupont");
  assert.equal(body.customFirstName.includes("Bensaid"), false);
  assert.equal(body.customLastName.includes("Phulay"), false);
  assert.equal(body.label, "Bensaid – Visa – TB-2026-0088");
  assert.equal(body.purpose, "Bensaid – Visa · Phulay Bay – TB-2026-0088");
  assert.equal(body.label.includes("Phulay"), false);
  assert.equal(body.label.includes("Andr-a"), false);
  assert.equal(body.label.includes("Andrea"), false);
  if (!("cree" in created) || !created.cree) assert.fail("carte non créée");
  assert.equal(created.titulaire, "Andréa Dupont");
  assert.equal(state.cards[0]?.first_name, "Andréa");
  assert.equal(state.cards[0]?.last_name, "Dupont");
});

test("plusieurs hôtels : le nom Phulay Bay reste le libellé", async () => {
  const state = baseState();
  state.bookings[0] = { ...state.bookings[0], reference: "TB-2026-0088" };
  state.customers[0] = { id: CLIENT, first_name: "Andréa", last_name: "Bensaïd" };
  state.items.push(
    {
      booking_id: BOOKING,
      kind: "hotel",
      title: "Anantara Layan Phuket Resort",
      supplier: "Little Emperors",
      details: { hotel_name: "Anantara Layan Phuket Resort" },
      lifecycle: "active",
    },
    {
      booking_id: BOOKING,
      kind: "hotel",
      title: "Phulay Bay, a Ritz-Carlton Reserve",
      supplier: "Little Emperors",
      details: { hotel_name: "Phulay Bay, a Ritz-Carlton Reserve" },
      lifecycle: "active",
    }
  );
  await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0088", nom: "Phulay Bay", plafond: 10, prenom: "Andréa", nom_titulaire: "Dupont" },
      fakeAdmin(state),
      deps(state)
    )
  );
  const body = state.issued[0] as { label: string; purpose: string };
  assert.equal(body.label, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(body.purpose, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(body.label.includes("Anantara"), false);
});

test("bloquer_carte_pliant gèle puis rouvre la carte du dossier, sans numéro", async () => {
  const state = baseState();
  state.cards.push(card(), card({ id: "55555555-5555-4555-8555-555555555555", pliant_card_id: "pliant-hotel", label: "Hôtel" }));
  const choice = await runWithMcpAccess(CARDS, () =>
    blockPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
  );
  assert.equal("choix" in choice, true);
  assert.equal(state.locks.length, 0);

  const blocked = await runWithMcpAccess(CARDS, () =>
    blockPliantCard(
      { dossier_id: BOOKING, carte_id: "44444444-4444-4444-8444-444444444444" },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("bloquee" in blocked) || !blocked.bloquee) assert.fail("carte non gelée");
  assert.equal(blocked.statut, "bloquée");
  assert.equal("pan" in blocked, false);
  assert.deepEqual(state.locks, ["pliant-visa-1"]);
  assert.equal(state.unlocks.length, 0);
  assert.equal(state.cards[0]?.status, "locked");
  assert.equal(state.cards[1]?.status, "active");
  assert.equal(state.registry.at(-1)?.status, "locked");
  assert.equal(state.audits.at(-1)?.kind, "blocage");
  assert.equal(state.audits.at(-1)?.outcome, "ok");
  assert.equal(JSON.stringify(state.audits).includes(PAN), false);

  const opened = await runWithMcpAccess(CARDS, () =>
    blockPliantCard(
      { reference: "TB-2026-0082", carte_id: "pliant-visa-1", debloquer: true },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("debloquee" in opened) || !opened.debloquee) assert.fail("carte non rouverte");
  assert.equal(opened.statut, "active");
  assert.deepEqual(state.unlocks, ["pliant-visa-1"]);
  assert.equal(state.cards[0]?.status, "active");
  assert.equal(state.audits.at(-1)?.kind, "deblocage");
});

test("sans le jeton carte, ou si Pliant refuse, la carte reste active", async () => {
  const state = baseState();
  state.cards.push(card());
  await assert.rejects(
    () =>
      runWithMcpAccess({ actor: "amadeus", passport: true }, () =>
        blockPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
      ),
    (err: unknown) => err instanceof McpWriteError && /pas autorisé/.test(err.message)
  );
  assert.equal(state.locks.length, 0);
  assert.equal(state.cards[0]?.status, "active");
  assert.equal(state.audits[0]?.kind, "blocage");
  assert.equal(state.audits[0]?.outcome, "refuse");

  const failing = deps(state);
  failing.lock = async () => {
    throw new Error("Pliant n’a pas bloqué la carte.");
  };
  await assert.rejects(
    () => runWithMcpAccess(CARDS, () => blockPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), failing)),
    (err: unknown) => err instanceof McpWriteError && err.message === "Pliant n’a pas bloqué la carte."
  );
  assert.equal(state.cards[0]?.status, "active");
  assert.equal(state.audits.at(-1)?.outcome, "erreur");

  const stale = baseState();
  stale.cards.push(card());
  stale.failCardUpdate = true;
  const locking = deps(stale);
  await assert.rejects(
    () => runWithMcpAccess(CARDS, () => blockPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(stale), locking)),
    McpWriteError
  );
  assert.deepEqual(stale.locks, ["pliant-visa-1"]);
  assert.equal(stale.cards[0]?.status, "active");
  assert.equal(stale.registry.length, 0);
});

test("bloquer_carte_pliant accepte la carte connue seulement par le séjour", async () => {
  const state = baseState();
  state.stays.push({
    id: "stay-le",
    booking_id: BOOKING,
    phase: "confirmed",
    state: {
      pliantCardId: "5057d8a7-02d1-4afd-b792-f936f4e7c3bc",
      hotelName: "Sofitel Biarritz",
      sellCents: 18636,
      pliant: "issued",
    },
  });
  const missing = await runWithMcpAccess(CARDS, () =>
    blockPliantCard({ reference: "TB-2026-0082" }, fakeAdmin(state), deps(state))
  );
  assert.equal("introuvable" in missing, false);
  assert.equal("bloquee" in missing && missing.bloquee, true);
  assert.deepEqual(state.locks, ["5057d8a7-02d1-4afd-b792-f936f4e7c3bc"]);

  const again = baseState();
  again.stays.push(state.stays[0]);
  const byId = await runWithMcpAccess(CARDS, () =>
    blockPliantCard(
      { reference: "TB-2026-0082", carte_id: "5057d8a7-02d1-4afd-b792-f936f4e7c3bc" },
      fakeAdmin(again),
      deps(again)
    )
  );
  assert.equal("introuvable" in byId, false);
  assert.deepEqual(again.locks, ["5057d8a7-02d1-4afd-b792-f936f4e7c3bc"]);
});

test("trois_ds demande le 3DS frictionless, sans config _CC", async () => {
  const state = baseState();
  const value = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0082", nom: "Ryanair", plafond: "80", trois_ds: true },
      fakeAdmin(state),
      deps(state)
    )
  );
  if (!("cree" in value) || !value.cree) assert.fail("carte non créée");
  assert.equal(value.card_config, PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300);
  const body = state.issued[0] as { cardConfig: string };
  assert.equal(body.cardConfig, PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300);
  assert.equal(JSON.stringify(state.issued).includes("_CC"), false);

  const plain = baseState();
  const fallback = await runWithMcpAccess(CARDS, () =>
    createPliantCard(
      { reference: "TB-2026-0082", nom: "Hôtel", plafond: "10", trois_ds: false },
      fakeAdmin(plain),
      deps(plain)
    )
  );
  if (!("cree" in fallback) || !fallback.cree) assert.fail("carte non créée");
  assert.equal(fallback.card_config, "PLIANT_SINGLE_USE");
  assert.equal(JSON.stringify(plain.issued).includes("_CC"), false);
  assert.equal(JSON.stringify(plain.issued).includes(PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300), false);
});

test("creer_carte_pliant renvoie le cardConfig réellement émis", async () => {
  const state = baseState();
  const custom = deps(state);
  custom.issue = async (body) => {
    state.issued.push(body);
    return {
      cardId: "pliant-visa-1",
      cardConfig: "PLIANT_VIRTUAL_TRAVEL",
      avertissement: "Cartes voyage non activées sur le compte Pliant : 3DS possible.",
    };
  };
  const value = await runWithMcpAccess(CARDS, () =>
    createPliantCard({ reference: "TB-2026-0082", nom: "Visa", plafond: "10" }, fakeAdmin(state), custom)
  );
  if (!("cree" in value) || !value.cree) assert.fail("carte non créée");
  assert.equal(value.card_config, "PLIANT_VIRTUAL_TRAVEL");
  assert.match(String(value.avertissement), /3DS possible/);
  assert.equal("pan" in value, false);
});

test("TB-03 : TRAVELBA_MCP_GENERAL_CARDS=deny refuse le jeton général sur créer, lire et geler ; legacy et le jeton carte passent", async () => {
  const saved = {
    general: process.env.TRAVELBA_MCP_TOKEN,
    cards: process.env.TRAVELBA_MCP_CARD_TOKENS,
    mode: process.env.TRAVELBA_MCP_GENERAL_CARDS,
    vercel: process.env.VERCEL_ENV,
  };
  delete process.env.VERCEL_ENV;
  process.env.TRAVELBA_MCP_TOKEN = "general-token-value-0123";
  process.env.TRAVELBA_MCP_CARD_TOKENS = "cartes:card-token-value-0123";
  const warnings: string[] = [];
  resetGeneralCardWarnings();
  const originalWarn = console.warn;
  console.warn = (message?: unknown) => void warnings.push(String(message));
  try {
    // Mode transition (défaut) : rien ne casse, un avertissement part, sans secret.
    delete process.env.TRAVELBA_MCP_GENERAL_CARDS;
    const legacy = mcpAccessFromAuthorization("Bearer general-token-value-0123");
    if (!legacy) assert.fail("jeton général non reconnu");
    const legacyState = baseState();
    legacyState.cards.push(card());
    const legacyRead = await runWithMcpAccess(legacy, () =>
      readPliantCard({ dossier_id: BOOKING }, fakeAdmin(legacyState), deps(legacyState))
    );
    assert.equal("pan" in legacyRead, true);
    assert.equal(warnings.some((line) => /jeton général/.test(line)), true);
    assert.equal(warnings.join(" ").includes("general-token-value-0123"), false);
    assert.equal(warnings.join(" ").includes(PAN), false);

    // Fermeture.
    process.env.TRAVELBA_MCP_GENERAL_CARDS = "deny";
    const general = mcpAccessFromAuthorization("Bearer general-token-value-0123");
    const cardToken = mcpAccessFromAuthorization("Bearer card-token-value-0123");
    if (!general || !cardToken) assert.fail("jetons non reconnus");
    const state = baseState();
    state.cards.push(card());
    await assert.rejects(
      () => runWithMcpAccess(general, () => readPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))),
      (err: unknown) => err instanceof McpReadError && /pas autorisé/.test(err.message)
    );
    assert.equal(state.order.filter((step) => step === "secrets").length, 0);
    assert.equal(state.audits.at(-1)?.actor, "mcp");
    assert.equal(state.audits.at(-1)?.outcome, "refuse");
    await assert.rejects(
      () =>
        runWithMcpAccess(general, () =>
          createPliantCard({ dossier_id: BOOKING, nom: "Visa", plafond: 10 }, fakeAdmin(state), deps(state))
        ),
      (err: unknown) => err instanceof McpWriteError && /pas autorisé/.test(err.message)
    );
    await assert.rejects(
      () => runWithMcpAccess(general, () => blockPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))),
      (err: unknown) => err instanceof McpWriteError && /pas autorisé/.test(err.message)
    );
    assert.equal(state.issued.length, 0);
    const allowed = await runWithMcpAccess(cardToken, () =>
      readPliantCard({ dossier_id: BOOKING }, fakeAdmin(state), deps(state))
    );
    if (!("pan" in allowed)) assert.fail("le jeton carte doit lire");
    assert.equal(allowed.pan, PAN);
    assert.equal(state.audits.at(-1)?.actor, "cartes");
  } finally {
    console.warn = originalWarn;
    for (const [key, value] of [
      ["TRAVELBA_MCP_TOKEN", saved.general],
      ["TRAVELBA_MCP_CARD_TOKENS", saved.cards],
      ["TRAVELBA_MCP_GENERAL_CARDS", saved.mode],
      ["VERCEL_ENV", saved.vercel],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { isGeneralTokenCardAccess, mcpAccessFromAuthorization, mcpAuthorized, mcpSecret, resolveMcpAccess } from "./mcp-auth";
import { issueMcpApiKey } from "./mcp-api-key";

function withEnv(
  vercel: string | undefined,
  token: string | undefined,
  run: () => void,
  passport?: string,
  cards?: string
) {
  const previousVercel = process.env.VERCEL_ENV;
  const previousToken = process.env.TRAVELBA_MCP_TOKEN;
  const previousPassport = process.env.TRAVELBA_MCP_PASSPORT_TOKENS;
  const previousCards = process.env.TRAVELBA_MCP_CARD_TOKENS;
  if (vercel === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = vercel;
  if (token === undefined) delete process.env.TRAVELBA_MCP_TOKEN;
  else process.env.TRAVELBA_MCP_TOKEN = token;
  if (passport === undefined) delete process.env.TRAVELBA_MCP_PASSPORT_TOKENS;
  else process.env.TRAVELBA_MCP_PASSPORT_TOKENS = passport;
  if (cards === undefined) delete process.env.TRAVELBA_MCP_CARD_TOKENS;
  else process.env.TRAVELBA_MCP_CARD_TOKENS = cards;
  try {
    run();
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousVercel;
    if (previousToken === undefined) delete process.env.TRAVELBA_MCP_TOKEN;
    else process.env.TRAVELBA_MCP_TOKEN = previousToken;
    if (previousPassport === undefined) delete process.env.TRAVELBA_MCP_PASSPORT_TOKENS;
    else process.env.TRAVELBA_MCP_PASSPORT_TOKENS = previousPassport;
    if (previousCards === undefined) delete process.env.TRAVELBA_MCP_CARD_TOKENS;
    else process.env.TRAVELBA_MCP_CARD_TOKENS = previousCards;
  }
}

test("mcp refuses a missing token", () => {
  withEnv(undefined, "", () => {
    assert.equal(mcpAuthorized("Bearer anything"), false);
    assert.equal(mcpAuthorized(null), false);
  });
  withEnv(undefined, undefined, () => {
    assert.equal(mcpSecret(), "");
  });
});

test("mcp accepts only the exact bearer token", () => {
  withEnv(undefined, "secret", () => {
    assert.equal(mcpAuthorized("Bearer secret"), true);
    assert.equal(mcpAuthorized("Bearer other"), false);
    assert.equal(mcpAuthorized("secret"), false);
    assert.equal(mcpAuthorized(null), false);
  });
});

test("mcp preview ignores a production token", () => {
  withEnv("preview", "secret", () => {
    assert.equal(mcpSecret(), "");
    assert.equal(mcpAuthorized("Bearer secret"), false);
  });
  withEnv("preview", "general-token-value", () => {
    assert.equal(mcpAccessFromAuthorization("Bearer ticketing-token-ok"), null);
  }, "amadeus:ticketing-token-ok");
});

test("a named passport token is a separate grant", () => {
  withEnv(undefined, "general-token-value", () => {
    assert.deepEqual(mcpAccessFromAuthorization("Bearer ticketing-token-ok"), {
      actor: "amadeus",
      passport: true,
      cards: false,
      cards_create: false,
      cards_read: false,
    });
    assert.deepEqual(mcpAccessFromAuthorization("Bearer general-token-value"), {
      actor: "mcp",
      passport: false,
      cards: false,
      cards_create: true,
      cards_read: true,
    });
    assert.equal(mcpAuthorized("Bearer ticketing-token-ok"), true);
    assert.equal(mcpAccessFromAuthorization("Bearer nope"), null);
    assert.deepEqual(mcpAccessFromAuthorization("Bearer second-token-value!"), {
      actor: "billets",
      passport: true,
      cards: false,
      cards_create: false,
      cards_read: false,
    });
  }, "Amadeus:ticketing-token-ok, billets:second-token-value!");
});

test("passport grants ignore a short secret, the name mcp, and the general token", () => {
  withEnv(undefined, "general-token-value", () => {
    assert.equal(mcpAccessFromAuthorization("Bearer short"), null);
    assert.equal(mcpAccessFromAuthorization("Bearer ticketing-token-ok"), null);
    assert.deepEqual(mcpAccessFromAuthorization("Bearer general-token-value"), {
      actor: "mcp",
      passport: false,
      cards: false,
      cards_create: true,
      cards_read: true,
    });
  }, "amadeus:short,mcp:ticketing-token-ok,copie:general-token-value");
});

test("a card token is a separate grant from the passport token", () => {
  withEnv(
    undefined,
    "general-token-value",
    () => {
      assert.deepEqual(mcpAccessFromAuthorization("Bearer card-token-value!!"), {
        actor: "cartes",
        passport: false,
        cards: true,
        cards_create: true,
        cards_read: true,
      });
      assert.deepEqual(mcpAccessFromAuthorization("Bearer ticketing-token-ok"), {
        actor: "amadeus",
        passport: true,
        cards: false,
        cards_create: false,
        cards_read: false,
      });
      assert.equal(mcpAuthorized("Bearer card-token-value!!"), true);
      assert.equal(mcpAccessFromAuthorization("Bearer tiny"), null);
    },
    "amadeus:ticketing-token-ok",
    "cartes:card-token-value!!,bref:tiny,copie:general-token-value"
  );
  withEnv(
    undefined,
    "general-token-value",
    () => {
      assert.deepEqual(mcpAccessFromAuthorization("Bearer shared-token-value!"), {
        actor: "cartes",
        passport: true,
        cards: true,
        cards_create: true,
        cards_read: true,
      });
    },
    "amadeus:shared-token-value!",
    "cartes:shared-token-value!"
  );
  withEnv("preview", "general-token-value", () => {
    assert.equal(mcpAccessFromAuthorization("Bearer card-token-value!!"), null);
  }, undefined, "cartes:card-token-value!!");
});

test("une clé nominative est acceptée après les jetons d’environnement, et refusée si la recherche dit non", async () => {
  const issued = issueMcpApiKey();
  const staff = Object.freeze({
    actor: "raphael",
    passport: false as const,
    cards: false as const,
    staff: { id: "11111111-1111-4111-8111-111111111111", role: "admin", name: "Raphael", keyId: "22222222-2222-4222-8222-222222222222" },
  });
  await withEnvAsync(undefined, "general-token-value", async () => {
    assert.deepEqual(await resolveMcpAccess("Bearer general-token-value", async () => staff), {
      actor: "mcp",
      passport: false,
      cards: false,
      cards_create: true,
      cards_read: true,
    });
    assert.deepEqual(await resolveMcpAccess(`Bearer ${issued.token}`, async () => staff), staff);
    assert.equal(await resolveMcpAccess(`Bearer ${issued.token}`, async () => null), null);
    assert.equal(await resolveMcpAccess("Bearer autre-chose", async () => staff), null);
  });
  await withEnvAsync("preview", undefined, async () => {
    assert.equal(await resolveMcpAccess(`Bearer ${issued.token}`, async () => staff), null);
  });
});

function withEnvAsync(
  vercel: string | undefined,
  token: string | undefined,
  run: () => Promise<void>
) {
  const previousVercel = process.env.VERCEL_ENV;
  const previousToken = process.env.TRAVELBA_MCP_TOKEN;
  if (vercel === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = vercel;
  if (token === undefined) delete process.env.TRAVELBA_MCP_TOKEN;
  else process.env.TRAVELBA_MCP_TOKEN = token;
  return run().finally(() => {
    if (previousVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousVercel;
    if (previousToken === undefined) delete process.env.TRAVELBA_MCP_TOKEN;
    else process.env.TRAVELBA_MCP_TOKEN = previousToken;
  });
}

function withCardsMode(mode: string | undefined, run: () => void) {
  const previous = process.env.TRAVELBA_MCP_GENERAL_CARDS;
  if (mode === undefined) delete process.env.TRAVELBA_MCP_GENERAL_CARDS;
  else process.env.TRAVELBA_MCP_GENERAL_CARDS = mode;
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env.TRAVELBA_MCP_GENERAL_CARDS;
    else process.env.TRAVELBA_MCP_GENERAL_CARDS = previous;
  }
}

test("TB-03 transition : sans variable ou en legacy, le jeton général garde les cartes (aucune coupure au merge)", () => {
  for (const mode of [undefined, "", "legacy", "n’importe quoi"]) {
    withCardsMode(mode, () => {
      withEnv(undefined, "general-token-value", () => {
        const general = mcpAccessFromAuthorization("Bearer general-token-value");
        assert.equal(general?.actor, "mcp");
        assert.equal(general?.cards_create, true);
        assert.equal(general?.cards_read, true);
      });
    });
  }
});

test("TB-03 : avec TRAVELBA_MCP_GENERAL_CARDS=deny, le jeton général est refusé, le jeton carte et la clé tbk_ restent ouverts", async () => {
  await new Promise<void>((resolve, reject) => {
    withCardsMode("deny", () => {
      withEnv(
        undefined,
        "general-token-value",
        () => {
          try {
            const general = mcpAccessFromAuthorization("Bearer general-token-value");
            assert.equal(general?.actor, "mcp");
            assert.equal(general?.cards, false);
            assert.equal(general?.cards_create, false);
            assert.equal(general?.cards_read, false);
            assert.equal(mcpAuthorized("Bearer general-token-value"), true);
            assert.equal(isGeneralTokenCardAccess(general!), true);
            const card = mcpAccessFromAuthorization("Bearer card-token-value!!");
            assert.equal(card?.actor, "cartes");
            assert.equal(card?.cards_create, true);
            assert.equal(card?.cards_read, true);
            assert.equal(isGeneralTokenCardAccess(card!), false);
            resolve();
          } catch (error) {
            reject(error);
          }
        },
        undefined,
        "cartes:card-token-value!!"
      );
    });
  });
});

test("TB-03 : une clé tbk_ n’est jamais touchée par le mode du jeton général", async () => {
  const issued = issueMcpApiKey();
  const found = Object.freeze({
    actor: "raphael",
    passport: false as const,
    cards: false as const,
    cards_create: true,
    cards_read: true,
    staff: { id: "11111111-1111-4111-8111-111111111111", role: "admin", name: "Raphael", keyId: "22222222-2222-4222-8222-222222222222" },
  });
  const previous = process.env.TRAVELBA_MCP_GENERAL_CARDS;
  process.env.TRAVELBA_MCP_GENERAL_CARDS = "deny";
  try {
    const access = await resolveMcpAccess(`Bearer ${issued.token}`, async () => found);
    assert.deepEqual(access, found);
    assert.equal(isGeneralTokenCardAccess(access!), false);
  } finally {
    if (previous === undefined) delete process.env.TRAVELBA_MCP_GENERAL_CARDS;
    else process.env.TRAVELBA_MCP_GENERAL_CARDS = previous;
  }
});

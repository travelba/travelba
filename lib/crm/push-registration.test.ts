import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createPushRegistrar } from "./push-registration";

const VALID_TOKEN = "a".repeat(64);

function makeHarness(overrides?: {
  permission?: string;
  initialToken?: string;
  postResponses?: { ok: boolean; status: number }[];
}) {
  let persisted = overrides?.initialToken ?? VALID_TOKEN;
  let sessionCleared = 0;
  let defaultsEnabled = 0;
  let registerCalls = 0;
  const posts: string[] = [];
  const deletes: ({ all: true } | { token: string })[] = [];
  const errors: number[] = [];
  const queue = [...(overrides?.postResponses ?? [{ ok: true, status: 200 }])];

  const registrar = createPushRegistrar({
    ensurePermissionAndRegister: async () => {
      registerCalls += 1;
      return overrides?.permission ?? "granted";
    },
    loadToken: async () => persisted,
    persistToken: async (token) => {
      persisted = token;
    },
    clearSessionToken: () => {
      sessionCleared += 1;
    },
    postDevice: async (token) => {
      posts.push(token);
      return queue.shift() ?? { ok: true, status: 200 };
    },
    deleteDevice: async (payload) => {
      deletes.push(payload);
    },
    enableDefaultPreferences: async () => {
      defaultsEnabled += 1;
    },
    onPublishFailed: (status) => {
      errors.push(status);
    },
  });

  return {
    registrar,
    get posts() {
      return posts;
    },
    get deletes() {
      return deletes;
    },
    get errors() {
      return errors;
    },
    get sessionCleared() {
      return sessionCleared;
    },
    get defaultsEnabled() {
      return defaultsEnabled;
    },
    get registerCalls() {
      return registerCalls;
    },
  };
}

test("déconnexion puis reconnexion : réenregistre l’appareil même avec le même jeton APNs", async () => {
  const h = makeHarness({
    postResponses: [
      { ok: true, status: 200 },
      { ok: true, status: 200 },
    ],
  });

  assert.equal(await h.registrar.register(), true);
  assert.equal(h.posts.length, 1);
  assert.equal(h.registrar.isPublished(), true);

  // Navigation suivante sans force : pas de POST redondant.
  assert.equal(await h.registrar.register(), true);
  assert.equal(h.posts.length, 1);

  // Déconnexion : DELETE + effacement du marqueur de publication.
  await h.registrar.unregister(false);
  assert.deepEqual(h.deletes, [{ token: VALID_TOKEN }]);
  assert.equal(h.sessionCleared, 1);
  assert.equal(h.registrar.isPublished(), false);

  // Reconnexion : POST /api/client/devices repart bien.
  assert.equal(await h.registrar.register(), true);
  assert.equal(h.posts.length, 2);
  assert.equal(h.registrar.isPublished(), true);
  assert.equal(h.defaultsEnabled, 2);
});

test("échec 401 ou réseau : ne verrouille pas les tentatives suivantes", async () => {
  const h = makeHarness({
    postResponses: [
      { ok: false, status: 401 },
      { ok: false, status: 0 },
      { ok: true, status: 200 },
    ],
  });

  assert.equal(await h.registrar.register(), false);
  assert.equal(h.registrar.isPublished(), false);
  assert.deepEqual(h.errors, [401]);

  assert.equal(await h.registrar.register(), false);
  assert.equal(h.registrar.isPublished(), false);
  assert.deepEqual(h.errors, [401, 0]);

  assert.equal(await h.registrar.register(), true);
  assert.equal(h.registrar.isPublished(), true);
  assert.equal(h.posts.length, 3);
});

test("retour au premier plan (force: true) : réenvoie le jeton même déjà publié", async () => {
  const h = makeHarness({
    postResponses: [
      { ok: true, status: 200 },
      { ok: true, status: 200 },
    ],
  });

  assert.equal(await h.registrar.register(), true);
  assert.equal(h.posts.length, 1);

  assert.equal(await h.registrar.register({ force: true }), true);
  assert.equal(h.posts.length, 2);
  assert.equal(h.registerCalls, 2);
});

test("jeton invalide ou permission refusée : rien n’est publié", async () => {
  const denied = makeHarness({ permission: "denied" });
  assert.equal(await denied.registrar.register(), false);
  assert.equal(denied.posts.length, 0);

  const invalid = makeHarness({ initialToken: "pas-un-jeton" });
  assert.equal(await invalid.registrar.onTokenReceived("trop-court"), false);
  assert.equal(invalid.posts.length, 0);
});

test("boot.ts réenregistre les push au retour au premier plan (appStateChange et visibilitychange)", () => {
  const boot = readFileSync(join(process.cwd(), "lib/native/boot.ts"), "utf8");
  const client = readFileSync(join(process.cwd(), "lib/native/push-client.ts"), "utf8");
  assert.match(boot, /appStateChange[\s\S]*registerNativePush\(\{\s*force:\s*true\s*\}\)/);
  assert.match(boot, /visibilitychange[\s\S]*registerNativePush\(\{\s*force:\s*true\s*\}\)/);
  assert.match(client, /isIosNativeApp\(\)/);
  assert.match(client, /listenersPromise/);
});

test("jeton absent du stockage : attend l’événement registration puis publie", async () => {
  const posts: string[] = [];
  const diags: string[] = [];
  let waits = 0;
  const registrar = createPushRegistrar({
    ensurePermissionAndRegister: async () => "granted",
    loadToken: async () => "",
    persistToken: async () => {},
    clearSessionToken: () => {},
    postDevice: async (token) => {
      posts.push(token);
      return { ok: true, status: 200 };
    },
    deleteDevice: async () => {},
    enableDefaultPreferences: async () => {},
    waitForToken: async () => {
      waits += 1;
      return VALID_TOKEN;
    },
    diagnose: (d) => diags.push(d.step),
  });
  assert.equal(await registrar.register(), true);
  assert.equal(waits, 1);
  assert.equal(posts.length, 1);
  assert.ok(diags.includes("published"));
});

test("aucun jeton même après l’attente : rien n’est publié et le diagnostic le dit", async () => {
  const posts: string[] = [];
  const diags: string[] = [];
  const registrar = createPushRegistrar({
    ensurePermissionAndRegister: async () => "granted",
    loadToken: async () => "",
    persistToken: async () => {},
    clearSessionToken: () => {},
    postDevice: async (token) => {
      posts.push(token);
      return { ok: true, status: 200 };
    },
    deleteDevice: async () => {},
    enableDefaultPreferences: async () => {},
    waitForToken: async () => "",
    diagnose: (d) => diags.push(d.step),
  });
  assert.equal(await registrar.register(), false);
  assert.equal(posts.length, 0);
  assert.ok(diags.includes("token-missing"));
});

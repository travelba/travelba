import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET as appleAssociation } from "../../app/.well-known/apple-app-site-association/route";
import { nativeStaffGoogleCallbackTarget } from "./native-portal";

const TEAM = "X9FYJNAYD8";
const IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Capacitor TBA-iOS";

const CLIENT_CLAIMS = [
  { "/": "/connexion", comment: "connexion" },
  { "/": "/connexion/*" },
  { "/": "/mon-compte" },
  { "/": "/mon-compte/*" },
  { "/": "/auth/callback", "?": { staff: "google" }, exclude: true },
  { "/": "/auth/*" },
  { "/": "/e/*", comment: "lien court" },
  { "/": "/acces/*" },
];

function withoutSupabaseEnv() {
  const saved = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  return () => {
    restore("NEXT_PUBLIC_SUPABASE_URL", saved.url);
    restore("NEXT_PUBLIC_SUPABASE_ANON_KEY", saved.key);
    restore("SUPABASE_SERVICE_ROLE_KEY", saved.service);
  };
}

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("l’association Apple exclut le retour Google agence et garde les liens client", async () => {
  const saved = process.env.APPLE_TEAM_ID;
  try {
    delete process.env.APPLE_TEAM_ID;
    assert.equal((await appleAssociation()).status, 404);
    process.env.APPLE_TEAM_ID = "pas-une-equipe";
    assert.equal((await appleAssociation()).status, 404);

    process.env.APPLE_TEAM_ID = TEAM;
    const response = await appleAssociation();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /application\/json/);
    assert.match(response.headers.get("cache-control") || "", /max-age=3600/);
    const body = (await response.json()) as {
      applinks: { apps: unknown[]; details: { appIDs: string[]; components: unknown[] }[] };
    };
    assert.deepEqual(body.applinks.apps, []);
    assert.deepEqual(body.applinks.details[0]?.appIDs, [`${TEAM}.fr.travelba.client`]);
    assert.deepEqual(body.applinks.details[0]?.components, CLIENT_CLAIMS);
    const components = body.applinks.details[0]?.components as { "/": string; exclude?: boolean }[];
    const excluded = components.findIndex((item) => item.exclude === true);
    const auth = components.findIndex((item) => item["/"] === "/auth/*");
    assert.equal(excluded >= 0 && excluded < auth, true);
  } finally {
    restore("APPLE_TEAM_ID", saved);
  }
});

test("seul l’agent TBA-iOS sur staff=google est renvoyé vers le message application", () => {
  assert.equal(nativeStaffGoogleCallbackTarget("google", IOS), "/connexion?error=application");
  assert.equal(nativeStaffGoogleCallbackTarget("google", "TBA-iOS"), "/connexion?error=application");
  assert.equal(nativeStaffGoogleCallbackTarget("google", "Mozilla/5.0 (iPhone) Safari/605"), null);
  assert.equal(nativeStaffGoogleCallbackTarget("google", null), null);
  assert.equal(nativeStaffGoogleCallbackTarget(null, IOS), null);
  assert.equal(nativeStaffGoogleCallbackTarget("email", IOS), null);
  assert.equal(nativeStaffGoogleCallbackTarget("Google", IOS), null);
});

test("le callback iOS redirige avant toute lecture de session", async () => {
  const restoreEnv = withoutSupabaseEnv();
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    throw new Error("réseau interdit");
  };
  try {
    const { GET } = await import("../../app/auth/callback/route");
    const response = await GET(
      new Request("https://travelba.fr/auth/callback?code=pkce&next=%2Fadmin&staff=google", {
        headers: { "user-agent": IOS },
      }),
    );
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://travelba.fr/connexion?error=application");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = original;
    restoreEnv();
  }
});

test("le proxy iOS redirige avant updateSession", async () => {
  const restoreEnv = withoutSupabaseEnv();
  try {
    const proxy = (await import("../../proxy")).default;
    const response = await proxy(
      new NextRequest("https://travelba.fr/auth/callback?code=pkce&staff=google&next=%2Fadmin", {
        headers: { "user-agent": IOS, accept: "text/html" },
      }),
    );
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://travelba.fr/connexion?error=application");
    assert.equal(response.headers.get("set-cookie"), null);
  } finally {
    restoreEnv();
  }
});

test("le garde-fou est branché avant la session, dans le callback et le proxy", () => {
  const callback = readFileSync(new URL("../../app/auth/callback/route.ts", import.meta.url), "utf8");
  const callbackBody = callback.slice(callback.indexOf("export async function GET"));
  const callbackGuard = callbackBody.indexOf("nativeStaffGoogleCallbackTarget");
  const createClient = callbackBody.indexOf("createClient()");
  assert.equal(callbackGuard >= 0 && createClient > callbackGuard, true);
  assert.equal(callbackBody.indexOf("exchangeCodeForSession") > callbackGuard, true);
  assert.equal(callbackBody.indexOf("signOut()") > callbackGuard, true);

  const proxy = readFileSync(new URL("../../proxy.ts", import.meta.url), "utf8");
  const routeBody = proxy.slice(proxy.indexOf("async function route"));
  const proxyGuard = routeBody.indexOf("nativeStaffGoogleCallbackTarget");
  const session = routeBody.indexOf("updateSession(request)");
  assert.equal(proxyGuard >= 0 && session > proxyGuard, true);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET as appleAssociation } from "../../app/.well-known/apple-app-site-association/route";
import { nativeStaffGoogleCallbackTarget } from "./native-portal";
import {
  STAFF_GOOGLE_CALLBACK_PATH,
  isAuthCallbackPath,
  isStaffGoogleCallbackPath,
  staffGoogleDefaultNext,
} from "./staff-google-callback";

const TEAM = "X9FYJNAYD8";
const IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Capacitor TBA-iOS";
const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";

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

test("le retour Google agence est hors des chemins revendiqués par l’application", () => {
  assert.equal(STAFF_GOOGLE_CALLBACK_PATH, "/admin/auth/callback");
  assert.equal(isStaffGoogleCallbackPath("/admin/auth/callback"), true);
  assert.equal(isStaffGoogleCallbackPath("/auth/callback"), false);
  assert.equal(isAuthCallbackPath("/auth/callback"), true);
  assert.equal(isAuthCallbackPath("/admin/auth/callback"), true);
  assert.equal(isAuthCallbackPath("/admin/login"), false);
  assert.equal(staffGoogleDefaultNext("/admin/auth/callback", null), "/admin");
  assert.equal(staffGoogleDefaultNext("/auth/callback", "google"), "/admin");
  assert.equal(staffGoogleDefaultNext("/auth/callback", null), "/mon-compte");
});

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
    assert.equal(
      components.some((item) => item["/"].startsWith("/admin")),
      false,
    );
    assert.equal(
      components.some((item) => item["/"] === "/auth/callback" && item.exclude !== true),
      false,
    );
  } finally {
    restore("APPLE_TEAM_ID", saved);
  }
});

test("seul l’agent TBA-iOS sur le retour Google agence est renvoyé vers le message application", () => {
  assert.equal(nativeStaffGoogleCallbackTarget("google", IOS), "/connexion?error=application");
  assert.equal(nativeStaffGoogleCallbackTarget("google", "TBA-iOS"), "/connexion?error=application");
  assert.equal(nativeStaffGoogleCallbackTarget("google", SAFARI), null);
  assert.equal(nativeStaffGoogleCallbackTarget("google", null), null);
  assert.equal(nativeStaffGoogleCallbackTarget(null, IOS), null);
  assert.equal(nativeStaffGoogleCallbackTarget("email", IOS), null);
  assert.equal(nativeStaffGoogleCallbackTarget("Google", IOS), null);
  assert.equal(
    nativeStaffGoogleCallbackTarget(null, IOS, "/admin/auth/callback"),
    "/connexion?error=application",
  );
  assert.equal(nativeStaffGoogleCallbackTarget(null, SAFARI, "/admin/auth/callback"), null);
  assert.equal(nativeStaffGoogleCallbackTarget(null, IOS, "/auth/callback"), null);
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

    const staff = await import("../../app/admin/auth/callback/route");
    const dedicated = await staff.GET(
      new Request("https://travelba.fr/admin/auth/callback?code=pkce&next=%2Fadmin&staff=google", {
        headers: { "user-agent": IOS },
      }),
    );
    assert.equal(dedicated.status, 307);
    assert.equal(dedicated.headers.get("location"), "https://travelba.fr/connexion?error=application");
    assert.equal(dedicated.headers.get("set-cookie"), null);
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

    const dedicated = await proxy(
      new NextRequest("https://travelba.fr/admin/auth/callback?code=pkce&staff=google&next=%2Fadmin", {
        headers: { "user-agent": IOS, accept: "text/html" },
      }),
    );
    assert.equal(dedicated.status, 307);
    assert.equal(dedicated.headers.get("location"), "https://travelba.fr/connexion?error=application");
    assert.equal(dedicated.headers.get("set-cookie"), null);
  } finally {
    restoreEnv();
  }
});

test("Safari garde le code PKCE sur le retour Google dédié", async () => {
  const restoreEnv = withoutSupabaseEnv();
  try {
    const proxy = (await import("../../proxy")).default;
    // Pas de réécriture vers /auth/callback ni vers /admin/login : la requête atteint la session.
    await assert.rejects(
      () =>
        proxy(
          new NextRequest("https://travelba.fr/admin/auth/callback?code=pkce&staff=google&next=%2Fadmin", {
            headers: { "user-agent": SAFARI, accept: "text/html" },
          }),
        ),
      /Configuration Supabase manquante/,
    );
  } finally {
    restoreEnv();
  }
});

test("un code PKCE tombé sur le Site URL avec staff=google revient au callback agence", async () => {
  const restoreEnv = withoutSupabaseEnv();
  try {
    const proxy = (await import("../../proxy")).default;
    const response = await proxy(
      new NextRequest("https://travelba.fr/?code=pkce&staff=google&next=%2Fadmin", {
        headers: { "user-agent": SAFARI, accept: "text/html" },
      }),
    );
    assert.equal(response.status, 307);
    const location = new URL(response.headers.get("location") || "", "https://travelba.fr");
    assert.equal(location.pathname, "/admin/auth/callback");
    assert.equal(location.searchParams.get("code"), "pkce");
    assert.equal(location.searchParams.get("staff"), "google");
  } finally {
    restoreEnv();
  }
});

test("le garde-fou est branché avant la session, dans le callback et le proxy", () => {
  const callback = readFileSync(new URL("./auth-callback.ts", import.meta.url), "utf8");
  const callbackBody = callback.slice(callback.indexOf("export async function handleAuthCallback"));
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
  assert.equal(proxy.includes("isAuthCallbackPath(path)"), true);

  const login = readFileSync(new URL("../../app/admin/login/page.tsx", import.meta.url), "utf8");
  assert.equal(login.includes("STAFF_GOOGLE_CALLBACK_PATH"), true);
  assert.equal(login.includes('"/auth/callback"'), false);

  const middleware = readFileSync(new URL("../supabase/middleware.ts", import.meta.url), "utf8");
  const adminBlock = middleware.slice(middleware.indexOf("if (isAdmin)"));
  const publicCallback = adminBlock.indexOf("isStaffGoogleCallbackPath(pathname)");
  const loginGate = adminBlock.indexOf("!user && !isAdminLogin");
  assert.equal(publicCallback >= 0 && loginGate > publicCallback, true);
});

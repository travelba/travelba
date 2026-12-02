import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { NextResponse } from "next/server";
import {
  applyAuthCallbackCookies,
  authCallbackErrorPath,
  authCallbackOrigin,
  authCallbackRedirect,
} from "./auth-callback";

const root = join(import.meta.dirname, "../..");

function headers(map: Record<string, string>) {
  return { get: (name: string) => map[name] || map[name.toLowerCase()] || null };
}

test("l’origine du callback suit l’hôte public, pas NEXT_PUBLIC_SITE_URL", () => {
  const preview = "travelba-git-staff-liens-hotels-recherche-auto-travelba.vercel.app";
  assert.equal(
    authCallbackOrigin({
      url: "https://travelba.fr/auth/callback?code=pkce",
      headers: headers({
        "x-forwarded-host": preview,
        "x-forwarded-proto": "https",
      }),
    }),
    `https://${preview}`,
  );
  assert.equal(
    authCallbackOrigin({
      url: "https://travelba.fr/auth/callback?code=pkce",
      headers: headers({
        "x-forwarded-host": "travelba.fr",
        "x-forwarded-proto": "https",
      }),
    }),
    "https://travelba.fr",
  );
});

test("un échec d’échange renvoie à la connexion, les cookies d’Auth sont sur la redirection", () => {
  assert.equal(authCallbackErrorPath("/admin/reglages/liens-hotels"), "/admin/login?error=auth");
  assert.equal(authCallbackErrorPath("/mon-compte"), "/connexion?error=auth");
  const response = authCallbackRedirect("https://travelba-git-staff-liens-hotels-recherche-auto-travelba.vercel.app", "/admin/login?error=auth", [
    { name: "sb-ref-auth-token", value: "session", options: { path: "/", sameSite: "lax" } },
  ]);
  assert.equal(
    response.headers.get("location"),
    "https://travelba-git-staff-liens-hotels-recherche-auto-travelba.vercel.app/admin/login?error=auth",
  );
  assert.match(response.headers.get("set-cookie") || "", /sb-ref-auth-token=session/);
  const empty = NextResponse.redirect("https://travelba.fr/admin");
  applyAuthCallbackCookies(empty, []);
  assert.equal(empty.headers.get("set-cookie"), null);
});

test("la route échange le code, pose les cookies sur la réponse et n’utilise pas l’URL de prod", () => {
  const route = readFileSync(join(root, "app/auth/callback/route.ts"), "utf8");
  assert.match(route, /authCallbackOrigin/);
  assert.match(route, /createAuthCallbackClient/);
  assert.match(route, /authCallbackRedirect/);
  assert.match(route, /exchangeCodeForSession/);
  assert.match(route, /échange de session impossible/);
  assert.equal(route.includes("NEXT_PUBLIC_SITE_URL"), false);
  assert.doesNotMatch(route, /url\.origin/);
});

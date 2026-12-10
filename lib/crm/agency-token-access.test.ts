import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { agencySessionDecision, googleCheckApplies, isTokenAuthPath } from "./agency-auth-policy";
import { mcpAccessFromAuthorization } from "./mcp-auth";

/**
 * TB-04 — Exigence de Benjamin : ZÉRO blocage de Grok Bot (serveur MCP, jetons MCP), de l’API par clés `tbk_`,
 * des webhooks et des crons. Le contrôle Google et la session de 12 h ne visent que les sessions navigateur.
 */

const PASSWORD = [{ method: "password", timestamp: 1 }];
const NOW = 1_800_000_000;

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

test("TB-04 : MCP, cron, webhooks et WhatsApp sont des accès par jeton, jamais contrôlés", () => {
  for (const path of [
    "/api/mcp",
    "/api/mcp/",
    "/api/mcp?x=1",
    "/api/cron/pliant-sync",
    "/api/webhooks/gmail",
    "/api/webhooks/ratehawk",
    "/api/whatsapp/inbound",
  ]) {
    assert.equal(isTokenAuthPath(path), true, path);
    assert.equal(googleCheckApplies({ path }), false, path);
    // Même en mode enforce, avec une session « mot de passe » et un rôle admin : laissé passer.
    for (const mode of ["log", "enforce"] as const) {
      const decision = agencySessionDecision({ role: "admin", amr: PASSWORD, appMetadata: {}, mode, path, nowSeconds: NOW });
      assert.deepEqual(decision, { verdict: "allow", reason: null }, `${mode} ${path}`);
    }
  }
  for (const path of ["/admin", "/admin/dossiers", "/api/admin/clients", "/api/mcpx", "/api/cronjob"]) {
    assert.equal(isTokenAuthPath(path), false, path);
  }
});

test("TB-04 : le proxy n’envoie pas /api/mcp, /api/cron ni /api/webhooks dans la garde agence ni le middleware de session", () => {
  const proxy = readFileSync("proxy.ts", "utf8");
  const gateLine = proxy.split("\n").find((line) => line.includes("return gateAgencyApi(request)"));
  assert.ok(gateLine !== undefined);
  const condition = proxy.match(/if \((path\.startsWith\("\/api\/admin"\)[^)]*\)[^{]*)\{\s*return gateAgencyApi\(request\);/);
  assert.ok(condition, "la garde agence ne vise que /api/admin et deux routes de connexion");
  assert.doesNotMatch(condition[1], /mcp|cron|webhooks|whatsapp/);
  // Les autres /api/ passent tout droit : pas de session Supabase lue, pas de contrôle Google.
  assert.match(proxy, /return gateAgencyApi\(request\);\s*\}\s*return NextResponse\.next\(\);/);
});

test("TB-04 : les routes MCP, cron et webhooks n’importent aucun contrôle de session agence", () => {
  const forbidden = /agency-session-guard|agency-gate|from "@\/lib\/crm\/auth"|lib\/supabase\/middleware|cookie-options/;
  const files = [
    ...filesUnder("app/api/mcp"),
    ...filesUnder("app/api/cron"),
    ...filesUnder("app/api/webhooks"),
    "lib/crm/mcp-auth.ts",
    "lib/crm/mcp-api-key.ts",
    "lib/crm/mcp-api-key-store.ts",
  ];
  assert.ok(files.length > 10);
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, "utf8"), forbidden, file);
  }
});

test("TB-04 : un jeton MCP reste accepté sans cookie ni session Google (la durée du cookie agence ne le touche pas)", () => {
  const previous = process.env.TRAVELBA_MCP_TOKEN;
  process.env.TRAVELBA_MCP_TOKEN = "test-mcp-token-for-tb04-0123456789abcdef";
  try {
    const access = mcpAccessFromAuthorization("Bearer test-mcp-token-for-tb04-0123456789abcdef");
    assert.ok(access, "le jeton MCP ouvre toujours le serveur MCP");
    assert.equal(mcpAccessFromAuthorization("Bearer mauvais"), null);
  } finally {
    if (previous === undefined) delete process.env.TRAVELBA_MCP_TOKEN;
    else process.env.TRAVELBA_MCP_TOKEN = previous;
  }
});

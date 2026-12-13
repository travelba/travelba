#!/usr/bin/env node
/**
 * TB-01 : rejoue les migrations sur un Postgres local vide, puis prouve que les fonctions des
 * liens courts /e/CODE refusent anon et refusent un lien révoqué, expiré ou épuisé.
 *
 *   MIGRATION_DB_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/check-entry-links.mjs
 *
 * Refuse un hôte Supabase. Crée une base jetable et la supprime à la fin.
 * N’applique rien sur la production.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const dir = join(root, "supabase", "migrations");
const shim = join(root, "scripts", "migration-fixtures", "supabase-shim.sql");
const table = join(root, "scripts", "migration-fixtures", "entry-links-table.sql");
const proof = join(root, "scripts", "check-entry-links.sql");
const fix = "20261207120000_entry_links_service_only.sql";
// Sur un socle nu, certaines migrations anciennes échouent (tables absentes). Celles des fonctions
// de liens courts doivent s’appliquer sans erreur.
const required = new Set(["20261009030000_partner_entry_link.sql", fix]);
const url = process.env.MIGRATION_DB_URL;

if (!url) {
  console.error("[entry-links] MIGRATION_DB_URL est obligatoire.");
  process.exit(1);
}
let parsed;
try {
  parsed = new URL(url);
} catch {
  console.error("[entry-links] MIGRATION_DB_URL illisible.");
  process.exit(1);
}
if (/supabase\.(co|com)$/i.test(parsed.hostname) || parsed.hostname.endsWith(".supabase.co")) {
  console.error("[entry-links] hôte Supabase refusé. Rien n’est appliqué.");
  process.exit(1);
}
if (spawnSync("psql", ["--version"]).status !== 0) {
  console.error("[entry-links] psql introuvable.");
  process.exit(1);
}

const dbName = `entry_links_${Date.now()}`;
const admin = new URL(url);
const test = new URL(url);
test.pathname = `/${dbName}`;

function psql(connection, args, { allowFail = false } = {}) {
  const result = spawnSync("psql", [connection.toString(), "-v", "ON_ERROR_STOP=1", "-q", ...args], {
    encoding: "utf8",
    env: { ...process.env, PGOPTIONS: "-c client_min_messages=warning" },
  });
  if (result.status !== 0 && !allowFail) {
    console.error(result.stderr || result.stdout);
    throw new Error(`psql a échoué : ${args.join(" ")}`);
  }
  return result;
}

psql(admin, ["-c", `create database ${dbName}`]);
let failed = false;
try {
  psql(test, ["-f", shim]);
  psql(test, ["-f", table]);
  const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  if (!files.includes(fix)) throw new Error(`${fix} absent`);
  const drift = [];
  for (const name of files) {
    const result = psql(test, ["-1", "-f", join(dir, name)], { allowFail: true });
    if (result.status !== 0) {
      drift.push(name);
      if (required.has(name)) {
        console.error(result.stderr || result.stdout);
        throw new Error(`${name} n’a pas pu être appliquée`);
      }
    }
  }
  if (drift.length) {
    console.log(`[entry-links] ${drift.length} migration(s) sans rapport incomplète(s) sur le socle nu.`);
  }
  psql(test, ["-1", "-f", join(dir, fix)]);
  console.log(`[entry-links] ${fix} : second passage OK`);
  psql(test, ["-f", proof]);
  console.log("[entry-links] OK : anon refusé, lien révoqué / expiré / épuisé refusé, compteur plafonné à 5.");
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  psql(admin, ["-c", `drop database if exists ${dbName} with (force)`], { allowFail: true });
}
if (failed) process.exit(1);

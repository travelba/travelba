#!/usr/bin/env node
/**
 * Rejoue les migrations sur un Postgres local vide, puis prouve
 * crm_shared_company_reprise : aperçu sans écriture, refus hors SIRET,
 * écriture limitée à 53049523300021.
 *
 *   MIGRATION_DB_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/check-reprise-siret.mjs
 *
 * Refuse un hôte Supabase. Crée une base jetable et la supprime à la fin.
 * N’applique rien sur la production.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const dir = join(root, "supabase", "migrations");
const fixtures = join(root, "scripts", "migration-fixtures");
const proof = join(root, "scripts", "check-reprise-siret.sql");
const createProof = join(root, "scripts", "check-creer-societe-partagee.sql");
const fix = "20261130160000_fix_reprise_siret_ambiguous.sql";
const createFn = "20261130170000_creer_societe_partagee.sql";
const url = process.env.MIGRATION_DB_URL;

if (!url) {
  console.error("[reprise-siret] MIGRATION_DB_URL est obligatoire.");
  process.exit(1);
}
let parsed;
try {
  parsed = new URL(url);
} catch {
  console.error("[reprise-siret] MIGRATION_DB_URL illisible.");
  process.exit(1);
}
if (/supabase\.(co|com)$/i.test(parsed.hostname) || parsed.hostname.endsWith(".supabase.co")) {
  console.error("[reprise-siret] hôte Supabase refusé. Rien n’est appliqué.");
  process.exit(1);
}
if (spawnSync("psql", ["--version"]).status !== 0) {
  console.error("[reprise-siret] psql introuvable.");
  process.exit(1);
}

const dbName = `reprise_siret_${Date.now()}`;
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
  psql(test, ["-f", join(fixtures, "supabase-shim.sql")]);
  const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  if (!files.includes(fix)) throw new Error(`${fix} absent`);
  if (!files.includes(createFn)) throw new Error(`${createFn} absent`);
  const drift = [];
  for (const name of files) {
    const result = psql(test, ["-1", "-f", join(dir, name)], { allowFail: true });
    if (result.status !== 0) {
      drift.push(name);
      if (name === fix || name === createFn || name === "20261130150000_shared_company_reprise_siret.sql" || name === "20261130121500_shared_company.sql") {
        console.error(result.stderr || result.stdout);
        throw new Error(`${name} n’a pas pu être appliquée`);
      }
    }
  }
  if (drift.length) {
    console.log(`[reprise-siret] ${drift.length} migration(s) antérieure(s) incomplète(s) sur le socle nu : ${drift.join(", ")}`);
  }
  psql(test, ["-1", "-f", join(dir, fix)]);
  console.log(`[reprise-siret] ${fix} : second passage OK`);
  psql(test, ["-1", "-f", join(dir, createFn)]);
  console.log(`[reprise-siret] ${createFn} : second passage OK`);
  psql(test, ["-f", proof]);
  console.log("[reprise-siret] OK : aperçu sans écriture, refus hors SIRET, écriture limitée à 53049523300021.");
  psql(test, ["-f", createProof]);
  console.log("[reprise-siret] OK : société sans SIRET (2 co-admins) et société avec SIRET (admin payeur + membre).");
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  psql(admin, ["-c", `drop database if exists ${dbName} with (force)`], { allowFail: true });
}
if (failed) process.exit(1);

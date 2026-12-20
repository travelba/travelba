import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const sql = readFileSync(join(root, "supabase/migrations/20261220143000_spouse_twin_traveler_match.sql"), "utf8");

test("la migration aligne spouse_shares_booking sur le premier prénom unique", () => {
  assert.match(sql, /create or replace function crm_private\.spouse_shares_booking/);
  assert.match(sql, /crm_private\.first_names_align/);
  assert.match(sql, /crm_private\.person_name_tokens/);
  assert.match(sql, /\(select count\(\*\) from given_hits\) = 1/);
  assert.match(sql, /TB-2026-0033/);
  assert.match(sql, /me\.birth_date = p\.birth_date/);
  assert.match(sql, /t\.usage_name/);
  assert.match(sql, /t\.birth_date/);
  assert.equal(sql.includes("drop policy"), false);
});

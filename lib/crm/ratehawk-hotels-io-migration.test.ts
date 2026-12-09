import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const sql = readFileSync(
  join(process.cwd(), "supabase/migrations/20261209080000_ratehawk_hotels_io.sql"),
  "utf8"
);

test("la migration Ratehawk se joue à la main, hors transaction", () => {
  assert.match(sql, /à jouer à la main/i);
  assert.match(sql, /CREATE INDEX CONCURRENTLY/i);
  assert.match(sql, /ne pas passer par `supabase db push`/i);
  assert.match(sql, /crm_ratehawk_hotels_name_trgm/);
  assert.match(sql, /gin_trgm_ops/);
  assert.match(sql, /drop index concurrently if exists public\.crm_ratehawk_hotels_name_idx/i);
  assert.match(sql, /drop index concurrently if exists public\.crm_ratehawk_hotels_region_idx/i);
  assert.match(sql, /autovacuum_vacuum_scale_factor = 0\.02/);
  assert.match(sql, /autovacuum_vacuum_threshold = 5000/);
  assert.match(sql, /content_hash text/);
  assert.match(sql, /crm_agency_alerts_kind_created_idx/);
  assert.equal(/drop column[^;]*\braw\b/i.test(sql), false);
});

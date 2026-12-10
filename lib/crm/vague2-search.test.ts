import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EMAIL_INBOX_COUNT_SELECT, EMAIL_INBOX_COUNT_SELECT_BASE } from "./admin-badges";
import { parseDirectoryPage, searchSurfaceMissing } from "./directory-query";
import { planCoordinateBackfill } from "./ratehawk/content";

const searchSql = readFileSync("supabase/migrations/20261210160000_vague2_recherche.sql", "utf8");
const ratehawkSql = readFileSync("supabase/migrations/20261210161000_ratehawk_images_ext.sql", "utf8");

function suggestBody(sql: string) {
  const start = sql.indexOf("create or replace function public.crm_omnibar_suggest");
  const end = sql.indexOf("comment on function public.crm_omnibar_suggest");
  assert.ok(start > 0 && end > start);
  return sql.slice(start, end);
}

test("la barre lit le texte stocké, en une requête, et classe comme avant", () => {
  const body = suggestBody(searchSql);
  assert.match(body, /search_text like '%' \|\| tokens\[1\] \|\| '%'/);
  assert.match(body, /crm_private\.search_rank\(search_text, tokens\)/);
  assert.match(body, /crm_private\.search_rank\(b\.search_text, tokens\)/);
  assert.match(body, /crm_private\.search_rank\(p\.search_text, tokens\)/);
  assert.match(body, /crm_private\.search_rank\(t\.search_text, tokens\)/);
  assert.equal(body.split("fold_search(").length - 1, 2);
  assert.match(body, /'v', 2/);
  assert.match(body, /order by row\.rank, row\.last_name, row\.first_name/);
  assert.match(body, /order by row\.rank, row\.start_date desc nulls last/);
  assert.match(searchSql, /crm_customers_search_text_trgm/);
  assert.match(searchSql, /extensions\.gin_trgm_ops/);
  assert.match(searchSql, /crm_le_hotels_city_trgm/);
  assert.match(searchSql, /crm_le_hotels_hotel_name_trgm/);
  assert.match(searchSql, /crm_email_ingest_label_trgm/);
});

test("le compteur de la boîte ne charge pas le JSON", () => {
  assert.equal(/\bextract\b/.test(EMAIL_INBOX_COUNT_SELECT), false);
  assert.equal(/\bextract\b/.test(EMAIL_INBOX_COUNT_SELECT_BASE), false);
  assert.match(EMAIL_INBOX_COUNT_SELECT, /passenger_keys/);
  assert.match(EMAIL_INBOX_COUNT_SELECT, /subject/);
});

test("une page de recherche se lit, et l’ancienne base se reconnaît", () => {
  assert.deepEqual(parseDirectoryPage({ total: 2, rows: [{ id: "a", rank: 0 }, { id: "b", rank: 1 }] }), {
    total: 2,
    hits: [
      { id: "a", rank: 0 },
      { id: "b", rank: 1 },
    ],
  });
  assert.equal(parseDirectoryPage(null), null);
  assert.equal(searchSurfaceMissing({ code: "PGRST202", message: "crm_customer_directory" }), true);
  assert.equal(searchSurfaceMissing({ code: "42501", message: "refusé" }), false);
});

test("la recherche staff passe par l’index, et le filtre veille ne heurte pas la colonne", () => {
  const fix = readFileSync("supabase/migrations/20261210170000_search_index_plan.sql", "utf8");
  assert.equal(fix.includes("security invoker"), false);
  assert.match(fix, /security definer/);
  assert.match(fix, /not hold_only or c\.on_hold/);
  assert.match(fix, /hold_only := coalesce\(on_hold, false\)/);
  assert.match(fix, /if not crm_private\.is_staff\(\)/);
});

test("RateHawk ne supprime pas le JSON et ne le recopie pas en entier", () => {
  assert.equal(/drop column\s+(if exists\s+)?raw/i.test(ratehawkSql), false);
  assert.match(ratehawkSql, /images_ext/);
  assert.match(ratehawkSql, /crm_ratehawk_copy_images_ext/);
  assert.match(ratehawkSql, /least\(greatest\(coalesce\(batch_size, 200\), 0\), 500\)/);
  assert.equal((ratehawkSql.match(/set images_ext/g) || []).length, 1);
  assert.match(ratehawkSql, /for update skip locked/);
});

test("le rattrapage de point lit les colonnes, et encore le JSON s’il est là", () => {
  const fromColumns = planCoordinateBackfill([
    { hid: 1, latitude: 48.86, longitude: 2.33 },
    { hid: 2, latitude: null, longitude: null },
    { hid: 3, coord_absent: true, latitude: 1, longitude: 2 },
  ]);
  assert.deepEqual(fromColumns.copied, [{ hid: 1, latitude: 48.86, longitude: 2.33 }]);
  assert.deepEqual(fromColumns.read, [2]);
  const fromRaw = planCoordinateBackfill([{ hid: 4, raw: { latitude: 41.01, longitude: 28.97 } }]);
  assert.deepEqual(fromRaw.copied, [{ hid: 4, latitude: 41.01, longitude: 28.97 }]);
});

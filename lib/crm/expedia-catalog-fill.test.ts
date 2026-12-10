import assert from "node:assert/strict";
import test from "node:test";
import { PRODUCTION_SUPABASE_REF, STAGING_SUPABASE_REF } from "./preview-secrets";
import { expediaCacheGuard, expediaPropertyRows, readParisExpediaContent } from "./hotel-providers/expedia-catalog-fill";

test("le cache Expedia refuse la production et un environnement qui n’est pas le test", () => {
  assert.match(expediaCacheGuard({ NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }) || "", /test/);
  assert.match(
    expediaCacheGuard({
      NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co`,
      EXPEDIA_RAPID_ENV: "test",
    }) || "",
    /production/
  );
  assert.equal(
    expediaCacheGuard({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      EXPEDIA_RAPID_ENV: "test",
    }),
    null
  );
  assert.match(
    expediaCacheGuard({
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      EXPEDIA_RAPID_ENV: "test",
    }) || "",
    /test/
  );
  assert.equal(
    expediaCacheGuard({
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_SUPABASE_REF}.supabase.co`,
      EXPEDIA_RAPID_ENV: "test",
    }),
    null
  );
  assert.match(
    expediaCacheGuard({
      VERCEL_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co`,
      EXPEDIA_RAPID_ENV: "test",
    }) || "",
    /production/
  );
});

test("une réponse sans nom n’invente pas de fiche", async () => {
  assert.equal(expediaPropertyRows([]).length, 0);
  const empty = await readParisExpediaContent(async () => ({ data: { paris: { id: "1", name: "Paris", type: "city" } }, transactionId: "t" }));
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.requested, 0);

  const filled = await readParisExpediaContent(async (path) => {
    if (path === "/regions") {
      return {
        data: [{ id: "par", name: "Paris", type: "city", property_ids: ["11", "11"] }],
        transactionId: "t",
      };
    }
    return {
      data: {
        "11": { property_id: "11", name: "Ritz Paris", address: { line_1: "15 Place Vendôme", city: "Paris", country_code: "FR" } },
        "12": { property_id: "12", name: "   " },
      },
      transactionId: "t",
    };
  });
  assert.equal(filled.requested, 1);
  assert.equal(filled.rows.length, 1);
  assert.equal(filled.rows[0]?.name, "Ritz Paris");
  assert.equal(filled.rows[0]?.city, "Paris");
});

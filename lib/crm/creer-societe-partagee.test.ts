import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MCP_TOOLS } from "./mcp-registry";
import { creerSocietePartagee } from "./shared-company-mcp";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("creer_societe_partagee : aperçu par défaut, écriture seulement si dry_run false", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: { ok: true, apercu: args.p_dry_run !== false, ecrit: args.p_dry_run === false }, error: null };
    },
  };
  const preview = await creerSocietePartagee(
    {
      nom: "  Nilos Financial Services Ltd. ",
      lignes: ["33333333-3333-4333-8333-333333333303", "33333333-3333-4333-8333-333333333303"],
      membres: [
        { client_id: "11111111-1111-4111-8111-111111111101", role: "co_admin" },
        { client_id: "22222222-2222-4222-8222-222222222202", role: "co_admin" },
      ],
    },
    admin as never
  );
  assert.equal(preview.ok, true);
  assert.equal(calls[0]?.name, "crm_creer_societe_partagee");
  assert.equal(calls[0]?.args.p_dry_run, true);
  assert.equal(calls[0]?.args.p_siret, null);
  assert.deepEqual(calls[0]?.args.p_lignes, ["33333333-3333-4333-8333-333333333303"]);
  const wrote = await creerSocietePartagee(
    {
      nom: "Holding Test",
      siret: "81234567800019",
      membres: [{ client_id: "66666666-6666-4666-8666-666666666606", role: "admin_payeur" }],
      dry_run: false,
    },
    admin as never
  );
  assert.equal(wrote.ecrit, true);
  assert.equal(calls[1]?.args.p_dry_run, false);
  const tool = MCP_TOOLS.find((item) => item.name === "creer_societe_partagee");
  assert.equal(tool?.write, true);
  assert.match(tool?.description || "", /dry_run true par défaut/);
  assert.match(tool?.description || "", /administrateurs/);
  const sql = readFileSync(join(root, "supabase/migrations/20261130170000_creer_societe_partagee.sql"), "utf8");
  assert.match(sql, /p_dry_run boolean default true/);
  assert.match(sql, /#variable_conflict use_column/);
  assert.doesNotMatch(sql, /set\s+visible_to_client/i);
  assert.doesNotMatch(sql, /insert\s+into\s+public\.crm_transactions/i);
  assert.match(sql, /grant execute on function public\.crm_creer_societe_partagee\(text, text, uuid\[\], jsonb, boolean\) to service_role/);
});

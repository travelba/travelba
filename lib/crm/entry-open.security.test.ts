import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();

/** TB-01 : le lien court ne se lit jamais avec la clé publique. */
test("entry-open : aucun appel des fonctions de lien court avec la clé publique", () => {
  const source = readFileSync(join(root, "lib/crm/entry-open.ts"), "utf8");
  assert.doesNotMatch(source, /\.rpc\(\s*["']crm_read_entry_link["']/);
  assert.doesNotMatch(source, /\.rpc\(\s*["']crm_mark_entry_opened["']/);
  assert.doesNotMatch(source, /entryReader/);
});

test("aucun code client ne passe par anon pour les liens courts", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
        const text = readFileSync(path, "utf8");
        if (/crm_read_entry_link|crm_mark_entry_opened/.test(text)) offenders.push(path);
      }
    }
  };
  for (const dir of ["app", "lib", "components", "mobile"]) {
    try {
      walk(join(root, dir));
    } catch {
      /* dossier absent */
    }
  }
  assert.deepEqual(offenders, []);
});

test("migrations : la dernière définition des fonctions de lien court retire anon", () => {
  const dir = join(root, "supabase", "migrations");
  const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  for (const fn of ["crm_read_entry_link", "crm_mark_entry_opened"]) {
    const last = files.filter((name) => readFileSync(join(dir, name), "utf8").includes(`function public.${fn}(`)).at(-1);
    assert.ok(last, `${fn} introuvable`);
    const sql = readFileSync(join(dir, last), "utf8");
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\(text\\) from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn}\\(text\\) to service_role;`));
    assert.doesNotMatch(sql, new RegExp(`grant execute on function public\\.${fn}\\(text\\) to[^;]*anon`));
    assert.match(sql, /revoked_at is not null/);
  }
});

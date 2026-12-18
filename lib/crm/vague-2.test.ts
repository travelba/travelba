import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readAdminJson, isAbortError } from "./admin-json";
import { autoAttachGaveUp, autoAttachNeedsCardChoice, hasCardChoiceMark, markCardChoice, AUTO_ATTACH_ATTEMPT_CAP } from "./email-auto-stop";
import { dedupeIdentityDeadlines, identityHolderLabel, splitIdentityDeadlines } from "./identity-deadlines";
import { omnibarHotelHits, raceOmnibarRpc, OMNIBAR_RPC_BUDGET_MS } from "./omnibar";
import { pliantLimitShouldReread } from "./pliant-tx";
import { noteRevolutAccountMissing, resetRevolutMissingAccounts, revolutAccountKnownMissing } from "./revolut-wire";
import { coverAttemptTimeout, COVER_GENERATE_BUDGET_MS } from "./cover-retouch";
import { coverWriteDir } from "./cover-file";

const root = join(process.cwd());

test("les pièces à échéance dédoublonnent la même personne et gardent deux dates", () => {
  const rows = dedupeIdentityDeadlines([
    { id: "a", customer_id: "c", companion_id: null, doc_type: "passport", expires_on: "2022-11-05", first_name: "Alexandra", last_name: "Arous", created_at: "2024-01-01" },
    { id: "b", customer_id: "c", companion_id: null, doc_type: "passport", expires_on: "2022-11-05", first_name: "Alexandra", last_name: "Arous", storage_path: "customers/c/p.pdf", created_at: "2024-02-01" },
    { id: "d", customer_id: "c", companion_id: null, doc_type: "passport", expires_on: "2024-09-29", first_name: "Benjamin", last_name: "Amar" },
    { id: "e", customer_id: "c", companion_id: null, doc_type: "passport", expires_on: "2024-11-27", first_name: "Benjamin", last_name: "Amar" },
    { id: "f", customer_id: "c", companion_id: "kid", doc_type: "passport", expires_on: "2022-11-05", first_name: "Noé", last_name: "Arous" },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["b", "f", "d", "e"]);
  const split = splitIdentityDeadlines(rows, "2026-12-18");
  assert.equal(split.rows.length, split.expired.length + split.upcoming.length);
  assert.equal(identityHolderLabel({ first_name: "Noé", last_name: "Arous" }, "Alexandra Arous"), "Noé Arous");
  assert.equal(identityHolderLabel({ first_name: "", last_name: "" }, "Alexandra Arous"), "Alexandra Arous");
});

test("un choix de carte arrête l’auto-rattachement, une autre erreur reste bornée", () => {
  assert.equal(autoAttachNeedsCardChoice("Plusieurs cartes correspondent (Hotel Novotel Monte Carlo, Hotel Novotel Monte Carlo)."), true);
  assert.equal(autoAttachNeedsCardChoice("Gmail 429"), false);
  const marked = markCardChoice([{ file: "billet.pdf", message: "Prix illisible" }]);
  assert.equal(hasCardChoiceMark(marked), true);
  assert.equal(markCardChoice(marked).length, marked.length);
  assert.equal(autoAttachGaveUp(AUTO_ATTACH_ATTEMPT_CAP - 1), false);
  assert.equal(autoAttachGaveUp(AUTO_ATTACH_ATTEMPT_CAP), true);
});

test("la barre d’hôtel ouvre le dossier, l’annuaire ne double pas le même nom", () => {
  const hits = omnibarHotelHits([
    { id: "le-1", name: "Hilton Paris Opera", city: "Paris", kind: "annuaire" },
    { id: "item-1", name: "Hilton Paris Opera", city: "Paris", bookingId: "22222222-2222-4222-8222-222222222222", reference: "TB-2026-0012", kind: "dossier" },
    { id: "le-2", name: "Hilton Garden Inn", city: "Lyon", kind: "annuaire" },
  ]);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].group, "hotels");
  assert.match(hits[0].href, /\/admin\/reservations\/22222222-2222-4222-8222-222222222222\?tab=voyage/);
  assert.match(hits[0].subtitle, /TB-2026-0012/);
  assert.match(hits[1].href, /\/admin\/reservations\?q=/);
  assert.match(hits[1].subtitle, /Annuaire/);
});

test("une fonction lente laisse la place au repli, une réponse arrivée reste", async () => {
  const late = await raceOmnibarRpc(new Promise(() => undefined), Promise.resolve());
  assert.equal(late.late, true);
  const ready = await raceOmnibarRpc(Promise.resolve("ok"), new Promise(() => undefined));
  assert.equal(ready.late, false);
  assert.equal(ready.result, "ok");
  assert.equal(OMNIBAR_RPC_BUDGET_MS <= 1_500, true);
});

test("un compte Revolut absent n’est plus redemandé", () => {
  resetRevolutMissingAccounts();
  assert.equal(revolutAccountKnownMissing("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), false);
  noteRevolutAccountMissing("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(revolutAccountKnownMissing("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), true);
  resetRevolutMissingAccounts();
});

test("un plafond qui ne correspond pas est relu une fois", () => {
  assert.equal(pliantLimitShouldReread({ ok: false }), true);
  assert.equal(pliantLimitShouldReread({ ok: true }), false);
});

test("une couverture n’écrit pas dans public sur Vercel et la génération est bornée", () => {
  const previous = process.env.VERCEL;
  process.env.VERCEL = "1";
  try {
    assert.equal(coverWriteDir().includes("travelba-covers"), true);
    assert.equal(coverWriteDir().includes("/public/covers"), false);
  } finally {
    if (previous == null) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  }
  assert.equal(coverAttemptTimeout(0, COVER_GENERATE_BUDGET_MS) > 0, true);
  assert.equal(coverAttemptTimeout(COVER_GENERATE_BUDGET_MS - 500, COVER_GENERATE_BUDGET_MS), 0);
  assert.equal(COVER_GENERATE_BUDGET_MS < 60_000, true);
  const source = readFileSync(join(root, "lib/crm/cover-retouch.ts"), "utf8");
  assert.equal(source.includes("90_000"), false);
});

test("une réponse admin en échec n’est pas lue comme un succès", async () => {
  const html = await readAdminJson(new Response("<html>502</html>", { status: 502, headers: { "content-type": "text/html" } }));
  assert.equal(html.ok, false);
  if (html.ok) return;
  assert.match(html.error, /n’a pas abouti/);
  const named = await readAdminJson<{ error?: string }>(
    new Response(JSON.stringify({ error: "Carte introuvable" }), { status: 404, headers: { "content-type": "application/json" } })
  );
  assert.equal(named.ok, false);
  if (named.ok) return;
  assert.equal(named.error, "Carte introuvable");
  const ok = await readAdminJson<{ id: string }>(new Response(JSON.stringify({ id: "a" }), { status: 200 }));
  assert.equal(ok.ok, true);
  assert.equal(isAbortError(Object.assign(new Error("aborted"), { name: "AbortError" })), true);
  assert.equal(isAbortError(new Error("réseau")), false);
});

test("l’enregistrement d’étape ne bloque plus sur les suites, RateHawk reste à Paris", () => {
  const route = readFileSync(join(root, "app/api/admin/bookings/[id]/items/route.ts"), "utf8");
  assert.match(route, /scheduleBookingDerived\(/);
  assert.equal(route.includes("await refreshBookingDerived"), false);
  const layout = readFileSync(join(root, "app/admin/layout.tsx"), "utf8");
  assert.match(layout, /preferredRegion = "dub1"/);
  const ratehawk = readFileSync(join(root, "app/api/admin/ratehawk/search/route.ts"), "utf8");
  assert.match(ratehawk, /preferredRegion = "cdg1"/);
  const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as { regions?: string[] };
  assert.deepEqual(vercel.regions, ["dub1", "cdg1"]);
  const uk = readFileSync(join(root, "lib/crm/uk-eta-run.ts"), "utf8");
  assert.match(uk, /UK_ETA_CRON_BUDGET_MS/);
  const files = readFileSync(join(root, "app/api/files/route.ts"), "utf8");
  assert.match(files, /isMissingStorageError\(error\)/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { customerPatchFromBody } from "./customer-patch";
import { customerPickOr } from "./customer-search";
import { gmailCooldownSeconds, gmailPushStatus, isGmailRateLimit } from "./gmail-rate";
import { readAllPages, POSTGREST_PAGE } from "./postgrest-page";
import { ratehawkSearchUi } from "./ratehawk/search-ui";
import { reglementChecklist } from "./reglement-checklist";

const root = join(process.cwd());

test("les pages PostgREST dépassent 1 000 lignes et s’arrêtent sur une page courte", async () => {
  const calls: number[] = [];
  const page = await readAllPages<number>((from) => {
    calls.push(from);
    const length = from === 0 ? POSTGREST_PAGE : 3;
    return Promise.resolve({ data: Array.from({ length }, (_, index) => from + index), error: null });
  });
  assert.deepEqual(calls, [0, POSTGREST_PAGE]);
  assert.equal(page.error, null);
  assert.equal(page.rows.length, POSTGREST_PAGE + 3);
  const failed = await readAllPages(() => Promise.resolve({ data: null, error: { message: "coupé" } }));
  assert.equal(failed.error, "coupé");
  assert.deepEqual(failed.rows, []);
});

test("le sélecteur client interroge le nom, la société, l’e-mail et le téléphone", () => {
  assert.equal(customerPickOr("   "), "");
  const named = customerPickOr("Hellequin");
  assert.match(named, /last_name\.ilike\.%Hellequin%/);
  assert.match(named, /company_name\.ilike\.%Hellequin%/);
  assert.match(named, /email\.ilike\.%Hellequin%/);
  const phone = customerPickOr("06 12 34 56 78");
  assert.match(phone, /phone\.ilike\.%612345678%/);
  assert.match(phone, /phone_secondary\.ilike\.%612345678%/);
});

test("une fiche s’enregistre sans e-mail, une adresse invalide est refusée", () => {
  const blank = customerPatchFromBody({ email: "", first_name: "Celia" }, { allowEmail: true });
  assert.equal(blank.error, undefined);
  assert.equal(blank.patch.email, null);
  assert.equal(blank.patch.first_name, "Celia");
  const invalid = customerPatchFromBody({ email: "pas-une-adresse" }, { allowEmail: true });
  assert.equal(invalid.error?.includes("valide"), true);
});

test("un 429 Gmail accuse réception et le délai est borné", () => {
  assert.equal(gmailPushStatus(429), 204);
  assert.equal(gmailPushStatus(500), 500);
  assert.equal(isGmailRateLimit({ status: 429 }), true);
  assert.equal(isGmailRateLimit(new Error("Gmail 429 /threads")), true);
  assert.equal(isGmailRateLimit(new Error("lecture")), false);
  assert.equal(gmailCooldownSeconds(null), 60);
  assert.equal(gmailCooldownSeconds(1), 60);
  assert.equal(gmailCooldownSeconds(120), 120);
  assert.equal(gmailCooldownSeconds(9_999), 15 * 60);
  assert.equal(gmailCooldownSeconds(null, 2), 120);
  assert.equal(gmailCooldownSeconds(null, 3), 240);
  assert.equal(gmailCooldownSeconds(null, 8), 15 * 60);
});

test("une recherche RateHawk en échec quitte le spinner", () => {
  assert.equal(ratehawkSearchUi("start").busy, "Recherche des disponibilités…");
  const http = ratehawkSearchUi("http", "");
  assert.equal(http.busy, null);
  assert.match(http.error || "", /Réessayez/);
  const network = ratehawkSearchUi("network");
  assert.equal(network.busy, null);
  assert.match(network.error || "", /n’a pas abouti/);
});

test("la recherche des paiements interrompue propose Réessayer", () => {
  const checks = reglementChecklist({
    payerKind: "personal",
    payerCompanyName: null,
    cardsTotal: 1,
    cardsPriced: 1,
    booking: { status: "confirmed", visible_to_client: true, include_in_ledger: true, client_settles_stay: false },
    costsToPoint: 0,
    costsSearch: "failed",
    invoice: { number: null, printed: false, marginStale: false },
  });
  assert.equal(checks.find((check) => check.id === "costs")?.retry, true);
});

test("le bureau hôtel appelle rpc sur le client, le cron s’arrête au 429, RateHawk ne lit pas raw", () => {
  const inbox = readFileSync(join(root, "lib/crm/hotel-inbox-load.ts"), "utf8");
  const bundle = inbox.slice(inbox.indexOf("async function hotelInboxFromBundle"), inbox.indexOf("export async function loadHotelInbox"));
  assert.match(bundle, /supabase\.rpc\("crm_hotel_desk_bundle"/);
  assert.equal(bundle.includes("const rpc"), false);
  assert.match(bundle, /catch/);
  const cron = readFileSync(join(root, "app/api/cron/gmail-ingest/route.ts"), "utf8");
  assert.match(cron, /if \(rateLimited\) return fallback/);
  assert.match(cron, /isGmailRateLimit/);
  const search = readFileSync(join(root, "app/api/admin/ratehawk/search/route.ts"), "utf8");
  assert.equal(search.includes("raw->images_ext"), false);
  assert.match(search, /preferredRegion = "cdg1"/);
  const fiche = readFileSync(join(root, "app/admin/clients/[id]/page.tsx"), "utf8");
  assert.match(fiche, /nouveau\?client=/);
  const editor = readFileSync(join(root, "components/admin/BookingEditor.tsx"), "utf8");
  assert.match(editor, /onRetryCosts=\{proposals\.retry\}/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  GMAIL_NIGHT_GAP_MS,
  gmailCronShouldRun,
  gmailNightQuiet,
  hotelArrivalSoon,
  hotelGuestInHouse,
  hotelThreadResyncWindowMs,
  hotelThreadSearchDue,
  hotelThreadSearchUrgent,
  isGmailNotFound,
  missingThreadKey,
  HOTEL_THREAD_REPLIED_MS,
  HOTEL_THREAD_WAIT_MS,
} from "./gmail-cadence";
import {
  emptyGmailBoxRate,
  gmailCooldownError,
  gmailCooldownSeconds,
  gmailStrikesAfterClean,
  gmailUntilAfterSuccess,
  isGmailCooldownSkip,
  isGmailRateLimit,
  nextGmailStrike,
} from "./gmail-rate";
import { parseStoredGmailId } from "./email-wave1";

const root = process.cwd();

test("la nuit Paris espace le cron, le jour le laisse toutes les 5 minutes", () => {
  const night = Date.parse("2026-12-30T22:10:00.000Z"); // 23:10 Paris
  const day = Date.parse("2026-12-30T10:10:00.000Z"); // 11:10 Paris
  assert.equal(gmailNightQuiet(night), true);
  assert.equal(gmailNightQuiet(day), false);
  assert.equal(gmailCronShouldRun(day, night), true);
  assert.equal(gmailCronShouldRun(night, null), true);
  assert.equal(gmailCronShouldRun(night, night - 5 * 60 * 1000), false);
  assert.equal(gmailCronShouldRun(night, night - GMAIL_NIGHT_GAP_MS), true);
  assert.equal(gmailCronShouldRun(night, night - (GMAIL_NIGHT_GAP_MS - 60_000)), true);
});

test("un fil hôtel déjà répondu attend une heure, le lien et l’arrivée restent au quart d’heure", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z");
  assert.equal(
    hotelThreadResyncWindowMs({ status: "replied", kind: "upgrade", checkIn: "2027-02-01", nowMs: now }),
    HOTEL_THREAD_REPLIED_MS
  );
  assert.equal(
    hotelThreadResyncWindowMs({ status: "sent", kind: "payment_link", checkIn: "2027-02-01", nowMs: now }),
    HOTEL_THREAD_WAIT_MS
  );
  assert.equal(
    hotelThreadResyncWindowMs({ status: "replied", kind: "precheckin", checkIn: "2026-12-31", nowMs: now }),
    HOTEL_THREAD_WAIT_MS
  );
  assert.equal(hotelArrivalSoon("2026-12-31", now), true);
  assert.equal(hotelArrivalSoon("2027-02-01", now), false);
  assert.equal(hotelGuestInHouse("2026-12-28", "2027-01-02", now), true);
  assert.equal(hotelGuestInHouse("2026-12-30", "2027-01-02", now), false);
  assert.equal(
    hotelThreadResyncWindowMs({
      status: "replied",
      kind: "precheckin",
      checkIn: "2026-12-28",
      checkOut: "2027-01-02",
      nowMs: now,
    }),
    HOTEL_THREAD_WAIT_MS
  );
  assert.equal(hotelThreadSearchUrgent({ status: "sent", kind: "payment_link", checkIn: "2027-02-01", nowMs: now }), true);
});

test("un fil déjà lié ne relance pas les recherches larges à chaque relecture", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z");
  assert.equal(hotelThreadSearchDue({ knownThreadCount: 0, lastSearchMs: now, nowMs: now, urgent: false }), true);
  assert.equal(
    hotelThreadSearchDue({ knownThreadCount: 1, lastSearchMs: now - 10 * 60 * 1000, nowMs: now, urgent: false }),
    false
  );
  assert.equal(
    hotelThreadSearchDue({ knownThreadCount: 1, lastSearchMs: now - 60 * 60 * 1000, nowMs: now, urgent: false }),
    true
  );
  assert.equal(
    hotelThreadSearchDue({ knownThreadCount: 1, lastSearchMs: now - 10 * 60 * 1000, nowMs: now, urgent: true }),
    false
  );
  assert.equal(
    hotelThreadSearchDue({ knownThreadCount: 1, lastSearchMs: now - 15 * 60 * 1000, nowMs: now, urgent: true }),
    true
  );
});

test("un fil benjamin se lit dans sa boîte, un 404 est reconnu", () => {
  const stored = parseStoredGmailId("mbox:benjamin@travelba.fr:abc123");
  assert.equal(stored.mailbox, "benjamin@travelba.fr");
  assert.equal(stored.gmailId, "abc123");
  assert.equal(missingThreadKey("thr1", stored.mailbox), "benjamin@travelba.fr:thr1");
  assert.equal(isGmailNotFound({ status: 404 }), true);
  assert.equal(isGmailNotFound(new Error("Gmail 404 /threads/x")), true);
  assert.equal(isGmailNotFound(new Error("Gmail 500 /threads/x")), false);
});

test("le délai 429 s’allonge, puis se reconnaît sans rappeler Gmail", () => {
  assert.equal(gmailCooldownSeconds(null, 1), 60);
  assert.equal(gmailCooldownSeconds(null, 4), 480);
  const skip = gmailCooldownError();
  assert.equal(isGmailRateLimit(skip), true);
  assert.equal(isGmailCooldownSkip(skip), true);
  const first = { until: 0, strikes: 0, last429At: 0 };
  assert.equal(nextGmailStrike(first, 1_000), 1);
  const burst = { until: 70_000, strikes: 1, last429At: 1_000 };
  assert.equal(nextGmailStrike(burst, 20_000), 1);
  assert.equal(nextGmailStrike(burst, 50_000), 2);
  assert.equal(gmailUntilAfterSuccess(70_000, 20_000), 70_000);
  assert.equal(gmailStrikesAfterClean(burst, 20_000), 1);
  assert.equal(gmailStrikesAfterClean({ ...burst, until: 0 }, 1_000 + 15 * 60 * 1000), 0);
  assert.equal(emptyGmailBoxRate().strikes, 0);
});

test("le client Gmail, le cron et les autres lecteurs respectent le délai partagé", () => {
  const gmail = readFileSync(join(root, "lib/crm/gmail.ts"), "utf8");
  const cron = readFileSync(join(root, "app/api/cron/gmail-ingest/route.ts"), "utf8");
  const hotel = readFileSync(join(root, "lib/crm/hotel-desk-run.ts"), "utf8");
  const arrival = readFileSync(join(root, "lib/crm/hotel-arrival-run.ts"), "utf8");
  const replies = readFileSync(join(root, "app/api/admin/hotel-replies/route.ts"), "utf8");
  const ingest = readFileSync(join(root, "lib/crm/email-ingest.ts"), "utf8");
  assert.match(gmail, /gmailCoolingDown/);
  assert.match(gmail, /rememberGmailCooldown/);
  assert.match(gmail, /noteGmailSuccess/);
  assert.match(gmail, /gmailPriorityActive/);
  assert.match(cron, /gmailCronShouldRun/);
  assert.match(cron, /gmailSafetyNetDue/);
  assert.match(cron, /allowHeadScan: safetyNet/);
  assert.match(cron, /backfillRecentGmailMessages\(30\)/);
  assert.match(cron, /processReceivedEmailIngest\(10\)/);
  assert.match(cron, /reason: "night"/);
  assert.match(hotel, /hotelThreadSearchDue/);
  assert.match(hotel, /gmailCoolingDown/);
  assert.match(hotel, /gmailThreadMissing/);
  assert.match(hotel, /checkOut/);
  assert.match(arrival, /gmailCooldownError/);
  assert.match(replies, /syncRecentHotelReplies/);
  assert.match(ingest, /if \(stored\.mailbox\) continue/);
  assert.match(ingest, /getThread\(threadId, meta\.mailbox\)/);
  const watch = readFileSync(join(root, "app/api/cron/gmail-watch-renew/route.ts"), "utf8");
  assert.match(watch, /withGmailPriority/);
  const mcp = readFileSync(join(root, "app/api/mcp/route.ts"), "utf8");
  assert.match(mcp, /withGmailPriority/);
  assert.match(mcp, /preferredRegion = "cdg1"/);
  const dashboard = readFileSync(join(root, "lib/crm/mcp-read.ts"), "utf8");
  assert.match(dashboard, /refreshStaleHotelThreads/);
});

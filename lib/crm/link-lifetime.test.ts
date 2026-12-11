import assert from "node:assert/strict";
import test from "node:test";
import { EXAMPLE_ACCESS_TOKEN, MAX_ACCESS_OPENS, accessLinkGate, deliverAccessResend, hashAccessToken } from "./access-resend";
import { MAX_ENTRY_OPENS, createEntryLink, entryLinkExpiresAt, entryReopenDecision } from "./entry-link";
import { fulfillFreshLink, freshLinkSentHtml, readFreshLinkFields } from "./fresh-link";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const EMAIL = "camille.exemple@travelba.fr";

test("un lien WhatsApp créé aujourd’hui et un jeton /acces se rouvrent après 24 h, avec ou sans session, et un renvoi ne tue pas l’ancien", async () => {
  const rows: Record<string, unknown>[] = [];
  const supabase = {
    from() {
      return {
        insert(row: Record<string, unknown>) {
          rows.push(row);
          return Promise.resolve({ error: null });
        },
      };
    },
  };
  const before = Date.now();
  const link = await createEntryLink(supabase as never, "https://travelba.fr", {
    tokenHash: "hash-de-test",
    otpType: "magiclink",
    nextPath: "/mon-compte",
    email: EMAIL,
    channel: "whatsapp",
  });
  assert.match(link, /^https:\/\/travelba\.fr\/e\/c\//);
  assert.equal(rows.length, 1);
  const written = Date.parse(String(rows[0].expires_at));
  assert.ok(written - before >= 30 * DAY - 5000);
  assert.ok(written - before <= 30 * DAY + 5000);
  assert.equal(rows[0].channel, "whatsapp");
  assert.equal(String(rows[0].email).includes(EMAIL), true);

  const created = new Date("2026-11-26T08:00:00.000Z");
  const stamped24h = new Date(created.getTime() + 24 * HOUR);
  const effective = entryLinkExpiresAt({
    channel: "whatsapp",
    created_at: created.toISOString(),
    expires_at: stamped24h.toISOString(),
  });
  const after24h = new Date(created.getTime() + 25 * HOUR);
  assert.equal(
    entryReopenDecision({
      now: after24h,
      expiresAt: effective,
      revokedAt: null,
      openCount: 0,
      hasSession: false,
      tokenValid: true,
    }),
    "open"
  );
  assert.equal(
    entryReopenDecision({
      now: after24h,
      expiresAt: effective,
      revokedAt: null,
      openCount: 1,
      hasSession: false,
      tokenValid: false,
    }),
    "regenerate"
  );
  assert.equal(
    entryReopenDecision({
      now: after24h,
      expiresAt: effective,
      revokedAt: null,
      openCount: 3,
      hasSession: true,
      tokenValid: false,
    }),
    "session"
  );
  assert.equal(
    entryReopenDecision({
      now: after24h,
      expiresAt: effective,
      revokedAt: null,
      openCount: MAX_ENTRY_OPENS,
      hasSession: false,
      tokenValid: true,
    }),
    "refuse"
  );

  const issued = new Date("2026-12-01T10:00:00.000Z");
  const accessExpires = new Date(issued.getTime() + 30 * DAY);
  let openCount = 0;
  const open = (at: Date, session: string | null, preview = false) =>
    accessLinkGate({
      tokenOk: true,
      alive: accessExpires.getTime() > at.getTime(),
      revoked: false,
      openCount,
      openRequested: true,
      previewBot: preview,
      sessionEmail: session,
      accountEmail: EMAIL,
    });
  assert.equal(open(issued, null, true), "preview");
  assert.equal(openCount, 0);
  assert.equal(open(issued, null), "open");
  openCount = 1;
  const nextDay = new Date(issued.getTime() + 25 * HOUR);
  assert.equal(open(nextDay, null), "open");
  openCount = 2;
  assert.equal(open(nextDay, EMAIL), "same");
  openCount = MAX_ACCESS_OPENS;
  assert.equal(open(nextDay, null), "refuse");
  assert.equal(open(nextDay, EMAIL), "same");
  assert.equal(
    accessLinkGate({
      tokenOk: true,
      alive: false,
      revoked: true,
      openCount: 1,
      openRequested: true,
      previewBot: false,
      sessionEmail: EMAIL,
      accountEmail: EMAIL,
    }),
    "refuse"
  );

  const stored: string[] = [];
  const revoked: string[] = [];
  const first = await deliverAccessResend(
    {
      customerId: "11111111-1111-4111-8111-111111111111",
      email: EMAIL,
      firstName: "Camille",
      phone: null,
      token: EXAMPLE_ACCESS_TOKEN,
      staffId: null,
      actor: "agence",
    },
    {
      async insertToken(row) {
        stored.push(row.tokenHash);
        return true;
      },
      async revokeHash(hash) {
        revoked.push(hash);
      },
      async send() {
        return { ok: true, sid: "SM1" };
      },
      async remember() {
        return true;
      },
      async audit() {
        return undefined;
      },
    }
  );
  const secondToken = "exempleAcces30joursExempleAcces30joursExYYY";
  const second = await deliverAccessResend(
    {
      customerId: "11111111-1111-4111-8111-111111111111",
      email: EMAIL,
      firstName: "Camille",
      phone: null,
      token: secondToken,
      staffId: null,
      actor: "agence",
    },
    {
      async insertToken(row) {
        stored.push(row.tokenHash);
        return true;
      },
      async revokeHash(hash) {
        revoked.push(hash);
      },
      async send() {
        return { ok: true, sid: "SM2" };
      },
      async remember() {
        return true;
      },
      async audit() {
        return undefined;
      },
    }
  );
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepEqual(revoked, []);
  assert.equal(stored[0], hashAccessToken(EXAMPLE_ACCESS_TOKEN));
  assert.equal(stored[1], hashAccessToken(secondToken));
  assert.notEqual(stored[0], stored[1]);
  assert.equal(JSON.stringify(stored).includes(EXAMPLE_ACCESS_TOKEN), false);
});

test("la page morte envoie un nouveau lien par e-mail, pas pour un robot, et n’écrit ni l’adresse ni le jeton", async () => {
  const fields = readFreshLinkFields({ origine: "entree", code: "K7MQ2PX4" });
  assert.deepEqual(fields, { kind: "entree", secret: "K7MQ2PX4" });
  assert.equal(readFreshLinkFields({ origine: "acces", jeton: "court" }), null);

  const sentTo: string[] = [];
  const note = (email: string) => {
    sentTo.push(email);
  };
  const preview = await fulfillFreshLink(
    { kind: "entree", secret: "K7MQ2PX4", previewBot: true, limited: false, blocked: false },
    {
      async resolveEmail() {
        return EMAIL;
      },
      async sendEmail(email: string) {
        note(email);
        return true;
      },
    }
  );
  assert.equal(preview.sent, false);
  assert.deepEqual(sentTo, []);

  const opened = await fulfillFreshLink(
    { kind: "acces", secret: EXAMPLE_ACCESS_TOKEN, previewBot: false, limited: false, blocked: false },
    {
      async resolveEmail() {
        return EMAIL;
      },
      async sendEmail(email: string) {
        note(email);
        return true;
      },
    }
  );
  assert.equal(opened.sent, true);
  assert.deepEqual(sentTo, [EMAIL]);
  assert.equal(opened.html.includes(EMAIL), false);
  assert.equal(opened.html.includes(EXAMPLE_ACCESS_TOKEN), false);
  assert.match(opened.html, /nouveau lien/i);
  assert.match(opened.html, /\/connexion/);
  assert.equal(opened.html.includes("IATA"), false);
  assert.equal(opened.html.includes("#ff"), false);
  assert.equal(freshLinkSentHtml().includes(EMAIL), false);

  const unknown = await fulfillFreshLink(
    { kind: "entree", secret: "K7MQ2PX4", previewBot: false, limited: false, blocked: false },
    {
      async resolveEmail() {
        return null;
      },
      async sendEmail() {
        note("nope");
        return true;
      },
    }
  );
  assert.equal(unknown.sent, false);
  assert.equal(unknown.html, opened.html);
  assert.deepEqual(sentTo, [EMAIL]);
});

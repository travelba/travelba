import assert from "node:assert/strict";
import { test } from "node:test";
import { departureIsUrgent, inWhatsappWindow, nextWhatsappWindowOpen, whatsappSendAllowed } from "./whatsapp-hours";

test("la fenêtre WhatsApp est 9 h 00 – 20 h 30 heure locale", () => {
  assert.equal(inWhatsappWindow(new Date("2026-12-20T08:00:00Z"), "Europe/Paris"), true);
  assert.equal(inWhatsappWindow(new Date("2026-12-20T07:59:00Z"), "Europe/Paris"), false);
  assert.equal(inWhatsappWindow(new Date("2026-12-20T19:30:00Z"), "Europe/Paris"), true);
  assert.equal(inWhatsappWindow(new Date("2026-12-20T19:31:00Z"), "Europe/Paris"), false);
  assert.equal(inWhatsappWindow(new Date("2026-12-19T02:24:00Z"), "Europe/Paris"), false);
});

test("hors fenêtre, le prochain envoi est 9 h 00 locales", () => {
  const next = nextWhatsappWindowOpen(new Date("2026-12-19T02:24:00Z"), "Europe/Paris");
  assert.equal(next.toISOString(), "2026-12-19T08:00:00.000Z");
  const evening = nextWhatsappWindowOpen(new Date("2026-12-20T20:00:00Z"), "Europe/Paris");
  assert.equal(evening.toISOString(), "2026-12-21T08:00:00.000Z");
});

test("un départ dans moins de 12 h passe hors fenêtre", () => {
  const now = new Date("2026-12-20T02:00:00Z");
  assert.equal(departureIsUrgent("2026-12-20T10:00:00Z", now), true);
  assert.equal(departureIsUrgent("2026-12-21T10:00:00Z", now), false);
  assert.equal(
    whatsappSendAllowed({ now, zone: "Europe/Paris", departureAt: "2026-12-20T10:00:00Z" }),
    true
  );
  assert.equal(whatsappSendAllowed({ now, zone: "Asia/Ho_Chi_Minh" }), true);
});

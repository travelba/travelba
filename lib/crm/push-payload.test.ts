import assert from "node:assert/strict";
import { test } from "node:test";
import { appSupportsBadge, buildApnsAlertPayload, cleanAppVersion, pushCategoryFor, safePushImageUrl } from "./push-payload";
import { pushActionTarget } from "./push-actions";

test("charge simple : rien de plus que l’alerte", () => {
  const payload = buildApnsAlertPayload({ title: "T", body: "B", url: "/mon-compte" });
  assert.deepEqual(payload, { aps: { alert: { title: "T", body: "B" }, sound: "default" }, url: "/mon-compte" });
});

test("image : mutable-content et URL gardée", () => {
  const payload = buildApnsAlertPayload({
    title: "T",
    body: "B",
    url: "/mon-compte/reservations/TB-2026-0001",
    imageUrl: "https://travelba.fr/api/covers/lisbonne?w=960",
    category: "TBA_TRIP",
    badge: 3,
    interruption: "time-sensitive",
    threadId: "TB-2026-0001",
    ticketUrl: "/mon-compte/reservations/TB-2026-0001?onglet=pieces",
  }) as { aps: Record<string, unknown>; image?: string; ticketUrl?: string };
  assert.equal(payload.aps["mutable-content"], 1);
  assert.equal(payload.aps.category, "TBA_TRIP");
  assert.equal(payload.aps.badge, 3);
  assert.equal(payload.aps["interruption-level"], "time-sensitive");
  assert.equal(payload.aps["thread-id"], "TB-2026-0001");
  assert.equal(payload.image, "https://travelba.fr/api/covers/lisbonne?w=960");
  assert.equal(payload.ticketUrl, "/mon-compte/reservations/TB-2026-0001?onglet=pieces");
});

test("image refusée : http, hôte inconnu, identifiants", () => {
  assert.equal(safePushImageUrl("http://travelba.fr/a.jpg"), null);
  assert.equal(safePushImageUrl("https://evil.example/a.jpg"), null);
  assert.equal(safePushImageUrl("https://u:p@travelba.fr/a.jpg"), null);
  const payload = buildApnsAlertPayload({ title: "T", body: "B", url: "/mon-compte", imageUrl: "https://evil.example/a.jpg" }) as {
    aps: Record<string, unknown>;
  };
  assert.equal(payload.aps["mutable-content"], undefined);
});

test("lien du billet hors portail ignoré, pastille bornée", () => {
  const payload = buildApnsAlertPayload({ title: "T", body: "B", url: "/mon-compte", ticketUrl: "https://x.y", badge: 5000 }) as {
    aps: Record<string, unknown>;
    ticketUrl?: string;
  };
  assert.equal(payload.ticketUrl, undefined);
  assert.equal(payload.aps.badge, 999);
});

test("catégories", () => {
  assert.equal(pushCategoryFor("messages"), "TBA_MESSAGE");
  assert.equal(pushCategoryFor("payment"), "TBA_PAYMENT");
  assert.equal(pushCategoryFor("travel"), "TBA_TRIP");
  assert.equal(pushCategoryFor("documents"), "TBA_TRIP");
});

test("boutons : billet, conseiller, règlement, corps", () => {
  const data = { url: "/mon-compte/reservations/TB-2026-0001", ticketUrl: "/mon-compte/reservations/TB-2026-0001?pieces=1" };
  assert.equal(pushActionTarget("tap", data), "/mon-compte/reservations/TB-2026-0001");
  assert.equal(pushActionTarget("OPEN_TICKET", data), "/mon-compte/reservations/TB-2026-0001?pieces=1");
  assert.equal(pushActionTarget("OPEN_TICKET", { url: "/mon-compte" }), "/mon-compte");
  assert.equal(pushActionTarget("REPLY_ADVISOR", data), "/mon-compte/messages");
  assert.equal(pushActionTarget("OPEN_PAYMENT", data), "/mon-compte/transactions");
  assert.equal(pushActionTarget("dismiss", data), null);
  assert.equal(pushActionTarget("tap", { url: "https://evil.example" }), null);
});

test("pastille : seulement 1.6 et plus", () => {
  assert.equal(appSupportsBadge(null), false);
  assert.equal(appSupportsBadge("1.5"), false);
  assert.equal(appSupportsBadge("1.6"), true);
  assert.equal(appSupportsBadge("1.10.2"), true);
  assert.equal(appSupportsBadge("2.0"), true);
  assert.equal(cleanAppVersion("1.6; drop"), null);
});

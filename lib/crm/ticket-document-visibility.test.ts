import assert from "node:assert/strict";
import { test } from "node:test";
import { documentVisibleOnDeposit, isTicketDocument } from "./ticket-document-visibility";

test("un billet de train ou d’avion est visible par défaut", () => {
  assert.equal(isTicketDocument({ kind: "carte d'embarquement", fileName: "PARIS_CHAMBERY.pdf" }), true);
  assert.equal(isTicketDocument({ kind: "billet", fileName: "e-ticket.pdf" }), true);
  assert.equal(isTicketDocument({ kind: "billet de train", fileName: "billet-train.pdf" }), true);
  assert.equal(isTicketDocument({ kind: "pdf", fileName: "SNCF-G54RVX.pdf", itemKind: "rail" }), true);
  assert.equal(isTicketDocument({ fileName: "carte-embarquement-AF7308.pdf" }), true);
  assert.equal(
    isTicketDocument({ kind: "pdf", fileName: "PARIS_GARE_DE_LYON-CHAMBERY_20-12-26.pdf", itemKind: "rail" }),
    true
  );
  assert.equal(documentVisibleOnDeposit({ kind: "carte d'embarquement" }), true);
  assert.equal(documentVisibleOnDeposit({ kind: "confirmation", fileName: "hotel.pdf" }), false);
});

test("une demande explicite de masquage gagne", () => {
  assert.equal(documentVisibleOnDeposit({ kind: "billet", requested: false }), false);
  assert.equal(documentVisibleOnDeposit({ kind: "confirmation", requested: true }), true);
});

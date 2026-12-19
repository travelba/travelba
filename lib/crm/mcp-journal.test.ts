import assert from "node:assert/strict";
import test from "node:test";
import { mcpWriteJournalDraft } from "./mcp-journal";

const DOSSIER = "11111111-1111-4111-8111-111111111111";

test("une écriture de clé nominative est au nom du membre sur le dossier", () => {
  const row = mcpWriteJournalDraft("creer_dossier", { dossier_id: DOSSIER }, "Raphael");
  assert.equal(row.action, "create");
  assert.equal(row.entityType, "dossier");
  assert.equal(row.entityId, DOSSIER);
  assert.equal(row.summary, "Dossier créé par Raphael.");
  const money = mcpWriteJournalDraft("crediter_revolut", {}, "Raphael");
  assert.equal(money.entityType, "finance");
  assert.match(money.summary, /par Raphael/);
  assert.equal(JSON.stringify(row).includes("tbk_"), false);
  const facture = mcpWriteJournalDraft("envoyer_facture", { dossier_id: DOSSIER }, "Raphael");
  assert.equal(facture.action, "send");
  assert.equal(facture.entityType, "dossier");
  assert.match(facture.summary, /Facture envoyée par Raphael/);
  const removed = mcpWriteJournalDraft("supprimer_client", {}, "Raphael");
  assert.equal(removed.action, "delete");
  assert.match(removed.summary, /Client supprimé/);
  const renamed = mcpWriteJournalDraft(
    "mettre_a_jour_accompagnant",
    { client_id: DOSSIER, numero: "12AB34567" },
    "Raphael"
  );
  assert.equal(renamed.action, "update");
  assert.equal(renamed.entityType, "client");
  assert.equal(renamed.entityId, DOSSIER);
  assert.equal(renamed.summary, "Accompagnateur modifié par Raphael.");
  assert.equal(JSON.stringify(renamed).includes("12AB34567"), false);
  const passport = mcpWriteJournalDraft("modifier_titulaire", { numero: "24CD67890" }, "Raphael");
  assert.equal(JSON.stringify(passport).includes("24CD67890"), false);
  const piece = mcpWriteJournalDraft("retirer_piece_dossier", { dossier_id: DOSSIER, confirmer: true }, "Raphael");
  assert.equal(piece.action, "delete");
  assert.match(piece.summary, /Pièce retirée du dossier par Raphael/);
  const back = mcpWriteJournalDraft(
    "retirer_piece_dossier",
    { dossier_id: DOSSIER, confirmer: true, restaurer: true },
    "Raphael"
  );
  assert.equal(back.action, "update");
  assert.match(back.summary, /Pièce remise sur le dossier par Raphael/);
  const passenger = mcpWriteJournalDraft("retirer_passager_vol", { dossier_id: DOSSIER, nom: "Cancellation Dte Change Reroute" }, "Raphael");
  assert.equal(passenger.action, "delete");
  assert.equal(passenger.entityId, DOSSIER);
  assert.match(passenger.summary, /Passager retiré de la carte vol par Raphael/);
  const changed = mcpWriteJournalDraft("changer_client_dossier", { dossier_id: DOSSIER }, "Raphael");
  assert.equal(changed.action, "update");
  assert.equal(changed.entityId, DOSSIER);
  assert.match(changed.summary, /Client du dossier changé par Raphael/);
});

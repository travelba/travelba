import assert from "node:assert/strict";
import test from "node:test";
import { rattacherMessageGmail, type GmailAttachEffects, type GmailIngestSnap } from "./mcp-gmail-attach";

const DOSSIER = "22222222-2222-4222-8222-222222222222";

function effects(calls: string[], row: GmailIngestSnap | null = null): GmailAttachEffects {
  return {
    async loadBooking() {
      calls.push("dossier");
      return { id: DOSSIER, reference: "TB-2026-0142", visible_to_client: true };
    },
    async findIngest() {
      calls.push("file");
      return row;
    },
    async peek() {
      calls.push("lecture");
      return { mailbox: "benjamin@travelba.fr", subject: "SynXis confirmation", from: "reservations@dolcehotelversailles.com" };
    },
    async capture() {
      calls.push("capture");
      return {
        id: "33333333-3333-4333-8333-333333333333",
        gmail_message_id: "18c0abc",
        status: "received",
        label: "manuel",
        subject: "SynXis confirmation",
        from_email: "reservations@dolcehotelversailles.com",
        extract: null,
      };
    },
    async ingest() {
      calls.push("ingest");
    },
    async attach(ingestId, bookingId, input) {
      calls.push(`depot:${ingestId}:${bookingId}:${String(input.cartes)}`);
      return { id: ingestId, statut: "attached", dossier_id: bookingId, pieces: 1, cartes: input.cartes !== false };
    },
  };
}

test("un message hors file reste un aperçu tant que confirmer n’est pas vrai", async () => {
  const calls: string[] = [];
  const preview = await rattacherMessageGmail(
    { message_id: "18c0abc", dossier_id: DOSSIER },
    effects(calls)
  );
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
  assert.equal(preview.envoye, false);
  assert.equal(preview.boite, "benjamin@travelba.fr");
  assert.equal(preview.deja_en_file, false);
  assert.equal(preview.visible_to_client, true);
  assert.equal(preview.visible_client_modifie, false);
  assert.equal(preview.pieces_masquees, true);
  assert.deepEqual(calls, ["dossier", "file", "lecture"]);
});

test("confirmer dépose le message sans envoi et sans changer la visibilité", async () => {
  const calls: string[] = [];
  const stored: GmailIngestSnap = {
    id: "33333333-3333-4333-8333-333333333333",
    gmail_message_id: "18c0abc",
    status: "parsed",
    label: null,
    subject: "Confirmation SynXis",
    from_email: "reservations@dolcehotelversailles.com",
    extract: { items: [] },
  };
  const result = await rattacherMessageGmail(
    { message_id: "18c0abc", reference: "TB-2026-0142", confirmer: true, cartes: false },
    effects(calls, stored)
  );
  assert.equal(result.ecrit, true);
  assert.equal(result.apercu, false);
  assert.equal(result.envoye, false);
  assert.equal(result.visible_client_modifie, false);
  assert.equal(result.visible_to_client, true);
  assert.equal(result.pieces_masquees, true);
  assert.equal(result.dossier_id, DOSSIER);
  assert.deepEqual(calls, ["dossier", "file", "depot:33333333-3333-4333-8333-333333333333:" + DOSSIER + ":false"]);
});

test("un message hors file est ingéré puis déposé, sans envoi", async () => {
  const calls: string[] = [];
  const result = await rattacherMessageGmail(
    { message_id: "18c0abc", dossier_id: DOSSIER, confirmer: true },
    effects(calls)
  );
  assert.equal(result.envoye, false);
  assert.equal(result.visible_client_modifie, false);
  assert.ok(calls.includes("capture"));
  assert.ok(calls.includes("ingest"));
  assert.ok(calls.some((call) => call.startsWith("depot:")));
});

test("un message absent des deux boîtes est refusé", async () => {
  const calls: string[] = [];
  const blank = effects(calls);
  blank.peek = async () => {
    calls.push("lecture");
    return null;
  };
  await assert.rejects(
    () => rattacherMessageGmail({ message_id: "introuvable", dossier_id: DOSSIER }, blank),
    /benjamin@travelba.fr/
  );
  assert.deepEqual(calls, ["dossier", "file", "lecture"]);
});

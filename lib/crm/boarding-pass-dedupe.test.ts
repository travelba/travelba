import assert from "node:assert/strict";
import test from "node:test";
import { boardingPassAlreadyDelivered, normalizeFlightNumber } from "./boarding-pass-dedupe";

const DOC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("VB 7067 et VB7067 sont le même vol", () => {
  assert.equal(normalizeFlightNumber("VB 7067"), "VB7067");
  assert.equal(normalizeFlightNumber("vb7067"), "VB7067");
});

test("même passager, même vol, autre PDF et autre libellé d’aéroport : déjà envoyé", () => {
  const rows = [
    {
      status: "sent",
      twilio_sid: "MMdeja",
      template_key: "carte_embarquement",
      created_at: "2026-12-26T17:24:50.000Z",
      body: "Bonjour Benjamin,\n\nVotre carte d’embarquement pour le vol VB 7067, sur le trajet Acapulco → Mexico (Felipe Ángeles), le 27/12/2026 à 11h08, siège 25B, est jointe à ce message.",
      payload: { document_id: DOC, page: 1 },
    },
  ];
  assert.equal(
    boardingPassAlreadyDelivered({
      rows,
      documentId: OTHER,
      flight: "VB 7067",
      firstName: "Benjamin",
      seat: "25B",
      now: Date.parse("2026-12-26T17:25:15.000Z"),
    }),
    true
  );
});

test("un autre siège du même vol n’est pas un doublon", () => {
  const rows = [
    {
      status: "read",
      template_key: "cartes_embarquement",
      body: "Voici la carte d’embarquement de Victoria pour le vol VB 7067, siège 25C.",
      payload: { document_id: DOC, prenom: "Victoria", flight: "VB 7067", siege: "25C" },
    },
  ];
  assert.equal(
    boardingPassAlreadyDelivered({
      rows,
      documentId: OTHER,
      flight: "VB7067",
      firstName: "Benjamin",
      seat: "25B",
    }),
    false
  );
});

test("la page déjà partie d’un PDF n’empêche pas les autres passagers", () => {
  assert.equal(
    boardingPassAlreadyDelivered({
      rows: [
        {
          status: "sent",
          twilio_sid: "SMpage",
          template_key: "carte_embarquement",
          dedupe_key: `carte-embarquement:${DOC}:1`,
          payload: { document_id: DOC, page: 1 },
        },
      ],
      documentId: DOC,
      flight: "TO 3004",
      firstName: "Léa",
      seat: "3A",
    }),
    false
  );
});

test("un envoi en échec ne bloque pas le suivant", () => {
  assert.equal(
    boardingPassAlreadyDelivered({
      rows: [
        {
          status: "failed",
          template_key: "carte_embarquement",
          payload: { document_id: DOC, flight: "TO 4711", prenom: "Elisa", siege: "24A" },
        },
      ],
      documentId: DOC,
      flight: "TO 4711",
      firstName: "Elisa",
      seat: "24A",
    }),
    false
  );
});

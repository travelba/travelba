import assert from "node:assert/strict";
import { test } from "node:test";
import { boardingPassAlreadySent, isBoardingPassDocument } from "./flight-ticket-send";

const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const PASS = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

test("un reçu de billet d’avion n’est pas une carte d’embarquement", () => {
  assert.equal(isBoardingPassDocument({ kind: "billet", fileName: "Billet_VN_Camille_Martin.pdf" }), false);
  assert.equal(isBoardingPassDocument({ kind: "carte d'embarquement", fileName: "BFE59D_VB6398_CUN_ACA.pdf" }), true);
});

test("la carte d’embarquement déjà partie est reconnue, le reçu de billet ne l’est pas", () => {
  const documents = [
    { id: PASS, itemId: ITEM, kind: "carte d'embarquement", fileName: "BFE59D_VB6398_CUN_ACA.pdf" },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1", itemId: ITEM, kind: "billet", fileName: "Billet_VB6398.pdf" },
  ];
  assert.equal(
    boardingPassAlreadySent({
      itemId: ITEM,
      flight: "VB 6398",
      documents,
      messages: [
        {
          status: "read",
          template_key: "carte_embarquement",
          body: "Votre carte d’embarquement pour le vol VB 6398",
          payload: { document_id: PASS },
        },
      ],
    }),
    true
  );
  assert.equal(
    boardingPassAlreadySent({
      itemId: ITEM,
      flight: "VB 6398",
      documents,
      messages: [
        {
          status: "sent",
          template_key: "train_billet",
          body: "Votre billet d’avion VB 6398",
          payload: { document_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" },
        },
      ],
    }),
    false
  );
});

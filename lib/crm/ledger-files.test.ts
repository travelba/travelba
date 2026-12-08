import assert from "node:assert/strict";
import test from "node:test";
import { filesForLedgerTransaction, looseInvoiceFiles } from "./ledger-files";

const hotel = {
  id: "doc-hotel",
  booking_item_id: "card-hotel",
  kind: "pdf",
  file_name: "confirmation.pdf",
  mime_type: "application/pdf",
  storage_path: "bookings/b1/confirmation.pdf",
};

const boarding = {
  id: "doc-bp",
  booking_item_id: "card-flight",
  kind: "carte d'embarquement",
  file_name: "embarquement.pdf",
  mime_type: "application/pdf",
  storage_path: "bookings/b1/embarquement.pdf",
};

const invoice = {
  id: "doc-facture",
  booking_item_id: null,
  kind: "facture",
  file_name: "facture.pdf",
  mime_type: "application/pdf",
  storage_path: "bookings/b1/facture.pdf",
};

test("une écriture de carte montre son justificatif et son reçu, pas la carte d’embarquement", () => {
  const files = filesForLedgerTransaction({
    transactionId: "tx-1",
    externalId: "booking:b1:item:card-hotel",
    receipt: { path: "bookings/b1/recu.pdf", fileName: "recu.pdf", mimeType: "application/pdf" },
    documents: [hotel, boarding, invoice],
    reference: "TB-2026-0001",
  });
  assert.deepEqual(
    files.map((file) => file.label),
    ["Reçu", "confirmation.pdf"]
  );
  assert.equal(files[0].path, "bookings/b1/recu.pdf");
});

test("la facture MB3M se pose sur l’écriture, une seule fois", () => {
  const files = filesForLedgerTransaction({
    transactionId: "tx-2",
    externalId: "booking:b1:item:card-hotel",
    documents: [hotel, invoice],
    pieces: [
      {
        transactionIds: ["tx-2"],
        documentId: "doc-facture",
        label: "Facture n° 4540",
        href: "/api/files?path=bookings%2Fb1%2Ffacture.pdf&inline=1",
      },
    ],
  });
  assert.equal(files.length, 2);
  assert.equal(files[1].label, "Facture n° 4540");
  assert.equal(files[1].id, "doc-facture");
});

test("une facture sans carte reste dans le dossier, pas sur une autre écriture", () => {
  const onFlight = filesForLedgerTransaction({
    transactionId: "tx-3",
    externalId: "booking:b1:item:card-flight",
    documents: [boarding, invoice],
  });
  assert.equal(onFlight.length, 0);
  const loose = looseInvoiceFiles({
    documents: [boarding, invoice],
    usedIds: onFlight.map((file) => file.id),
  });
  assert.equal(loose.length, 1);
  assert.equal(loose[0].label, "facture.pdf");
});

test("le justificatif lié par la carte source est celui de l’écriture", () => {
  const files = filesForLedgerTransaction({
    transactionId: "tx-4",
    externalId: "booking:b1:expense:card-fee",
    documents: [
      {
        id: "doc-fee",
        booking_item_id: null,
        kind: "pdf",
        file_name: "note.pdf",
        mime_type: "application/pdf",
        storage_path: "bookings/b1/note.pdf",
      },
    ],
    items: [{ id: "card-fee", source_document_id: "doc-fee" }],
  });
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "bookings/b1/note.pdf");
});

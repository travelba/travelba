import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LedgerExpenses } from "../../components/admin/LedgerExpenses";
import { TransactionFiles } from "../../components/admin/TransactionFiles";
import type { CrmTransaction } from "./types";

test("un justificatif s’ouvre et se télécharge sans URL signée", () => {
  const html = renderToStaticMarkup(
    createElement(TransactionFiles, {
      files: [
        {
          id: "recu",
          path: "bookings/b1/recu.pdf",
          fileName: "recu.pdf",
          mimeType: "application/pdf",
          label: "Reçu",
          shareText: "Bonjour, je vous transmets une pièce du dossier.",
        },
      ],
    })
  );
  assert.match(html, /Aperçu de Reçu/);
  assert.match(html, />Télécharger</);
  assert.match(html, /\/api\/files\?/);
  assert.doesNotMatch(html, /supabase\.co/);
});

test("la dépense du dossier reprend la source et le justificatif", () => {
  const row = {
    id: "tx",
    customer_id: "c1",
    booking_id: "b1",
    direction: "debit",
    kind: "booking",
    amount: 120,
    currency: "EUR",
    occurred_on: "2026-12-01",
    label: "Hôtel",
    source: "pliant",
    external_id: "booking:b1:item:h",
    status: "posted",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  } as CrmTransaction;
  const html = renderToStaticMarkup(
    createElement(LedgerExpenses, {
      rows: [row],
      names: new Map([["c1", "Ada Martin"]]),
      billingCompanies: [],
      showSource: true,
      showStatus: true,
      files: {
        tx: [
          {
            id: "doc",
            path: "bookings/b1/hotel.pdf",
            fileName: "hotel.pdf",
            mimeType: "application/pdf",
            label: "confirmation.pdf",
            shareText: "Bonjour",
          },
        ],
      },
    })
  );
  assert.match(html, /Hôtel/);
  assert.match(html, /Pliant/);
  assert.match(html, /Comptabilisé/);
  assert.match(html, /confirmation\.pdf/);
  assert.match(html, /Télécharger/);
});

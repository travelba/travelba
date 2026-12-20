import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { documentLabel } from "./carnet";
import {
  BOOKING_ATTACH_OPTIONS,
  bookingDocumentKind,
  bookingDocumentKindLabel,
} from "./booking-document-kind";
import { attachBookingDocument } from "./booking-document-write";
import type { CrmBookingDocument } from "./types";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const BOOKING = "11111111-1111-4111-8111-111111111111";

function piece(kind: string, fileName: string): CrmBookingDocument {
  return {
    id: "doc-1",
    booking_id: BOOKING,
    kind,
    file_name: fileName,
    mime_type: "application/pdf",
    storage_path: `bookings/${BOOKING}/test.pdf`,
    visible_to_client: false,
    created_at: "2026-12-18T00:00:00.000Z",
  };
}

test("chaque type du formulaire est enregistré et relu en français", () => {
  for (const option of BOOKING_ATTACH_OPTIONS) {
    assert.equal(bookingDocumentKind(option.value), option.value);
    assert.equal(bookingDocumentKind(option.label), option.value);
    assert.equal(bookingDocumentKindLabel(option.value), option.label);
  }
  assert.equal(bookingDocumentKind(""), "other");
  assert.equal(bookingDocumentKindLabel("pdf"), "Confirmation");
  assert.equal(bookingDocumentKindLabel("image"), "Confirmation");
  assert.equal(bookingDocumentKindLabel("invoice"), "Facture");
  assert.equal(documentLabel(piece("confirmation", "test-audit.pdf"), []), "Confirmation · test-audit.pdf");
  assert.equal(documentLabel(piece("other", "test-audit.pdf"), []), "Autre · test-audit.pdf");
  assert.notEqual(documentLabel(piece("confirmation", "test-audit.pdf"), []), "other · test-audit.pdf");
});

test("Confirmation est persistée et renvoyée, pas other", async () => {
  const inserted: Record<string, unknown>[] = [];
  const supabase = {
    from(table: string) {
      assert.equal(table, "crm_booking_documents");
      return {
        insert(row: Record<string, unknown>) {
          inserted.push(row);
          return {
            select() {
              return { single: async () => ({ data: { id: "doc-1", ...row }, error: null }) };
            },
          };
        },
      };
    },
  };
  const saved = await attachBookingDocument(supabase as never, {
    bookingId: BOOKING,
    kind: "Confirmation",
    file: { name: "test-audit.pdf", type: "application/pdf", size: 8, bytes: Buffer.from("%PDF-1.4") },
    upload: async () => undefined,
  });
  assert.equal("error" in saved, false);
  if ("error" in saved) return;
  assert.equal(inserted[0]?.kind, "confirmation");
  assert.equal(inserted[0]?.visible_to_client, false);
  assert.equal(saved.document.kind, "confirmation");
  assert.notEqual(saved.document.kind, "other");
  assert.equal(
    documentLabel(piece(String(saved.document.kind), "test-audit.pdf"), []),
    "Confirmation · test-audit.pdf"
  );
});

test("un billet déposé sans consigne est visible au client", async () => {
  const inserted: Record<string, unknown>[] = [];
  const supabase = {
    from(table: string) {
      assert.equal(table, "crm_booking_documents");
      return {
        insert(row: Record<string, unknown>) {
          inserted.push(row);
          return {
            select() {
              return { single: async () => ({ data: { id: "doc-2", ...row }, error: null }) };
            },
          };
        },
      };
    },
  };
  const saved = await attachBookingDocument(supabase as never, {
    bookingId: BOOKING,
    kind: "billet",
    file: { name: "billet-sncf.pdf", type: "application/pdf", size: 8, bytes: Buffer.from("%PDF-1.4") },
    upload: async () => undefined,
  });
  assert.equal("error" in saved, false);
  assert.equal(inserted[0]?.visible_to_client, true);
  const hidden = await attachBookingDocument(supabase as never, {
    bookingId: BOOKING,
    kind: "billet",
    visibleToClient: false,
    file: { name: "billet-sncf.pdf", type: "application/pdf", size: 8, bytes: Buffer.from("%PDF-1.4") },
    upload: async () => undefined,
  });
  assert.equal("error" in hidden, false);
  assert.equal(inserted[1]?.visible_to_client, false);
});

test("le formulaire envoie la valeur du type, pas le libellé Confirmation sur other", () => {
  const editor = readFileSync(join(root, "components/admin/BookingEditor.tsx"), "utf8");
  const route = readFileSync(join(root, "app/api/admin/bookings/[id]/documents/route.ts"), "utf8");
  assert.match(editor, /BOOKING_ATTACH_OPTIONS/);
  assert.match(editor, /name="kind"/);
  assert.match(editor, /defaultValue="confirmation"/);
  assert.equal(editor.includes('value="other">Confirmation'), false);
  assert.match(route, /form\.get\("kind"\)/);
  assert.match(route, /attachBookingDocument/);
});

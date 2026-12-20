import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isWhatsappAttachmentPath,
  ticketDocumentId,
  whatsappAttachmentHref,
  whatsappAttachmentLabel,
  whatsappAttachmentName,
} from "./whatsapp-attachment";

test("une pièce PDF du fil WhatsApp donne le nom du fichier et le lien court", () => {
  const path = "bookings/dossier/Billet_VN_David_Berda.pdf";
  assert.equal(whatsappAttachmentName(path), "Billet_VN_David_Berda.pdf");
  assert.equal(whatsappAttachmentLabel(path), "Billet_VN_David_Berda.pdf");
  assert.equal(whatsappAttachmentHref(path), "/api/files?path=bookings%2Fdossier%2FBillet_VN_David_Berda.pdf");
  assert.equal(isWhatsappAttachmentPath(path), true);
  assert.equal(isWhatsappAttachmentPath("customers/x/whatsapp/note.ogg"), false);
  assert.equal(ticketDocumentId({ document_id: "728de94c-8988-43e5-a731-f6a47a2e8ab0" }), "728de94c-8988-43e5-a731-f6a47a2e8ab0");
});

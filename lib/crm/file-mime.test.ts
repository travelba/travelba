import assert from "node:assert/strict";
import test from "node:test";
import {
  contentDisposition,
  documentKindFromType,
  fileNameFromStoragePath,
  isGenericMime,
  mimeFromExtension,
  resolveStoredMime,
  servedFileHeaders,
} from "./file-mime";

const FACTURE = "FactureAirFrance11122026.pdf";
const PATH = `bookings/11111111-1111-4111-8111-111111111111/1739700159725-${FACTURE}`;

test("le type générique se déduit de l’extension", () => {
  assert.equal(isGenericMime(""), true);
  assert.equal(isGenericMime("application/octet-stream"), true);
  assert.equal(isGenericMime("application/octet-stream; charset=binary"), true);
  assert.equal(isGenericMime("binary/octet-stream"), true);
  assert.equal(isGenericMime("application/pdf"), false);
  assert.equal(mimeFromExtension(FACTURE), "application/pdf");
  assert.equal(mimeFromExtension("photo.JPG"), "image/jpeg");
  assert.equal(mimeFromExtension("photo.jpeg"), "image/jpeg");
  assert.equal(mimeFromExtension("scan.png"), "image/png");
  assert.equal(mimeFromExtension("cover.webp"), "image/webp");
  assert.equal(mimeFromExtension("iphone.heic"), "image/heic");
  assert.equal(mimeFromExtension("note.txt"), "text/plain");
  assert.equal(mimeFromExtension("message.eml"), "message/rfc822");
  assert.equal(mimeFromExtension("archive.zip"), null);
  assert.equal(resolveStoredMime("application/octet-stream", FACTURE), "application/pdf");
  assert.equal(resolveStoredMime("", "photo.jpg"), "image/jpeg");
  assert.equal(resolveStoredMime("application/pdf", "photo.jpg"), "application/pdf");
  assert.equal(resolveStoredMime("image/png", FACTURE), "image/png");
  assert.equal(resolveStoredMime("application/octet-stream", "sans-extension"), "application/octet-stream");
});

test("un PDF n’est pas classé image, une photo le reste", () => {
  assert.equal(documentKindFromType(FACTURE, "application/octet-stream"), "pdf");
  assert.equal(documentKindFromType(FACTURE, "image/jpeg"), "pdf");
  assert.equal(documentKindFromType(FACTURE, "application/pdf"), "pdf");
  assert.equal(documentKindFromType("photo.jpg", "application/octet-stream"), "image");
  assert.equal(documentKindFromType("scan.PNG", "image/png"), "image");
  assert.equal(documentKindFromType("note.txt", "application/octet-stream"), "other");
  assert.equal(documentKindFromType("message.eml", ""), "other");
});

test("le nom vient du chemin sans l’horodatage", () => {
  assert.equal(fileNameFromStoragePath(PATH), FACTURE);
  assert.equal(fileNameFromStoragePath("email-ingest/row/1739700159725-photo.jpg"), "photo.jpg");
  assert.equal(
    fileNameFromStoragePath("bookings/b/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-billet.pdf"),
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-billet.pdf"
  );
  assert.equal(fileNameFromStoragePath("bookings/b/2024-facture.pdf"), "2024-facture.pdf");
  assert.equal(fileNameFromStoragePath(""), "document");
});

test("une facture binaire s’ouvre en PDF, sous son nom, et une image reste une image", () => {
  const pdf = servedFileHeaders({ path: PATH, storedType: "application/octet-stream" });
  assert.equal(pdf.contentType, "application/pdf");
  assert.equal(pdf.disposition, "inline");
  assert.equal(pdf.filename, FACTURE);
  assert.match(pdf.contentDisposition, new RegExp(`filename="${FACTURE}"`));
  assert.match(pdf.contentDisposition, /filename\*=UTF-8''/);
  assert.match(pdf.contentDisposition, new RegExp(encodeURIComponent(FACTURE)));

  const named = servedFileHeaders({
    path: PATH,
    storedType: "application/octet-stream; charset=binary",
    name: "Réservation été.pdf",
  });
  assert.equal(named.contentType, "application/pdf");
  assert.equal(named.disposition, "inline");
  assert.match(named.contentDisposition, /filename="Reservation ete\.pdf"/);
  assert.match(named.contentDisposition, /filename\*=UTF-8''R%C3%A9servation%20%C3%A9t%C3%A9\.pdf/);

  const photo = servedFileHeaders({
    path: "bookings/b/1739700159725-photo.jpg",
    storedType: "application/octet-stream",
  });
  assert.equal(photo.contentType, "image/jpeg");
  assert.equal(photo.disposition, "inline");
  assert.equal(photo.filename, "photo.jpg");

  const png = servedFileHeaders({
    path: "bookings/b/scan.png",
    storedType: "image/png",
    name: "scan.png",
  });
  assert.equal(png.contentType, "image/png");
  assert.equal(png.disposition, "inline");

  const mail = servedFileHeaders({
    path: "bookings/b/1739700159725-message.eml",
    storedType: "application/octet-stream",
  });
  assert.equal(mail.contentType, "message/rfc822");
  assert.equal(mail.disposition, "attachment");

  const text = servedFileHeaders({ path: "bookings/b/note.txt", storedType: "", name: "note.txt" });
  assert.equal(text.contentType, "text/plain");
  assert.equal(text.disposition, "attachment");

  const forced = servedFileHeaders({ path: PATH, storedType: "application/pdf", download: true, name: FACTURE });
  assert.match(forced.contentDisposition, /^attachment;/);
});

test("le nom affiché ne casse pas l’en-tête", () => {
  const header = contentDisposition("inline", "a\r\nb\"c\\d/e.pdf");
  assert.equal(header.includes("\r"), false);
  assert.equal(header.includes("\n"), false);
  assert.match(header, /filename="a__b_c_d_e\.pdf"/);
});

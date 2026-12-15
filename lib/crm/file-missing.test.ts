import assert from "node:assert/strict";
import test from "node:test";
import { decideThumbnail, isMissingStorageError, missingFileContent, MISSING_FILE_HTML } from "./file-missing";

test("NoSuchKey est un fichier absent, un refus d’accès ne l’est pas", () => {
  assert.equal(isMissingStorageError({ code: "NoSuchKey", message: "Object not found", status: 400 }), true);
  assert.equal(isMissingStorageError({ statusCode: "404", message: "Not Found" }), true);
  assert.equal(isMissingStorageError(Object.assign(new Error("Object not found"), { status: 404 })), true);
  assert.equal(isMissingStorageError({ message: "URL signée impossible" }), false);
  assert.equal(isMissingStorageError({ code: "AccessDenied", message: "Access denied", status: 403 }), false);
  assert.equal(isMissingStorageError(null), false);
});

test("un fichier introuvable est une page HTML pour le navigateur, du JSON pour un appel", () => {
  const html = missingFileContent("text/html,application/xhtml+xml");
  assert.equal(html.kind, "html");
  assert.equal(html.body, MISSING_FILE_HTML);
  assert.match(html.body, /Fichier introuvable/);
  assert.match(html.body, /#0B192C/);
  assert.match(html.body, /#C5A880/);
  const json = missingFileContent("application/json");
  assert.equal(json.kind, "json");
  assert.deepEqual(JSON.parse(json.body), { error: "Fichier introuvable" });
  assert.equal(missingFileContent("*/*").kind, "json");
  assert.equal(missingFileContent(null).kind, "json");
});

test("une vignette absente retombe sur le fichier, un fichier absent n’est pas une erreur", async () => {
  const missing = Object.assign(new Error("Object not found"), { code: "NoSuchKey" });
  const ready = new Set<string>();
  const freshPdf = await decideThumbnail({
    path: "bookings/b/billet.pdf",
    pdf: true,
    inlineSafe: true,
    thumbReady: ready,
    sign: async (path) => {
      if (path.startsWith("thumbs/")) throw missing;
      return `https://signed.example/${path}`;
    },
  });
  assert.equal(freshPdf.step, "raster");
  if (freshPdf.step === "raster") assert.equal(freshPdf.sourceUrl, "https://signed.example/bookings/b/billet.pdf");

  const gone = await decideThumbnail({
    path: "bookings/b/billet.pdf",
    pdf: true,
    inlineSafe: true,
    thumbReady: new Set(),
    sign: async () => {
      throw missing;
    },
  });
  assert.deepEqual(gone, { step: "missing" });

  const image = await decideThumbnail({
    path: "bookings/b/photo.jpg",
    pdf: false,
    inlineSafe: true,
    thumbReady: new Set(),
    sign: async () => {
      throw missing;
    },
  });
  assert.deepEqual(image, { step: "missing" });

  await assert.rejects(
    () =>
      decideThumbnail({
        path: "bookings/b/photo.jpg",
        pdf: false,
        inlineSafe: true,
        thumbReady: new Set(),
        sign: async () => {
          throw new Error("storage down");
        },
      }),
    /storage down/
  );
});

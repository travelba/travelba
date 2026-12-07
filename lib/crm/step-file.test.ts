import assert from "node:assert/strict";
import test from "node:test";
import { inspectStepUpload, sniffStepFile } from "./step-file";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const EML = new TextEncoder().encode("From: hotel@exemple.invalid\r\nSubject: Confirmation\r\n\r\nBonjour");
const FAKE = new TextEncoder().encode("ceci n’est pas un pdf");

test("le type vient des octets, pas du nom", () => {
  assert.equal(sniffStepFile(PDF)?.mime, "application/pdf");
  assert.equal(sniffStepFile(JPEG)?.mime, "image/jpeg");
  assert.equal(sniffStepFile(PNG)?.mime, "image/png");
  assert.equal(sniffStepFile(EML)?.mime, "message/rfc822");
  assert.equal(sniffStepFile(new TextEncoder().encode("bonjour")), null);
});

test("un fichier annoncé PDF mais illisible est refusé, et un fichier trop lourd aussi", () => {
  assert.match(inspectStepUpload(FAKE).ok ? "" : (inspectStepUpload(FAKE) as { reason: string }).reason, /illisible/);
  const heavy = new Uint8Array(25 * 1024 * 1024 + 1);
  heavy.set(PDF);
  const refused = inspectStepUpload(heavy);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.reason, /25 Mo/);
  assert.equal(inspectStepUpload(new Uint8Array()).ok, false);
});

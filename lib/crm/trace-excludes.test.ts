import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { MCP_TRACE_EXCLUDES } from "./trace-excludes";

function excluded(file: string) {
  return MCP_TRACE_EXCLUDES["/api/mcp"].some((glob) => path.matchesGlob(file, glob));
}

test("le trace /api/mcp garde les fichiers lus à l’exécution", () => {
  assert.equal(excluded("./mobile/store-assets/icons/icon-180.png"), false);
  assert.equal(excluded("./public/brand/logo-tba-256.png"), false);
  assert.equal(excluded("./vendor/chromium/chromium.br"), false);
  assert.equal(excluded("./node_modules/@napi-rs/canvas-linux-x64-gnu/index.node"), false);
});

test("le trace /api/mcp écarte la doc, l’app iOS et les captures", () => {
  assert.equal(excluded("./docs/design/a.png"), true);
  assert.equal(excluded("./mobile/ios/App/x.swift"), true);
  assert.equal(excluded("./mobile/store-assets/screenshots/iphone-6.9/01-sejour.png"), true);
  assert.equal(excluded("./node_modules/@napi-rs/canvas-linux-x64-musl/index.node"), true);
});

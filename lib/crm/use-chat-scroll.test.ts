import assert from "node:assert/strict";
import test from "node:test";
import { chatNearLatest } from "./use-chat-scroll";

test("le fil reste collé au dernier message tant que l’agent n’a pas remonté", () => {
  assert.equal(chatNearLatest({ scrollTop: 452, clientHeight: 400, scrollHeight: 860 }), true);
  assert.equal(chatNearLatest({ scrollTop: 0, clientHeight: 400, scrollHeight: 860 }), false);
  assert.equal(chatNearLatest({ scrollTop: 200, clientHeight: 400, scrollHeight: 860 }), false);
});

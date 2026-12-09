import assert from "node:assert/strict";
import test from "node:test";
import { visaTaskDoneOk } from "./visa-task-done";

test("une formalité marquée faite accepte le 303 historique", () => {
  assert.equal(visaTaskDoneOk(303), true);
  assert.equal(visaTaskDoneOk(200), true);
  assert.equal(visaTaskDoneOk(204), true);
  assert.equal(visaTaskDoneOk(400), false);
  assert.equal(visaTaskDoneOk(401), false);
  assert.equal(visaTaskDoneOk(0), false);
});

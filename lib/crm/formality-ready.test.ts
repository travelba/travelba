import assert from "node:assert/strict";
import test from "node:test";
import { formaliteIdRange, marquerFormalitePrete, planFormalityReady, type FormalityReadyRow } from "./formality-ready";

const REQUEST = "166a5abd-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const SIMON = "33333333-3333-4333-8333-333333333333";

function row(partial: Partial<FormalityReadyRow> = {}): FormalityReadyRow {
  return {
    id: REQUEST,
    booking_id: "44444444-4444-4444-8444-444444444444",
    country: "IL",
    status: "en_cours",
    step: "preparation",
    traveler_ids: [CHILD],
    accepted_at: "2026-11-01T10:00:00Z",
    answers: { priorRefusal: "non" },
    ...partial,
  };
}

test("marquer prête garde le parcours et n’envoie rien", () => {
  const preview = planFormalityReady({
    matches: [row()],
    partyIds: [CHILD, SIMON],
    travelerIds: [CHILD],
    confirm: false,
  });
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.write, false);
  assert.equal(preview.envoie, false);
  assert.equal(preview.etape, "Pièce");
  assert.equal(preview.deja, false);
  assert.match(preview.message, /Aucun message/);
  assert.deepEqual(row().answers, { priorRefusal: "non" });

  const ready = planFormalityReady({
    matches: [row()],
    partyIds: [CHILD, SIMON],
    travelerIds: [CHILD],
    confirm: true,
  });
  assert.equal(ready.ok && ready.write, true);

  const stranger = planFormalityReady({
    matches: [row()],
    partyIds: [CHILD],
    travelerIds: [SIMON],
    confirm: true,
  });
  assert.equal(stranger.ok, false);

  const again = planFormalityReady({
    matches: [row({ status: "piece", step: "piece" })],
    partyIds: [CHILD],
    travelerIds: null,
    confirm: true,
  });
  assert.equal(again.ok && again.deja, true);
  assert.equal(again.ok && again.write, false);
});

test("le préfixe d’identifiant borne la demande", () => {
  const range = formaliteIdRange("166a5abd");
  assert.ok(range);
  assert.equal(range?.low.startsWith("166a5abd"), true);
  assert.notEqual(range?.low, range?.high);
});

test("marquer_formalite_prete écrit Pièce sans message", async () => {
  const applied: { id: string; travelers: string[] }[] = [];
  const result = await marquerFormalitePrete(
    { demande_id: "166a5abd", voyageurs: [CHILD], confirmer: true },
    {
      async find() {
        return [row()];
      },
      async party() {
        return [CHILD, SIMON];
      },
      async apply(id, travelers) {
        applied.push({ id, travelers });
      },
    }
  );
  assert.equal(result.ecrit, true);
  assert.equal(result.envoie, false);
  assert.equal(result.statut, "piece");
  assert.deepEqual(applied, [{ id: REQUEST, travelers: [CHILD] }]);
  assert.equal(JSON.stringify(result).includes("priorRefusal"), false);

  const preview = await marquerFormalitePrete(
    { demande_id: REQUEST, confirmer: false },
    {
      async find() {
        return [row()];
      },
      async party() {
        return [CHILD];
      },
      async apply() {
        throw new Error("écrit");
      },
    }
  );
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
});

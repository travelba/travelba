import assert from "node:assert/strict";
import { test } from "node:test";
import { flightAlertChange, flightLiveBadge } from "./flight-live-badge";

test("le badge live n’apparaît qu’avec un statut relu", () => {
  assert.equal(flightLiveBadge({ details: {}, start_at: "2026-12-21T13:00:00", end_at: null }), "");
  const line = flightLiveBadge({
    kind: "flight",
    start_at: "2026-12-21T13:00:00",
    end_at: null,
    details: {
      flight_watch: {
        status: "delayed",
        checked_at: "2026-12-21T08:00:00Z",
        estimated_out: "2026-12-21T13:15:00",
        gate: "K42",
        terminal: "2E",
      },
    },
  });
  assert.equal(line, "Retardé · Départ estimé 13 h 15 · Terminal 2E · Porte K42");
});

test("l’alerte part à 20 minutes de retard ou si la porte change", () => {
  assert.equal(
    flightAlertChange({
      previousDelayMin: 0,
      delayMin: 19,
      previousGate: "",
      gate: "",
      previousTerminal: "",
      terminal: "",
    }),
    null
  );
  assert.equal(
    flightAlertChange({
      previousDelayMin: 10,
      delayMin: 20,
      previousGate: "A1",
      gate: "A1",
      previousTerminal: "2E",
      terminal: "2E",
    })?.kind,
    "retard"
  );
  assert.equal(
    flightAlertChange({
      previousDelayMin: 0,
      delayMin: 0,
      previousGate: "A1",
      gate: "K42",
      previousTerminal: "2E",
      terminal: "2E",
    })?.kind,
    "porte"
  );
});

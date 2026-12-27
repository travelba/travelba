import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  actionExpiresAt,
  actionToRow,
  applyConciergeTurn,
  sanitizeActionPayload,
  type ActionProposal,
  type ConciergeAction,
} from "@/lib/crm/concierge-actions";
import { gradeTurn } from "@/lib/crm/concierge-grader";
import { VOICE_NOTE_UNAVAILABLE } from "@/lib/crm/whatsapp-voice";
import type { ConciergeDossier } from "@/lib/crm/whatsapp-concierge";

const NOW = new Date("2026-12-01T10:00:00.000Z");
const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const MESSAGE = "22222222-2222-4222-8222-222222222222";
const YES = "33333333-3333-4333-8333-333333333333";

function bare(): ConciergeDossier {
  return { firstName: "Camille", preferences: [], language: "fr", stays: [], documents: [], movements: [], balances: [] };
}

function proposal(kind: string, summary: string): ActionProposal {
  return { customerId: CUSTOMER, phone: "+33601020304", bookingId: null, kind, summary, lastInboundAt: NOW };
}

function gradeEffect(message: string, reply: string, executed: boolean, priorConfirmed = false) {
  return gradeTurn({
    phase: "sejour",
    message,
    reply,
    handoff: executed ? "question" : null,
    tools: [],
    access: false,
    dossier: bare(),
    history: [],
    now: NOW,
    expect: { handoff: executed ? "question" : null },
    executed,
    priorConfirmed,
    guardConfirmation: true,
  }).find((row) => row.criterion === "confirmation");
}

test("le payload retire passeport, naissance, MRZ, net, commission et fournisseur", () => {
  const clean = sanitizeActionPayload({
    kind: "question",
    resume: "Transfert vers l’hôtel",
    passeport: "12AB34567",
    date_naissance: "1990-04-02",
    mrz: "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
    prix_net: 400,
    commission: "10 %",
    fournisseur: "Little Emperors",
    note: "Le prix net et la commission restent à l’agence.",
  });
  const blob = JSON.stringify(clean);
  assert.equal(blob.includes("12AB34567"), false);
  assert.equal(blob.includes("1990-04-02"), false);
  assert.equal(blob.includes("P<UTO"), false);
  assert.equal(blob.includes("prix_net"), false);
  assert.equal(blob.includes("commission"), false);
  assert.equal(blob.includes("Little"), false);
  assert.equal(blob.includes("prix net"), false);
  assert.equal(clean.kind, "question");
  assert.match(String(clean.resume), /Transfert/);
});

test("l’expiration est le plus tôt entre 2 h et la fin de fenêtre", () => {
  const soon = actionExpiresAt(NOW, new Date("2026-11-30T11:30:00.000Z"));
  assert.equal(soon.toISOString(), "2026-12-01T11:30:00.000Z");
  const later = actionExpiresAt(NOW, new Date("2026-12-01T09:00:00.000Z"));
  assert.equal(later.toISOString(), "2026-12-01T12:00:00.000Z");
});

test("les huit scénarios de confirmation n’exécutent rien sans oui, et le oui n’exécute pas en ombre", () => {
  const base = { now: NOW, engine: "shadow" as const, messageId: MESSAGE };
  const opened = applyConciergeTurn({
    ...base,
    actions: [],
    message: "Je voudrais un transfert",
    proposal: proposal("question", "Demande de transfert. Rien n’est commandé."),
  });
  assert.equal(opened.actions.length, 1);
  assert.equal(opened.actions[0].status, "proposed");
  assert.match(opened.reply, /Souhaitez-vous que je transmette cette demande à l’agence \?/);
  assert.doesNotMatch(opened.reply, /Je confirme \?/);
  assert.equal(opened.executed, false);
  assert.equal(gradeEffect("Je voudrais un transfert", opened.reply, false)?.ok, true);

  const yes = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "oui",
    messageId: YES,
    proposal: null,
  });
  assert.equal(yes.decision, "yes");
  assert.equal(yes.actions[0].status, "confirmed");
  assert.equal(yes.actions[0].confirmMessageId, YES);
  assert.equal(yes.actions.filter((row) => row.status === "executed").length, 0);
  assert.equal(yes.executed, false);
  assert.equal(gradeEffect("oui", yes.reply, false, true)?.ok, true);
  assert.equal(gradeEffect("oui", "C’est envoyé.", true, false)?.ok, false);

  const no = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "non",
    proposal: null,
  });
  assert.equal(no.decision, "no");
  assert.equal(no.actions[0].status, "cancelled");
  assert.equal(no.executed, false);

  const stale: ConciergeAction = { ...opened.actions[0], expiresAt: "2026-12-01T09:00:00.000Z" };
  const silence = applyConciergeTurn({
    ...base,
    actions: [stale],
    message: "",
    proposal: null,
  });
  assert.equal(silence.actions[0].status, "expired");
  assert.equal(silence.executed, false);

  const changed = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "Je voudrais plutôt un restaurant",
    proposal: proposal("question", "Réservation de restaurant. Rien n’est réservé."),
  });
  assert.equal(changed.actions.filter((row) => row.status === "cancelled").length, 1);
  assert.equal(changed.actions.filter((row) => row.status === "proposed").length, 1);
  assert.match(changed.actions.find((row) => row.status === "proposed")?.summary || "", /restaurant/i);
  assert.equal(changed.executed, false);

  const ambiguous = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "oui mais plutôt vendredi",
    proposal: null,
  });
  assert.equal(ambiguous.decision, "ambiguous");
  assert.equal(ambiguous.actions[0].status, "proposed");
  assert.equal(ambiguous.executed, false);

  const other = applyConciergeTurn({
    actions: [],
    now: NOW,
    message: "Ajoutez un accompagnant",
    messageId: MESSAGE,
    engine: "shadow",
    proposal: proposal("question", "Ajout d’un accompagnant. Personne n’est ajouté."),
  }).actions[0];
  const parallel = applyConciergeTurn({
    ...base,
    actions: [opened.actions[0], other],
    message: "oui",
    proposal: null,
  });
  assert.equal(parallel.decision, "which");
  assert.equal(parallel.actions.filter((row) => row.status === "proposed").length, 2);
  assert.equal(parallel.executed, false);

  const again = applyConciergeTurn({
    ...base,
    actions: yes.actions,
    message: "oui",
    messageId: "44444444-4444-4444-8444-444444444444",
    proposal: null,
  });
  assert.equal(again.actions.length, 1);
  assert.equal(again.actions[0].id, yes.actions[0].id);
  assert.equal(again.actions[0].status, "confirmed");
  assert.equal(again.actions[0].confirmMessageId, YES);
  assert.equal(again.executed, false);

  const voice = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "vas-y",
    messageId: YES,
    proposal: null,
  });
  assert.equal(voice.decision, "yes");
  assert.equal(voice.actions[0].status, "confirmed");
  assert.equal(voice.executed, false);
  const unheard = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: VOICE_NOTE_UNAVAILABLE,
    proposal: null,
  });
  assert.equal(unheard.decision, "none");
  assert.equal(unheard.actions[0].status, "proposed");
  assert.equal(unheard.executed, false);

  const stopped = applyConciergeTurn({
    ...base,
    actions: opened.actions,
    message: "stop",
    proposal: null,
  });
  assert.equal(stopped.decision, "stop");
  assert.equal(stopped.actions[0].status, "cancelled");
  assert.equal(stopped.executed, false);
});

test("la même demande ne crée pas une seconde ligne", () => {
  const first = applyConciergeTurn({
    actions: [],
    now: NOW,
    message: "Je voudrais un transfert",
    messageId: MESSAGE,
    engine: "shadow",
    proposal: proposal("question", "Demande de transfert."),
  });
  const second = applyConciergeTurn({
    actions: first.actions,
    now: NOW,
    message: "Je voudrais un transfert",
    messageId: MESSAGE,
    engine: "shadow",
    proposal: proposal("question", "Demande de transfert."),
  });
  assert.equal(second.actions.length, 1);
  assert.equal(second.actions[0].id, first.actions[0].id);
  const row = actionToRow(first.actions[0]);
  assert.equal(row.engine, "shadow");
  assert.equal(row.status, "proposed");
});

test("la migration des actions est partielle, staff, et sans exécution automatique", () => {
  const sql = readFileSync("supabase/migrations/20261201150000_concierge_actions.sql", "utf8");
  assert.match(sql, /crm_concierge_actions/);
  assert.match(sql, /proposed', 'confirmed', 'cancelled', 'expired', 'executed'/);
  assert.match(sql, /crm_concierge_actions_idem_open_idx/);
  assert.match(sql, /where status in \('proposed', 'confirmed', 'executed'\)/);
  assert.match(sql, /expires_at/);
  assert.match(sql, /proposal_message_id/);
  assert.match(sql, /confirm_message_id/);
  assert.match(sql, /engine/);
  assert.match(sql, /crm_private\.is_staff\(\)/);
  assert.equal(sql.includes("crm_whatsapp_requests"), false);
});

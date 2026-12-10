import assert from "node:assert/strict";
import test from "node:test";
import { detailsToStore, draftsFromExtract, manualStep, orderForNewSteps, parseStepCommit, readingDoubts, unknownPassengerWarning } from "./step-add";
import { commitAddedSteps, discardStepPaths, stageStepReading } from "./step-add-run";
import { ingestTmpPath } from "./ingest-storage";

const STAFF = "11111111-1111-4111-8111-111111111111";
const HOTEL = "22222222-2222-4222-8222-222222222222";

const anchor = {
  id: HOTEL,
  kind: "hotel",
  title: "Fairmont Mayakoba",
  city: "Playa del Carmen",
  start_at: "2026-12-15",
  end_at: "2026-12-22",
};

const travelers = [{ partyKey: "holder", first_name: "Camille", last_name: "Martin" }];

test("avant et après un hôtel, la date proposée vient du voisin", () => {
  const before = manualStep({ kind: "flight", side: "avant", anchor, homeCity: "Paris", partyKeys: ["holder"] });
  assert.equal(before.start_at, "2026-12-15");
  assert.equal(before.details.city_from, "Paris");
  assert.equal(before.details.city_to, "Playa del Carmen");
  assert.equal(before.amount, null);
  const after = manualStep({ kind: "rail", side: "apres", anchor, homeCity: "Paris", partyKeys: ["holder"] });
  assert.equal(after.start_at, "2026-12-22");
  assert.equal(after.details.city_from, "Playa del Carmen");
  const transfer = manualStep({ kind: "transfer", side: "avant", anchor, partyKeys: ["holder"] });
  assert.equal(transfer.details.dropoff, "Playa del Carmen");
});

test("une lecture incomplète surligne le champ et reste à vérifier tant qu’elle n’est pas validée", () => {
  const doubts = readingDoubts({
    kind: "flight",
    title: "Paris → Tel Aviv",
    start_at: "2026-12-15T09:40:00",
    details: { city_from: "Paris", city_to: "Tel Aviv", needs_review: true, review_reason: "Numéro de vol illisible" },
  });
  assert.match(doubts.flight_number, /numéro de vol/i);
  assert.match(doubts.lecture, /illisible/);
  const stored = detailsToStore(
    {
      key: "a",
      kind: "flight",
      title: "Paris → Tel Aviv",
      supplier: "",
      confirmation_ref: "",
      start_at: "2026-12-15T09:40:00",
      end_at: "",
      amount: null,
      details: { city_from: "Paris", city_to: "Tel Aviv", flight_number: "" },
      doubts,
      warnings: [],
      duplicate: null,
      duplicateAction: "",
      partyKeys: ["holder"],
      sourceName: "billet.pdf",
      sourcePath: null,
      verified: false,
      documentVisible: false,
    },
    "create"
  );
  assert.equal(stored.needs_review, true);
  assert.equal(stored.client_hidden, true);
  assert.equal(stored.price_mode, "sans");
});

test("un passager absent du dossier et une date hors séjour sont signalés", () => {
  assert.match(unknownPassengerWarning([{ first_name: "Inès", last_name: "Bernard" }], travelers), /Inès Bernard/);
  assert.equal(unknownPassengerWarning([{ first_name: "Camille", last_name: "Martin" }], travelers), "");
  const [step] = draftsFromExtract({
    items: [
      {
        kind: "flight",
        title: "Paris → Tel Aviv",
        supplier: "Air France",
        confirmation_ref: "ABCDEF",
        start_at: "2026-11-01T09:00:00",
        end_at: "2026-11-01T14:00:00",
        amount: null,
        details: {
          flight_number: "AF222",
          city_from: "Paris",
          city_to: "Tel Aviv",
          passengers: [{ first_name: "Inès", last_name: "Bernard" }],
          source_file_name: "aller.pdf",
        },
      },
      {
        kind: "flight",
        title: "Tel Aviv → Paris",
        supplier: "Air France",
        confirmation_ref: "ABCDEF",
        start_at: "2026-11-08T16:00:00",
        end_at: "",
        amount: null,
        details: { flight_number: "AF223", city_from: "Tel Aviv", city_to: "Paris", source_file_name: "aller.pdf" },
      },
    ],
    travelers,
    existing: [],
    stayStart: "2026-12-15",
    stayEnd: "2026-12-22",
    partyKeys: ["holder"],
  });
  assert.equal(step.kind, "flight");
  assert.match(step.warnings.join(" "), /en dehors du séjour/);
  assert.match(step.warnings.join(" "), /Inès Bernard/);
  assert.equal(step.amount, null);
});

test("le même vol le même jour est un doublon, et la date lue peut quitter l’endroit cliqué", () => {
  const [step] = draftsFromExtract({
    items: [
      {
        kind: "flight",
        title: "Paris → Tel Aviv",
        confirmation_ref: "ABCDEF",
        start_at: "2026-12-15T09:00:00",
        end_at: "",
        amount: null,
        details: { flight_number: "AF222", city_from: "Paris", city_to: "Tel Aviv" },
      },
    ],
    travelers,
    existing: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        kind: "flight",
        title: "Paris → Tel Aviv",
        confirmation_ref: "ABCDEF",
        start_at: "2026-12-15T09:00:00",
        details: { flight_number: "AF 222" },
      },
    ],
    partyKeys: ["holder"],
  });
  assert.equal(step.duplicate?.title, "Paris → Tel Aviv");
  const refused = parseStepCommit({
    placement: "clicked",
    side: "apres",
    anchorId: HOTEL,
    paths: [],
    steps: [{ ...step, duplicateAction: "" }],
  });
  assert.equal(refused.ok, false);
  const plan = orderForNewSteps({
    existing: [
      { id: "vol", kind: "flight", start_at: "2026-12-14T08:00:00", sort_order: 0 },
      { id: HOTEL, kind: "hotel", start_at: "2026-12-15", sort_order: 1 },
    ],
    incoming: [{ key: "new", kind: "flight", start_at: "2026-12-22T18:00:00" }],
    anchorId: HOTEL,
    side: "avant",
    choice: "clicked",
    custom: false,
  });
  assert.equal(plan.differs, true);
  assert.equal(plan.order.find((row) => row.id === "new:new")?.sort, 1);
  const chrono = orderForNewSteps({
    existing: [
      { id: "vol", kind: "flight", start_at: "2026-12-14T08:00:00", sort_order: 0 },
      { id: HOTEL, kind: "hotel", start_at: "2026-12-15", sort_order: 1 },
    ],
    incoming: [{ key: "new", kind: "flight", start_at: "2026-12-22T18:00:00" }],
    anchorId: HOTEL,
    side: "avant",
    choice: "chrono",
    custom: false,
  });
  assert.equal(chrono.order.at(-1)?.id, "new:new");
});

test("la lecture refuse un faux PDF, efface une pièce d’identité, et la confirmation joint le fichier sans le montrer", async () => {
  const uploads: string[] = [];
  const removed: string[] = [];
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const bad = await stageStepReading(
    { staffId: STAFF, files: [{ name: "note.txt", bytes: new TextEncoder().encode("bonjour") }], travelers, existing: [], partyKeys: ["holder"] },
    { upload: async () => undefined, remove: async () => undefined, extract: async () => ({ extract: { items: [] } }) }
  );
  assert.equal(bad.ok && bad.manual, true);
  assert.equal(bad.ok && bad.paths.length, 0);

  const identity = await stageStepReading(
    { staffId: STAFF, files: [{ name: "scan.pdf", bytes: pdf }], travelers, existing: [], partyKeys: ["holder"] },
    {
      upload: async (path) => {
        uploads.push(path);
      },
      remove: async (paths) => {
        removed.push(...paths);
      },
      extract: async () => ({ extract: { document_status: "identity", items: [] } }),
    }
  );
  assert.equal(identity.ok, false);
  assert.equal(removed.length, 1);

  const read = await stageStepReading(
    { staffId: STAFF, files: [{ name: "billet.pdf", bytes: pdf }], travelers, existing: [], stayStart: "2026-12-15", stayEnd: "2026-12-22", partyKeys: ["holder"] },
    {
      upload: async () => undefined,
      remove: async () => undefined,
      extract: async () => ({
        extract: {
          items: [
            {
              kind: "flight",
              title: "Paris → Tel Aviv",
              start_at: "2026-12-15T09:40:00",
              amount: 4700,
              details: { flight_number: "AF222", city_from: "Paris", city_to: "Tel Aviv", document_amount: 4700 },
            },
          ],
        },
      }),
    }
  );
  assert.equal(read.ok && read.steps[0]?.amount, null);
  assert.equal(read.ok && read.steps[0]?.details.document_amount, 4700);

  const path = ingestTmpPath(STAFF, "44444444-4444-4444-8444-444444444444", "billet.pdf");
  const inserted: Record<string, unknown>[] = [];
  const attached: { id: string; visible: boolean }[] = [];
  const journals: string[] = [];
  const commit = parseStepCommit({
    placement: "clicked",
    side: "avant",
    anchorId: HOTEL,
    paths: [path],
    steps: [
      {
        key: "seg",
        kind: "flight",
        title: "Paris → Tel Aviv",
        supplier: "Air France",
        confirmation_ref: "ABCDEF",
        start_at: "2026-12-15T09:40:00",
        end_at: "",
        amount: null,
        details: { flight_number: "AF222", city_from: "Paris", city_to: "Tel Aviv", phone: "+33600000000" },
        partyKeys: ["holder"],
        verified: true,
        documentVisible: false,
        sourcePath: path,
      },
    ],
  });
  assert.equal(commit.ok, true);
  if (!commit.ok) return;
  const written = await commitAddedSteps(
    {
      staffId: STAFF,
      commit: commit.value,
      custom: false,
      existing: [{ id: HOTEL, kind: "hotel", title: "Fairmont Mayakoba", start_at: "2026-12-15", end_at: "2026-12-22", sort_order: 0 }],
    },
    {
      download: async () => pdf,
      remove: async (paths) => {
        removed.push(...paths);
      },
      insertCard: async (row) => {
        inserted.push(row);
        return { id: "55555555-5555-4555-8555-555555555555" };
      },
      updateCard: async () => undefined,
      writeOrder: async () => undefined,
      attach: async (id, _file, visible) => {
        attached.push({ id, visible });
      },
      unlinkConfirmations: async () => undefined,
      journal: async (summary) => {
        journals.push(summary);
      },
      ledger: async () => undefined,
    }
  );
  assert.equal(written.ok, true);
  assert.equal(inserted[0]?.visible_to_client, false);
  assert.equal((inserted[0]?.details as { client_hidden?: boolean }).client_hidden, true);
  assert.equal(JSON.stringify(journals).includes("+336"), false);
  assert.equal(attached[0]?.visible, false);
  assert.equal(discardStepPaths([path], STAFF).length, 1);
  assert.throws(() => discardStepPaths([path], "99999999-9999-4999-8999-999999999999"));
});

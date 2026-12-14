import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAnomalyDecision,
  findLeStayCard,
  isLeApiCard,
  leApiMergePatch,
  reconcileLeMailToApi,
  visibleEmailDuplicates,
  type LeStay,
} from "./le-mail-reconcile";

const apiCard: LeStay = {
  id: "api-1",
  kind: "hotel",
  title: "Hotel Central Park",
  supplier: "Little Emperors",
  confirmation_ref: "64570SH046795",
  start_at: "2026-11-02",
  end_at: "2026-11-05",
  amount: 1200,
  lifecycle: "active",
  details: {
    hotel_name: "Hotel Central Park",
    source_family: "little_emperors",
    le_hotel_id: 15,
    le_api: true,
    state: "booked",
    supplier_net: 1200,
    supplier_currency: "EUR",
    rooms: [{ type: "Deluxe King", room: null }],
  },
};

function mail(overrides: Partial<LeStay> & { document_status?: string | null } = {}) {
  return {
    kind: "hotel" as const,
    title: "Hotel Central Park",
    supplier: "Little Emperors",
    confirmation_ref: "64570SH046795",
    start_at: "2026-11-02",
    end_at: "2026-11-05",
    amount: 1200,
    document_status: "confirmed",
    details: {
      hotel_name: "Hotel Central Park",
      source_family: "little_emperors",
      supplier_net: 1200,
      supplier_currency: "EUR",
      rooms: [{ type: "Deluxe King" }],
    },
    ...overrides,
  };
}

test("un mail identique à l’API rattache la carte, sans étape ni anomalie", () => {
  const decision = reconcileLeMailToApi([apiCard], mail());
  assert.equal(decision.kind, "rattacher");
  if (decision.kind !== "rattacher") return;
  assert.equal(decision.carte_id, "api-1");
  assert.deepEqual(decision.anomalies, []);
});

test("un mail qui contredit l’API note les écarts et ne crée pas de carte", () => {
  const decision = reconcileLeMailToApi(
    [apiCard],
    mail({
      start_at: "2026-11-03",
      end_at: "2026-11-06",
      document_status: "cancelled",
      amount: 990,
      details: {
        hotel_name: "Hotel Central Park",
        source_family: "little_emperors",
        supplier_net: 990,
        supplier_currency: "EUR",
        state: "cancelled",
        rooms: [{ type: "Superior" }],
      },
    })
  );
  assert.equal(decision.kind, "rattacher");
  if (decision.kind !== "rattacher") return;
  assert.equal(decision.carte_id, "api-1");
  const fields = decision.anomalies.map((row) => row.champ).sort();
  assert.deepEqual(fields, ["annulation", "chambre", "dates", "montant"]);
  const dates = decision.anomalies.find((row) => row.champ === "dates");
  assert.equal(dates?.api, "2026-11-02 → 2026-11-05");
  assert.equal(dates?.mail, "2026-11-03 → 2026-11-06");
  assert.equal(dates?.reference, "64570SH046795");
  assert.equal(decision.anomalies.filter((row) => row.champ === "dates").length, 1);
});

test("le mail avant l’API crée la carte, puis l’API la reprend", () => {
  const emailCard: LeStay = {
    id: "mail-1",
    kind: "hotel",
    title: "Hotel Central Park",
    supplier: "Little Emperors",
    confirmation_ref: "HTL99881",
    start_at: "2026-11-02",
    end_at: "2026-11-05",
    lifecycle: "active",
    details: {
      hotel_name: "Hotel Central Park",
      source_family: "little_emperors",
      email_ingest_id: "mail-msg",
      rooms: [{ type: "Deluxe King" }],
    },
  };
  assert.equal(isLeApiCard(emailCard), false);
  assert.equal(reconcileLeMailToApi([emailCard], mail({ confirmation_ref: "HTL99881" })).kind, "avant_api");

  const api = {
    confirmation_number: "64570SH046795",
    hotel_confirmations: ["HTL99881"],
    hotel_id: 15,
    hotel_name: "Hotel Central Park",
    check_in: "2026-11-02",
    check_out: "2026-11-05",
    state: "booked",
    room_types: ["Deluxe King"],
    total_cost: "1200",
    currency: "EUR",
  };
  const found = findLeStayCard([emailCard], {
    kind: "hotel",
    title: api.hotel_name,
    confirmation_ref: api.confirmation_number,
    start_at: api.check_in,
    end_at: api.check_out,
    details: { hotel_name: api.hotel_name, le_hotel_id: api.hotel_id, source_family: "little_emperors" },
  });
  assert.equal(found?.id, "mail-1");
  const patch = leApiMergePatch(emailCard, api);
  assert.equal(patch.details.le_api, true);
  assert.equal(patch.details.le_hotel_id, 15);
  assert.match(String(patch.confirmation_ref), /64570SH046795/);
  assert.match(String(patch.confirmation_ref), /HTL99881/);
  assert.equal(patch.start_at, "2026-11-02");
  assert.equal(isLeApiCard({ ...emailCard, ...patch, kind: "hotel" }), true);
  const second = findLeStayCard([emailCard, { ...emailCard, id: "mail-2" }], {
    kind: "hotel",
    title: "Hotel Central Park",
    start_at: "2026-11-02",
    end_at: "2026-11-05",
    details: { hotel_name: "Hotel Central Park" },
  });
  assert.equal(second, null);
});

test("deux numéros SH distincts ne se rejoignent pas, un mail d’hôtel sur la même carte si", () => {
  const other = reconcileLeMailToApi([apiCard], mail({ confirmation_ref: "64570SH099999" }));
  assert.equal(other.kind, "avant_api");
  const hotelMail = reconcileLeMailToApi(
    [apiCard],
    mail({
      supplier: "Hotel Central Park",
      confirmation_ref: "HTL99881",
      details: { hotel_name: "Hotel Central Park", rooms: [{ type: "Deluxe King" }], supplier_net: 1200, supplier_currency: "EUR" },
    })
  );
  assert.equal(hotelMail.kind, "rattacher");
  const expedia: LeStay = {
    id: "ex",
    kind: "hotel",
    title: "Nobu",
    supplier: "Expedia",
    confirmation_ref: "EXP12345",
    start_at: "2026-11-02",
    end_at: "2026-11-05",
    lifecycle: "active",
    details: { hotel_name: "Nobu", source_family: "expedia_taap" },
  };
  assert.equal(
    reconcileLeMailToApi([expedia], mail({ title: "Nobu", supplier: "Expedia", confirmation_ref: "EXP99999", details: { hotel_name: "Nobu" } })).kind,
    "avant_api"
  );
});

test("les doublons Little Emperors disparaissent de la liste, pas ceux des billets", () => {
  const emails = [
    {
      id: "le-1",
      subject: "Reservation",
      from_email: "bookings@littleemperors.com",
      received_at: "2026-11-01T10:00:00Z",
      extract: { items: [{ kind: "hotel", title: "Hotel Central Park", start_at: "2026-11-02", details: { hotel_name: "Hotel Central Park", source_family: "little_emperors" } }] },
    },
    {
      id: "le-2",
      subject: "Fw: Reservation",
      from_email: "hotel@centralpark.test",
      received_at: "2026-11-01T12:00:00Z",
      extract: { items: [{ kind: "hotel", title: "Hotel Central Park", start_at: "2026-11-02", confirmation_ref: "64570SH046795", details: { hotel_name: "Hotel Central Park" } }] },
    },
    {
      id: "ticket",
      subject: "Votre reçu de billet électronique : MARTIN/LUCIE 04DEC2026 PARIS ROME",
      received_at: "2026-11-01T08:00:00Z",
      extract: { items: [] },
    },
    {
      id: "ticket-fw",
      subject: "Fw: Votre reçu de billet électronique : MARTIN/LUCIE 04DEC2026 PARIS ROME",
      received_at: "2026-11-01T09:00:00Z",
      extract: { items: [] },
    },
  ];
  const shown = visibleEmailDuplicates(emails, [apiCard]);
  assert.equal(shown.some((row) => row.id === "le-2"), false);
  assert.equal(shown.some((row) => row.id === "ticket-fw"), true);
});

test("résoudre une anomalie applique le mail, l’API, ou l’ignore", () => {
  const decision = reconcileLeMailToApi([apiCard], mail({ start_at: "2026-11-03", end_at: "2026-11-06" }));
  assert.equal(decision.kind, "rattacher");
  if (decision.kind !== "rattacher") return;
  const details = { le_ecarts: decision.anomalies, le_ecarts_ouverts: "oui", rooms: [{ type: "Deluxe King" }] };
  const dates = decision.anomalies.find((row) => row.champ === "dates");
  assert.ok(dates);
  const applied = applyAnomalyDecision(details, dates.id, "mail");
  assert.equal(applied.ok, true);
  if (!applied.ok) return;
  assert.equal(applied.patch.start_at, "2026-11-03");
  assert.equal(applied.anomalies[0]?.statut, "mail");
  const restored = applyAnomalyDecision(applied.patch.details as Record<string, unknown>, dates.id, "api");
  assert.equal(restored.ok, true);
  if (!restored.ok) return;
  assert.equal(restored.patch.start_at, "2026-11-02");
  const ignored = applyAnomalyDecision(details, dates.id, "ignorer");
  assert.equal(ignored.ok, true);
  if (!ignored.ok) return;
  assert.equal(ignored.patch.start_at, undefined);
  assert.equal((ignored.patch.details as { le_ecarts_ouverts?: string }).le_ecarts_ouverts, undefined);
});

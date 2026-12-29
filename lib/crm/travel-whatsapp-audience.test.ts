import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadTravelWhatsappAudience, runSpouseDeliveries } from "./travel-whatsapp-fanout";
import { spouseTravelToggleRefusal } from "./travel-whatsapp-toggle";
import {
  ACCOUNT_NOTICE_KINDS,
  TRAVEL_NOTICE_KINDS,
  companionSafeText,
  isSpouseRelationship,
  planSpouseTravelDeliveries,
  selectTravelWhatsappAudience,
  spouseTravelIntroText,
  travelTextForSpouse,
  type TravelAudienceCompanion,
  type TravelAudienceHolder,
  type TravelAudienceTraveler,
  type TravelAudienceTwin,
} from "./travel-whatsapp-audience";

type Row = Record<string, unknown>;
type Filter = { column: string; op: "eq" | "in"; value: unknown };

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function matches(row: Row, filters: Filter[]) {
    return filters.every((filter) =>
      filter.op === "eq" ? row[filter.column] === filter.value : (filter.value as unknown[]).includes(row[filter.column])
    );
  }
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: Filter[] = [];
    const api = {
      select() {
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push({ column, op: "eq" as const, value });
        return api;
      },
      in(column: string, value: unknown[]) {
        filters.push({ column, op: "in" as const, value });
        return api;
      },
      maybeSingle() {
        const rows = tables[table].filter((row) => matches(row, filters));
        return Promise.resolve({ data: rows[0] || null, error: null });
      },
      then(resolve: (value: { data: unknown; error: null }) => void) {
        resolve({ data: tables[table].filter((row) => matches(row, filters)), error: null });
      },
    };
    return api;
  }
  return { from };
}

const holder: TravelAudienceHolder = {
  id: "holder",
  phone: "+33601020304",
  firstName: "Camille",
  optInAt: "2026-01-01T00:00:00Z",
  optOutAt: null,
};

function spouse(patch: Partial<TravelAudienceCompanion> = {}): TravelAudienceCompanion {
  return {
    id: "spouse",
    customerId: "holder",
    relationship: "conjoint",
    phone: "+33611223344",
    firstName: "Hugo",
    optOutAt: null,
    introSentAt: null,
    ...patch,
  };
}

function traveler(patch: Partial<TravelAudienceTraveler> = {}): TravelAudienceTraveler {
  return {
    id: "traveler",
    companionId: "spouse",
    isAccountHolder: false,
    whatsappTravelUpdates: true,
    ...patch,
  };
}

const twinPhone = "+33699001122";

function twin(patch: Partial<TravelAudienceTwin> = {}): TravelAudienceTwin {
  return {
    id: "twin",
    phone: twinPhone,
    firstName: "Léa",
    lastName: "Martin",
    optInAt: "2026-12-01T00:00:00Z",
    optOutAt: null,
    ...patch,
  };
}

/** Compagnon du titulaire : autre nom de famille, même premier prénom. */
function represented(patch: Partial<TravelAudienceCompanion> = {}): TravelAudienceCompanion {
  return spouse({
    id: "represented",
    relationship: "ami",
    phone: null,
    firstName: "Léa Marie",
    lastName: "Dupont",
    ...patch,
  });
}

function tripWithTwin(extra?: { travelers?: TravelAudienceTraveler[]; companions?: TravelAudienceCompanion[] }) {
  return {
    travelers: [traveler({ id: "lea-trip", companionId: "represented" }), ...(extra?.travelers || [])],
    companions: [represented(), ...(extra?.companions || [])],
  };
}

function audience(input?: {
  travelers?: TravelAudienceTraveler[];
  companions?: TravelAudienceCompanion[];
  holder?: Partial<TravelAudienceHolder>;
  twins?: TravelAudienceTwin[];
  other?: { customerId: string; phone: string | null }[];
}) {
  return selectTravelWhatsappAudience({
    holder: { ...holder, ...input?.holder },
    travelers: input?.travelers ?? [traveler()],
    companions: input?.companions ?? [spouse()],
    twins: input?.twins,
    otherCustomerPhones: input?.other,
    tripPurpose: "perso",
    purposeReady: true,
  });
}

test("épouse, époux, mari et femme sont des conjoints", () => {
  for (const label of ["conjoint", "Conjoint(e)", "épouse", "epoux", "mari", "femme", "spouse"]) {
    assert.equal(isSpouseRelationship(label), true, label);
  }
  for (const label of ["enfant", "ami", "parent", "famille", "autre", ""]) {
    assert.equal(isSpouseRelationship(label), false, label);
  }
});

test("le conjoint coché par défaut part, le non-conjoint non", () => {
  const selected = audience({
    travelers: [traveler(), traveler({ id: "child", companionId: "child" })],
    companions: [spouse(), spouse({ id: "child", relationship: "enfant", phone: "+33600000001", firstName: "Noa" })],
  });
  assert.deepEqual(
    selected.recipients.map((row) => row.role),
    ["holder", "spouse"]
  );
  assert.equal(selected.recipients[1]?.phone, "+33611223344");
  assert.equal(selected.skipped.some((row) => row.reason === "lien"), true);
});

test("la case décochée, le Stop et le téléphone invalide sortent le conjoint", () => {
  const off = audience({ travelers: [traveler({ whatsappTravelUpdates: false })] });
  assert.equal(off.recipients.some((row) => row.role === "spouse"), false);
  assert.equal(off.skipped[0]?.reason, "decoche");

  const stopped = audience({ companions: [spouse({ optOutAt: "2026-02-01T00:00:00Z" })] });
  assert.equal(stopped.skipped[0]?.reason, "stop");
  assert.equal(stopped.recipients.some((row) => row.phone === "+33611223344"), false);
  assert.equal(stopped.recipients.some((row) => row.role === "holder"), true);

  const bare = audience({ companions: [spouse({ phone: "pas un numero" })] });
  assert.equal(bare.skipped[0]?.reason, "telephone");
});

test("même numéro que le titulaire : un seul envoi", () => {
  const selected = audience({ companions: [spouse({ phone: "06 01 02 03 04" })] });
  assert.equal(selected.recipients.length, 1);
  assert.equal(selected.recipients[0]?.role, "holder");
  assert.equal(selected.skipped[0]?.reason, "doublon");
});

test("un numéro déjà sur une autre fiche ne part pas en double et ne fusionne rien", () => {
  const selected = audience({
    other: [{ customerId: "other", phone: "+33611223344" }],
  });
  assert.equal(selected.recipients.some((row) => row.role === "spouse"), false);
  assert.equal(selected.skipped[0]?.reason, "autre_fiche");
  assert.equal(JSON.stringify(selected).includes("fusion"), false);
});

test("un conjoint de société ne reçoit que le séjour où il est voyageur", () => {
  const onTrip = audience();
  const colleague = selectTravelWhatsappAudience({
    holder: { ...holder, id: "colleague" },
    travelers: [traveler({ companionId: null, isAccountHolder: true })],
    companions: [spouse()],
  });
  assert.equal(onTrip.recipients.some((row) => row.role === "spouse"), true);
  assert.equal(colleague.recipients.some((row) => row.role === "spouse"), false);
});

test("l’argent et le compte ne préparent aucun envoi conjoint", () => {
  const selected = audience();
  for (const kind of ACCOUNT_NOTICE_KINDS) {
    const plan = planSpouseTravelDeliveries({
      kind,
      visible: true,
      body: "Votre relevé est prêt.",
      dossier: "Tel Aviv",
      audience: selected,
    });
    assert.equal(plan.length, 0, kind);
  }
  const hidden = planSpouseTravelDeliveries({
    kind: "pieces",
    visible: false,
    body: "Vos billets sont dans la réservation.",
    dossier: "Tel Aviv",
    audience: selected,
  });
  assert.equal(hidden.length, 0);
});

test("le premier envoi conjoint porte l’explication, une seule fois, sans lien de compte", () => {
  const selected = audience();
  const plan = planSpouseTravelDeliveries({
    kind: "sejour",
    visible: true,
    body: "Votre séjour à Tel Aviv est prêt.\nhttps://travelba.fr/mon-compte/reservations/TB-1",
    dossier: "Tel Aviv",
    audience: selected,
  });
  assert.equal(plan.length, 1);
  assert.match(plan[0]?.intro || "", /informations de voyage de Tel Aviv/);
  assert.match(plan[0]?.intro || "", /Stop/);
  assert.equal(plan[0]?.body.includes("mon-compte"), false);
  assert.match(plan[0]?.body || "", /Tel Aviv/);

  const again = audience({ companions: [spouse({ introSentAt: "2026-03-01T00:00:00Z" })] });
  const second = planSpouseTravelDeliveries({
    kind: "vol",
    visible: true,
    body: "Vol AF123 Paris → Tel Aviv.",
    dossier: "Tel Aviv",
    audience: again,
  });
  assert.equal(second[0]?.intro, null);
  assert.match(spouseTravelIntroText({ firstName: "Hugo", dossier: "Tel Aviv" }), /Hugo/);
  assert.equal(travelTextForSpouse("Ouvrir\nhttps://travelba.fr/e/c/ABCD").includes("/e/"), false);
});

test("deux conjoints au même numéro : un seul message", async () => {
  const selected = audience({
    travelers: [traveler(), traveler({ id: "twin", companionId: "twin" })],
    companions: [spouse(), spouse({ id: "twin", firstName: "Anne" })],
  });
  assert.equal(selected.recipients.filter((row) => row.role === "spouse").length, 1);
  const calls: { phone: string; intro: boolean }[] = [];
  const marked: string[] = [];
  const admin = {
    from() {
      return {
        update() {
          return {
            eq(column: string, value: string) {
              if (column === "id") marked.push(value);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };
  const plan = planSpouseTravelDeliveries({
    kind: "restaurant",
    visible: true,
    body: "Votre table est confirmée.",
    dossier: "Nice",
    audience: selected,
  });
  const result = await runSpouseDeliveries(admin as never, plan, "Nice", async (message) => {
    calls.push({ phone: message.phone, intro: message.intro });
    return { ok: true };
  });
  assert.deepEqual(result.sent, ["+33611223344"]);
  assert.deepEqual(result.intros, ["+33611223344"]);
  assert.equal(calls.filter((row) => row.intro).length, 1);
  assert.equal(calls.filter((row) => !row.intro).length, 1);
  assert.deepEqual(marked, ["spouse"]);
});

test("le Stop du conjoint ne coupe pas le titulaire, et l’historique se sépare par numéro", () => {
  const stopped = audience({ companions: [spouse({ optOutAt: "2026-04-01T00:00:00Z" })] });
  assert.equal(stopped.recipients.some((row) => row.role === "holder" && !holder.optOutAt), true);
  assert.equal(stopped.recipients.some((row) => row.phone === "+33611223344"), false);
  const safe = companionSafeText("Votre encours est de 120 €.\nhttps://travelba.fr/mon-compte/transactions\nVotre vol part demain.");
  assert.equal(/encours|mon-compte|120/.test(safe), false);
  assert.match(safe, /vol part demain/);
});

test("la case refuse un non-conjoint et un téléphone absent", () => {
  assert.match(spouseTravelToggleRefusal({ found: true, relationship: "enfant", phone: "+33611223344", columnReady: true }) || "", /conjoint/);
  assert.match(spouseTravelToggleRefusal({ found: true, relationship: "épouse", phone: "", columnReady: true }) || "", /téléphone/);
  assert.equal(spouseTravelToggleRefusal({ found: true, relationship: "mari", phone: "+33611223344", columnReady: true }), null);
});

test("le jumeau voyageur reçoit les infos voyage, sans intro, avec le lien de son espace", () => {
  const selected = audience({ twins: [twin()], ...tripWithTwin() });
  const twinRow = selected.recipients.find((row) => row.role === "jumeau");
  assert.equal(twinRow?.phone, twinPhone);
  assert.equal(twinRow?.customerId, "twin");
  assert.equal(twinRow?.introSent, true);
  assert.equal(selected.skipped.some((row) => row.reason === "autre_fiche"), false);

  const body = "Vol AF123 Paris → Tel Aviv.\nhttps://travelba.fr/mon-compte/reservations/TB-1\nhttps://travelba.fr/e/c/ABCD";
  for (const kind of TRAVEL_NOTICE_KINDS) {
    const plan = planSpouseTravelDeliveries({
      kind,
      visible: true,
      body,
      dossier: "Tel Aviv",
      audience: selected,
    });
    assert.equal(plan.length, 1, kind);
    assert.equal(plan[0]?.intro, null, kind);
    assert.equal(plan[0]?.companionId, null, kind);
    assert.match(plan[0]?.body || "", /mon-compte\/reservations\/TB-1/, kind);
    assert.equal((plan[0]?.body || "").includes("/e/"), false, kind);
    assert.match(plan[0]?.body || "", /AF123/, kind);
  }
});

test("le jumeau absent du séjour ne reçoit rien", () => {
  const absent = audience({ twins: [twin()] });
  assert.equal(absent.recipients.some((row) => row.role === "jumeau"), false);
  assert.equal(absent.skipped.some((row) => row.customerId === "twin" && row.reason === "voyageur"), true);
  assert.equal(absent.recipients.some((row) => row.role === "holder"), true);

  const homonyms = audience({
    twins: [twin()],
    travelers: [
      traveler({ id: "one", companionId: "one" }),
      traveler({ id: "two", companionId: "two" }),
    ],
    companions: [
      represented({ id: "one", firstName: "Léa", lastName: "Bernard" }),
      represented({ id: "two", firstName: "Léa", lastName: "Colin" }),
    ],
  });
  assert.equal(homonyms.recipients.some((row) => row.role === "jumeau"), false);

  const named = audience({
    twins: [twin()],
    travelers: [
      traveler({ id: "fiche", companionId: null, firstName: "Léa", lastName: "Martin" }),
      traveler({ id: "other", companionId: "other" }),
    ],
    companions: [represented({ id: "other", firstName: "Léa", lastName: "Noel" })],
  });
  assert.equal(named.recipients.some((row) => row.role === "jumeau"), true);

  const otherBirth = audience({
    twins: [twin({ birthDate: "1990-01-02" })],
    ...tripWithTwin(),
    companions: [represented({ birthDate: "2012-03-04" })],
  });
  assert.equal(otherBirth.recipients.some((row) => row.role === "jumeau"), false);
});

test("le jumeau ne reçoit pas les messages d’argent", () => {
  const selected = audience({ twins: [twin()], ...tripWithTwin({ travelers: [traveler()], companions: [spouse()] }) });
  assert.equal(selected.recipients.some((row) => row.role === "jumeau"), true);
  for (const kind of ACCOUNT_NOTICE_KINDS) {
    const plan = planSpouseTravelDeliveries({
      kind,
      visible: true,
      body: "Votre facture et le lien de paiement sont prêts.\nhttps://travelba.fr/mon-compte/transactions",
      dossier: "Tel Aviv",
      audience: selected,
    });
    assert.equal(plan.length, 0, kind);
  }
});

test("le Stop du jumeau bloque son numéro, le titulaire reste", () => {
  const stopped = audience({
    twins: [twin({ optOutAt: "2026-12-01T12:00:00Z" })],
    ...tripWithTwin(),
  });
  assert.equal(stopped.recipients.some((row) => row.role === "jumeau"), false);
  assert.equal(stopped.skipped.some((row) => row.customerId === "twin" && row.reason === "stop"), true);
  assert.equal(stopped.recipients.some((row) => row.role === "holder"), true);

  const shared = audience({
    twins: [twin({ optOutAt: "2026-12-01T12:00:00Z", phone: "+33611223344" })],
    ...tripWithTwin({ travelers: [traveler()], companions: [spouse()] }),
  });
  assert.equal(shared.recipients.some((row) => row.phone === "+33611223344"), false);
  assert.equal(shared.skipped.some((row) => row.reason === "stop"), true);
});

test("le même numéro n’est envoyé qu’une fois, et le téléphone du jumeau n’est pas une autre fiche", () => {
  const sameAsHolder = audience({
    twins: [twin({ phone: "06 01 02 03 04" })],
    ...tripWithTwin(),
  });
  assert.equal(sameAsHolder.recipients.length, 1);
  assert.equal(sameAsHolder.recipients[0]?.role, "holder");
  assert.equal(sameAsHolder.skipped.some((row) => row.reason === "doublon"), true);
  assert.equal(sameAsHolder.skipped.some((row) => row.reason === "autre_fiche"), false);

  const sameAsSpouse = audience({
    twins: [twin({ phone: "+33611223344" })],
    ...tripWithTwin({ travelers: [traveler()], companions: [spouse()] }),
    other: [
      { customerId: "twin", phone: "+33611223344" },
      { customerId: "other", phone: "+33611223344" },
    ],
  });
  assert.equal(sameAsSpouse.recipients.filter((row) => row.phone === "+33611223344").length, 1);
  assert.equal(sameAsSpouse.recipients.find((row) => row.phone === "+33611223344")?.role, "jumeau");
  assert.equal(sameAsSpouse.skipped.some((row) => row.reason === "autre_fiche"), false);
  assert.equal(sameAsSpouse.skipped.some((row) => row.reason === "doublon"), true);

  const listedAsOther = audience({
    twins: [twin()],
    ...tripWithTwin(),
    other: [{ customerId: "twin", phone: twinPhone }],
  });
  assert.equal(listedAsOther.recipients.some((row) => row.role === "jumeau" && row.phone === twinPhone), true);
  assert.equal(listedAsOther.skipped.some((row) => row.reason === "autre_fiche"), false);

  const quiet = audience({ twins: [twin({ optInAt: null })], ...tripWithTwin() });
  assert.equal(quiet.recipients.some((row) => row.role === "jumeau"), false);
  assert.equal(quiet.skipped.some((row) => row.reason === "optin"), true);
});

test("le chargement du dossier ajoute le jumeau opt-in du titulaire", async () => {
  const holderId = "11111111-1111-4111-8111-111111111111";
  const twinId = "22222222-2222-4222-8222-222222222222";
  const bookingId = "33333333-3333-4333-8333-333333333333";
  const db = memory({
    crm_customers: [
      {
        id: holderId,
        first_name: "Camille",
        last_name: "Martin",
        phone: "+33601020304",
        phone_secondary: null,
        whatsapp_opt_in_at: "2026-01-01T00:00:00Z",
        whatsapp_opt_out_at: null,
      },
      {
        id: twinId,
        first_name: "Léa",
        last_name: "Martin",
        phone: twinPhone,
        phone_secondary: null,
        whatsapp_opt_in_at: "2026-12-01T00:00:00Z",
        whatsapp_opt_out_at: null,
      },
    ],
    crm_bookings: [{ id: bookingId, customer_id: holderId, reference: "TB-2026-0001", title: "Tel Aviv", visible_to_client: true, trip_purpose: "perso" }],
    crm_booking_travelers: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        booking_id: bookingId,
        companion_id: "44444444-4444-4444-8444-444444444444",
        is_account_holder: false,
        first_name: "Léa Marie",
        last_name: "Dupont",
        whatsapp_travel_updates: true,
      },
    ],
    crm_travel_companions: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        customer_id: holderId,
        relationship: null,
        phone: null,
        first_name: "Léa Marie",
        last_name: "Dupont",
        usage_name: null,
        birth_date: null,
        whatsapp_opt_out_at: null,
        whatsapp_intro_sent_at: null,
      },
    ],
    crm_customer_twins: [{ customer_a: holderId, customer_b: twinId }],
  });
  const loaded = await loadTravelWhatsappAudience(db as unknown as SupabaseClient, bookingId);
  const roles = (loaded?.audience.recipients || []).map((row) => row.role);
  assert.deepEqual(roles, ["holder", "jumeau"]);
  assert.equal(loaded?.audience.recipients.find((row) => row.role === "jumeau")?.customerId, twinId);
  assert.equal(loaded?.audience.skipped.some((row) => row.reason === "autre_fiche"), false);

  const away = memory({
    crm_customers: [
      {
        id: holderId,
        first_name: "Camille",
        last_name: "Martin",
        phone: "+33601020304",
        whatsapp_opt_in_at: "2026-01-01T00:00:00Z",
        whatsapp_opt_out_at: null,
      },
      {
        id: twinId,
        first_name: "Léa",
        last_name: "Martin",
        phone: twinPhone,
        whatsapp_opt_in_at: "2026-12-01T00:00:00Z",
        whatsapp_opt_out_at: null,
      },
    ],
    crm_bookings: [{ id: bookingId, customer_id: holderId, reference: "TB-2026-0001", title: "Tel Aviv", visible_to_client: true, trip_purpose: "perso" }],
    crm_booking_travelers: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        booking_id: bookingId,
        companion_id: null,
        is_account_holder: false,
        first_name: "Hugo",
        last_name: "Martin",
        whatsapp_travel_updates: true,
      },
    ],
    crm_customer_twins: [{ customer_a: holderId, customer_b: twinId }],
  });
  const missed = await loadTravelWhatsappAudience(away as unknown as SupabaseClient, bookingId);
  assert.equal(missed?.audience.recipients.some((row) => row.role === "jumeau"), false);
  assert.equal(missed?.audience.skipped.some((row) => row.reason === "voyageur"), true);
});

test("les envois d’argent n’appellent pas l’éventail, les envois voyage oui", () => {
  const root = new URL(".", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, root), "utf8");
  for (const name of ["statement-dispatch.ts", "statement-send.ts", "hotel-option-whatsapp.ts", "whatsapp.ts"]) {
    assert.equal(read(name).includes("copyTravelNoticeToSpouses"), false, name);
  }
  for (const name of ["concierge-send.ts", "authorization-send.ts", "flight-watch-run.ts", "boarding-pass-send.ts", "restaurants-run.ts"]) {
    assert.equal(read(name).includes("copyTravelNoticeToSpouses"), true, name);
  }
  assert.equal(read("concierge-touchpoint-run.ts").includes("loadTravelWhatsappAudience"), true);
  assert.match(read("concierge-touchpoint-run.ts"), /role === "jumeau"/);
  assert.equal(read("mcp-messages.ts").includes("ensureSpouseTravelIntro"), true);
  assert.match(read("esta-run.ts"), /sendAuthorizationWhatsapp/);
  assert.match(read("uk-eta-run.ts"), /sendAuthorizationWhatsapp/);
  assert.equal(read("esta-run.ts").includes("ESTA_AUTO_WHATSAPP"), false);
  assert.equal(read("authorization-client-message.ts").includes('ESTA_AUTO_WHATSAPP = "1"'), false);
  assert.equal(read("authorization-client-message.ts").includes("ESTA_AUTO_WHATSAPP=true"), false);
});

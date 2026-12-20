import assert from "node:assert/strict";
import test from "node:test";
import { runMorningTrainTickets } from "./train-billets-run";
import { TRAIN_QUEUE_STATUSES } from "./mcp-trains";
import { trainTemplateReadiness } from "./mcp-train-templates";
import { trainContentDrafts } from "./train-content";
import { deliverTrainPlan } from "./train-send";
import { trainSlotLabel } from "./train-create";
import { trainWhatsappRecipient } from "./train-phone";

const CLIENT = "+33611111111";
const TEST_NUMBER = "+33772158257";

test("un numéro de test remplace le téléphone de la fiche, sans le réécrire", async () => {
  const dest = trainWhatsappRecipient({ telephone_test: TEST_NUMBER, customer_phone: CLIENT });
  assert.equal(dest.test, true);
  assert.equal(dest.numero, TEST_NUMBER);
  assert.notEqual(dest.numero, CLIENT);

  const saved = {
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
    from: process.env.TWILIO_WHATSAPP_FROM,
  };
  process.env.TWILIO_ACCOUNT_SID = "ACtest";
  process.env.TWILIO_AUTH_TOKEN = "token";
  process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+33600000000";
  const sentTo: string[] = [];
  const sent = await deliverTrainPlan({
    phone: dest.numero,
    plan: { modele: "session", corps: "Rappel de test." },
    fetchImpl: async (_url, init) => {
      const body = String(init?.body || "");
      const to = new URLSearchParams(body).get("To") || "";
      sentTo.push(to);
      assert.equal(to.includes(CLIENT.replace("+", "")), false);
      assert.match(to, /33772158257/);
      return new Response(JSON.stringify({ sid: "SMtest", status: "queued" }), { status: 201 });
    },
  });
  process.env.TWILIO_ACCOUNT_SID = saved.sid;
  process.env.TWILIO_AUTH_TOKEN = saved.token;
  process.env.TWILIO_WHATSAPP_FROM = saved.from;
  assert.equal(sent.ok, true);
  assert.equal(sentTo.length, 1);
  assert.equal(sentTo.some((to) => to.includes("33611111111")), false);
  assert.equal(trainWhatsappRecipient({ telephone_test: "06 11 11 11 11", customer_phone: CLIENT }).numero, "");
  assert.equal(trainWhatsappRecipient({ customer_phone: CLIENT }).numero, CLIENT);
});

test("le cron du matin envoie le billet au numéro de test, pas à la fiche", async () => {
  const saved = {
    billet: process.env.TWILIO_CONTENT_TRAIN_BILLET,
    role: process.env.SUPABASE_SERVICE_ROLE_KEY,
    vercel: process.env.VERCEL_ENV,
  };
  process.env.TWILIO_CONTENT_TRAIN_BILLET = "HXtest";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  delete process.env.VERCEL_ENV;
  const sentTo: string[] = [];
  const docId = "11111111-1111-4111-8111-111111111111";
  const admin = {
    from(table: string) {
      let op = "select";
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        update() {
          op = "update";
          return builder;
        },
        maybeSingle() {
          return Promise.resolve({
            data:
              table === "crm_customers"
                ? { first_name: "Raphaël", phone: CLIENT, whatsapp_opt_in_at: "2026-01-01", whatsapp_opt_out_at: null }
                : null,
            error: null,
          });
        },
        then(resolve: (value: unknown) => void) {
          if (op === "update") return resolve({ error: null });
          if (table === "crm_train_requests") {
            return resolve({
              data: [
                {
                  id: "22222222-2222-4222-8222-222222222222",
                  booking_id: "33333333-3333-4333-8333-333333333333",
                  customer_id: "44444444-4444-4444-8444-444444444444",
                  aller: [{ date: "2027-02-15", heure_depart: "10:00", heure_arrivee: "16:00", numero: "1234", depart_gare: "Paris", arrivee_gare: "Gstaad" }],
                  retour: [],
                  choix_aller: 0,
                  choix_retour: null,
                  billets_envoyes: [],
                  telephone_test: TEST_NUMBER,
                },
              ],
              error: null,
            });
          }
          if (table === "crm_booking_documents") return resolve({ data: [{ id: docId, file_name: "billet.pdf" }], error: null });
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
  const result = await runMorningTrainTickets(admin as never, {
    now: new Date("2027-02-15T07:10:00.000Z"),
    resolveSid: async () => "HXtest",
    send: async (input) => {
      sentTo.push(input.phone || "");
      assert.notEqual(input.phone, CLIENT);
      return { ok: true as const, sid: "SMtest" };
    },
  });
  if (saved.billet === undefined) delete process.env.TWILIO_CONTENT_TRAIN_BILLET;
  else process.env.TWILIO_CONTENT_TRAIN_BILLET = saved.billet;
  if (saved.role === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.role;
  if (saved.vercel === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = saved.vercel;
  assert.equal(result.envoyes, 1);
  assert.deepEqual(sentTo, [TEST_NUMBER]);
});

test("la file et les modèles disent ce qui est vraiment ouvert", () => {
  assert.ok(TRAIN_QUEUE_STATUSES.includes("propositions"));
  assert.ok(TRAIN_QUEUE_STATUSES.includes("en_attente"));
  assert.equal(trainSlotLabel("08:00", "À partir de 8h"), "À partir de 8h");
  assert.equal(trainSlotLabel("16:00", "À partir de 16h"), "À partir de 16h");
  const drafts = trainContentDrafts();
  const modeles = drafts.map((draft) => ({
    nom: draft.friendlyName,
    statut: draft.approuver === false ? "unsubmitted" : "approved",
  }));
  const ready = trainTemplateReadiness(modeles);
  assert.equal(ready.pret, true);
  assert.ok(ready.modeles_approuves.includes("train_accroche"));
  assert.ok(ready.listes_session.some((name) => name.startsWith("train_horaires_aller_")));
  assert.ok(ready.listes_session.some((name) => name.startsWith("train_horaires_retour_")));
  assert.equal(ready.modeles_approuves.some((name) => name.startsWith("train_horaires_")), false);
});

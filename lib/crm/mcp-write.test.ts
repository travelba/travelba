import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerTravelbaTools } from "./mcp-registry";
import {
  McpWriteError,
  creditManualTransfer,
  creditRevolutTransfer,
  prepareBookingUpdate,
  createClient,
  prepareClientCreate,
  prepareClientUpdate,
  prepareEmailAction,
  prepareManualCredit,
  preparePliantReconcile,
  prepareRevolutCredit,
  prepareRevolutExpense,
  matchRevolutExpense,
  prepareStripeCredit,
  publishBlock,
} from "./mcp-write";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const WIRE = "33333333-3333-4333-8333-333333333333";

function rejection(run: () => unknown) {
  return assert.rejects(async () => {
    await run();
  }, McpWriteError);
}

test("a manual credit stays a posted transfer and refuses a debit", () => {
  const credit = prepareManualCredit({ client_id: CLIENT, montant: "1 200,50", libelle: "Virement" });
  assert.ok(credit);
  assert.equal(credit.customer_id, CLIENT);
  assert.equal(credit.amount, 1200.5);
  assert.equal(credit.currency, "EUR");
  assert.throws(() => prepareManualCredit({ client_id: CLIENT, montant: 10, sens: "debit" }), /virements crédit/);
  assert.throws(() => prepareManualCredit({ client_id: CLIENT, montant: 10, type: "adjustment" }), /virements crédit/);
  assert.throws(() => prepareManualCredit({ client_id: "cyril", montant: 10 }), /Client invalide/);
  assert.throws(() => prepareManualCredit({ montant: 10 }), /Choisissez un client/);
  assert.throws(() => prepareManualCredit({ client_id: CLIENT, montant: 0 }), /supérieur à zéro/);
});

test("pliant reconcile names the movement and the reservation", () => {
  assert.deepEqual(preparePliantReconcile({ mouvement_id: WIRE, dossier_id: BOOKING }), {
    mouvementId: WIRE,
    dossierId: BOOKING,
    mode: "",
    carteId: null,
    confirmDuplicate: false,
  });
  assert.throws(() => preparePliantReconcile({ mouvement_id: WIRE }), /Dossier invalide/);
  assert.throws(() => preparePliantReconcile({ dossier_id: BOOKING, mouvement_id: "la dépense" }), /Dépense invalide/);
});

test("revolut credit names the transfer and the client", () => {
  assert.deepEqual(prepareRevolutCredit({ virement_id: WIRE, client_id: CLIENT }), {
    virementId: WIRE,
    clientId: CLIENT,
  });
  assert.throws(() => prepareRevolutCredit({ virement_id: WIRE }), /Client invalide/);
  assert.throws(() => prepareRevolutCredit({ client_id: CLIENT, virement_id: "le virement de ce matin" }), /Virement invalide/);
  assert.deepEqual(prepareRevolutExpense({ depense_id: WIRE, client_id: CLIENT, dossier_id: BOOKING }), {
    depenseId: WIRE,
    clientId: CLIENT,
    dossierId: BOOKING,
  });
  assert.throws(() => prepareRevolutExpense({ depense_id: WIRE, client_id: CLIENT }), /Dossier invalide/);
});

test("créer ou mettre à jour un dossier ne l’ouvre pas et ne prévient pas", () => {
  const write = readFileSync(new URL("./mcp-write.ts", import.meta.url), "utf8");
  const publish = write.slice(write.indexOf("export async function publishCarnet("), write.indexOf("export async function updateBooking("));
  const update = write.slice(write.indexOf("export async function updateBooking("), write.indexOf("export async function confirmService("));
  assert.match(publish, /notifyStayPublished/);
  assert.match(publish, /remindMissingPieces/);
  assert.doesNotMatch(update, /notifyStayPublished/);
  const notes = prepareBookingUpdate({ id: BOOKING, notes_internes: "Ne pas notifier" });
  assert.equal(Object.prototype.hasOwnProperty.call(notes.patch, "visible_to_client"), false);
  assert.equal(notes.patch.status, undefined);
  const trip = readFileSync(new URL("./mcp-trip.ts", import.meta.url), "utf8");
  const create = trip.slice(trip.indexOf("export async function createDossier"), trip.indexOf("type CompanionRow"));
  assert.match(create, /visible:\s*false/);
  assert.match(create, /notifie:\s*false/);
  assert.doesNotMatch(create, /notifyStayPublished/);
  const mail = readFileSync(new URL("./mcp-email.ts", import.meta.url), "utf8");
  const mailCreate = mail.slice(mail.indexOf("async function defaultPersist"), mail.indexOf("export async function createDossierFromEmail"));
  assert.match(mailCreate, /visibleToClient:\s*false/);
  assert.match(mailCreate, /status:\s*"draft"/);
  assert.doesNotMatch(mailCreate, /notifyStayPublished/);
});

test("showing a carnet keeps the agency guards", () => {
  assert.equal(publishBlock({ visible_to_client: false, archived_at: null }, [{ kind: "hotel" }]).deja_montre, false);
  assert.equal(publishBlock({ visible_to_client: true }, [{ kind: "hotel" }]).deja_montre, true);
  assert.throws(
    () => publishBlock({ archived_at: "2026-10-01", visible_to_client: false }, [{ kind: "hotel" }]),
    /Réactivez le dossier/
  );
  assert.throws(() => publishBlock({ visible_to_client: false }, [{ kind: "fee" }]), /au moins une carte/);
});

test("a booking update only accepts notes and dates", () => {
  const next = prepareBookingUpdate({
    id: BOOKING,
    notes_internes: "À rappeler",
    date_depart: "2026-11-02",
    date_retour: "",
  });
  assert.equal(next.patch.notes_internal, "À rappeler");
  assert.equal(next.patch.start_date, "2026-11-02");
  assert.equal(next.patch.end_date, null);
  assert.equal("status" in next.patch, false);
  assert.equal("destination" in next.patch, false);
  assert.equal(prepareBookingUpdate({ id: BOOKING, statut: "Confirmée" }).patch.status, "confirmed");
  assert.equal(prepareBookingUpdate({ id: BOOKING, statut: "brouillon" }).patch.status, "draft");
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, statut: "en voyage" }), /Statut inconnu/);
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, date_depart: "hier" }), /Date de départ/);
  assert.throws(() => prepareBookingUpdate({ reference: "TB-1" }), /Rien à modifier/);
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "7,5" }).patch.agency_fee_rate, "0.0750");
  assert.deepEqual(prepareBookingUpdate({ id: BOOKING, societe_id: CLIENT }).billing, {
    particulier: false,
    societeId: CLIENT,
  });
  assert.equal(prepareBookingUpdate({ reference: "TB-2026-0107", particulier: true }).billing?.particulier, true);
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, particulier: true, societe_id: CLIENT }), /particulier/);
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, particulier: "oui" }), /Particulier/);
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "compte" }).patch.agency_fee_rate, null);
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "0" }).patch.agency_fee_rate, "0.0000");
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "aucune" }).patch.agency_fee_rate, "0.0000");
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "0 %" }).patch.agency_fee_rate, "0.0000");
  assert.equal(prepareBookingUpdate({ id: BOOKING, commission_agence: "0%" }).patch.agency_fee_rate, "0.0000");
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, commission_agence: "12" }), /7,5/);
  const titled = prepareBookingUpdate({ id: BOOKING, titre: "Montpellier" });
  assert.equal(titled.patch.title, "Montpellier");
  assert.equal(titled.cover, null);
  const cleared = prepareBookingUpdate({ id: BOOKING, couverture: "catalogue" });
  assert.equal(cleared.patch.cover_image_path, null);
  assert.equal(cleared.patch.cover_credit, null);
  assert.deepEqual(cleared.cover, { clear: true });
  const place = prepareBookingUpdate({ id: BOOKING, couverture: "Montpellier" });
  assert.deepEqual(place.cover, { photo: "photo-city-montpellier" });
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, titre: "   " }), /vide/);
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, couverture: "photo-inconnu-xyz" }), /inconnue/i);
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, couverture: "Millau" }), /Pas de photo/);
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const image = prepareBookingUpdate({ id: BOOKING, couverture: png });
  assert.equal("cover_image_path" in image.patch, false);
  assert.equal(image.cover && "image" in image.cover && image.cover.image.source, "file");
  assert.equal(image.cover && "image" in image.cover && image.cover.credit, "Image générée par IA");
  const named = prepareBookingUpdate({
    id: BOOKING,
    couverture: `https://images.example.com/cover.png`,
    credit: "Image générée par IA",
  });
  assert.equal(named.cover && "image" in named.cover && named.cover.image.source, "url");
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, couverture: "http://images.example.com/a.jpg" }), /HTTPS/);
  const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(80)]).toString("base64");
  assert.throws(() => prepareBookingUpdate({ id: BOOKING, couverture: gif }), /JPEG/);
});

test("an email leaves the queue only with an explicit action", () => {
  assert.deepEqual(prepareEmailAction({ id: WIRE, action: "refuser" }), {
    action: "refuser",
    id: WIRE,
    dossierId: "",
    cartes: false,
    forcer: false,
  });
  assert.equal(prepareEmailAction({ id: WIRE, action: "rattacher", dossier_id: BOOKING, cartes: true }).cartes, true);
  assert.equal(prepareEmailAction({ id: WIRE, action: "rattacher", dossier_id: BOOKING }).dossierId, BOOKING);
  assert.equal(prepareEmailAction({ id: WIRE, action: "mettre_a_jour", dossier_id: BOOKING }).action, "mettre_a_jour");
  assert.throws(() => prepareEmailAction({ id: WIRE, action: "rattacher" }), /Dossier invalide/);
  assert.throws(() => prepareEmailAction({ id: WIRE, action: "mettre_a_jour" }), /Dossier invalide/);
  assert.throws(() => prepareEmailAction({ id: WIRE, action: "ignorer" }), /Action inconnue/);
  assert.equal(prepareEmailAction({ id: WIRE, action: "creer_dossier" }).action, "creer_dossier");
  assert.equal(prepareEmailAction({ id: WIRE, action: "creer_dossier" }).dossierId, "");
});

test("a client is created with an email and a name, and updated by id", () => {
  const created = prepareClientCreate({ email: "Ada@Travelba.fr", prenom: "Ada", nom: "Lovelace" });
  assert.equal(created.email, "ada@travelba.fr");
  const nameless = prepareClientCreate({ prenom: "Yannick", nom: "Benamara" });
  assert.equal(nameless.email, null);
  assert.equal(prepareClientCreate({ email: "  ", prenom: "Yannick", nom: "Benamara" }).email, null);
  assert.throws(() => prepareClientCreate({ email: "ada", prenom: "Ada", nom: "Lovelace" }), /e-mail/);
  assert.throws(() => prepareClientCreate({ email: "ada@travelba.fr", prenom: "Ada" }), /Nom invalide/);
  const updated = prepareClientUpdate({ id: CLIENT, prenom: "Ada", societe: "TBA" });
  assert.equal(updated.patch.first_name, "Ada");
  assert.equal(updated.patch.company_name, "TBA");
  assert.equal(updated.company?.company_name, "TBA");
  const siretOnly = prepareClientUpdate({ id: CLIENT, siret: "73282932000074", tva: "FR123", ville: "Paris" });
  assert.equal(Object.keys(siretOnly.patch).length, 0);
  assert.equal(siretOnly.company?.siret, "73282932000074");
  assert.equal(siretOnly.company?.billing_city, "Paris");
  assert.equal(prepareClientUpdate({ id: CLIENT, commission_agence: "5" }).patch.agency_fee_rate, "0.0500");
  assert.equal(prepareClientUpdate({ id: CLIENT, commission_agence: "defaut" }).patch.agency_fee_rate, null);
  assert.throws(() => prepareClientUpdate({ id: CLIENT, commission_agence: "8" }), /7,5/);
  assert.equal(prepareClientUpdate({ id: CLIENT, supprimer_societe_id: BOOKING }).removeCompanyId, BOOKING);
  assert.equal(prepareClientUpdate({ id: CLIENT, masquer_prix: true }).patch.hide_client_prices, true);
  assert.equal(prepareClientUpdate({ id: CLIENT, zero_frais: true }).patch.zero_fees, true);
  assert.equal(prepareClientUpdate({ id: CLIENT, zero_frais: false }).patch.zero_fees, false);
  assert.equal(prepareClientUpdate({ id: CLIENT, masquer_prix: false }).patch.hide_client_prices, false);
  assert.throws(() => prepareClientUpdate({ id: CLIENT, masquer_prix: "oui" }), /masquer_prix/);
  assert.throws(() => prepareClientUpdate({ id: CLIENT }), /Rien à modifier/);
  const dubai = prepareClientUpdate({
    id: CLIENT,
    adresse: "Apartment 1204, Marina Gate",
    code_postal: "",
    ville: "Dubaï",
    pays: "Émirats arabes unis",
  });
  assert.equal(dubai.company?.billing_address_line, "Apartment 1204, Marina Gate");
  assert.equal(dubai.company?.billing_postal_code, "");
  assert.equal(dubai.company?.billing_city, "Dubaï");
  assert.equal(dubai.company?.billing_country, "Émirats arabes unis");
  assert.equal("address_line" in dubai.patch, false);
  assert.throws(() => prepareClientUpdate({ id: "nom", prenom: "Ada" }), /Client invalide/);
});

test("créer un client sans e-mail n’écrit pas d’adresse et n’invite pas", async () => {
  const writes: Record<string, unknown>[] = [];
  const admin = fakeAdmin({
    crm_customers: null,
    onInsert(_table, payload) {
      writes.push(payload);
      return { id: CLIENT, first_name: payload.first_name, last_name: payload.last_name, email: payload.email };
    },
  });
  const result = await createClient({ prenom: "Yannick", nom: "Benamara" }, admin);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].email, null);
  assert.equal(result.email, null);
  assert.equal(result.invite, false);
});

test("crediting a missing client does not insert a ledger line", async () => {
  const writes: string[] = [];
  const admin = fakeAdmin({
    crm_customers: null,
    onInsert(table) {
      writes.push(table);
    },
  });
  await rejection(() => creditManualTransfer({ client_id: CLIENT, montant: 80 }, admin));
  assert.deepEqual(writes, []);
});

test("a manual credit inserts one posted transfer", async () => {
  const writes: { table: string; payload: Record<string, unknown> }[] = [];
  const admin = fakeAdmin({
    crm_customers: { id: CLIENT },
    onInsert(table, payload) {
      writes.push({ table, payload });
      return { id: "tx-1", ...payload };
    },
  });
  const result = await creditManualTransfer({ client_id: CLIENT, montant: 80, libelle: "Virement" }, admin);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].table, "crm_transactions");
  assert.equal(writes[0].payload.direction, "credit");
  assert.equal(writes[0].payload.kind, "transfer");
  assert.equal(writes[0].payload.status, "posted");
  assert.equal(writes[0].payload.source, "manual");
  assert.equal(result.mouvement.client_id, CLIENT);
});

test("un crédit Stripe exige le paiement et le client", () => {
  const credit = prepareStripeCredit({ paiement_id: WIRE, client_id: CLIENT });
  assert.equal(credit.paiementId, WIRE);
  assert.equal(credit.clientId, CLIENT);
  assert.throws(() => prepareStripeCredit({ client_id: CLIENT }), /Paiement invalide/);
  assert.throws(() => prepareStripeCredit({ paiement_id: WIRE }), /Client invalide/);
});

test("a revolut expense match does not write the client ledger", async () => {
  const writes: string[] = [];
  const admin = fakeAdmin({
    crm_customers: { id: CLIENT },
    crm_revolut_transactions: { id: WIRE, status: "unmatched", direction: "debit", currency: "EUR" },
    onInsert(table) {
      writes.push(table);
    },
  });
  await rejection(() =>
    matchRevolutExpense({ depense_id: WIRE, client_id: CLIENT, dossier_id: BOOKING }, admin)
  );
  assert.deepEqual(writes, []);
});

test("an already matched revolut transfer is not credited again", async () => {
  const writes: string[] = [];
  const admin = fakeAdmin({
    crm_customers: { id: CLIENT },
    crm_revolut_transactions: { id: WIRE, status: "matched", direction: "credit", currency: "EUR" },
    onInsert(table) {
      writes.push(table);
    },
  });
  await rejection(() => creditRevolutTransfer({ virement_id: WIRE, client_id: CLIENT }, admin));
  assert.deepEqual(writes, []);
});

test("write tools are not marked read-only", () => {
  const seen: { name: string; readOnly: boolean; openWorld: boolean }[] = [];
  registerTravelbaTools({
    registerTool(name: string, config: { annotations?: { readOnlyHint?: boolean; openWorldHint?: boolean } }) {
      seen.push({
        name,
        readOnly: config.annotations?.readOnlyHint === true,
        openWorld: config.annotations?.openWorldHint === true,
      });
    },
  } as unknown as Parameters<typeof registerTravelbaTools>[0]);
  assert.equal(seen.find((tool) => tool.name === "crediter_virement")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "publier_carnet")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "tableau_de_bord")?.readOnly, true);
  assert.equal(seen.find((tool) => tool.name === "lire_email")?.readOnly, true);
  assert.equal(seen.find((tool) => tool.name === "lire_email")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "confirmer_service")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "crediter_revolut")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "rapprocher_depense_revolut")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "rapprocher_depense_revolut")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "crediter_stripe")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "ajouter_piece")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "ajouter_piece")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "requalifier_piece")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "requalifier_piece")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "notifier_piece")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "notifier_piece")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "notifier_carte_embarquement")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "notifier_carte_embarquement")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "envoyer_releve")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "envoyer_releve")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "modifier_titulaire")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "modifier_titulaire")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "definir_role_societe")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "definir_role_societe")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "inviter_client")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "inviter_client")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "renvoyer_acces_whatsapp")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "renvoyer_acces_whatsapp")?.openWorld, true);
  assert.equal(seen.find((tool) => tool.name === "mettre_a_jour_accompagnant")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "mettre_a_jour_accompagnant")?.openWorld, false);
  assert.equal(seen.find((tool) => tool.name === "ajouter_accompagnant")?.readOnly, false);
  assert.equal(seen.find((tool) => tool.name === "ajouter_accompagnant")?.openWorld, false);
  for (const name of ["creer_dossier", "ajouter_voyageur", "modifier_voyageur", "retirer_voyageur", "fusionner_compagnon", "ajouter_vol", "modifier_vol", "retirer_passager_vol", "retirer_carte", "retablir_carte", "definir_visibilite_carte", "preparer_message_carnet", "ajouter_hotel", "modifier_hotel", "ajouter_accueil_vip"]) {
    assert.equal(seen.find((tool) => tool.name === name)?.readOnly, false);
    assert.equal(seen.find((tool) => tool.name === name)?.openWorld, false);
  }
});

function fakeAdmin(script: {
  crm_customers: Record<string, unknown> | null;
  crm_revolut_transactions?: Record<string, unknown> | null;
  onInsert?: (table: string, payload: Record<string, unknown>) => Record<string, unknown> | void;
}) {
  function from(table: string) {
    let op = "select";
    let payload: Record<string, unknown> = {};
    const api = {
      select() {
        return api;
      },
      insert(value: Record<string, unknown>) {
        op = "insert";
        payload = value;
        return api;
      },
      update(value: Record<string, unknown>) {
        op = "update";
        payload = value;
        return api;
      },
      eq() {
        return api;
      },
      maybeSingle() {
        return Promise.resolve(finish());
      },
      single() {
        return Promise.resolve(finish());
      },
    };
    function finish() {
      if (op === "insert") {
        const created = script.onInsert?.(table, payload) ?? null;
        return { data: created, error: created ? null : { code: "23502", message: "insert" } };
      }
      if (table === "crm_customers") return { data: script.crm_customers, error: null };
      if (table === "crm_revolut_transactions") return { data: script.crm_revolut_transactions ?? null, error: null };
      return { data: null, error: null };
    }
    return api;
  }
  return { from } as unknown as SupabaseClient;
}

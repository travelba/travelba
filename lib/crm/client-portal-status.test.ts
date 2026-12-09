import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HOTEL_OPTION_TEMPLATE_KEY } from "./hotel-option-whatsapp";
import { readChercherClients, readFicheClient } from "./mcp-read";
import {
  CONNEXION_TEMPLATE_KEY,
  accesHotelsView,
  connexionInviteStamps,
  espaceClientView,
  loadClientPortal,
  loadHotelAccessList,
  passwordActivationAt,
  type EspaceClientInput,
} from "./client-portal-status";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function space(over: Partial<EspaceClientInput> = {}): EspaceClientInput {
  return {
    authKnown: true,
    authLinked: false,
    authRead: true,
    mustSetPassword: false,
    passwordSetAt: null,
    lastSignInAt: null,
    invitations: [],
    loginsRead: true,
    anyLogin: false,
    derniereClient: null,
    premiereEspace: null,
    passwordActivities: [],
    ...over,
  };
}

test("un compte sans accès n’est ni invité ni activé", () => {
  assert.deepEqual(espaceClientView(space()), {
    invitation_envoyee: false,
    invitation_le: null,
    invitation_canal: null,
    compte_active: false,
    active_le: null,
    activation: null,
    derniere_connexion: null,
  });
});

test("le mot de passe prime, y compris s’il a été réécrit ensuite", () => {
  const at = passwordActivationAt({
    passwordSetAt: "2026-04-01T08:00:00.000Z",
    activities: [
      { at: "2026-03-02T11:40:00.000Z", summary: "A enregistré son mot de passe" },
      { at: "2026-04-01T08:00:00.000Z", summary: "A changé son mot de passe" },
    ],
  });
  assert.equal(at, "2026-03-02T11:40:00.000Z");
  const view = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: true,
      passwordSetAt: "2026-04-01T08:00:00.000Z",
      passwordActivities: [{ at: "2026-03-02T11:40:00.000Z", summary: "A enregistré son mot de passe" }],
      premiereEspace: "2026-03-02T11:41:00.000Z",
      derniereClient: "2026-06-18T07:05:00.000Z",
      anyLogin: true,
      invitations: [{ at: "2026-03-02T09:15:00.000Z", canal: "whatsapp" }],
    })
  );
  assert.equal(view.compte_active, true);
  assert.equal(view.active_le, "2026-03-02T11:40:00.000Z");
  assert.equal(view.activation, "mot_de_passe");
  assert.equal(view.invitation_envoyee, true);
  assert.equal(view.invitation_canal, "whatsapp");
  assert.equal(view.derniere_connexion, "2026-06-18T07:05:00.000Z");
});

test("l’invitation sans mot de passe n’active pas, et l’ouverture agence non plus", () => {
  const invited = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: true,
      lastSignInAt: "2026-03-02T09:20:00.000Z",
      anyLogin: true,
      derniereClient: null,
    })
  );
  assert.equal(invited.compte_active, false);
  assert.equal(invited.invitation_envoyee, true);
  assert.equal(invited.invitation_le, null);
  assert.equal(invited.derniere_connexion, null);
  assert.equal(invited.active_le, null);

  const desk = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: false,
      lastSignInAt: "2026-06-20T10:00:00.000Z",
      anyLogin: true,
      derniereClient: null,
    })
  );
  assert.equal(desk.compte_active, false);
  assert.equal(desk.derniere_connexion, null);
  assert.equal(desk.invitation_envoyee, false);
});

test("une connexion précédente dit que le compte est actif, sans date d’activation", () => {
  const view = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: false,
      anyLogin: true,
      derniereClient: "2026-01-15T18:00:00.000Z",
    })
  );
  assert.equal(view.compte_active, true);
  assert.equal(view.active_le, null);
  assert.equal(view.activation, null);
  assert.equal(view.derniere_connexion, "2026-01-15T18:00:00.000Z");
});

test("sans horodatage de mot de passe, la première connexion password ou magique sert", () => {
  const view = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: false,
      premiereEspace: "2026-03-04T09:00:00.000Z",
      derniereClient: "2026-03-04T09:00:00.000Z",
      anyLogin: true,
      passwordActivities: [{ at: "2026-05-01T00:00:00.000Z", summary: "A changé son mot de passe" }],
    })
  );
  assert.equal(view.activation, "premiere_connexion");
  assert.equal(view.active_le, "2026-03-04T09:00:00.000Z");
});

test("sans lecture Auth, on ne devine pas l’activation", () => {
  const unknown = espaceClientView(space({ authKnown: false, authRead: false, loginsRead: false }));
  assert.equal(unknown.compte_active, null);
  const linked = espaceClientView(space({ authLinked: true, authRead: false, loginsRead: false }));
  assert.equal(linked.compte_active, null);
});

test("last_sign_in_at ne sert que s’il n’existe aucune ligne de connexion", () => {
  const alone = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: false,
      lastSignInAt: "2026-02-02T12:00:00.000Z",
      anyLogin: false,
    })
  );
  assert.equal(alone.derniere_connexion, "2026-02-02T12:00:00.000Z");
  assert.equal(alone.compte_active, true);
  assert.equal(alone.active_le, null);
  assert.equal(alone.activation, null);
  const withDesk = espaceClientView(
    space({
      authLinked: true,
      mustSetPassword: false,
      lastSignInAt: "2026-02-02T12:00:00.000Z",
      anyLogin: true,
    })
  );
  assert.equal(withDesk.derniere_connexion, null);
});

test("le WhatsApp connexion n’est une invitation qu’avant l’activation", () => {
  assert.equal(CONNEXION_TEMPLATE_KEY, "connexion");
  assert.equal(HOTEL_OPTION_TEMPLATE_KEY, "option_hotel_activee");
  const before = connexionInviteStamps({
    cutoff: "2026-03-02T11:40:00.000Z",
    activeWithoutDate: false,
    messages: [
      { at: "2026-03-02T09:15:00.000Z", status: "sent", template: "connexion" },
      { at: "2026-03-02T11:45:00.000Z", status: "delivered", template: "connexion" },
      { at: "2026-03-02T09:10:00.000Z", status: "failed", template: "connexion" },
    ],
  });
  assert.deepEqual(before, [{ at: "2026-03-02T09:15:00.000Z", canal: "whatsapp" }]);
  const pending = connexionInviteStamps({
    cutoff: null,
    activeWithoutDate: false,
    messages: [{ at: "2026-03-02T09:15:00.000Z", status: "read", template: "connexion" }],
  });
  assert.equal(pending.length, 1);
  const ambiguous = connexionInviteStamps({
    cutoff: null,
    activeWithoutDate: true,
    messages: [{ at: "2026-03-02T09:15:00.000Z", status: "sent", template: "connexion" }],
  });
  assert.deepEqual(ambiguous, []);
});

test("l’accès Hôtels reprend le réglage réel, la demande et les dates connues", () => {
  const closed = accesHotelsView({
    flags: null,
    pendingRead: false,
    pending: false,
    pendingAt: null,
    eventsRead: false,
    events: [],
    announceRead: false,
    announcements: [],
  });
  assert.equal(closed.actif, null);
  assert.equal(closed.mode, null);
  assert.equal(closed.reservation_api, null);
  assert.equal(closed.demande_en_attente, null);

  const demo = accesHotelsView({
    flags: { enabled: true, demo: true, live: true, leApi: true },
    pendingRead: true,
    pending: false,
    pendingAt: null,
    eventsRead: true,
    events: [],
    announceRead: true,
    announcements: [],
  });
  assert.equal(demo.mode, "demonstration");
  assert.equal(demo.reservation_api, false);
  const apiInconnue = accesHotelsView({
    flags: { enabled: true, demo: false, live: true, leApi: null },
    pendingRead: true,
    pending: false,
    pendingAt: null,
    eventsRead: true,
    events: [],
    announceRead: true,
    announcements: [],
  });
  assert.equal(apiInconnue.mode, "reel");
  assert.equal(apiInconnue.reservation_api, null);

  const live = accesHotelsView({
    flags: { enabled: true, demo: false, live: true, leApi: true },
    pendingRead: true,
    pending: true,
    pendingAt: "2026-03-01T08:00:00.000Z",
    eventsRead: true,
    events: [
      { at: "2026-03-02T13:30:00.000Z", enabled: true },
      { at: "2026-03-02T13:40:00.000Z", enabled: true },
      { at: "2026-03-02T13:00:00.000Z", enabled: false },
    ],
    announceRead: true,
    announcements: [{ at: "2026-03-02T13:41:00.000Z" }, { at: "2026-03-02T13:42:00.000Z" }],
  });
  assert.equal(live.actif, true);
  assert.equal(live.mode, "reel");
  assert.equal(live.reservation_api, true);
  assert.equal(live.demande_en_attente, true);
  assert.equal(live.demande_le, "2026-03-01T08:00:00.000Z");
  assert.equal(live.active_le, "2026-03-02T13:40:00.000Z");
  assert.equal(live.annonce_le, "2026-03-02T13:42:00.000Z");

  const off = accesHotelsView({
    flags: { enabled: false, demo: false, live: false, leApi: false },
    pendingRead: true,
    pending: false,
    pendingAt: null,
    eventsRead: true,
    events: [{ at: "2026-03-02T13:40:00.000Z", enabled: true }],
    announceRead: true,
    announcements: [],
  });
  assert.equal(off.actif, false);
  assert.equal(off.mode, null);
  assert.equal(off.active_le, null);
  assert.equal(off.reservation_api, false);
});

type Row = Record<string, unknown>;

function memory(tables: Record<string, Row[]>, user: Row | null) {
  return {
    auth: {
      admin: {
        async getUserById() {
          return { data: { user }, error: null };
        },
      },
    },
    from(table: string) {
      const filters: { col: string; op: "eq" | "in"; value: unknown }[] = [];
      let ascending = true;
      let cap = 1000;
      const take = () => {
        const rows = (tables[table] || []).filter((row) =>
          filters.every((filter) => {
            if (filter.op === "eq") return row[filter.col] === filter.value;
            return Array.isArray(filter.value) && filter.value.includes(row[filter.col]);
          })
        );
        rows.sort((a, b) => {
          const left = String(a.created_at || "");
          const right = String(b.created_at || "");
          return ascending ? left.localeCompare(right) : right.localeCompare(left);
        });
        return rows.slice(0, cap);
      };
      const api = {
        select() {
          return api;
        },
        eq(col: string, value: unknown) {
          filters.push({ col, op: "eq", value });
          return api;
        },
        in(col: string, value: unknown) {
          filters.push({ col, op: "in", value });
          return api;
        },
        order(_col: string, opts?: { ascending?: boolean }) {
          ascending = opts?.ascending !== false;
          return api;
        },
        limit(n: number) {
          cap = n;
          return api;
        },
        or() {
          return api;
        },
        not() {
          return api;
        },
        gte() {
          return api;
        },
        lte() {
          return api;
        },
        is() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve({ data: take()[0] || null, error: null });
        },
        then(resolve: (value: { data: Row[]; error: null }) => void) {
          resolve({ data: take(), error: null });
        },
      };
      return api;
    },
  } as unknown as SupabaseClient;
}

test("fiche_client assemble l’espace et les hôtels sans inventer de date", async () => {
  const admin = memory(
    {
      crm_customers: [
        {
          id: CLIENT,
          first_name: "Camille",
          last_name: "Martin",
          usage_name: null,
          company_name: null,
          email: "camille@example.com",
          phone: null,
          birth_date: null,
          on_hold: false,
          created_at: "2026-03-01T00:00:00.000Z",
          auth_user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          hotel_booking_enabled: true,
          hotel_demo: false,
          hotel_direct_live: true,
          hotel_le_api_booking: true,
        },
        {
          id: OTHER,
          first_name: "Revue",
          last_name: "Hotels",
          email: "revue@example.com",
          auth_user_id: null,
          hotel_booking_enabled: true,
          hotel_demo: true,
          hotel_direct_live: true,
          hotel_le_api_booking: true,
        },
      ],
      crm_customer_logins: [
        { customer_id: CLIENT, method: "magiclink", created_at: "2026-03-02T11:41:00.000Z" },
        { customer_id: CLIENT, method: "password", created_at: "2026-06-18T07:05:00.000Z" },
        { customer_id: CLIENT, method: "desk", created_at: "2026-06-20T10:00:00.000Z" },
      ],
      crm_customer_activity: [
        { customer_id: CLIENT, action: "password", summary: "A enregistré son mot de passe", created_at: "2026-03-02T11:40:00.000Z" },
        { customer_id: CLIENT, action: "password", summary: "A changé son mot de passe", created_at: "2026-04-01T08:00:00.000Z" },
      ],
      crm_audit_events: [
        {
          customer_id: CLIENT,
          action: "invitation_client",
          summary: "Invitation envoyée",
          detail: { canal: "email" },
          created_at: "2026-03-02T09:16:00.000Z",
        },
        {
          customer_id: CLIENT,
          action: "invitation_client",
          summary: "Invitation déjà envoyée",
          detail: { canal: "email" },
          created_at: "2026-03-03T09:00:00.000Z",
        },
      ],
      crm_entry_links: [
        { email: "camille@example.com", otp_type: "invite", channel: "whatsapp", created_at: "2026-03-02T09:16:00.000Z" },
        { email: "camille@example.com", otp_type: "recovery", channel: "email", created_at: "2026-03-01T09:00:00.000Z" },
      ],
      crm_whatsapp_messages: [
        { customer_id: CLIENT, template_key: "connexion", status: "sent", created_at: "2026-03-02T09:15:00.000Z" },
        { customer_id: CLIENT, template_key: "connexion", status: "sent", created_at: "2026-03-02T11:45:00.000Z" },
        { customer_id: CLIENT, template_key: "option_hotel_activee", status: "failed", created_at: "2026-03-02T13:41:00.000Z" },
        { customer_id: CLIENT, template_key: "option_hotel_activee", status: "sent", created_at: "2026-03-02T13:42:00.000Z" },
      ],
      crm_hotel_access_requests: [
        { customer_id: OTHER, status: "pending", created_at: "2026-05-01T09:00:00.000Z" },
      ],
      crm_hotel_access_events: [
        { customer_id: CLIENT, enabled: false, created_at: "2026-03-02T13:00:00.000Z" },
        { customer_id: CLIENT, enabled: true, created_at: "2026-03-02T13:30:00.000Z" },
        { customer_id: CLIENT, enabled: true, created_at: "2026-03-02T13:40:00.000Z" },
      ],
    },
    {
      confirmed_at: "2026-01-01T00:00:00.000Z",
      email_confirmed_at: "2026-01-01T00:00:00.000Z",
      last_sign_in_at: "2026-06-20T10:00:00.000Z",
      app_metadata: {
        must_set_password: false,
        password_set_at: "2026-04-01T08:00:00.000Z",
      },
    }
  );

  const loaded = await loadClientPortal(admin, { id: CLIENT, email: "camille@example.com" });
  assert.deepEqual(loaded, {
    espace_client: {
      invitation_envoyee: true,
      invitation_le: "2026-03-02T09:15:00.000Z",
      invitation_canal: "whatsapp",
      compte_active: true,
      active_le: "2026-03-02T11:40:00.000Z",
      activation: "mot_de_passe",
      derniere_connexion: "2026-06-18T07:05:00.000Z",
    },
    acces_hotels: {
      actif: true,
      mode: "reel",
      reservation_api: true,
      demande_en_attente: false,
      demande_le: null,
      active_le: "2026-03-02T13:40:00.000Z",
      annonce_le: "2026-03-02T13:42:00.000Z",
    },
  });

  const fiche = await readFicheClient({ id: CLIENT }, admin);
  assert.equal("espace_client" in fiche, true);
  if (!("espace_client" in fiche) || !("acces_hotels" in fiche)) return;
  assert.deepEqual(fiche.espace_client, loaded.espace_client);
  assert.deepEqual(fiche.acces_hotels, loaded.acces_hotels);
  assert.equal(fiche.nom, "Camille Martin");

  const list = await readChercherClients({ q: "Camille" }, admin);
  const camille = list.clients?.find((row) => row.id === CLIENT);
  const revue = list.clients?.find((row) => row.id === OTHER);
  assert.deepEqual(camille?.acces_hotels, {
    actif: true,
    mode: "reel",
    reservation_api: true,
    demande_en_attente: false,
  });
  assert.deepEqual(revue?.acces_hotels, {
    actif: true,
    mode: "demonstration",
    reservation_api: false,
    demande_en_attente: true,
  });
  const listed = await loadHotelAccessList(admin, [CLIENT, OTHER]);
  assert.deepEqual(listed.get(CLIENT), {
    actif: true,
    mode: "reel",
    reservation_api: true,
    demande_en_attente: false,
  });
  assert.deepEqual(listed.get(OTHER), {
    actif: true,
    mode: "demonstration",
    reservation_api: false,
    demande_en_attente: true,
  });
});

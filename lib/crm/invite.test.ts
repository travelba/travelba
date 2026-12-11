import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inviteCustomer } from "./invite";
import { isPortalAuthEmail, portalAuthEmail } from "./invite-channel";
import type { CrmCustomer } from "./types";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const AUTH = "99999999-9999-4999-8999-999999999999";

function customer(extra: Partial<CrmCustomer> = {}): CrmCustomer {
  return {
    id: CLIENT,
    auth_user_id: null,
    first_name: "Camille",
    last_name: "Martin",
    email: "",
    phone: "+33601020304",
    phone_secondary: null,
    whatsapp: null,
    birth_date: null,
    sex: null,
    nationality: null,
    address_line: null,
    postal_code: null,
    city: null,
    country: null,
    flying_blue: null,
    loyalty: null,
    iban: null,
    company_name: null,
    siret: null,
    vat_number: null,
    billing_email: null,
    billing_address_line: null,
    billing_postal_code: null,
    billing_city: null,
    billing_country: null,
    company_role: null,
    billing_parent_id: null,
    language: "fr",
    ...extra,
  } as CrmCustomer;
}

function fakeAdmin() {
  const ops: { table: string; op: string; payload: Record<string, unknown> }[] = [];
  const row = customer();
  const admin = {
    auth: {
      admin: {
        async generateLink(args: { type: string; email: string }) {
          ops.push({ table: "auth", op: "generateLink", payload: args });
          return {
            error: null,
            data: {
              user: { id: AUTH, user_metadata: {}, app_metadata: {} },
              properties: { hashed_token: "hashed-token" },
            },
          };
        },
        async getUserById() {
          return { data: { user: { app_metadata: {} } }, error: null };
        },
        async updateUserById(_id: string, body: Record<string, unknown>) {
          ops.push({ table: "auth", op: "updateUser", payload: body });
          return { error: null };
        },
      },
    },
    from(table: string) {
      const api = {
        update(value: Record<string, unknown>) {
          ops.push({ table, op: "update", payload: value });
          if (table === "crm_customers" && typeof value.auth_user_id === "string") row.auth_user_id = value.auth_user_id;
          return api;
        },
        insert(value: Record<string, unknown>) {
          ops.push({ table, op: "insert", payload: value });
          return api;
        },
        select() {
          return api;
        },
        eq() {
          return api;
        },
        is() {
          return api;
        },
        single() {
          return Promise.resolve({ data: { ...row }, error: null });
        },
        then(resolve: (value: { data: null; error: null }) => void) {
          return Promise.resolve({ data: null, error: null }).then(resolve);
        },
      };
      return api;
    },
  };
  return { admin: admin as unknown as SupabaseClient, ops, row };
}

test("une fiche sans e-mail est invitée par WhatsApp, avec une adresse Auth invisible", async () => {
  const { admin, ops, row } = fakeAdmin();
  let emailed = false;
  let whatsapp = 0;
  const links: { email?: string | null; channel?: string | null }[] = [];
  const result = await inviteCustomer(customer(), "https://travelba.fr", {
    canal: "whatsapp",
    runtime: {
      admin,
      sendEmail: async () => {
        emailed = true;
        return true;
      },
      sendWhatsapp: async () => {
        whatsapp += 1;
        return { ok: true, sid: "SM1" };
      },
      createLink: async (_admin, origin, input) => {
        links.push({ email: input.email, channel: input.channel });
        return `${origin}/e/c/K7MQ2PX4`;
      },
    },
  });

  const hidden = portalAuthEmail(CLIENT);
  assert.equal(emailed, false);
  assert.equal(whatsapp, 1);
  assert.equal(links[0]?.channel, "whatsapp");
  assert.equal(links[0]?.email, hidden);
  assert.equal(isPortalAuthEmail(links[0]?.email), true);
  assert.equal(ops.find((op) => op.op === "generateLink")?.payload.email, hidden);
  assert.equal(
    ops.some((op) => op.table === "crm_customers" && op.payload.email === hidden),
    false
  );
  assert.equal(row.email, "");
  assert.equal(result.customer.email, "");
  assert.equal(result.delivered, false);
  assert.equal(result.whatsapp.ok, true);
  assert.match(result.notice, /WhatsApp/);
  assert.match(result.notice, /Aucun e-mail/);
  assert.equal(result.link.includes("@"), false);
  assert.equal(JSON.stringify(result).includes(hidden), false);
  const meta = ops.find((op) => op.op === "updateUser")?.payload.app_metadata as { crm_role?: string; must_set_password?: boolean };
  assert.equal(meta.crm_role, "client");
  assert.equal(meta.must_set_password, true);
});

test("canal whatsapp avec un e-mail n’écrit pas l’adresse interne et n’envoie pas l’e-mail", async () => {
  const { admin, ops } = fakeAdmin();
  let emailed = false;
  await inviteCustomer(customer({ email: "camille@example.com" }), "https://travelba.fr", {
    canal: "whatsapp",
    runtime: {
      admin,
      sendEmail: async () => {
        emailed = true;
        return true;
      },
      sendWhatsapp: async () => ({ ok: true, sid: "SM2" }),
      createLink: async (_admin, origin) => `${origin}/e/c/K7MQ2PX4`,
    },
  });
  assert.equal(emailed, false);
  assert.equal(ops.find((op) => op.op === "generateLink")?.payload.email, "camille@example.com");
  assert.equal(ops.some((op) => isPortalAuthEmail(String(op.payload.email || ""))), false);
});

test("le défaut avec un e-mail envoie l’e-mail et WhatsApp", async () => {
  const { admin, ops } = fakeAdmin();
  let emailed = false;
  let whatsapp = 0;
  const result = await inviteCustomer(customer({ email: "camille@example.com" }), "https://travelba.fr", {
    runtime: {
      admin,
      sendEmail: async () => {
        emailed = true;
        return true;
      },
      sendWhatsapp: async () => {
        whatsapp += 1;
        return { ok: true, sid: "SM3" };
      },
      createLink: async (_admin, origin) => `${origin}/e/c/K7MQ2PX4`,
      setChannel: async () => true,
    },
  });
  assert.equal(emailed, true);
  assert.equal(whatsapp, 1);
  assert.equal(result.delivered, true);
  assert.equal(result.whatsapp.ok, true);
  assert.match(result.notice, /e-mail et sur WhatsApp/);
  assert.equal(ops.find((op) => op.op === "generateLink")?.payload.email, "camille@example.com");
});

test("une erreur Auth ne renvoie pas l’adresse interne", async () => {
  const { admin } = fakeAdmin();
  const hidden = portalAuthEmail(CLIENT);
  const broken = admin as unknown as {
    auth: { admin: { generateLink: () => Promise<unknown> } };
  };
  broken.auth.admin.generateLink = async () => ({
    error: { message: `already used ${hidden}` },
    data: null,
  });
  await assert.rejects(
    () => inviteCustomer(customer(), "https://travelba.fr", { canal: "whatsapp", runtime: { admin } }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message.includes(hidden), false);
      assert.match(err.message, /adresse interne/);
      return true;
    }
  );
});

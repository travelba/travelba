import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadStayPricedDiscounts } from "./displayed-stay";

const URL = "https://discount-read.test";
const SERVICE_KEY = "service-role-test-key";
const USER_KEY = "anon-session-test-key";

type Mode = "lines" | "empty" | "denied";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === "string") return input;
  const record = input as { href?: unknown; url?: unknown };
  if (typeof record.href === "string") return record.href;
  return String(record.url || "");
}

function requestKey(input: RequestInfo | URL, init?: RequestInit) {
  const headers = new Headers(init?.headers ?? (typeof input !== "string" && "headers" in input ? input.headers : undefined));
  return headers.get("apikey") || (headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
}

/** Hôtel 1 000 €, colonnes de remise à 999 € : seul un vrai lecture de ligne donne « Fidélité » / 40 €. */
function install(mode: { current: Mode }, seen: { key: string; url: string }[]) {
  const previous = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const key = requestKey(input, init);
    seen.push({ key, url });
    if (url.includes("crm_booking_discounts")) {
      if (mode.current === "denied" || key !== SERVICE_KEY) {
        return json(
          {
            code: "42501",
            message: "permission denied for table crm_booking_discounts",
            details: null,
            hint: null,
          },
          403
        );
      }
      if (mode.current === "empty") return json([]);
      return json([
        {
          id: "line-1",
          booking_id: "book-1",
          label: "Fidélité",
          kind: "amount",
          quantity: 1,
          unit_price: 40,
          percent: null,
          sort_order: 0,
        },
      ]);
    }
    if (url.includes("/crm_bookings")) {
      return json([
        {
          id: "book-1",
          status: "confirmed",
          total_amount: 1000,
          agency_commission: false,
          agency_fee_rate: 0.1,
          fee_mode: null,
          customer_id: "cust-1",
          billing_customer_id: null,
          remise_type: "amount",
          remise_value: 999,
        },
      ]);
    }
    if (url.includes("crm_booking_items")) {
      return json([
        {
          booking_id: "book-1",
          kind: "hotel",
          amount: 1000,
          lifecycle: "active",
          details: {},
          start_at: "2026-12-20T15:00:00",
        },
      ]);
    }
    return json([]);
  };
  return () => {
    globalThis.fetch = previous;
  };
}

function withEnv(run: () => Promise<void>) {
  const saved = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    vercel: process.env.VERCEL_ENV,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  delete process.env.VERCEL_ENV;
  return run().finally(() => {
    if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key;
    if (saved.vercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = saved.vercel;
  });
}

function userClient(): SupabaseClient {
  return createClient(URL, USER_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

function discountCalls(seen: { key: string; url: string }[]) {
  return seen.filter((call) => call.url.includes("crm_booking_discounts"));
}

test("l’enregistrement lit les remises en service_role, pas avec la session agence", async () => {
  await withEnv(async () => {
    const mode: { current: Mode } = { current: "lines" };
    const seen: { key: string; url: string }[] = [];
    const restore = install(mode, seen);
    try {
      const loaded = await loadStayPricedDiscounts(userClient(), "book-1");
      assert.equal(loaded.source, "lines");
      assert.equal(loaded.lines.length, 1);
      assert.equal(loaded.lines[0]?.label, "Fidélité");
      assert.equal(loaded.lines[0]?.euros, 40);
      const reads = discountCalls(seen);
      assert.ok(reads.length >= 1);
      assert.ok(reads.every((call) => call.key === SERVICE_KEY));

      seen.length = 0;
      mode.current = "empty";
      const empty = await loadStayPricedDiscounts(userClient(), "book-1");
      assert.equal(empty.source, "lines");
      assert.deepEqual(empty.lines, []);
      assert.ok(discountCalls(seen).every((call) => call.key === SERVICE_KEY));

      seen.length = 0;
      mode.current = "denied";
      await assert.rejects(() => loadStayPricedDiscounts(userClient(), "book-1"), /permission denied/);
      assert.ok(discountCalls(seen).every((call) => call.key === SERVICE_KEY));
    } finally {
      restore();
    }
  });
});

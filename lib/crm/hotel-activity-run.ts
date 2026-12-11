import type { SupabaseClient } from "@supabase/supabase-js";
import { orSearchFilter, searchPattern } from "./admin-list";
import { activityDevice, type ActivityContext } from "./activity-story";
import { addIsoDays } from "./dates";
import { recordCustomerActivity } from "./customer-activity";
import { parisCalendarDay } from "./client-activity-feed";
import {
  describeHotelGesture,
  HOTEL_ACTIVITY_ACTIONS,
  isHotelClientActivity,
  presentHotelActivityLines,
  type HotelActivityMode,
  type HotelGesture,
} from "./hotel-activity";
import { createServiceClient } from "@/lib/supabase/admin";
import { mcpSlice, mcpWindow } from "@/lib/crm/mcp-page";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function recordHotelClientActivity(input: {
  customerId: string;
  authUserId: string;
  gesture: HotelGesture;
  mode: HotelActivityMode;
  userAgent?: string | null;
}) {
  const described = describeHotelGesture(input.gesture, input.mode);
  if (!described) return;
  let userAgent = input.userAgent;
  if (userAgent == null) {
    try {
      const { headers } = await import("next/headers");
      userAgent = (await headers()).get("user-agent");
    } catch {
      userAgent = null;
    }
  }
  const gesture = input.gesture;
  const context: ActivityContext = {
    role: "client",
    surface: "espace_client",
    device: activityDevice(userAgent),
    search:
      gesture.kind === "search"
        ? { term: gesture.destination, count: gesture.count }
        : null,
  };
  const write = () =>
    recordCustomerActivity({
      customerId: input.customerId,
      authUserId: input.authUserId,
      action: described.action,
      summary: described.summary,
      detail: described.detail,
      path: "/mon-compte/hotels",
      context,
    });
  try {
    const { after } = await import("next/server");
    after(() => write());
  } catch {
    await write();
  }
}

export async function lireRecherchesHotels(
  input: Record<string, unknown>,
  deps: { admin?: SupabaseClient } = {}
) {
  const clientId = text(input.client_id, 80);
  if (clientId && !UUID.test(clientId)) throw new Error("Identifiant invalide.");
  const name = text(input.nom, 80);
  const from = day(input.du);
  const to = day(input.au);
  if (input.du && !from) throw new Error("Date de début invalide.");
  if (input.au && !to) throw new Error("Date de fin invalide.");
  if (from && to && from > to) throw new Error("La date de fin précède le début.");
  const window = mcpWindow(
    {
      page: typeof input.page === "number" ? input.page : undefined,
      limite: typeof input.limite === "number" ? input.limite : undefined,
    },
    40
  );
  const limit = window.from + window.limite + 1;
  const admin = deps.admin || createServiceClient();
  let customerIds: string[] | null = clientId ? [clientId] : null;
  if (!customerIds && name) {
    const pattern = searchPattern(name);
    if (!pattern) throw new Error("Nom trop court.");
    let query = admin.from("crm_customers").select("id").limit(8);
    query = query.or(orSearchFilter(pattern, ["first_name", "last_name", "usage_name"]));
    const { data, error } = await query;
    if (error) throw new Error("Lecture impossible.");
    customerIds = ((data || []) as { id: string }[]).map((row) => row.id);
    if (!customerIds.length) {
      return { lignes: [], page: window.page, limite: window.limite, suite: false, page_suivante: null };
    }
  }
  const span = Math.max(limit * 3, 60);
  const since = from ? `${addIsoDays(from, -1)}T00:00:00.000Z` : "";
  const until = to ? `${addIsoDays(to, 2)}T00:00:00.000Z` : "";
  let gestures = admin
    .from("crm_customer_activity")
    .select("id, customer_id, action, summary, detail, path, created_at")
    .in("action", [...HOTEL_ACTIVITY_ACTIONS]);
  let opens = admin
    .from("crm_customer_activity")
    .select("id, customer_id, action, summary, detail, path, created_at")
    .eq("action", "view")
    .eq("path", "/mon-compte/hotels");
  if (customerIds) {
    gestures = gestures.in("customer_id", customerIds);
    opens = opens.in("customer_id", customerIds);
  }
  if (since) {
    gestures = gestures.gte("created_at", since);
    opens = opens.gte("created_at", since);
  }
  if (until) {
    gestures = gestures.lt("created_at", until);
    opens = opens.lt("created_at", until);
  }
  const [gestureRes, openRes] = await Promise.all([
    gestures.order("created_at", { ascending: false }).limit(span),
    opens.order("created_at", { ascending: false }).limit(span),
  ]);
  if (gestureRes.error || openRes.error) throw new Error("Lecture impossible.");
  const rows = ([...(gestureRes.data || []), ...(openRes.data || [])] as {
    id: string;
    customer_id: string;
    action: string;
    summary: string;
    detail?: string | null;
    path?: string | null;
    created_at: string;
  }[]).filter((row) => {
    if (!isHotelClientActivity(row)) return false;
    const dayKey = parisCalendarDay(row.created_at);
    if (from && dayKey < from) return false;
    if (to && dayKey > to) return false;
    return true;
  }).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  const ids = [...new Set(rows.map((row) => row.customer_id))];
  let customers: { id: string; first_name: string | null; last_name: string | null }[] = [];
  if (ids.length) {
    const people = await admin.from("crm_customers").select("id, first_name, last_name").in("id", ids);
    if (people.error) throw new Error("Lecture impossible.");
    customers = (people.data || []) as typeof customers;
  }
  const listed = mcpSlice(presentHotelActivityLines(rows, customers), window);
  const suite = listed.suite || (gestureRes.data || []).length >= limit || (openRes.data || []).length >= limit;
  return {
    lignes: listed.rows,
    page: window.page,
    limite: window.limite,
    suite,
    page_suivante: suite ? window.page + 1 : null,
  };
}

function text(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function day(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  return value;
}

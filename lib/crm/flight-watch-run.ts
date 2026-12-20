import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/crm/postgrest-page";
import { createEntryLink, entryButtonSuffix, entryCodeFromLink } from "./entry-link";
import { countryForIata } from "./airports";
import { countryName } from "./countries";
import { ensureFlightNoticeSids, sendApprovedFlightSamples } from "./flight-notice-arm";
import { aeroApiKey, fetchAeroFlights, flightNoticeSid } from "./flight-watch-api";
import { checkinReminderBlocked, type ReminderDocument, type ReminderMessage } from "./checkin-reminder";
import {
  applyAeroFlight,
  capDueGroups,
  checkinAttemptDue,
  flightClockLabel,
  explainAeroMatch,
  flightDesignators,
  flightIdent,
  flightNoticeVariables,
  flightNumberLabel,
  flightRouteLabel,
  markCheckinAttempt,
  markFlightNotified,
  matchAeroFlight,
  pendingFlightNotices,
  pollDue,
  reserveAeroBudget,
  welcomePlace,
  type FlightCard,
  type FlightNoticeKind,
} from "./flight-watch";
import { pushFlightLiveActivity } from "./live-activity-run";
import { flightNoticeKey, flightPushCopy } from "./push-copy";
import { sendCustomerPush } from "./push-notices";
import { siteConfig } from "../site";
import { sendContentTemplate } from "./whatsapp";
import { sendGuardedContentTemplate } from "./whatsapp-dispatch";
import { flightAlertChange } from "./flight-live-badge";
import {
  lot2LogicalKey,
  lot2Preview,
  resolveLot2Sid,
  volAlerteVariables,
} from "./lot2-whatsapp";
import { toE164 } from "./phone";
import { copyTravelNoticeToSpouses } from "./travel-whatsapp-fanout";
import { proactiveWhatsappAllowed } from "./whatsapp-concierge";
import { stayDatesOpen, stayToday } from "./stay-moment";

type Admin = SupabaseClient;

type BookingRow = {
  id: string;
  status: string;
  reference: string;
  visible_to_client: boolean;
  customer_id: string;
  archived_at?: string | null;
  end_date?: string | null;
};

type CustomerRow = {
  id: string;
  email: string | null;
  phone: string | null;
  whatsapp_opt_in_at: string | null;
  whatsapp_opt_out_at: string | null;
};

type ItemRow = FlightCard & {
  id: string;
  booking_id: string;
  kind: string;
  source_document_id?: string | null;
};

const MISSING_TABLE = new Set(["42P01", "PGRST205", "PGRST204"]);

const WATCH = new Set(["draft", "quoted", "confirmed"]);
const REFERENCE = /^[A-Za-z0-9-]{4,40}$/;

function quiet(error: unknown) {
  const message = error instanceof Error ? error.message : "échec";
  console.error("[flight-watch]", message.replace(/https?:\/\/\S+/g, "").slice(0, 180));
}

function watchLog(status: number, received: number, note: string) {
  console.info(
    "[flight-watch]",
    JSON.stringify({ status, received, note: note.replace(/[\r\n]+/g, " ").trim().slice(0, 80) })
  );
}

function httpNote(status: number) {
  return status ? `http ${status}` : "reseau";
}

function groupSpan(group: FlightCard[], now: Date) {
  const times = group.map((item) => Date.parse(item.start_at || "")).filter((value) => Number.isFinite(value));
  return {
    from: new Date(times.length ? Math.min(...times) : now.getTime()),
    to: new Date(times.length ? Math.max(...times) : now.getTime()),
  };
}

async function reservationSuffix(admin: Admin, email: string, reference: string) {
  if (!REFERENCE.test(reference)) return null;
  const cleanEmail = email.trim().toLowerCase();
  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email: cleanEmail });
  const tokenHash = generated.data?.properties?.hashed_token;
  if (generated.error || !tokenHash) return null;
  const link = await createEntryLink(admin, siteConfig.url, {
    tokenHash,
    otpType: "magiclink",
    nextPath: `/mon-compte/reservations/${reference}`,
    email: cleanEmail,
    channel: "whatsapp",
  });
  const code = entryCodeFromLink(link);
  if (!code) return null;
  return entryButtonSuffix(code);
}

async function takeBudget(admin: Admin, now: Date) {
  const { data } = await admin
    .from("crm_integrations")
    .select("id, extra")
    .eq("provider", "aeroapi")
    .maybeSingle();
  const extra = (data?.extra || null) as { day?: string; calls?: number } | null;
  const decision = reserveAeroBudget(extra, now);
  if (!decision.ok) return decision;
  const kept = { ...((data?.extra || {}) as Record<string, unknown>), ...decision.extra };
  if (data?.id) {
    await admin.from("crm_integrations").update({ extra: kept, updated_at: now.toISOString() }).eq("id", data.id);
  } else {
    await admin.from("crm_integrations").insert({ provider: "aeroapi", extra: kept });
  }
  return decision;
}

function arrivalPlace(details: Record<string, unknown>) {
  const city = typeof details.city_to === "string" ? details.city_to : "";
  const code = typeof details.to === "string" ? details.to : "";
  const named = typeof details.country === "string" ? details.country : "";
  return welcomePlace({ city, country: countryName(countryForIata(code)) || named });
}

function delayMinutes(previous: string, next: string) {
  const a = Date.parse(previous);
  const b = Date.parse(next);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 60000));
}

async function notifyLot2FlightAlert(input: {
  admin: Admin;
  item: ItemRow;
  booking: BookingRow;
  customer: CustomerRow | undefined;
  previous: Record<string, unknown>;
  next: Record<string, unknown>;
  now: Date;
}) {
  if (!input.booking.visible_to_client) return;
  const before = readFlightWatchSafe(input.previous);
  const after = readFlightWatchSafe(input.next);
  const change = flightAlertChange({
    previousDelayMin: delayMinutes(before.sold_out || input.item.start_at || "", before.estimated_out || before.sold_out || ""),
    delayMin: delayMinutes(after.sold_out || input.item.start_at || "", after.estimated_out || ""),
    previousGate: before.gate,
    gate: after.gate,
    previousTerminal: before.terminal,
    terminal: after.terminal,
  });
  if (!change) return;
  const sid = await resolveLot2Sid("vol_alerte_temps_reel");
  if (!sid || !input.customer) return;
  const flight = flightNumberLabel(input.next);
  const route = flightRouteLabel(input.next);
  const estimated = flightClockLabel(after.estimated_out) || "horaire en cours de confirmation";
  const place = [after.terminal ? `Terminal ${after.terminal}` : "", after.gate ? `Porte ${after.gate}` : ""].filter(Boolean).join(" · ");
  const phones: { phone: string; firstName: string }[] = [];
  if (input.customer.phone && proactiveWhatsappAllowed(input.customer)) {
    const phone = toE164(input.customer.phone, "FR");
    if (phone) phones.push({ phone, firstName: "" });
  }
  const { data: travelers } = await input.admin
    .from("crm_booking_travelers")
    .select("companion_id, is_account_holder, first_name, whatsapp_travel_updates")
    .eq("booking_id", input.booking.id);
  const companionIds = (travelers || []).map((row) => row.companion_id).filter(Boolean);
  if (companionIds.length) {
    const { data: companions } = await input.admin
      .from("crm_travel_companions")
      .select("id, phone, first_name, whatsapp_opt_out_at")
      .in("id", companionIds);
    for (const traveler of travelers || []) {
      if (traveler.is_account_holder || traveler.whatsapp_travel_updates === false) continue;
      const companion = (companions || []).find((row) => row.id === traveler.companion_id);
      const phone = companion?.phone ? toE164(companion.phone, "FR") : null;
      if (!phone || companion?.whatsapp_opt_out_at || phones.some((row) => row.phone === phone)) continue;
      phones.push({ phone, firstName: companion?.first_name || traveler.first_name || "" });
    }
  }
  for (const person of phones) {
    const variables = volAlerteVariables({
      firstName: person.firstName,
      flight,
      route,
      reason: change.text,
      estimated,
      place,
    });
    const preview = variables ? lot2Preview("vol_alerte_temps_reel", variables) : null;
    if (!variables || !preview) continue;
    await sendGuardedContentTemplate({
      admin: input.admin,
      phone: person.phone,
      contentSid: sid,
      variables,
      templateKey: "vol_alerte_temps_reel",
      bookingId: input.booking.id,
      customerId: input.customer.id,
      dedupeKey: lot2LogicalKey({
        bookingId: input.booking.id,
        recipient: person.phone,
        template: "vol_alerte_temps_reel",
        step: `${input.item.id}:${change.kind}:${change.text}`,
      }),
      body: preview,
      email: input.customer.email,
      urgent: true,
      now: input.now,
    });
  }
}

function readFlightWatchSafe(details: Record<string, unknown>) {
  const raw = details.flight_watch;
  const watch = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const text = (key: string) => (typeof watch[key] === "string" ? String(watch[key]) : "");
  return {
    sold_out: text("sold_out"),
    estimated_out: text("estimated_out"),
    gate: text("gate") || text("gate_origin"),
    terminal: text("terminal") || text("terminal_origin"),
  };
}

async function notify(input: {
  admin: Admin;
  item: ItemRow;
  booking: BookingRow;
  customer: CustomerRow | undefined;
  kind: FlightNoticeKind;
  when?: string | null;
  place?: string | null;
  contentSid?: string;
}) {
  if (!input.booking.visible_to_client) return false;
  const flight = flightNumberLabel(input.item.details);
  const route = flightRouteLabel(input.item.details);
  const text = [flight, route, input.when, input.place].filter((value) => typeof value === "string" && value.trim()).join(" · ");
  let holderSent = false;
  if (input.customer?.email && input.customer.phone && proactiveWhatsappAllowed(input.customer)) {
    const contentSid = input.contentSid || flightNoticeSid(input.kind);
    const suffix = contentSid ? await reservationSuffix(input.admin, input.customer.email, input.booking.reference) : null;
    const variables = suffix
      ? flightNoticeVariables({
          kind: input.kind,
          flight,
          route,
          when: input.when,
          place: input.place,
          buttonSuffix: suffix,
        })
      : null;
    if (contentSid && variables) {
      const result = await sendContentTemplate({
        phone: input.customer.phone,
        contentSid,
        variables,
      });
      holderSent = result.ok;
    }
  }
  if (!text) return holderSent;
  try {
    const copied = await copyTravelNoticeToSpouses(input.admin, {
      bookingId: input.booking.id,
      kind: "vol",
      body: text,
      visible: true,
      dossierReference: input.booking.reference,
      exceptPhones: input.customer?.phone ? [input.customer.phone] : [],
    });
    return holderSent || copied.sent.length > 0;
  } catch {
    return holderSent;
  }
}

/** Changement qui demande une action : passe le mode Concentration (interruption « time-sensitive »). */
const URGENT_FLIGHT_NOTICES = new Set<FlightNoticeKind>(["annule", "horaire", "retard", "deroute"]);

async function pushNotice(input: {
  booking: BookingRow;
  customer: CustomerRow | undefined;
  itemId: string;
  startAt: string | null;
  details: Record<string, unknown>;
  kind: FlightNoticeKind;
  when?: string | null;
  place?: string | null;
}) {
  if (!input.booking.visible_to_client || !input.customer) return;
  if (!REFERENCE.test(input.booking.reference)) return;
  const copy = flightPushCopy({
    kind: input.kind,
    flight: flightNumberLabel(input.details),
    route: flightRouteLabel(input.details),
    when: input.when,
    place: input.place,
  });
  if (!copy) return;
  await sendCustomerPush({
    customerId: input.customer.id,
    kind: "travel",
    title: copy.title,
    body: copy.body,
    url: `/mon-compte/reservations/${input.booking.reference}`,
    idempotencyKey: flightNoticeKey(input.itemId, input.kind, input.startAt),
    bookingId: input.booking.id,
    urgent: URGENT_FLIGHT_NOTICES.has(input.kind),
  });
}

function missingTable(error: { code?: string } | null) {
  return Boolean(error?.code && MISSING_TABLE.has(error.code));
}

async function loadCheckinReminder(admin: Admin, bookingIds: string[]) {
  const empty = {
    documents: [] as ReminderDocument[],
    messages: [] as ReminderMessage[],
    status: new Map<string, string>(),
  };
  if (!bookingIds.length) return empty;
  const [docs, messages, checkins] = await Promise.all([
    admin
      .from("crm_booking_documents")
      .select("id, booking_id, booking_item_id, file_name, kind")
      .in("booking_id", bookingIds)
      .in("kind", ["carte d'embarquement", "carte d’embarquement"]),
    admin
      .from("crm_whatsapp_messages")
      .select("booking_id, template_key, status, body, payload")
      .in("booking_id", bookingIds)
      .in("template_key", ["carte_embarquement", "cartes_embarquement"]),
    admin.from("crm_flight_checkins").select("booking_item_id, status").in("booking_id", bookingIds),
  ]);
  if (docs.error) quiet(docs.error);
  if (messages.error) quiet(messages.error);
  if (checkins.error && !missingTable(checkins.error)) quiet(checkins.error);
  const status = new Map<string, string>();
  if (!checkins.error) {
    for (const row of (checkins.data || []) as { booking_item_id?: string; status?: string }[]) {
      if (row.booking_item_id && row.status) status.set(row.booking_item_id, row.status);
    }
  }
  return {
    documents: docs.error ? [] : ((docs.data || []) as ReminderDocument[]),
    messages: messages.error ? [] : ((messages.data || []) as ReminderMessage[]),
    status,
  };
}

function groupDue(items: ItemRow[], now: Date) {
  const groups = new Map<string, ItemRow[]>();
  for (const item of items) {
    if (!pollDue(item, now)) continue;
    const ident = flightIdent(item.details);
    if (!ident) continue;
    const list = groups.get(ident) || [];
    list.push(item);
    groups.set(ident, list);
  }
  return capDueGroups([...groups.entries()], now);
}

const PACE_EVERY = 8;
const PACE_MS = 6_000;

function pause(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export async function runFlightWatch(
  admin: Admin,
  deps: { now?: Date; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}
) {
  const now = deps.now || new Date();
  const sleep = deps.sleep || pause;
  const aero = Boolean(aeroApiKey());
  const noticeSids = await ensureFlightNoticeSids(admin, deps.fetchImpl).catch((error) => {
    quiet(error);
    return {} as Partial<Record<FlightNoticeKind, string>>;
  });
  await sendApprovedFlightSamples(admin, noticeSids, deps.fetchImpl).catch((error) => quiet(error));

  const from = new Date(now.getTime() - 18 * 60 * 60 * 1000).toISOString();
  const to = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000).toISOString();
  const listed = await readAllPages<ItemRow>((start, end) =>
    admin
      .from("crm_booking_items")
      .select("id, booking_id, kind, start_at, end_at, details, source_document_id")
      .eq("kind", "flight")
      .gte("start_at", from)
      .lte("start_at", to)
      .order("id")
      .range(start, end)
  );
  if (listed.error) {
    quiet(new Error(listed.error));
    return { ok: false as const, reason: "items", calls: 0, updated: 0, notified: 0 };
  }
  const items = listed.rows;
  const bookingIds = [...new Set(items.map((item) => item.booking_id))];
  const bookings = new Map<string, BookingRow>();
  for (let index = 0; index < bookingIds.length; index += 80) {
    const slice = bookingIds.slice(index, index + 80);
    const page = await readAllPages<BookingRow>((start, end) =>
      admin
        .from("crm_bookings")
        .select("id, status, reference, visible_to_client, customer_id, archived_at, end_date")
        .in("id", slice)
        .order("id")
        .range(start, end)
    );
    if (page.error) {
      quiet(new Error(page.error));
      return { ok: false as const, reason: "items", calls: 0, updated: 0, notified: 0 };
    }
    for (const row of page.rows) bookings.set(row.id, row);
  }
  const customerIds = [...new Set([...bookings.values()].map((row) => row.customer_id).filter((id): id is string => Boolean(id)))];
  const customers = new Map<string, CustomerRow>();
  for (let index = 0; index < customerIds.length; index += 80) {
    const slice = customerIds.slice(index, index + 80);
    const page = await readAllPages<CustomerRow>((start, end) =>
      admin
        .from("crm_customers")
        .select("id, email, phone, whatsapp_opt_in_at, whatsapp_opt_out_at")
        .in("id", slice)
        .order("id")
        .range(start, end)
    );
    if (page.error) {
      quiet(new Error(page.error));
      return { ok: false as const, reason: "items", calls: 0, updated: 0, notified: 0 };
    }
    for (const row of page.rows) customers.set(row.id, row);
  }

  const today = stayToday(now);
  const active = items.filter((item) => {
    const booking = bookings.get(item.booking_id);
    return Boolean(
      booking && !booking.archived_at && WATCH.has(booking.status) && stayDatesOpen(booking.end_date, today)
    );
  });
  const agencyCheckin = new Set<string>();
  if (bookingIds.length) {
    const { data: checkins, error: checkinError } = await admin
      .from("crm_booking_items")
      .select("booking_id")
      .in("booking_id", bookingIds)
      .eq("kind", "checkin");
    if (checkinError) quiet(checkinError);
    else for (const row of (checkins || []) as { booking_id: string }[]) agencyCheckin.add(row.booking_id);
  }

  let calls = 0;
  let updated = 0;
  let notified = 0;
  let capped = false;
  const seen = new Set<string>();

  for (const [ident, group] of aero ? groupDue(active, now) : []) {
    const designators = flightDesignators(group[0].details);
    const idents = designators.length ? designators : [ident];
    const attempts: Awaited<ReturnType<typeof fetchAeroFlights>>[] = [];
    let stopRun = false;
    const span = groupSpan(group, now);
    for (const designator of idents) {
      if (attempts.some((attempt) => attempt.ok && group.every((item) => matchAeroFlight(item, attempt.flights)))) {
        break;
      }
      if (calls > 0 && calls % PACE_EVERY === 0) await sleep(PACE_MS);
      const budget = await takeBudget(admin, now);
      if (!budget.ok) {
        capped = true;
        stopRun = true;
        break;
      }
      const result = await fetchAeroFlights(designator, span.from, deps.fetchImpl, now, span.to);
      calls += 1;
      attempts.push(result);
      const unmatched = result.ok ? group.filter((item) => !matchAeroFlight(item, result.flights)) : group;
      const note = !result.ok
        ? httpNote(result.status)
        : unmatched.length
          ? explainAeroMatch(unmatched[0], result.flights).note
          : "apparie";
      watchLog(result.status, result.flights.length, note);
      if (result.stop) {
        capped = true;
        stopRun = true;
        break;
      }
    }
    const usable = attempts.filter((attempt) => !attempt.stop);
    for (const item of usable.length ? group : []) {
      seen.add(item.id);
      const booking = bookings.get(item.booking_id);
      if (!booking) continue;
      let chosen: ReturnType<typeof matchAeroFlight> = null;
      let note = "aucun vol";
      let error = "";
      for (const attempt of usable) {
        if (!attempt.ok) {
          error = httpNote(attempt.status);
          note = error;
          continue;
        }
        const explained = explainAeroMatch(item, attempt.flights);
        if (explained.flight) {
          chosen = explained.flight;
          note = "";
          error = "";
          break;
        }
        note = explained.note;
        error = "";
      }
      const patch = applyAeroFlight(item, chosen, now, { note, error });
      let details = patch.details;
      await notifyLot2FlightAlert({
        admin,
        item,
        booking,
        customer: customers.get(booking.customer_id),
        previous: item.details,
        next: details,
        now,
      });
      const noticed = { ...item, start_at: patch.start_at, end_at: patch.end_at, details };
      for (const kind of pendingFlightNotices(noticed)) {
        const place = kind === "arrivee" ? arrivalPlace(details) : null;
        const when =
          kind === "horaire" || kind === "retard" ? flightClockLabel(patch.start_at) : null;
        if ((kind === "horaire" || kind === "retard") && !when) continue;
        if (kind === "arrivee" && !place) continue;
        const customer = customers.get(booking.customer_id);
        const sent = await notify({
          admin,
          item: { ...item, start_at: patch.start_at, details },
          booking,
          customer,
          kind,
          when,
          place,
          contentSid: noticeSids[kind],
        });
        await pushNotice({
          booking,
          customer,
          itemId: item.id,
          startAt: patch.start_at,
          details,
          kind,
          when,
          place,
        });
        if (sent) {
          details = markFlightNotified(details, kind, patch.start_at, now);
          notified += 1;
        }
      }
      const { error: writeError } = await admin
        .from("crm_booking_items")
        .update({ start_at: patch.start_at, end_at: patch.end_at, details, updated_at: now.toISOString() })
        .eq("id", item.id);
      if (writeError) quiet(writeError);
      else {
        updated += 1;
        if (booking.visible_to_client) {
          await pushFlightLiveActivity({
            admin,
            customerId: booking.customer_id,
            bookingId: booking.id,
            itemId: item.id,
            visible: true,
            item: { start_at: patch.start_at, end_at: patch.end_at, details },
            now,
          });
        }
      }
      item.start_at = patch.start_at;
      item.end_at = patch.end_at;
      item.details = details;
    }
    if (stopRun) break;
  }

  const flightCounts = new Map<string, number>();
  for (const item of active) flightCounts.set(item.booking_id, (flightCounts.get(item.booking_id) || 0) + 1);
  const activeBookingIds = [...flightCounts.keys()];
  const reminder = await loadCheckinReminder(admin, activeBookingIds);

  for (const item of active) {
    if (!checkinAttemptDue(item, now, agencyCheckin.has(item.booking_id))) continue;
    if (
      checkinReminderBlocked({
        status: reminder.status.get(item.id) || null,
        flight: {
          id: item.id,
          booking_id: item.booking_id,
          source_document_id: item.source_document_id || null,
          details: item.details,
        },
        flightsOnBooking: flightCounts.get(item.booking_id) || 1,
        documents: reminder.documents,
        messages: reminder.messages,
      })
    ) {
      continue;
    }
    const booking = bookings.get(item.booking_id);
    if (!booking) continue;
    const customer = customers.get(booking.customer_id);
    const sent = await notify({
      admin,
      item,
      booking,
      customer,
      kind: "enregistrement",
      contentSid: noticeSids.enregistrement,
    });
    await pushNotice({
      booking,
      customer,
      itemId: item.id,
      startAt: item.start_at,
      details: item.details,
      kind: "enregistrement",
    });
    const details = sent
      ? markFlightNotified(item.details, "enregistrement", item.start_at, now)
      : markCheckinAttempt(item.details, now);
    if (sent) notified += 1;
    const { error: writeError } = await admin
      .from("crm_booking_items")
      .update({ details, updated_at: now.toISOString() })
      .eq("id", item.id);
    if (writeError) quiet(writeError);
    else if (!seen.has(item.id)) updated += 1;
  }

  return { ok: true as const, calls, updated, notified, capped, aero };
}

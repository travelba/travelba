import { randomUUID } from "node:crypto";
import { buildAdditionalHandling, type AdditionalHandling } from "./additional-handling";
import { absoluteExpediaTestHref } from "./hold";
import { expediaCancelLinks, expediaDepositFigures, expediaRoomCount } from "./itinerary";
import { eanAuthorization } from "./signature";
import { loadExpediaConfig, type ExpediaConfig } from "./config";
import { ExpediaError } from "./client";
import { assertExpediaTestHost, redactExpedia } from "./redact";
import { applyExpediaProfile, EXPEDIA_PROFILES, type ExpediaProfile, type ExpediaProfileId } from "./profiles";

export type CertExchange = {
  profileId: string;
  step: string;
  method: string;
  path: string;
  status: number;
  request: unknown;
  response: unknown;
};

const GRAND_ID = "1585328";

/** Exemple public de la doc Rapid, jamais utilisé hors test.ean.com. */
function documentedTestPan() {
  return ["4111", "1111", "1111", "1111"].join("");
}

function testUrl(href: string, base: string) {
  const url = href.startsWith("http") ? new URL(href) : new URL(href, base);
  assertExpediaTestHost(url.toString());
  return url;
}

async function callExpedia(input: {
  method: "GET" | "POST" | "PUT" | "DELETE";
  href: string;
  body?: unknown;
  customerIp: string;
  testHeader: string | null;
  config?: ExpediaConfig;
}): Promise<{ status: number; data: unknown; path: string }> {
  const config = input.config || loadExpediaConfig();
  if (config.environment !== "test") throw new ExpediaError("not_test", 0);
  const url = testUrl(input.href, config.baseUrl);
  const auth = eanAuthorization(config.apiKey, config.sharedSecret);
  const headers: Record<string, string> = {
    accept: "application/json",
    "accept-encoding": "gzip",
    authorization: auth.authorization,
    "user-agent": config.userAgent,
    "customer-ip": input.customerIp,
  };
  if (input.testHeader) headers.test = input.testHeader;
  if (input.body) headers["content-type"] = "application/json";
  const response = await fetch(url, {
    method: input.method,
    headers,
    body: input.body ? JSON.stringify(input.body) : undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(25_000),
  });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 200) };
    }
  }
  return { status: response.status, data, path: url.pathname };
}

function inclusiveOf(property: Record<string, unknown>) {
  const rooms = Array.isArray(property.rooms) ? property.rooms : [];
  let best: { cents: number; text: string; currency: string; member: boolean; mobile: boolean; packaged: boolean; refundable: boolean; priceCheck: string | null; due: string | null; linkNames: string } | null = null;
  for (const roomRow of rooms) {
    const room = roomRow && typeof roomRow === "object" ? (roomRow as Record<string, unknown>) : null;
    const rates = Array.isArray(room?.rates) ? room.rates : [];
    for (const rateRow of rates) {
      const rate = rateRow && typeof rateRow === "object" ? (rateRow as Record<string, unknown>) : null;
      if (!rate) continue;
      const pricing = rate.occupancy_pricing && typeof rate.occupancy_pricing === "object" ? (rate.occupancy_pricing as Record<string, unknown>) : null;
      const occ = pricing?.["2"] && typeof pricing["2"] === "object" ? (pricing["2"] as Record<string, unknown>) : null;
      const totals = occ?.totals && typeof occ.totals === "object" ? (occ.totals as Record<string, unknown>) : null;
      const inclusive = totals?.inclusive && typeof totals.inclusive === "object" ? (totals.inclusive as Record<string, unknown>) : null;
      const request = inclusive?.request_currency && typeof inclusive.request_currency === "object" ? (inclusive.request_currency as Record<string, unknown>) : null;
      const text = typeof request?.value === "string" ? request.value : "";
      const cents = Math.round(Number(text) * 100);
      if (!text || !Number.isFinite(cents)) continue;
      const scenario = rate.sale_scenario && typeof rate.sale_scenario === "object" ? (rate.sale_scenario as Record<string, unknown>) : {};
      const links = rate.links && typeof rate.links === "object" ? (rate.links as Record<string, unknown>) : {};
      const hrefOf = (bag: unknown) => {
        if (!bag || typeof bag !== "object") return null;
        const node = (bag as Record<string, unknown>).price_check;
        return node && typeof node === "object" ? (node as { href?: string }).href || null : null;
      };
      let priceCheck = hrefOf(links);
      const groups = rate.bed_groups;
      const groupList = Array.isArray(groups) ? groups : groups && typeof groups === "object" ? Object.values(groups) : [];
      if (!priceCheck) {
        for (const group of groupList) {
          priceCheck = hrefOf(group && typeof group === "object" ? (group as { links?: unknown }).links : null);
          if (priceCheck) break;
        }
      }
      const fees = occ?.fees && typeof occ.fees === "object" ? (occ.fees as Record<string, unknown>) : {};
      const dueBag = fees.mandatory_tax && typeof fees.mandatory_tax === "object" ? (fees.mandatory_tax as Record<string, unknown>) : null;
      const dueRequest = dueBag?.request_currency && typeof dueBag.request_currency === "object" ? (dueBag.request_currency as { value?: string }).value || null : null;
      const names: string[] = [];
      const remember = (label: string, bag: unknown) => {
        if (bag && typeof bag === "object") names.push(`${label}:${Object.keys(bag as object).slice(0, 8).join(",")}`);
      };
      remember("rate", links);
      groupList.slice(0, 2).forEach((group, index) => {
        if (group && typeof group === "object") remember(`bed${index}`, (group as { links?: unknown }).links);
      });
      const row = {
        cents,
        text,
        currency: typeof request?.currency === "string" ? request.currency : "EUR",
        member: scenario.member === true,
        mobile: scenario.mobile_promotion === true,
        packaged: scenario.package === true,
        refundable: rate.refundable === true,
        priceCheck,
        due: dueRequest,
        linkNames: names.join(" | ").slice(0, 240),
      };
      if (!best || row.cents < best.cents) best = row;
    }
  }
  return best;
}

export async function shopProfilePrice(input: {
  profile: ExpediaProfile;
  propertyId?: string;
  checkIn: string;
  checkOut: string;
  customerIp: string;
  salesChannel?: ExpediaProfile["salesChannel"];
  salesEnvironment?: ExpediaProfile["salesEnvironment"];
  rooms?: 1 | 2;
}) {
  const profile = {
    ...input.profile,
    salesChannel: input.salesChannel || input.profile.salesChannel,
    salesEnvironment: input.salesEnvironment || input.profile.salesEnvironment,
  };
  const query = new URLSearchParams();
  query.set("checkin", input.checkIn);
  query.set("checkout", input.checkOut);
  query.set("currency", "EUR");
  query.set("country_code", "FR");
  query.set("language", "fr-FR");
  const roomCount = input.rooms === 2 ? 2 : 1;
  for (let index = 0; index < roomCount; index += 1) query.append("occupancy", "2");
  query.set("property_id", input.propertyId || GRAND_ID);
  query.set("rate_plan_count", "8");
  applyExpediaProfile(query, profile);
  const result = await callExpedia({
    method: "GET",
    href: `/v3/properties/availability?${query.toString()}`,
    customerIp: input.customerIp,
    testHeader: null,
  });
  const list = Array.isArray(result.data) ? result.data : [];
  const property = list.find((row) => row && typeof row === "object" && (row as { property_id?: string }).property_id === (input.propertyId || GRAND_ID)) || list[0];
  const best = property && typeof property === "object" ? inclusiveOf(property as Record<string, unknown>) : null;
  const exchange: CertExchange = {
    profileId: profile.id,
    step: "shop",
    method: "GET",
    path: "/v3/properties/availability",
    status: result.status,
    request: redactExpedia({ query: query.toString(), profile: profile.id, channel: profile.salesChannel, environment: profile.salesEnvironment }),
    response: redactExpedia(best ? { total: best.text, currency: best.currency, member: best.member, mobile: best.mobile, package: best.packaged, refundable: best.refundable, due: best.due, status: result.status, priceCheck: Boolean(best.priceCheck), links: best.priceCheck ? undefined : best.linkNames } : { status: result.status, type: (result.data as { type?: string } | null)?.type || null }),
  };
  return { profile, best, priceCheck: best?.priceCheck || null, exchange };
}

function bookBody(
  profile: ExpediaProfile,
  guests: { given_name: string; family_name: string }[] = [{ given_name: "Test", family_name: "Booking" }],
  stay?: { total: string; currency: string; checkIn: string; checkOut: string },
) {
  const pan = documentedTestPan();
  const handling: AdditionalHandling | undefined = stay ? buildAdditionalHandling(profile, stay) : undefined;
  const payment = {
    type: profile.paymentType,
    number: pan,
    security_code: "123",
    expiration_month: "12",
    expiration_year: "2028",
    billing_contact: billing(),
    ...(handling ? { additional_handling: handling } : {}),
  };
  return {
    affiliate_reference_id: `tb${randomUUID().replace(/-/g, "").slice(0, 20)}`,
    hold: false,
    email: "reservations@travelba.fr",
    phone: { country_code: "33", area_code: "1", number: "756841315" },
    rooms: guests.map((guest) => ({ given_name: guest.given_name, family_name: guest.family_name, smoking: false })),
    payments: [payment],
  };
}

function findLink(value: unknown, name: string, depth = 0): { href: string; method: "GET" | "POST" | "PUT" | "DELETE" } | null {
  if (!value || typeof value !== "object" || depth > 6) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findLink(item, name, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  const node = record[name];
  if (node && typeof node === "object" && typeof (node as { href?: unknown }).href === "string") {
    const method = String((node as { method?: unknown }).method || "GET").toUpperCase();
    const allowed = method === "POST" || method === "PUT" || method === "DELETE" ? method : "GET";
    return { href: (node as { href: string }).href, method: allowed };
  }
  for (const item of Object.values(record)) {
    const found = findLink(item, name, depth + 1);
    if (found) return found;
  }
  return null;
}

function billing() {
  return {
    given_name: "Travel",
    family_name: "Business Agency",
    address: {
      line_1: "9 rue Greffulhe",
      city: "Levallois-Perret",
      postal_code: "92300",
      country_code: "FR",
    },
  };
}

export async function runProfileBookCycle(input: { profileId: ExpediaProfileId; customerIp: string; checkIn: string; checkOut: string; email?: string }) {
  const profile = EXPEDIA_PROFILES[input.profileId];
  const exchanges: CertExchange[] = [];
  const shop = await shopProfilePrice({ profile, checkIn: input.checkIn, checkOut: input.checkOut, customerIp: input.customerIp });
  exchanges.push(shop.exchange);
  if (!shop.priceCheck) {
    return { profileId: profile.id, ok: false, reason: "pas de price_check", exchanges, itineraryId: null, affiliate: null };
  }
  const checked = await callExpedia({
    method: "GET",
    href: shop.priceCheck,
    customerIp: input.customerIp,
    testHeader: null,
  });
  const checkBody = checked.data && typeof checked.data === "object" ? (checked.data as Record<string, unknown>) : {};
  const bookLink = checkBody.links && typeof checkBody.links === "object" ? (checkBody.links as { book?: { href?: string } }).book?.href : null;
  exchanges.push({
    profileId: profile.id,
    step: "price_check",
    method: "GET",
    path: "/price_check",
    status: checked.status,
    request: { test: null },
    response: redactExpedia({ status: checkBody.status || null, http: checked.status }),
  });
  if (!bookLink) {
    return { profileId: profile.id, ok: false, reason: "pas de lien book", exchanges, itineraryId: null, affiliate: null };
  }
  const payload = bookBody(
    profile,
    [{ given_name: "Test", family_name: "Booking" }],
    shop.best?.text ? { total: shop.best.text, currency: shop.best.currency, checkIn: input.checkIn, checkOut: input.checkOut } : undefined,
  );
  if (input.email) payload.email = input.email;
  const testHeader = profile.paymentType === "customer_card" ? "complete_payment_session" : "standard";
  const booked = await callExpedia({
    method: "POST",
    href: bookLink,
    body: payload,
    customerIp: input.customerIp,
    testHeader,
  });
  const bookedBody = booked.data && typeof booked.data === "object" ? (booked.data as Record<string, unknown>) : {};
  const itineraryId = typeof bookedBody.itinerary_id === "string" ? bookedBody.itinerary_id : null;
  const errors = Array.isArray(bookedBody.errors) ? bookedBody.errors.slice(0, 6).map((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const fields = Array.isArray(row.fields)
      ? row.fields.map((field) => (field && typeof field === "object" && typeof (field as { name?: unknown }).name === "string" ? (field as { name: string }).name : "")).filter(Boolean)
      : [];
    return {
      type: typeof row.type === "string" ? row.type : null,
      message: typeof row.message === "string" ? row.message.slice(0, 180) : null,
      fields,
    };
  }) : [];
  exchanges.push({
    profileId: profile.id,
    step: "book",
    method: "POST",
    path: "/itineraries",
    status: booked.status,
    request: redactExpedia({
      ...payload,
      payments: payload.payments.map((row) => ({ ...row, number: "****", security_code: "***" })),
      query: [...testUrl(bookLink, "https://test.ean.com").searchParams.keys()].filter((key) => key !== "token"),
    }),
    response: redactExpedia({
      http: booked.status,
      itinerary_id: itineraryId,
      type: bookedBody.type || null,
      message: typeof bookedBody.message === "string" ? bookedBody.message.slice(0, 240) : null,
      keys: Object.keys(bookedBody).filter((key) => key !== "encoded_challenge_config").slice(0, 12),
      links: bookedBody.links && typeof bookedBody.links === "object" ? Object.keys(bookedBody.links as object).slice(0, 8) : [],
      errors,
      detail: booked.status >= 400 ? bookedBody : undefined,
    }),
  });
  let retrieved = false;
  let cancelled = false;
  let cancelHref = findLink(bookedBody, "cancel")?.href || null;
  let retrieveHref = findLink(bookedBody, "retrieve")?.href || null;
  const session = findLink(bookedBody, "complete_payment_session");
  if (session) {
    const done = await callExpedia({
      method: "PUT",
      href: session.href,
      customerIp: input.customerIp,
      testHeader: null,
    });
    const doneBody = done.data && typeof done.data === "object" ? done.data : null;
    if (!retrieveHref) retrieveHref = findLink(doneBody, "retrieve")?.href || null;
    if (!cancelHref) cancelHref = findLink(doneBody, "cancel")?.href || null;
    const doneRecord = doneBody && !Array.isArray(doneBody) ? (doneBody as Record<string, unknown>) : {};
    exchanges.push({
      profileId: profile.id,
      step: "payment_session",
      method: session.method === "GET" ? "PUT" : session.method,
      path: "/payment-sessions",
      status: done.status,
      request: { test: null, corps: false },
      response: redactExpedia({
        http: done.status,
        message: typeof doneRecord.message === "string" ? doneRecord.message.slice(0, 180) : null,
        errors: Array.isArray(doneRecord.errors)
          ? doneRecord.errors.slice(0, 4).map((item) => {
              const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
              const fields = Array.isArray(row.fields)
                ? row.fields.map((field) => (field && typeof field === "object" && typeof (field as { name?: unknown }).name === "string" ? (field as { name: string }).name : "")).filter(Boolean)
                : [];
              return { type: row.type || null, fields };
            })
          : [],
        links: Object.keys((doneRecord.links as object) || {}).slice(0, 8),
      }),
    });
  }
  if (itineraryId && retrieveHref) {
    const got = await callExpedia({ method: "GET", href: retrieveHref, customerIp: input.customerIp, testHeader: "standard" });
    retrieved = got.status >= 200 && got.status < 300;
    if (!cancelHref) cancelHref = findLink(got.data, "cancel")?.href || null;
    exchanges.push({
      profileId: profile.id,
      step: "retrieve",
      method: "GET",
      path: "/itineraries",
      status: got.status,
      request: { test: "standard" },
      response: redactExpedia({ http: got.status, cancel: Boolean(cancelHref) }),
    });
  }
  if (cancelHref) {
    const gone = await callExpedia({ method: "DELETE", href: cancelHref, customerIp: input.customerIp, testHeader: "standard" });
    cancelled = gone.status >= 200 && gone.status < 300;
    exchanges.push({
      profileId: profile.id,
      step: "cancel",
      method: "DELETE",
      path: "/itineraries",
      status: gone.status,
      request: { test: "standard" },
      response: redactExpedia({ http: gone.status }),
    });
  }
  return {
    profileId: profile.id,
    ok: Boolean(itineraryId),
    reason: itineraryId ? "" : "book sans itinerary_id",
    exchanges,
    itineraryId,
    affiliate: payload.affiliate_reference_id,
    retrieved,
    cancelled,
    total: shop.best?.text || null,
    currency: shop.best?.currency || "EUR",
  };
}

export const GRAND_TRAFALGAR_ID = GRAND_ID;

export async function bookFromPriceCheck(input: {
  priceCheck: string;
  profile: ExpediaProfile;
  customerIp: string;
  givenName: string;
  familyName: string;
  email: string;
  phone?: { country_code: string; number: string } | null;
  country?: string;
  postal?: string;
  total?: string;
  currency?: string;
  checkIn?: string;
  checkOut?: string;
}) {
  const priceCheck = absoluteExpediaTestHref(input.priceCheck);
  if (!priceCheck) {
    return { ok: false as const, reason: "Hors test.ean.com.", itineraryId: null, cancelHref: null, cancellation: "" };
  }
  const checked = await callExpedia({ method: "GET", href: priceCheck, customerIp: input.customerIp, testHeader: null });
  const checkBody = checked.data && typeof checked.data === "object" ? (checked.data as Record<string, unknown>) : {};
  const bookLink = checkBody.links && typeof checkBody.links === "object" ? (checkBody.links as { book?: { href?: string } }).book?.href : null;
  const bookHref = absoluteExpediaTestHref(bookLink || "");
  if (!bookHref) {
    return { ok: false as const, reason: "Le tarif n’est plus disponible.", itineraryId: null, cancelHref: null, cancellation: "" };
  }
  const payload = bookBody(
    input.profile,
    [{ given_name: input.givenName, family_name: input.familyName }],
    input.total && input.checkIn && input.checkOut
      ? { total: input.total, currency: input.currency || "EUR", checkIn: input.checkIn, checkOut: input.checkOut }
      : undefined,
  );
  payload.email = input.email;
  payload.rooms = [{ given_name: input.givenName, family_name: input.familyName, smoking: false }];
  const iso = /^[A-Za-z]{2}$/.test(input.country || "") ? (input.country || "FR").toUpperCase() : "FR";
  if (input.phone) payload.phone = { country_code: input.phone.country_code, area_code: "", number: input.phone.number };
  payload.payments = payload.payments.map((row) => ({
    ...row,
    billing_contact: {
      given_name: input.givenName,
      family_name: input.familyName,
      address: {
        line_1: "9 rue Greffulhe",
        city: "Levallois-Perret",
        postal_code: (input.postal || "92300").slice(0, 12),
        country_code: iso,
      },
    },
  }));
  const testHeader = input.profile.paymentType === "customer_card" ? "complete_payment_session" : "standard";
  const booked = await callExpedia({
    method: "POST",
    href: bookHref,
    body: payload,
    customerIp: input.customerIp,
    testHeader,
  });
  const bookedBody = booked.data && typeof booked.data === "object" ? (booked.data as Record<string, unknown>) : {};
  const itineraryId = typeof bookedBody.itinerary_id === "string" ? bookedBody.itinerary_id : null;
  if (!itineraryId) {
    const message = typeof bookedBody.message === "string" ? bookedBody.message.slice(0, 180) : "La réservation n’a pas abouti.";
    return { ok: false as const, reason: message, itineraryId: null, cancelHref: null, cancellation: "" };
  }
  let cancelHref = findLink(bookedBody, "cancel")?.href || null;
  let retrieveHref = findLink(bookedBody, "retrieve")?.href || null;
  const session = findLink(bookedBody, "complete_payment_session");
  if (session) {
    const done = await callExpedia({
      method: "PUT",
      href: session.href,
      customerIp: input.customerIp,
      testHeader: null,
    });
    const doneBody = done.data && typeof done.data === "object" ? (done.data as Record<string, unknown>) : {};
    if (!retrieveHref) retrieveHref = findLink(doneBody, "retrieve")?.href || null;
    if (!cancelHref) cancelHref = findLink(doneBody, "cancel")?.href || null;
    if (done.status >= 400) {
      const fields = nestedExpediaFields(doneBody).flatMap((row) => row.fields);
      console.error("[expedia] session", done.status, JSON.stringify(nestedExpediaFields(doneBody)).slice(0, 500));
      return {
        ok: false as const,
        reason: fields.length ? `Session de paiement refusée (${fields.join(", ")}).` : "La session de paiement n’a pas abouti.",
        itineraryId,
        cancelHref: null,
        cancellation: "",
      };
    }
  }
  let cancellation = "";
  if (retrieveHref) {
    const got = await callExpedia({ method: "GET", href: retrieveHref, customerIp: input.customerIp, testHeader: "standard" });
    if (!cancelHref) cancelHref = findLink(got.data, "cancel")?.href || null;
    cancellation = cancellationText(got.data);
  }
  return { ok: true as const, itineraryId, cancelHref, cancellation, affiliate: payload.affiliate_reference_id };
}

export async function cancelExpediaHref(href: string, customerIp: string) {
  const cancelHref = absoluteExpediaTestHref(href);
  if (!cancelHref) return { ok: false as const, reason: "Hors test.ean.com." };
  const gone = await callExpedia({ method: "DELETE", href: cancelHref, customerIp, testHeader: "standard" });
  return { ok: gone.status >= 200 && gone.status < 300, status: gone.status };
}

function nestedExpediaFields(body: Record<string, unknown>) {
  const errors = Array.isArray(body.errors) ? body.errors : [];
  return errors.slice(0, 4).map((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const fields = Array.isArray(row.fields)
      ? row.fields.map((field) => (field && typeof field === "object" && typeof (field as { name?: unknown }).name === "string" ? (field as { name: string }).name : "")).filter(Boolean)
      : [];
    return { type: row.type || null, fields };
  });
}

function cancellationText(data: unknown) {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const rooms = Array.isArray(row.rooms) ? row.rooms : [];
  const first = rooms[0] && typeof rooms[0] === "object" ? (rooms[0] as Record<string, unknown>) : {};
  const rate = first.rate && typeof first.rate === "object" ? (first.rate as Record<string, unknown>) : {};
  if (rate.refundable === false) return "Non remboursable.";
  return "Voir les conditions du tarif.";
}

function stepStatus(step: string, status: number, extra: Record<string, unknown> = {}) {
  return { step, status, ...extra };
}

/** Relit un itinéraire de test par son identifiant et l’e-mail de création, puis annule chaque chambre. */
export async function cancelItineraryByEmail(input: { itineraryId: string; email: string; customerIp: string }) {
  if (!/^\d{6,20}$/.test(input.itineraryId)) {
    return { ok: false as const, reason: "Identifiant illisible.", itineraryId: input.itineraryId, etapes: [] as { step: string; status: number }[] };
  }
  const href = `/v3/itineraries/${input.itineraryId}?email=${encodeURIComponent(input.email)}`;
  const got = await callExpedia({ method: "GET", href, customerIp: input.customerIp, testHeader: "standard" });
  const links = expediaCancelLinks(got.data);
  const etapes: { step: string; status: number; chambres?: number; liens?: number; acomptes?: string[] }[] = [
    stepStatus("retrieve", got.status, {
      chambres: expediaRoomCount(got.data),
      liens: links.length,
      acomptes: expediaDepositFigures(got.data),
    }),
  ];
  if (got.status >= 400 || links.length === 0) {
    return { ok: false as const, reason: got.status >= 400 ? "Itinéraire introuvable." : "Pas de lien d’annulation.", itineraryId: input.itineraryId, etapes };
  }
  let annules = 0;
  for (const link of links) {
    const gone = await callExpedia({ method: "DELETE", href: link.href, customerIp: input.customerIp, testHeader: "standard" });
    etapes.push(stepStatus("cancel", gone.status));
    if (gone.status >= 200 && gone.status < 300) annules += 1;
  }
  return {
    ok: annules === links.length,
    reason: annules === links.length ? "" : "Une chambre n’a pas été annulée.",
    itineraryId: input.itineraryId,
    annules,
    etapes,
  };
}

/** Deux chambres, puis une annulation par lien. Le résumé ne contient pas les URL. */
export async function runTwoRoomCycle(input: { customerIp: string; checkIn: string; checkOut: string; profileId?: "616818" | "616819" }) {
  const profile = EXPEDIA_PROFILES[input.profileId || "616819"];
  const shop = await shopProfilePrice({
    profile,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    customerIp: input.customerIp,
    rooms: 2,
  });
  const etapes: { step: string; status: number; chambres?: number; liens?: number; acomptes?: string[] }[] = [
    stepStatus("shop", shop.exchange.status),
  ];
  const priceCheck = absoluteExpediaTestHref(shop.priceCheck || "");
  if (!priceCheck) return { ok: false as const, reason: "pas de price_check", profileId: profile.id, itineraryId: null, etapes };
  const checked = await callExpedia({ method: "GET", href: priceCheck, customerIp: input.customerIp, testHeader: null });
  etapes.push(stepStatus("price_check", checked.status));
  const checkBody = checked.data && typeof checked.data === "object" ? (checked.data as Record<string, unknown>) : {};
  const bookLink = checkBody.links && typeof checkBody.links === "object" ? (checkBody.links as { book?: { href?: string } }).book?.href : null;
  const bookHref = absoluteExpediaTestHref(bookLink || "");
  if (!bookHref) return { ok: false as const, reason: "pas de lien book", profileId: profile.id, itineraryId: null, etapes };
  const payload = bookBody(
    profile,
    [
      { given_name: "Ada", family_name: "Revue" },
      { given_name: "Bea", family_name: "Revue" },
    ],
    shop.best?.text
      ? { total: (Number(shop.best.text) * 2).toFixed(2), currency: shop.best.currency, checkIn: input.checkIn, checkOut: input.checkOut }
      : undefined,
  );
  const reservation = redactExpedia({
    ...payload,
    payments: payload.payments.map((row) => ({ ...row, number: "****", security_code: "***" })),
  });
  const booked = await callExpedia({ method: "POST", href: bookHref, body: payload, customerIp: input.customerIp, testHeader: "standard" });
  const bookedBody = booked.data && typeof booked.data === "object" ? (booked.data as Record<string, unknown>) : {};
  const itineraryId = typeof bookedBody.itinerary_id === "string" ? bookedBody.itinerary_id : null;
  etapes.push(stepStatus("book", booked.status, { chambres: expediaRoomCount(bookedBody), liens: expediaCancelLinks(bookedBody).length }));
  if (!itineraryId) {
    const message = typeof bookedBody.message === "string" ? bookedBody.message.slice(0, 240) : "";
    const type = typeof bookedBody.type === "string" ? bookedBody.type : "";
    return { ok: false as const, reason: [type, message].filter(Boolean).join(" — ") || "book sans itinerary_id", profileId: profile.id, itineraryId: null, etapes, reservation };
  }
  let current: unknown = bookedBody;
  let links = expediaCancelLinks(current);
  if (links.length === 0) {
    const retrieve = findLink(current, "retrieve");
    if (retrieve) {
      const got = await callExpedia({ method: "GET", href: retrieve.href, customerIp: input.customerIp, testHeader: "standard" });
      current = got.data;
      links = expediaCancelLinks(current);
      etapes.push(stepStatus("retrieve", got.status, { chambres: expediaRoomCount(current), liens: links.length, acomptes: expediaDepositFigures(current) }));
    }
  } else {
    etapes.push(stepStatus("acomptes", 200, { acomptes: expediaDepositFigures(current), chambres: expediaRoomCount(current), liens: links.length }));
  }
  const first = links[0];
  if (!first) return { ok: false as const, reason: "pas de lien d’annulation", profileId: profile.id, itineraryId, etapes };
  const one = await callExpedia({ method: "DELETE", href: first.href, customerIp: input.customerIp, testHeader: "standard" });
  etapes.push(stepStatus("cancel_chambre", one.status));
  const retrieve = findLink(current, "retrieve") || findLink(bookedBody, "retrieve");
  let left = 0;
  if (retrieve) {
    const again = await callExpedia({ method: "GET", href: retrieve.href, customerIp: input.customerIp, testHeader: "standard" });
    left = expediaCancelLinks(again.data).length;
    etapes.push(stepStatus("retrieve_apres", again.status, { liens: left, chambres: expediaRoomCount(again.data) }));
    for (const link of expediaCancelLinks(again.data)) {
      const gone = await callExpedia({ method: "DELETE", href: link.href, customerIp: input.customerIp, testHeader: "standard" });
      etapes.push(stepStatus("cancel_reste", gone.status));
    }
  }
  return {
    ok: one.status >= 200 && one.status < 300,
    reason: "",
    profileId: profile.id,
    itineraryId,
    chambres: expediaRoomCount(current),
    liensAvant: links.length,
    liensApres: left,
    acomptes: expediaDepositFigures(current),
    reservation,
    etapes,
  };
}

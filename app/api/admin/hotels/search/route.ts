import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { parisTodayIso } from "@/lib/crm/dates";
import { expediaFailureCode, expediaFailureText } from "@/lib/crm/expedia/client";
import { expediaSearchEnabled, loadExpediaConfig, resolveExpediaSalesChannel, safeExpediaConfig } from "@/lib/crm/expedia/config";
import { signExpediaHold } from "@/lib/crm/expedia/hold";
import { searchPlace } from "@/lib/crm/expedia/places";
import { agentDeskProfile, type AgentPaymentChoice, type AgentTripPurpose } from "@/lib/crm/expedia/profiles";
import { EXPEDIA_SEARCH_BUDGET_MS, prefetchExpediaRegion, searchExpediaRates } from "@/lib/crm/expedia/search";
import { foldProviderRates, type AgentCompareRate } from "@/lib/crm/hotel-providers/aggregate";
import { hotelNameScore } from "@/lib/crm/hotel-providers/matching";
import { searchRatehawkRates } from "@/lib/crm/hotel-providers/ratehawk-search";
import { ratehawkSearchEnabled } from "@/lib/crm/ratehawk/config";
import { rememberHotelMatches } from "@/lib/crm/hotel-providers/remember";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  deadline,
  parseHotelSearchQuery,
  perNightCents,
  streamHotelSearch,
  type PricedStay,
} from "@/lib/crm/hotel-search";
import { loadKnownHotelOffers, loadLittleEmperorsOffers } from "@/lib/crm/little-emperors-search";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

function attachExpediaHold(
  compare: AgentCompareRate,
  hotelName: string,
  checkIn: string,
  checkOut: string,
  rates: NormalizedRate[],
  profile: ReturnType<typeof agentDeskProfile>
): AgentCompareRate {
  if (compare.provider !== "expedia" || !compare.providerHotelId) return compare;
  const rate = rates.find((item) => item.providerHotelId === compare.providerHotelId);
  const token = rate?.providerRateToken as { priceCheck?: string | null; beds?: { label: string; priceCheck: string }[] } | null;
  const priceCheck = token?.priceCheck || "";
  if (!priceCheck) return compare;
  let secret = "";
  try {
    secret = loadExpediaConfig().sharedSecret;
  } catch {
    return compare;
  }
  const payload = {
    kind: "book" as const,
    profileId: profile.id,
    hotel: hotelName,
    room: rate?.room.label || "",
    total: (compare.sellCents / 100).toFixed(2),
    currency: compare.currency,
    checkIn,
    checkOut,
    cancellation: compare.cancellation,
  };
  const hold = signExpediaHold({ ...payload, priceCheck }, secret);
  if (!hold) return compare;
  const beds = (token?.beds || []).slice(0, 6).map((bed) => ({
    label: bed.label,
    hold: bed.priceCheck ? signExpediaHold({ ...payload, priceCheck: bed.priceCheck, room: bed.label }, secret) || undefined : undefined,
  }));
  return { ...compare, hold, bookable: true, beds };
}

function catalogCity(destination: string, city: string) {
  const head = (city || destination).split(",")[0]?.trim() || "";
  if (foldHotelLabel(head) === "londres") return "London";
  return head;
}

function mobileScreen(body: unknown) {
  const screen = body && typeof body === "object" ? (body as { screen?: unknown }).screen : null;
  return screen === "mobile";
}

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  const first = forwarded.split(",")[0]?.trim() || "";
  if (!first || first.length > 64) return null;
  return first;
}

async function knownHotelIds(destination: string, city: string) {
  const place = catalogCity(destination, city).replace(/[%_\\]/g, "");
  if (place.length < 2) return [];
  try {
    const db = createServiceClient();
    const { data } = await db.from("crm_le_hotels").select("le_hotel_id").ilike("city", place).limit(8);
    return (data || [])
      .map((row) => Number((row as { le_hotel_id?: unknown }).le_hotel_id))
      .filter((id) => Number.isInteger(id) && id > 0);
  } catch {
    return [];
  }
}

function memberRate(stay: PricedStay, nights: number): AgentCompareRate {
  return {
    kind: "membre",
    provider: "little_emperors",
    label: "Little Emperors",
    sellCents: stay.sellCents,
    perNightCents: perNightCents(stay.sellCents, nights),
    currency: stay.currency,
    taxesCents: null,
    salesTaxCents: null,
    dueAtPropertyCents: null,
    cancellation: stay.cancellation || (stay.perks.freeCancellation ? "Annulation gratuite" : ""),
    refundable: stay.perks.freeCancellation,
    legalLines: [],
    bookable: true,
  };
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const parsed = parseHotelSearchQuery(body, parisTodayIso(), { maxRooms: 8, party: "open" });
  if (!parsed.ok) return jsonError(parsed.message, 400);
  const raw = body && typeof body === "object" ? (body as { purpose?: unknown; payment?: unknown; includePackage?: unknown }) : {};
  const purpose: AgentTripPurpose = raw.purpose === "affaires" ? "affaires" : "loisirs";
  const payment: AgentPaymentChoice = raw.payment === "prepaye" ? "prepaye" : "hotel";
  const deskProfile = agentDeskProfile({ purpose, payment, packaged: raw.includePackage === true });
  const expediaOn = expediaSearchEnabled();
  const place = searchPlace(parsed.query.destination, parsed.query.city);
  const catalogCoords = place.coords;
  const salesChannel = resolveExpediaSalesChannel({
    mode: safeExpediaConfig()?.salesChannelMode || "auto",
    audience: "agent",
    mobile: mobileScreen(body),
  });
  const ip = customerIp(request);
  const stay = {
    destination: parsed.query.destination,
    city: parsed.query.city,
    checkIn: parsed.query.checkIn,
    checkOut: parsed.query.checkOut,
    rooms: parsed.query.rooms,
  };
  const propertyId = /^\d{4,12}$/.test(parsed.query.destination) ? parsed.query.destination : "";
  if (propertyId && expediaOn) {
    let expediaRates: NormalizedRate[] = [];
    let expediaFailed = false;
    let expediaCode = "";
    try {
      expediaRates = await searchExpediaRates({
        ...stay,
        profile: deskProfile,
        salesChannel,
        customerIp: ip,
        coords: null,
        propertyIds: [propertyId],
      });
    } catch (err) {
      expediaFailed = true;
      expediaCode = expediaFailureCode(err);
    }
    const folded = foldProviderRates({ stays: [], expedia: expediaRates, extra: [], nights: parsed.nights, audience: "agent" });
    const hotels = folded.created.map((created) => {
      const compares = created.compares
        .map((compare) => attachExpediaHold(compare, created.stay.hotelName, stay.checkIn, stay.checkOut, expediaRates, deskProfile))
        .sort((left, right) => left.sellCents - right.sellCents);
      return {
        hotelKey: created.stay.hotelKey,
        name: created.stay.hotelName,
        city: created.stay.city,
        photo: created.stay.photoUrl,
        stars: created.stay.stars,
        sellCents: compares[0]?.sellCents ?? created.stay.sellCents,
        currency: created.stay.currency,
        benefits: created.stay.benefits,
        compares,
      };
    });
    return NextResponse.json({
      hotels,
      reviews: [],
      sources: [
        { provider: "little_emperors", ok: true, message: "Non interrogé." },
        { provider: "expedia", ok: !expediaFailed && expediaRates.length > 0, message: expediaFailed ? expediaFailureText(expediaCode) : "" },
        { provider: "ratehawk", ok: true, message: "Non interrogé." },
      ],
    });
  }
  const direct = () =>
    loadLittleEmperorsOffers({ ...stay, target: parsed.query.target, timeoutMs: 45_000, fetchImpl: fetch });
  const known =
    parsed.query.target?.kind === "hotel"
      ? []
      : [
          async () =>
            loadKnownHotelOffers({
              ...stay,
              hotelIds: await knownHotelIds(parsed.query.destination, parsed.query.city),
              fetchImpl: fetch,
            }),
        ];
  if (expediaOn && catalogCoords) {
    prefetchExpediaRegion({ coords: catalogCoords, place: place.city || stay.destination, customerIp: ip, fetchImpl: fetch });
  }
  const leTask = (async () => {
    const stays: PricedStay[] = [];
    let leFailed = false;
    for await (const event of streamHotelSearch({ accounts: [direct, ...known], cached: null, timeoutMs: 55_000 })) {
      if (event.type === "supplier_error") leFailed = true;
      if (event.type !== "hotel") continue;
      const index = stays.findIndex((row) => row.hotelKey === event.stay.hotelKey);
      if (index < 0) stays.push(event.stay);
      else stays[index] = event.stay;
    }
    return { stays, leFailed };
  })();
  const ratehawkTask = (async () => {
    let ratehawkRates: NormalizedRate[] = [];
    let ratehawkFailed = false;
    if (catalogCoords || place.hotelName) {
      try {
        ratehawkRates = await searchRatehawkRates({
          checkIn: stay.checkIn,
          checkOut: stay.checkOut,
          rooms: stay.rooms,
          coords: catalogCoords,
          city: place.city || stay.destination,
          hotelName: place.hotelName,
          supabase: auth.supabase,
        });
      } catch (err) {
        ratehawkFailed = true;
        console.error("[ratehawk] recherche", err instanceof Error ? err.message : "error");
      }
    }
    return { ratehawkRates, ratehawkFailed };
  })();
  const loadExpedia = async (coords: { lat: number; lng: number } | null) => {
    let expediaFailed = false;
    let expediaCode = "";
    let expediaRates: NormalizedRate[] = [];
    if (expediaOn && coords) {
      try {
        expediaRates = await deadline(
          searchExpediaRates({
            ...stay,
            profile: deskProfile,
            city: place.city || stay.city,
            salesChannel,
            customerIp: ip,
            coords,
            preferNames: place.hotelName ? [place.hotelName] : [],
            onlyPreferred: Boolean(place.hotelName),
          }),
          EXPEDIA_SEARCH_BUDGET_MS + 2_000
        );
      } catch (err) {
        expediaFailed = true;
        expediaCode = expediaFailureCode(err);
        console.error("[expedia] recherche", expediaCode);
      }
    }
    return { expediaFailed, expediaCode, expediaRates };
  };
  const leAndHawk = Promise.all([leTask, ratehawkTask]);
  const namedStayCoords = (
    stays: { hotelName: string; coords?: { lat: number; lng: number } | null }[]
  ) =>
    stays.find((row) => row.coords && hotelNameScore(row.hotelName, place.hotelName || "", place.city) >= 0.72)?.coords ||
    catalogCoords;
  const [{ stays: listed, leFailed }, ratehawk, expedia] = place.hotelName
    ? await leAndHawk.then(async ([le, hawk]) => [le, hawk, await loadExpedia(namedStayCoords(le.stays))] as const)
    : await Promise.all([leTask, ratehawkTask, loadExpedia(catalogCoords)]);
  const { expediaFailed, expediaCode, expediaRates: listedExpedia } = expedia;
  const { ratehawkRates: listedRatehawk, ratehawkFailed } = ratehawk;
  const named = (name: string) => !place.hotelName || hotelNameScore(name, place.hotelName) >= 0.72;
  const stays = listed
    .filter((row) => named(row.hotelName))
    .map((row) => (place.hotelName ? { ...row, city: place.city } : row));
  const expediaRates = listedExpedia.filter((rate) => named(rate.hotel.name));
  const ratehawkRates = listedRatehawk.filter((rate) => named(rate.hotel.name));
  const folded = foldProviderRates({
    stays,
    expedia: expediaRates,
    extra: ratehawkRates,
    nights: parsed.nights,
    audience: "agent",
  });
  for (const created of folded.created) {
    if (stays.some((row) => row.hotelKey === created.stay.hotelKey)) continue;
    stays.push(created.stay);
  }
  void rememberHotelMatches(folded.links);
  const hotels = stays.map((row) => {
    const update = folded.updates.find((item) => item.hotelKey === row.hotelKey);
    const created = folded.created.find((item) => item.stay.hotelKey === row.hotelKey);
    const compares = [...(update?.compares || created?.compares || [memberRate(row, parsed.nights)])]
      .map((compare) => attachExpediaHold(compare, row.hotelName, stay.checkIn, stay.checkOut, expediaRates, deskProfile))
      .sort((left, right) => left.sellCents - right.sellCents);
    return {
      hotelKey: row.hotelKey,
      name: row.hotelName,
      city: row.city,
      photo: row.photoUrl,
      stars: row.stars,
      sellCents: compares[0]?.sellCents ?? row.sellCents,
      currency: row.currency,
      benefits: row.benefits,
      compares,
    };
  });
  hotels.sort((left, right) => right.compares.length - left.compares.length || left.sellCents - right.sellCents);
  if (leFailed && hotels.length === 0 && (!expediaOn || expediaFailed || expediaRates.length === 0)) {
    return jsonError("La recherche n’a pas abouti. Réessayez.", 502);
  }
  return NextResponse.json({
    hotels,
    reviews: folded.reviews,
    ratehawkPrix: ratehawkRates
      .filter((rate) => /george/i.test(rate.hotel.name))
      .map((rate) => ({
        nom: rate.hotel.name,
        chambre: rate.room.label,
        affiche: rate.price.totalInclusive,
        devise: rate.currency,
        surPlace: rate.price.dueAtPropertyCents,
        brut: (rate.providerRateToken as { prixBrut?: unknown; tarifs?: unknown } | null)?.prixBrut ?? null,
        tarifs: (rate.providerRateToken as { tarifs?: unknown } | null)?.tarifs ?? null,
      })),
    sources: [
      { provider: "little_emperors", ok: !leFailed || stays.some((row) => row.account === "little_emperors") },
      {
        provider: "expedia",
        ok: expediaOn && !expediaFailed,
        message: expediaOn ? (expediaFailed ? expediaFailureText(expediaCode) : "") : "Expedia est désactivé.",
      },
      {
        provider: "ratehawk",
        ok: ratehawkSearchEnabled() && !ratehawkFailed && ratehawkRates.length > 0,
        message: !ratehawkSearchEnabled()
          ? "RateHawk est désactivé."
          : ratehawkFailed
            ? "RateHawk n’a pas répondu."
            : ratehawkRates.length
              ? ""
              : "Aucun tarif RateHawk.",
      },
    ],
  });
}

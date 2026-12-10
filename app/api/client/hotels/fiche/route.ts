import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { parisTodayIso } from "@/lib/crm/dates";
import { hotelBookingEnabled } from "@/lib/crm/hotel-access";
import { hotelActivityMode } from "@/lib/crm/hotel-activity";
import { recordHotelClientActivity } from "@/lib/crm/hotel-activity-run";
import {
  parseHotelSearchQuery,
  perNightCents,
  priceStayOffer,
  publicHotelText,
  visibleBenefits,
} from "@/lib/crm/hotel-search";
import { saveHotelOffer } from "@/lib/crm/hotel-search-store";
import {
  frenchCancellation,
  frenchCity,
  frenchHotelLine,
  frenchHotelProse,
  hotelTextNeedsModel,
} from "@/lib/crm/hotel-fr";
import { warmHotelFrench } from "@/lib/crm/hotel-fr-translate";
import { frenchLeBenefitLine } from "@/lib/crm/ingest-parse";
import { loadLittleEmperorsHotelFile } from "@/lib/crm/little-emperors-search";
import { clientPaymentTerms, leDeadlineParisLabel } from "@/lib/crm/le-self-book";
import { collapseRooms, type ClientHotelFile, type ClientRate, type ClientRoom } from "@/lib/crm/hotel-journey";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";
import { signExpediaHold } from "@/lib/crm/expedia/hold";
import { profileForSearch } from "@/lib/crm/expedia/profiles";
import { searchExpediaRates } from "@/lib/crm/expedia/search";
import { coordsForPlace } from "@/lib/crm/expedia/places";
import type { HotelSearchQuery } from "@/lib/crm/hotel-search";

export const runtime = "nodejs";
export const maxDuration = 60;

function clock(value: string) {
  return /^\d{1,2}:\d{2}$/.test(value) ? value : "";
}

function line(value: string) {
  return frenchHotelLine(frenchLeBenefitLine(publicHotelText(value)));
}

const NO_STORE = { "cache-control": "no-store" };

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  return forwarded.split(",")[0]?.trim() || "203.0.113.10";
}

/** Tarif Expedia de test sur la fiche, même si l’offre Little Emperors n’a pas d’identifiant. */
async function expediaFicheRates(input: {
  request: Request;
  name: string;
  city: string;
  coords: { lat: number; lng: number } | null;
  query: HotelSearchQuery;
  nights: number;
}): Promise<ClientRate[]> {
  if (!input.coords) return [];
  try {
    const config = loadExpediaConfig();
    if (config.environment !== "test" || !config.baseUrl.includes("test.ean.com") || !config.sharedSecret) return [];
    const profile = profileForSearch({ audience: "client", mobile: false });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28_000);
    const found = await searchExpediaRates({
      destination: input.name,
      city: input.city,
      checkIn: input.query.checkIn,
      checkOut: input.query.checkOut,
      rooms: input.query.rooms,
      salesChannel: "website",
      profile,
      customerIp: customerIp(input.request),
      coords: input.coords,
      preferNames: [input.name],
      onlyPreferred: true,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    const rates: ClientRate[] = [];
    for (const item of found) {
      const priceCheck = (item.providerRateToken as { priceCheck?: string | null } | null)?.priceCheck || "";
      const hold = signExpediaHold(
        {
          kind: "book",
          priceCheck,
          profileId: profile.id,
          hotel: input.name,
          room: item.room.label || "Séjour",
          total: (item.price.totalInclusiveCents / 100).toFixed(2),
          currency: item.currency || "EUR",
          checkIn: input.query.checkIn,
          checkOut: input.query.checkOut,
          cancellation: item.cancellation.text || "",
          bed: item.room.bed,
          arrival: item.legalLines.find((line) => /arrivée|instruction|consigne/i.test(line)) || "",
          taxes: item.price.taxesAndServiceFeesCents != null ? (item.price.taxesAndServiceFeesCents / 100).toFixed(2) : "",
          salesTax: item.price.salesTaxCents != null ? (item.price.salesTaxCents / 100).toFixed(2) : "",
          due: item.price.dueAtPropertyCents ? (item.price.dueAtPropertyCents / 100).toFixed(2) : "",
          base: item.price.baseRateCents != null ? (item.price.baseRateCents / 100).toFixed(2) : "",
          packaged: item.packaged,
          merchant: item.payment.merchantOfRecord === "property" ? "property" : item.payment.merchantOfRecord === "supplier" ? "supplier" : "unknown",
        },
        config.sharedSecret
      );
      if (!hold) continue;
      rates.push({
        offerId: null,
        hold,
        room: item.room.label || "Séjour",
        title: "Expedia",
        detail: "",
        cancellation: item.cancellation.text || "",
        benefits: [],
        footnotes: [],
        perks: {
          breakfast: false,
          freeCancellation: item.cancellation.refundable,
          upgrade: false,
          credit: false,
          earlyCheckIn: false,
          lateCheckOut: false,
        },
        sellCents: item.price.totalInclusiveCents,
        perNightCents: perNightCents(item.price.totalInclusiveCents, input.nights),
        currency: item.currency || "EUR",
        images: item.room.images || [],
        terms: item.legalLines.filter(Boolean).join(" "),
        bed: item.room.bed,
        checkIn: item.legalLines.find((line) => /arrivée|instruction|consigne/i.test(line)) || "",
        baseCents: item.price.baseRateCents,
        taxesCents: item.price.taxesAndServiceFeesCents,
        salesTaxCents: item.price.salesTaxCents ?? null,
        dueCents: item.price.dueAtPropertyCents,
        packaged: item.packaged,
        merchant: item.payment.merchantOfRecord === "property" ? "property" : item.payment.merchantOfRecord === "supplier" ? "supplier" : "unknown",
      });
    }
    return rates;
  } catch {
    console.error("[expedia] fiche indisponible");
    return [];
  }
}

export async function POST(request: Request) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  if (!hotelBookingEnabled(auth.customer)) return jsonError("Introuvable", 404);
  const body = await request.json().catch(() => null);
  const hotelId = Number(body && typeof body === "object" ? (body as { hotelId?: unknown }).hotelId : NaN);
  const hinted = body && typeof body === "object" && typeof (body as { destination?: unknown }).destination === "string"
    ? (body as { destination: string }).destination
    : "";
  const mode = hotelActivityMode(auth.customer);
  const parsedEarly = parseHotelSearchQuery(body, parisTodayIso());
  if (!Number.isInteger(hotelId) || hotelId < 1) {
    if (!parsedEarly.ok) return jsonError(parsedEarly.message, 400);
    const name = hinted || parsedEarly.query.destination;
    const city = parsedEarly.query.city || frenchCity(name);
    const rawCoords = body && typeof body === "object" ? (body as { coords?: { lat?: unknown; lng?: unknown } }).coords : null;
    const coords =
      rawCoords && typeof rawCoords.lat === "number" && typeof rawCoords.lng === "number"
        ? { lat: rawCoords.lat, lng: rawCoords.lng }
        : coordsForPlace(city, city);
    const rates = await expediaFicheRates({
      request,
      name,
      city,
      coords,
      query: parsedEarly.query,
      nights: parsedEarly.nights,
    });
    const rooms = rates.length
      ? collapseRooms([{ name: rates[0].room || "Séjour", detail: "", images: rates[0].images, rates }])
      : [];
    return NextResponse.json(
      {
        file: {
          name,
          city,
          address: "",
          description: "",
          funFact: "",
          images: rooms.flatMap((room) => room.images).slice(0, 12),
          amenities: [],
          sections: [],
          benefits: [],
          footnotes: [],
          checkInTime: "",
          checkOutTime: "",
          coords,
          rooms,
        },
      },
      { headers: NO_STORE }
    );
  }
  const parsed = parsedEarly;
  if (!parsed.ok) {
    await recordHotelClientActivity({
      customerId: auth.customer.id,
      authUserId: auth.user.id,
      mode,
      gesture: { kind: "error", where: "fiche", message: parsed.message, place: hinted },
    });
    return jsonError(parsed.message, 400);
  }

  const loaded = await loadLittleEmperorsHotelFile({
    hotelId,
    checkIn: parsed.query.checkIn,
    checkOut: parsed.query.checkOut,
    rooms: parsed.query.rooms,
    fetchImpl: fetch,
  });
  if (!loaded) {
    await recordHotelClientActivity({
      customerId: auth.customer.id,
      authUserId: auth.user.id,
      mode,
      gesture: { kind: "error", where: "fiche", message: "La fiche n’a pas abouti. Réessayez.", place: hinted },
    });
    return jsonError("La fiche n’a pas abouti. Réessayez.", 503);
  }

  const profile = loaded.profile;
  const prose = [
    profile.description,
    profile.funFact,
    ...profile.sections.flatMap((section) => section.lines),
  ].filter(hotelTextNeedsModel);
  await warmHotelFrench(prose);
  const city = frenchCity(profile.location.split(",")[0]?.trim() || parsed.query.city || parsed.query.destination);
  const name = profile.name || parsed.query.destination;
  const groups = new Map<string, ClientRoom>();

  for (const offer of loaded.offers) {
    const stay = priceStayOffer({
      ...offer,
      hotelName: offer.hotelName || name,
      city: offer.city || city,
      hotelId,
    });
    if (!stay) continue;
    const offerId = await saveHotelOffer(auth.customer.id, parsed.query, parsed.nights, stay);
    const roomName = line(stay.roomLabel || "") || "Séjour";
    const key = stay.roomKey || roomName;
    const rate: ClientRate = {
      offerId,
      room: roomName,
      title: line(stay.rateTitle || "") || "Séjour",
      detail: "",
      cancellation: frenchCancellation(stay.cancellation),
      benefits: stay.benefits,
      footnotes: stay.footnotes,
      perks: stay.perks,
      sellCents: stay.sellCents,
      perNightCents: perNightCents(stay.sellCents, parsed.nights),
      currency: stay.currency,
      images: stay.images,
      deadlineLabel: leDeadlineParisLabel(stay.cancellationDeadline),
      terms: clientPaymentTerms({
        paymentDescription: stay.paymentDescription,
        requiresCvc: stay.requiresCvc,
        deadlineLabel: leDeadlineParisLabel(stay.cancellationDeadline),
        free: stay.perks.freeCancellation,
      }),
    };
    const current = groups.get(key) || {
      name: roomName,
      detail: "",
      images: stay.images,
      rates: [] as ClientRate[],
      area: stay.roomArea,
      bed: stay.roomBed,
      outlook: stay.roomOutlook,
    };
    if (!current.area && stay.roomArea) current.area = stay.roomArea;
    if (!current.bed && stay.roomBed) current.bed = stay.roomBed;
    if (!current.outlook && stay.roomOutlook) current.outlook = stay.roomOutlook;
    current.rates.push(rate);
    if (!current.images.length) current.images = stay.images;
    groups.set(key, current);
  }

  const expediaRates = await expediaFicheRates({
    request,
    name,
    city,
    coords: profile.coords,
    query: parsed.query,
    nights: parsed.nights,
  });
  if (expediaRates.length) {
    if (!groups.size) {
      groups.set("expedia", { name: expediaRates[0].room || "Séjour", detail: "", images: expediaRates[0].images, rates: expediaRates });
    } else {
      for (const room of groups.values()) room.rates.push(...expediaRates);
    }
  }

  const rooms = collapseRooms([...groups.values()]);
  const file: ClientHotelFile = {
    name,
    city,
    address: publicHotelText(profile.address),
    description: frenchHotelProse(publicHotelText(profile.description)),
    funFact: frenchHotelProse(publicHotelText(profile.funFact)),
    images: profile.images.length ? profile.images : rooms.flatMap((room) => room.images).slice(0, 12),
    amenities: profile.amenities.map((item) => line(item)).filter(Boolean),
    sections: profile.sections.map((section) => ({
      title: line(section.title) || publicHotelText(section.title),
      lines: section.lines.map((item) => frenchHotelProse(publicHotelText(item)) || line(item)).filter(Boolean),
    })),
    benefits: visibleBenefits(profile.benefits.map((item) => line(item))),
    footnotes: profile.footnotes.map((item) => line(item)).filter(Boolean),
    checkInTime: clock(profile.checkInTime),
    checkOutTime: clock(profile.checkOutTime),
    coords: profile.coords,
    rooms,
  };
  await recordHotelClientActivity({
    customerId: auth.customer.id,
    authUserId: auth.user.id,
    mode,
    gesture: { kind: "view", hotel: name, city },
  });
  return NextResponse.json({ file }, { headers: NO_STORE });
}

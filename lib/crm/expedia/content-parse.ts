import type { ExpediaStayCopy } from "./desk";

export type ExpediaPropertyContent = {
  propertyId: string;
  name: string;
  city: string;
  countryCode: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  stars: number | null;
  image: string | null;
  checkInText: string | null;
  stay: ExpediaStayCopy;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function httpsImage(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("https://") || value.length > 500) return null;
  return value;
}

function firstImage(images: unknown) {
  if (!Array.isArray(images)) return null;
  for (const image of images) {
    const links = record(record(image)?.links);
    if (!links) continue;
    for (const key of ["350px", "70px", "1000px"]) {
      const href = httpsImage(record(links[key])?.href);
      if (href) return href;
    }
    for (const link of Object.values(links)) {
      const href = httpsImage(record(link)?.href);
      if (href) return href;
    }
  }
  return null;
}

function plain(value: unknown) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function clipStay(value: string) {
  return value.slice(0, 2000);
}

/** Consignes Content API, séparées. L’arrivée et la consigne spéciale restent dans la même zone à l’écran. */
export function expediaStayFromContent(row: Record<string, unknown>): ExpediaStayCopy {
  const checkin = record(row.checkin);
  const checkout = record(row.checkout);
  const fees = record(row.fees);
  const policies = record(row.policies);
  const time = plain(checkout?.time);
  const checkoutText = [time ? `Départ avant ${time}.` : "", plain(typeof row.checkout === "string" ? row.checkout : checkout?.instructions)]
    .filter(Boolean)
    .join(" ");
  return {
    checkinInstructions: clipStay(plain(checkin?.instructions)),
    checkinSpecial: clipStay(plain(checkin?.special_instructions)),
    checkout: clipStay(checkoutText),
    fees: clipStay([plain(fees?.mandatory), plain(fees?.optional)].filter(Boolean).join(" ")),
    policies: clipStay(plain(policies?.know_before_you_go)),
  };
}

function checkInTextOf(row: Record<string, unknown>) {
  const checkin = record(row.checkin);
  if (!checkin) return null;
  const begin = plain(checkin.begin_time);
  const instructions = plain(checkin.instructions);
  const special = plain(checkin.special_instructions);
  const parts = [
    begin ? `Arrivée à partir de ${begin}.` : "",
    instructions,
    special ? `Consigne : ${special}` : "",
  ].filter(Boolean);
  const text = parts.join(" ").slice(0, 280);
  return text || null;
}

function starsOf(ratings: unknown) {
  const property = record(record(ratings)?.property);
  if (!property || property.type !== "Star") return null;
  const rating = Number(property.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return null;
  return Math.round(rating);
}

export function parseExpediaContent(payload: unknown): ExpediaPropertyContent[] {
  const root = record(payload);
  if (!root) return [];
  const rows: ExpediaPropertyContent[] = [];
  for (const [key, value] of Object.entries(root)) {
    const row = record(value);
    if (!row) continue;
    const propertyId = typeof row.property_id === "string" ? row.property_id : key;
    const name = typeof row.name === "string" ? row.name.replace(/\s+/g, " ").trim() : "";
    if (!propertyId || !name) continue;
    const address = record(row.address);
    const line = typeof address?.line_1 === "string" ? address.line_1 : "";
    const city = typeof address?.city === "string" ? address.city : "";
    const country = typeof address?.country_code === "string" ? address.country_code : null;
    const coordinates = record(record(row.location)?.coordinates);
    const lat = Number(coordinates?.latitude);
    const lng = Number(coordinates?.longitude);
    rows.push({
      propertyId,
      name,
      city,
      countryCode: country,
      address: line || null,
      lat: Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : null,
      lng: Number.isFinite(lng) && Math.abs(lng) <= 180 ? lng : null,
      stars: starsOf(row.ratings),
      image: firstImage(row.images),
      checkInText: checkInTextOf(row),
      stay: expediaStayFromContent(row),
    });
  }
  return rows;
}

export type ExpediaRegion = { id: string; name: string; type: string; propertyIds: string[] };

function propertyIdsOf(row: Record<string, unknown>) {
  const raw = row.property_ids ?? row.property_ids_expanded ?? row.property_id;
  const ids: string[] = [];
  const push = (item: unknown) => {
    if (typeof item === "string") {
      const value = item.trim();
      if (/^[A-Za-z0-9_-]{1,40}$/.test(value)) ids.push(value);
      else {
        const digits = value.match(/\d{4,12}/);
        if (digits) ids.push(digits[0]);
      }
    } else if (typeof item === "number" && Number.isInteger(item)) ids.push(String(item));
  };
  if (typeof raw === "string") for (const item of raw.split(/[^\d]+/)) push(item);
  else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object") {
        const row = item as { id?: unknown; property_id?: unknown };
        push(row.property_id ?? row.id);
      } else push(item);
    }
  } else if (raw && typeof raw === "object") {
    for (const key of Object.keys(raw)) push(key);
  }
  return ids;
}

function regionRows(payload: unknown) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const body = payload as Record<string, unknown>;
  if (Array.isArray(body.regions)) return body.regions;
  const values = Object.values(body);
  if (values.length && values.every((value) => value && typeof value === "object" && !Array.isArray(value) && "id" in (value as object))) {
    return values;
  }
  return [payload];
}

export function parseExpediaRegions(payload: unknown): ExpediaRegion[] {
  const rows = regionRows(payload);
  const regions: ExpediaRegion[] = [];
  for (const item of rows) {
    const row = record(item);
    const id = typeof row?.id === "string" ? row.id : "";
    const name = typeof row?.name === "string" ? row.name : "";
    const type = typeof row?.type === "string" ? row.type : "";
    if (id) regions.push({ id, name, type, propertyIds: row ? propertyIdsOf(row) : [] });
  }
  return regions;
}

import { timezoneForIata } from "./airport-time";
import { normalizeCardDetails } from "./card-fields";
import { timezoneForCity } from "./stay-timezone";

function text(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Fuseau IANA d’un hôtel, d’une voiture ou d’un transfert, seulement s’il se déduit. */
function stampStayZone(kind: string, details: Record<string, unknown>) {
  if (text(details.timezone) || text(details.departure_timezone)) return details;
  if (kind === "flight" || kind === "rail") {
    const from = timezoneForIata(text(details.from));
    if (from && !text(details.timezone)) details.timezone = from;
    return details;
  }
  if (kind !== "hotel" && kind !== "car" && kind !== "transfer" && kind !== "chauffeur") return details;
  const place =
    text(details.city) ||
    text(details.pickup) ||
    text(details.dropoff) ||
    text(details.address) ||
    "";
  if (!place) return details;
  const zone = timezoneForCity(place, text(details.country) || null);
  if (zone) details.timezone = zone;
  return details;
}

/** Normalise une carte à l’écriture : clés unifiées, confirmation, fuseau si déductible. */
export function normalizeCardForWrite(
  kind: string | null | undefined,
  details: Record<string, unknown> | null | undefined,
  item?: { confirmation_ref?: string | null; supplier?: string | null }
) {
  const next = normalizeCardDetails(kind, details, item);
  return stampStayZone(kind || "", next);
}

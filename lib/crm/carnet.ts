import { bookingDocumentKindLabel } from "@/lib/crm/booking-document-kind";
import type { CrmBooking, CrmBookingDocument, CrmBookingItem } from "@/lib/crm/types";
import {
  BOOKING_ITEM_LABELS,
  countsAsCarnetCard,
  isActiveItem,
  isLedgerExpenseKind,
  visibleServiceCopy,
} from "@/lib/crm/types";
import { clientSeesCardPrice } from "@/lib/crm/card-price";
import { formatDateFr, formatMoney, todayIsoDate } from "@/lib/crm/money";
import { cityLabel, cityPlaceKey, isOriginHub } from "./city-names";
import { labelIncludesCity, splitPlaceLabel, tripCityPlan } from "./layover";
import { stayDestinationLine } from "./stay-phrase";
import { accueilVipTimelineDays, placeAccueilVipBesideFlights, withLiveAccueilVip } from "./accueil-vip";
import { statedTicketCount } from "./item-match";
import { coversSharedFlight, dedupeSharedTickets } from "./ticket-share";
import { detailAlias } from "./card-fields";

export function detailStr(item: CrmBookingItem, key: string) {
  const value = item.details?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export function detailList(item: CrmBookingItem, key: string): string[] {
  const value = item.details?.[key];
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry).trim()).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split(/[;•\n]/)
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return [];
}

export function hotelRooms(item: CrmBookingItem): {
  room: string;
  guests: string;
  confirmation_ref: string;
  party_keys: string[];
}[] {
  const raw = item.details?.rooms;
  if (Array.isArray(raw) && raw.length) {
    return raw.map((row) => {
      const rec = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      return {
        room: String(rec.room || rec.chambre || rec.room_type || rec.type_chambre || rec.categorie_chambre || rec.type || "").trim(),
        guests: String(rec.guests || "").trim(),
        confirmation_ref: String(rec.confirmation_ref || "").trim(),
        party_keys: Array.isArray(rec.party_keys)
          ? rec.party_keys.map((key) => String(key || "")).filter(Boolean)
          : [],
      };
    });
  }
  const room =
    detailStr(item, "room") ||
    detailStr(item, "chambre") ||
    detailStr(item, "room_type") ||
    detailStr(item, "type_chambre") ||
    detailStr(item, "categorie_chambre");
  if (room) {
    return [
      {
        room,
        guests: detailStr(item, "guests"),
        confirmation_ref: item.confirmation_ref || "",
        party_keys: [],
      },
    ];
  }
  return [];
}

export function nightsBetween(start: string | null, end: string | null) {
  if (!start || !end) return null;
  const a = new Date(`${start.slice(0, 10)}T12:00:00`);
  const b = new Date(`${end.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  const n = Math.round((b.getTime() - a.getTime()) / 86400000);
  return n > 0 ? n : null;
}

export function hotelStayLabel(item: CrmBookingItem) {
  const start = (item.start_at || "").slice(0, 10);
  const end = (item.end_at || "").slice(0, 10);
  const nights = nightsBetween(start, end);
  const range = `${formatDateFr(start)} – ${formatDateFr(end)}`;
  if (nights) {
    return `${nights} nuit${nights > 1 ? "s" : ""} · ${range}`;
  }
  return range;
}

/** Nom d’établissement en premier (details.hotel_name), jamais la ville seule. */
export function hotelDisplayName(item: CrmBookingItem) {
  const name = detailStr(item, "hotel_name");
  const title = (item.title || "").trim();
  const city = detailStr(item, "city");
  if (name) return name;
  if (title && title.toLowerCase() !== city.toLowerCase()) return title;
  return title || city || "Hôtel";
}

/** Ville sous le nom, omise si elle duplique le titre. */
export function hotelCityLine(item: CrmBookingItem) {
  const city = detailStr(item, "city");
  if (!city) return "";
  if (city.toLowerCase() === hotelDisplayName(item).toLowerCase()) return "";
  return city;
}

/** Première nuit ou « nuit N sur N ». L’index suit les nuits affichées, fin exclue. */
export function hotelNightFace(item: DayItem, day: string | null | undefined) {
  const nights = stayNightDates(item.start_at ?? null, item.end_at ?? null);
  const total = nightsBetween(item.start_at ?? null, item.end_at ?? null);
  const index = day ? nights.indexOf(day) : 0;
  const place = index >= 0 ? index : 0;
  return {
    index: place + 1,
    total,
    first: place === 0,
  };
}

export function stayNightDates(start: string | null, end: string | null) {
  const from = (start || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return [] as string[];
  const to = (end || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || to <= from) return [from];
  const dates: string[] = [];
  const cur = new Date(`${from}T12:00:00`);
  const last = new Date(`${to}T12:00:00`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(last.getTime())) return [from];
  while (cur < last) {
    const year = cur.getFullYear();
    const month = String(cur.getMonth() + 1).padStart(2, "0");
    const day = String(cur.getDate()).padStart(2, "0");
    dates.push(`${year}-${month}-${day}`);
    cur.setDate(cur.getDate() + 1);
  }
  return dates.length ? dates : [from];
}

export function itemDayKey(item: Pick<CrmBookingItem, "start_at">) {
  if (!item.start_at) return null;
  return item.start_at.slice(0, 10);
}

type DayItem = Pick<CrmBookingItem, "kind" | "start_at" | "end_at"> & {
  details?: Record<string, unknown> | null;
};

/** Premier jour de l’événement (check-in / départ / prise en charge). */
export function itemFirstDayKey(item: DayItem) {
  if (item.kind === "hotel" || item.kind === "car") {
    return stayNightDates(item.start_at, item.end_at)[0] || itemDayKey(item);
  }
  if (item.kind === "accueil_vip") {
    return accueilVipTimelineDays(item)[0] || itemDayKey(item);
  }
  return itemDayKey(item);
}

/** Jours où la carte apparaît. L’hôtel s’arrête avant le départ. La location ajoute le matin de la restitution. */
export function itemTimelineDays(item: DayItem) {
  if (item.kind === "hotel") {
    const nights = stayNightDates(item.start_at, item.end_at);
    return nights.length ? nights : [itemDayKey(item)];
  }
  if (item.kind === "car") {
    const nights = stayNightDates(item.start_at, item.end_at);
    const days = (nights.length ? nights : [itemDayKey(item)]).filter((key): key is string => Boolean(key));
    const end = (item.end_at || "").slice(0, 10);
    const start = days[0] || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(end) && start && end > start && !days.includes(end)) days.push(end);
    return days.length ? days : [itemDayKey(item)];
  }
  if (item.kind === "accueil_vip") {
    const days = accueilVipTimelineDays(item);
    return days.length ? days : [itemDayKey(item)];
  }
  return [itemDayKey(item)];
}

export function isTimelineKind(kind: string) {
  return (
    kind === "flight" ||
    kind === "hotel" ||
    kind === "transfer" ||
    kind === "activity" ||
    kind === "rail" ||
    kind === "car" ||
    kind === "cruise" ||
    kind === "accueil_vip"
  );
}

export function compareItemsByOrder<T extends { start_at?: string | null; sort_order?: number | null }>(
  a: T,
  b: T
) {
  const orderA = a.sort_order;
  const orderB = b.sort_order;
  if (orderA != null && orderB != null && orderA !== orderB) return orderA - orderB;
  return (a.start_at || "9999-99-99").localeCompare(b.start_at || "9999-99-99");
}

export function sortItemsByOrder<T extends { start_at?: string | null; sort_order?: number | null }>(
  items: T[]
) {
  return [...items].sort(compareItemsByOrder);
}

export function timelineItems(items: CrmBookingItem[]) {
  return items.filter((item) => isTimelineKind(item.kind));
}

/** Prise, jours du milieu, ou restitution. Une location d’une journée reste « same ». */
export function carDayRole(item: DayItem, day: string | null | undefined): "same" | "pickup" | "during" | "return" {
  if (item.kind !== "car") return "same";
  const start = (item.start_at || "").slice(0, 10);
  const end = (item.end_at || "").slice(0, 10);
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end <= start) return "same";
  if (day === start) return "pickup";
  if (day === end) return "return";
  return "during";
}

/** Heure de l’étape ce jour-là. Une nuit d’hôtel déjà commencée n’en a pas. */
function clockOnDay(item: CrmBookingItem, day: string) {
  const role = carDayRole(item, day);
  if (role === "return") return itemClock(item.end_at) ? item.end_at || "" : "";
  if (role === "during") return "";
  const startDay = (item.start_at || "").slice(0, 10);
  if (startDay !== day) return "";
  return itemClock(item.start_at) ? item.start_at || "" : "";
}

/** Le matin de la restitution, l’heure gagne : la voiture avant un vol plus tardif. */
function compareReturnMorning(day: string, a: CrmBookingItem, b: CrmBookingItem) {
  const aClock = clockOnDay(a, day);
  const bClock = clockOnDay(b, day);
  if (aClock && bClock && aClock !== bClock) return aClock.localeCompare(bClock);
  if (aClock && !bClock) return 1;
  if (!aClock && bClock) return -1;
  return compareItemsByOrder(a, b);
}

export function groupByDay(items: CrmBookingItem[]) {
  const live = withLiveAccueilVip(items);
  const map = new Map<string, CrmBookingItem[]>();
  for (const item of live) {
    if (item.kind === "insurance" || item.kind === "fee" || isLedgerExpenseKind(item.kind)) continue;
    for (const key of itemTimelineDays(item)) {
      if (!key) continue;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
  }
  for (const [day, list] of map) {
    const restitution = list.some((item) => carDayRole(item, day) === "return");
    list.sort((a, b) => (restitution ? compareReturnMorning(day, a, b) : compareItemsByOrder(a, b)));
    map.set(day, placeAccueilVipBesideFlights(list, day));
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function undatedTimeline(items: CrmBookingItem[]) {
  const live = withLiveAccueilVip(items);
  return sortItemsByOrder(
    timelineItems(live).filter((item) => itemTimelineDays(item).every((key) => !key))
  );
}

export function itemClock(iso: string | null | undefined) {
  if (!iso || iso.length <= 10) return "";
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return "";
  if (match[1] === "00" && match[2] === "00") return "";
  return `${match[1]}h${match[2]}`;
}

/** AUTOMATICO, AUTOMATIC : français à l’affichage. Les mots en capitales redeviennent un nom. */
export function frenchVehicleName(value: string) {
  const swapped = value
    .replace(/\bautom[aá]tico\b/gi, "automatique")
    .replace(/\bautomatic\b/gi, "automatique");
  return swapped
    .replace(/\p{Lu}{4,}/gu, (word) => word.charAt(0) + word.slice(1).toLowerCase())
    .replace(/\bautomatique\b/gi, "automatique");
}

export function vehicleDisplayName(item: Pick<CrmBookingItem, "title" | "details">) {
  const raw = detailStr(item as CrmBookingItem, "vehicle") || (item.title || "").trim() || "Voiture";
  return frenchVehicleName(raw);
}

/** « Palma de Majorque (PMI) » devient « Aéroport de Palma (PMI) ». Un lieu déjà nommé reste. */
export function airportPlaceLabel(place: string) {
  const trimmed = place.trim();
  if (!trimmed) return "";
  if (/a[eé]roport|airport/i.test(trimmed)) return trimmed;
  const iata = trimmed.match(/\(([A-Z]{3})\)/);
  if (!iata) return trimmed;
  const city = trimmed.replace(/\s*\([A-Z]{3}\)\s*/g, " ").replace(/\s+/g, " ").trim();
  const name = city.split(/\s+de\s+/i)[0] || city;
  return name ? `Aéroport de ${name} (${iata[1]})` : trimmed;
}

function dayMonthFr(iso: string) {
  const date = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
}

export function carDetailPlace(item: Pick<CrmBookingItem, "details">) {
  const pickup = detailAlias(item.details, ["pickup", "prise_en_charge", "lieu_prise", "lieu_prise_en_charge"]);
  const dropoff = detailAlias(item.details, ["dropoff", "restitution", "lieu_restitution", "lieu_retour"]);
  if (pickup && dropoff && foldPlace(pickup) === foldPlace(dropoff)) return pickup;
  return [pickup, dropoff].filter(Boolean).join(" → ");
}

export type CarClosedFace = {
  role: "same" | "pickup" | "during" | "return";
  kicker: string;
  title: string;
  subtitle: string;
  quiet: boolean;
};

/** Ligne fermée de la location. Le grossiste et la référence n’y sont pas. */
export function carClosedFace(item: CrmBookingItem, day: string | null | undefined): CarClosedFace {
  const role = carDayRole(item, day);
  const vehicle = vehicleDisplayName(item);
  const label = visibleServiceCopy(BOOKING_ITEM_LABELS.car);
  const startClock = itemClock(item.start_at);
  const endClock = itemClock(item.end_at);
  const pickup = detailAlias(item.details, ["pickup", "prise_en_charge", "lieu_prise", "lieu_prise_en_charge"]);
  const dropoff = detailAlias(item.details, ["dropoff", "restitution", "lieu_restitution", "lieu_retour"]);
  const samePlace = Boolean(pickup && dropoff && foldPlace(pickup) === foldPlace(dropoff));
  const subtitle =
    role === "during"
      ? ""
      : role === "return"
        ? airportPlaceLabel(dropoff || pickup)
        : role === "same" && pickup && dropoff && !samePlace
          ? `${airportPlaceLabel(pickup)} → ${airportPlaceLabel(dropoff)}`
          : airportPlaceLabel(pickup || dropoff);
  if (role === "during") {
    const until = dayMonthFr(item.end_at || "");
    return {
      role,
      kicker: label,
      title: until ? `${vehicle} · avec vous jusqu’au ${until}` : vehicle,
      subtitle,
      quiet: true,
    };
  }
  if (role === "pickup") {
    return {
      role,
      kicker: startClock ? `${label} · prise en charge ${startClock}` : `${label} · prise en charge`,
      title: vehicle,
      subtitle,
      quiet: false,
    };
  }
  if (role === "return") {
    return {
      role,
      kicker: endClock ? `${label} · restitution ${endClock}` : `${label} · restitution`,
      title: vehicle,
      subtitle,
      quiet: false,
    };
  }
  const range =
    startClock && endClock && startClock !== endClock ? `${startClock} → ${endClock}` : startClock || endClock;
  return {
    role,
    kicker: range ? `${label} · ${range}` : label,
    title: vehicle,
    subtitle,
    quiet: false,
  };
}

export function dayHeading(isoDate: string) {
  const date = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function documentLabel(doc: CrmBookingDocument, items: CrmBookingItem[]) {
  if (doc.kind === "carte d'embarquement" || doc.kind === "carte d’embarquement") {
    const name = doc.file_name || "";
    return visibleServiceCopy(name ? `Carte d’embarquement · ${name}` : "Carte d’embarquement");
  }
  const related = items.find((item) => item.source_document_id === doc.id);
  if (!related && doc.kind === "invoice") return visibleServiceCopy(doc.file_name || "Facture");
  const metier = related ? BOOKING_ITEM_LABELS[related.kind] : bookingDocumentKindLabel(doc.kind);
  const name = doc.file_name || "";
  return visibleServiceCopy(name ? `${metier} · ${name}` : metier);
}

/** Pièces publiées qui ne sont rattachées à aucune carte : à lister à part dans le carnet client. */
/**
 * Pièces à lister en bas de la réservation : celles qu’aucune des cartes passées (les cartes
 * visibles) ne montre déjà. Une pièce rattachée à une carte cachée au client reste listée ici.
 */
export function unlinkedDocuments(docs: CrmBookingDocument[], items: CrmBookingItem[]) {
  const shown = new Set(documentsForItems(items, docs, items).map((doc) => doc.id));
  return docs.filter((doc) => !shown.has(doc.id));
}

export function documentsForItem(item: CrmBookingItem, docs: CrmBookingDocument[], dossier?: CrmBookingItem[]) {
  return documentsForItems([item], docs, dossier);
}

/**
 * Pièces de ces cartes. Un e-ticket du même PNR, du même n° de billet ou des segments
 * lus s’affiche sur chaque vol qu’il couvre. Le fichier reste unique.
 * `dossier` est l’ensemble des cartes : sans lui, seules les cartes demandées comptent.
 */
export function documentsForItems(
  items: CrmBookingItem[],
  docs: CrmBookingDocument[],
  dossier?: CrmBookingItem[]
) {
  const universe = dossier?.length ? dossier : items;
  const seen = new Set<string>();
  const list: CrmBookingDocument[] = [];
  for (const item of items) {
    for (const doc of docs) {
      if (!doc.id || seen.has(doc.id)) continue;
      const direct = doc.booking_item_id === item.id || doc.id === item.source_document_id;
      const shared = !direct && coversSharedFlight(doc, item, universe);
      if (!direct && !shared) continue;
      seen.add(doc.id);
      list.push(doc);
    }
  }
  return dedupeSharedTickets(list, items.map((item) => item.id)).filter((doc): doc is CrmBookingDocument => Boolean(doc));
}

export function kindIcon(kind: string) {
  switch (kind) {
    case "flight":
      return "flight";
    case "hotel":
      return "hotel";
    case "transfer":
      return "airport_shuttle";
    case "rail":
      return "train";
    case "car":
      return "directions_car";
    case "cruise":
      return "directions_boat";
    case "accueil_vip":
      return "user_star";
    case "activity":
      return "local_activity";
    case "insurance":
      return "health_and_safety";
    case "chauffeur":
      return "airport_shuttle";
    case "greeter":
      return "verified_user";
    case "expense":
      return "receipt_long";
    case "checkin":
      return "airplane_ticket";
    case "visa":
      return "description";
    case "other":
      return "event";
    default:
      return "event";
  }
}

export function flightIata(item: CrmBookingItem) {
  const from = detailStr(item, "from");
  const to = detailStr(item, "to");
  return from && to ? `${from} → ${to}` : "";
}

export function flightCities(item: CrmBookingItem) {
  const cityFrom = detailStr(item, "city_from");
  const cityTo = detailStr(item, "city_to");
  if (cityFrom && cityTo) return `${cityFrom} → ${cityTo}`;
  return cityFrom || cityTo || "";
}

/** Titre de carte : les villes. Le code aéroport va en dessous, ou en titre si une seule ville est lue. */
export function flightCardTitle(item: CrmBookingItem) {
  const cities = flightCities(item);
  if (cities.includes("→")) return cities;
  return flightIata(item) || cities || item.title;
}

export function flightCardSubtitle(item: CrmBookingItem) {
  const iata = flightIata(item);
  const cities = flightCities(item);
  if (cities && iata) return iata;
  return "";
}

export function carnetVisible(
  booking: Pick<CrmBooking, "visible_to_client"> & { archived_at?: string | null },
  items: CrmBookingItem[]
) {
  if (booking.archived_at) return false;
  if (!booking.visible_to_client) return false;
  return items.some(
    (item) =>
      item.visible_to_client !== false &&
      isActiveItem(item) &&
      item.kind !== "fee" &&
      !isLedgerExpenseKind(item.kind)
  );
}

/** Une seule phrase partout où un prix est masqué au client. */
export const HIDDEN_PRICE_LABEL = "Prix à la publication";

/** Ligne d’assurance du bloc Montant : « Assurance {titre} », sauf si le titre le dit déjà. */
export function insuranceLineLabel(title: string | null | undefined) {
  const text = (title || "").trim();
  if (!text) return "Assurance";
  if (/assurance/i.test(text)) return text;
  return `Assurance ${text}`;
}

export function itemPriceLabel(
  item: Pick<CrmBookingItem, "kind" | "start_at" | "end_at" | "amount"> & {
    details?: Record<string, unknown> | null;
    price_mode?: string | null;
  },
  currency: string,
  onDay?: string | null,
  pricesVisible = true,
  stayMode: "cartes" | "forfait" = "cartes"
) {
  if (!clientSeesCardPrice(item, stayMode)) return null;
  if (item.amount == null || Number.isNaN(Number(item.amount)) || Number(item.amount) === 0) return null;
  if (onDay) {
    const first = itemFirstDayKey(item);
    if (first && onDay !== first) return null;
  }
  if (!pricesVisible) return HIDDEN_PRICE_LABEL;
  const money = formatMoney(Number(item.amount), currency);
  const count = statedTicketCount(item);
  if (count != null && count > 1 && !flightAmountIsGroupTotal(item.details)) return `${count} × ${money}`;
  return money;
}

/** Le montant stocké est le total du groupe, au centime. Le nombre de billets ne le divise pas. */
export function flightAmountIsGroupTotal(details: object | null | undefined) {
  if (!details || !("amount_is_total" in details)) return false;
  return (details as { amount_is_total?: unknown }).amount_is_total === true;
}

export function clientVisibleItems<T extends { visible_to_client?: boolean | null }>(items: T[]) {
  return items.filter((item) => item.visible_to_client !== false);
}

export function keptHiddenFromClient(details: Record<string, unknown> | null | undefined) {
  return details?.client_hidden === true;
}

export type ClientHiddenCard = {
  id?: string;
  kind: string;
  lifecycle?: string | null;
  visible_to_client?: boolean | null;
  details?: Record<string, unknown> | null;
};

/**
 * Carte que le client ne voit pas, à repérer dans la fiche agence.
 * Cacher (`client_hidden`) reste marqué même si le séjour est encore Non visible.
 * Sinon, une carte `visible_to_client` faux ne compte que quand le séjour est déjà montré :
 * Montrer au client la révèle, et le compteur disparaît.
 */
export function cardHiddenFromClient(item: ClientHiddenCard, stayVisible: boolean) {
  if (!isActiveItem(item) || !countsAsCarnetCard(item.kind)) return false;
  if (keptHiddenFromClient(item.details)) return true;
  return stayVisible && item.visible_to_client === false;
}

export function hiddenClientCards<T extends ClientHiddenCard>(items: T[], stayVisible: boolean) {
  return items.filter((item) => cardHiddenFromClient(item, stayVisible));
}

/** Null quand il n’y a rien à signaler : le compteur disparaît. */
export function hiddenCardsLabel(count: number) {
  if (count <= 0) return null;
  return count === 1 ? "1 carte cachée" : `${count} cartes cachées`;
}

/**
 * Montrer retire le masquage. Un enregistrement avec `visible_to_client` faux
 * ne cache pas la carte : ce drapeau n’existe que si l’agence a choisi Cacher.
 */
export function detailsForCardVisibility(
  details: Record<string, unknown> | null | undefined,
  visible: boolean
) {
  const next = { ...(details || {}) };
  if (visible) delete next.client_hidden;
  return next;
}

/**
 * Geste Cacher / Montrer d’une carte.
 * Cacher pose `client_hidden` et `visible_to_client` faux. Montrer retire le masquage.
 * Un enregistrement seul ne cache pas : le drapeau n’existe que par ce geste.
 */
export function cardVisibilityUpdate(
  item: { lifecycle?: string | null; details?: Record<string, unknown> | null },
  visible: boolean
): { error: string } | { visible_to_client: boolean; details: Record<string, unknown> } {
  if (visible && !isActiveItem(item)) {
    return { error: "Cette carte est archivée. Elle ne revient pas dans le carnet." };
  }
  const details = visible
    ? detailsForCardVisibility(item.details, true)
    : { ...(item.details || {}), client_hidden: true };
  return { visible_to_client: visible, details };
}

/** Cartes du séjour encore à montrer. Une dépense n’est pas une carte du carnet. */
export function pendingPublishCards<
  T extends {
    kind: string;
    visible_to_client?: boolean | null;
    details?: Record<string, unknown> | null;
    lifecycle?: string | null;
  },
>(items: T[]) {
  return items.filter(
    (item) =>
      isActiveItem(item) &&
      item.visible_to_client === false &&
      !keptHiddenFromClient(item.details) &&
      countsAsCarnetCard(item.kind)
  );
}

/**
 * Confirmer la publication : au moins une carte, ou un document sur un séjour déjà ouvert.
 * Un fichier seul ne publie pas un carnet encore masqué.
 */
export function canConfirmCarnetPublish(input: {
  stayVisible: boolean;
  revealCards: number;
  revealDocs: number;
}) {
  if (input.revealCards > 0) return true;
  return input.stayVisible && input.revealDocs > 0;
}

/** Pourquoi Confirmer reste éteint. Null quand le geste est possible. */
export function publishConfirmHold(input: {
  stayVisible: boolean;
  revealCards: number;
  revealDocs: number;
  hiddenLabels: string[];
}) {
  if (canConfirmCarnetPublish(input)) return null;
  const hidden = input.hiddenLabels.filter(Boolean);
  if (hidden.length === 1) {
    return `${hidden[0]} est cachée. Un fichier seul n’ouvre pas le séjour.`;
  }
  if (hidden.length > 1) {
    return `${hidden.join(" · ")} sont cachées. Un fichier seul n’ouvre pas le séjour.`;
  }
  return "Aucune étape à montrer. Un fichier seul n’ouvre pas le séjour.";
}

export type RevealRow = {
  id: string;
  kind: string;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
  visible_to_client?: boolean | null;
};

/**
 * Ids passés visibles. Les dépenses restent au grand livre.
 * Sans option, `client_hidden` reste masqué (formalité, publier le carnet).
 * `includeKeptHidden` : le bouton « Montrer au client ». Le drapeau sert à la fois
 * à l’import jamais montré et au bouton Cacher. Le modèle ne les sépare pas :
 * les deux deviennent visibles. Annulée et remplacée restent hors carnet.
 */
export function publishRevealIds(rows: RevealRow[], options?: { includeKeptHidden?: boolean }) {
  const includeKeptHidden = options?.includeKeptHidden === true;
  return rows
    .filter(
      (row) =>
        isActiveItem(row) &&
        !isLedgerExpenseKind(row.kind) &&
        (includeKeptHidden || !keptHiddenFromClient(row.details))
    )
    .map((row) => row.id);
}

/**
 * Cartes listées dans la confirmation de « Montrer au client ».
 * Séjour encore caché : toutes celles que le client verra.
 * Séjour déjà montré : seulement celles qui vont apparaître.
 */
export function clientShowList<T extends RevealRow>(rows: T[], stayVisible: boolean) {
  const ids = new Set(publishRevealIds(rows, { includeKeptHidden: true }));
  return rows.filter((row) => ids.has(row.id) && (!stayVisible || row.visible_to_client !== true));
}

export type RevealDoc = {
  id: string;
  booking_item_id?: string | null;
  visible_to_client?: boolean | null;
};

/**
 * Pièces listées dans la confirmation de « Montrer au client ».
 * Séjour déjà montré : seulement celles encore masquées, rattachées au dossier
 * ou à une carte que le client verra (`includeKeptHidden`).
 */
export function clientShowDocs<T extends RevealDoc>(
  documents: T[],
  items: RevealRow[],
  stayVisible: boolean
) {
  const revealIds = new Set(publishRevealIds(items, { includeKeptHidden: true }));
  return documents.filter((doc) => {
    if (stayVisible && doc.visible_to_client) return false;
    if (!doc.booking_item_id) return true;
    return revealIds.has(doc.booking_item_id);
  });
}

/** Phrase de confirmation. Vide s’il n’y a aucune carte nouvelle. */
export function showClientCardCountCopy(count: number) {
  if (count < 1) return "";
  if (count === 1) return "1 carte va devenir visible.";
  return `${count} cartes vont devenir visibles.`;
}

export function flightAirline(item: Pick<CrmBookingItem, "supplier" | "details">) {
  const named = detailStr(item as CrmBookingItem, "airline");
  return named || (item.supplier || "").trim();
}

export function flightNumber(item: CrmBookingItem) {
  return detailStr(item, "flight_number");
}

export type FlightPass = {
  itemId: string;
  airline: string;
  number: string;
  time: string | null;
  /** Nom ou code déjà sur la carte. Jamais un libellé déduit d’un code. */
  airports: string | null;
};

function airportEnd(name: string, code: string) {
  if (name && code) return `${name} ${code}`;
  return name || code || "";
}

/** Aéroports tels qu’ils sont stockés : ville et/ou code, sans recherche externe. */
export function storedAirports(item: CrmBookingItem): string | null {
  const line = [
    airportEnd(detailStr(item, "city_from"), detailStr(item, "from")),
    airportEnd(detailStr(item, "city_to"), detailStr(item, "to")),
  ]
    .filter(Boolean)
    .join(" → ");
  return line || null;
}

export function flightPass(item: CrmBookingItem): FlightPass | null {
  if (item.kind !== "flight" || item.visible_to_client === false) return null;
  const airline = flightAirline(item);
  const number = flightNumber(item);
  if (!airline && !number) return null;
  return {
    itemId: item.id,
    airline,
    number,
    time: itemClock(item.start_at) || null,
    airports: storedAirports(item),
  };
}

function datedVisible(items: CrmBookingItem[], today: string) {
  return items
    .filter(
      (item) =>
        item.visible_to_client !== false &&
        item.kind !== "fee" &&
        !isLedgerExpenseKind(item.kind)
    )
    .map((item) => ({ item, day: (item.start_at || "").slice(0, 10) }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.day) && row.day >= today)
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) || (a.item.sort_order || 0) - (b.item.sort_order || 0)
    );
}

/** Prochain vol du séjour, horaire seulement s’il est déjà sur la carte. */
export function nextFlightPass(items: CrmBookingItem[], today = todayIsoDate()): FlightPass | null {
  const flight = datedVisible(items, today).find((row) => row.item.kind === "flight");
  return flight ? flightPass(flight.item) : null;
}

/** Accueil : la carte d’embarquement seulement si la prochaine étape est un vol. */
export function nextTimelineFlight(items: CrmBookingItem[], today = todayIsoDate()): FlightPass | null {
  const next = datedVisible(items, today)[0];
  if (!next || next.item.kind !== "flight") return null;
  return flightPass(next.item);
}

export { isOriginHub };

function coverTokens(value: string) {
  return value
    .split(/\s*(?:·|\||\/|→|->|—|–| - )\s*/)
    .map((part) => part.split(",")[0]?.trim())
    .filter((part): part is string => Boolean(part));
}

function firstArrival(tokens: string[]) {
  return tokens.find((token) => !isOriginHub(token)) || "";
}

/** Nom du séjour tel que saisi par l’agence. La destination ne le remplace pas. */
export function tripHeadline(
  title: string | null | undefined,
  destination: string | null | undefined,
  fallback = "Séjour"
) {
  return (title || "").trim() || (destination || "").trim() || fallback;
}

function titleCityParts(value: string) {
  return value
    .split(/\s*(?:·|\||\/|→|->|—|–| - )\s*/)
    .map((part) => part.split(",")[0]?.trim() || "")
    .filter(Boolean);
}

/** Lieu sous le titre, omis s’il répète le nom du séjour ou s’il n’en est qu’une partie. */
export function tripPlaceLine(title: string | null | undefined, destination: string | null | undefined) {
  const name = (title || "").trim();
  const place = (destination || "").trim();
  if (!name || !place || foldPlace(name) === foldPlace(place)) return null;
  const named = new Set(titleCityParts(name).map((part) => cityPlaceKey(part)).filter(Boolean));
  const parts = titleCityParts(place);
  if (parts.length && parts.every((part) => named.has(cityPlaceKey(part)))) return null;
  return place;
}

/** Villes où l’on dort, dans l’ordre des hôtels, sans répétition. */
export function staySleepCities(items: Array<{ kind?: string | null; details?: Record<string, unknown> | null }>) {
  const found: string[] = [];
  for (const item of items) {
    if (item.kind !== "hotel") continue;
    const city = detailStr(item as CrmBookingItem, "city");
    if (!city) continue;
    const key = cityPlaceKey(city);
    if (!key || found.some((row) => cityPlaceKey(row) === key)) continue;
    found.push(cityLabel(city) || city);
  }
  return found;
}

/** Sous le titre choisi : la ville de l’hôtel si le titre ne la dit pas. Pas la ville de départ, pas le premier segment d’un titre. */
export function stayHeroPlace(
  title: string | null | undefined,
  destination: string | null | undefined,
  items: Array<{
    kind?: string | null;
    title?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    sort_order?: number | null;
    lifecycle?: string | null;
    details?: Record<string, unknown> | null;
  }> | null = null
) {
  const named = new Set(titleCityParts(title || "").map((part) => cityPlaceKey(part)).filter(Boolean));
  const rows = items || [];
  const sleep = staySleepCities(rows).filter((city) => !named.has(cityPlaceKey(city)));
  if (sleep.length) return sleep.join(" · ");
  if (!(title || "").trim()) return null;
  if (rows.length) {
    const plan = tripCityPlan(rows);
    const stayKeys = new Set(plan.destinations.map((city) => cityPlaceKey(city)).filter(Boolean));
    const blocked = new Set([...plan.origins, ...plan.layovers].map((city) => cityPlaceKey(city)).filter(Boolean));
    const parts = titleCityParts(destination || "").filter((part) => {
      const key = cityPlaceKey(part);
      return Boolean(key && stayKeys.has(key) && !blocked.has(key) && !named.has(key));
    });
    return parts.length ? parts.join(" · ") : null;
  }
  const place = tripPlaceLine(title, destination);
  if (!place) return null;
  const titleParts = titleCityParts(title || "");
  const placeParts = titleCityParts(place);
  const first = titleParts[0] || "";
  if (titleParts.length > 1 && placeParts.length === 1 && first && cityPlaceKey(placeParts[0]) === cityPlaceKey(first)) {
    return null;
  }
  return place;
}

function pushArrival(found: string[], value: string) {
  const label = cityLabel(value);
  const key = cityPlaceKey(label);
  if (!label || !key || isOriginHub(label)) return;
  if (found.some((item) => cityPlaceKey(item) === key)) return;
  found.push(label);
}

function foldPlace(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’.]/g, " ")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Villes d’arrivée du séjour, hubs de départ et escales pures exclus. Les hôtels priment sur les vols. */
export function stayArrivalPlaces(
  destination: string | null | undefined,
  title: string | null | undefined,
  items?: Array<{
    kind?: string | null;
    title?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    sort_order?: number | null;
    details?: Record<string, unknown> | null;
    lifecycle?: string | null;
  }>
) {
  if (items?.length) {
    const found = tripCityPlan(items).destinations;
    if (found.length) return found;
  }
  const found: string[] = [];
  for (const token of [...coverTokens(destination || ""), ...coverTokens(title || "")]) {
    pushArrival(found, token);
  }
  return found;
}

function titleTracksCities(named: string, cities: string[], extra: string[] = []) {
  const keys = new Set([...cities, ...extra].map((city) => cityPlaceKey(city)).filter(Boolean));
  if (!keys.size) return false;
  const parts = titleCityParts(named);
  if (!parts.length) return false;
  return parts.every((part) => keys.has(cityPlaceKey(part)));
}

/** Au moins une ville du titre est une ville où l’on séjourne, pas seulement un départ ou un domicile. */
function titleCitesStay(named: string, cities: string[]) {
  const keys = new Set(cities.map((city) => cityPlaceKey(city)).filter(Boolean));
  if (!keys.size) return false;
  return titleCityParts(named).some((part) => keys.has(cityPlaceKey(part)));
}

/**
 * Le titre suit les villes où l’on séjourne.
 * Un nom choisi (« 40 ans ») reste. Une liste de villes s’allonge.
 * Le domicile et les escales, passés à part, sortent de la liste : un titre
 * recalculé ne remet pas Paris devant Tel Aviv.
 * Un seul lieu qui ne nomme pas les villes de séjour reste tel quel, même
 * s’il est une ville du trajet ou du domicile. Une liste multi-villes qui
 * cite déjà le séjour est recalculée. Un titre vide garde les villes lues.
 */
export function stayHeadline(
  title: string | null | undefined,
  destination: string | null | undefined,
  places: string[] | null | undefined,
  fallback = "Séjour",
  layovers?: string[] | null
) {
  const listed = (places || []).map((place) => place.trim()).filter(Boolean);
  const stops = (layovers || []).map((place) => place.trim()).filter(Boolean);
  const stopKeys = new Set(stops.map((place) => cityPlaceKey(place)).filter(Boolean));
  const stayed = listed.filter((place) => !stopKeys.has(cityPlaceKey(place)));
  const cities = stayed.length ? stayed : listed;
  const stored = (title || "").trim();
  const dest = (destination || "").trim();
  if (!stored) return cities.join(" · ") || dest || fallback;
  const named = stored;
  const multi = titleCityParts(named).length >= 2;
  const tracks = titleTracksCities(named, cities, stops);
  const echoesDestination = Boolean(dest && foldPlace(named) === foldPlace(dest));
  const citesStay = titleCitesStay(named, cities);
  if (citesStay && cities.length >= 2 && (tracks || echoesDestination)) return cities.join(" · ");
  if (multi && citesStay && stops.length && tracks && cities.length) return cities.join(" · ");
  return named || fallback;
}

function stayExtras(
  stayed: string[],
  route?: string[] | null,
  layovers?: string[] | null,
  homeCity?: string | null
) {
  const keys = new Set(stayed.map((place) => cityPlaceKey(place)));
  const extra = [...(layovers || [])];
  for (const city of route || []) {
    if (!keys.has(cityPlaceKey(city))) extra.push(city);
  }
  const home = (homeCity || "").trim();
  if (home && !keys.has(cityPlaceKey(home))) extra.push(home);
  return extra;
}

/** Titre de liste : les villes où l’on séjourne. Le trajet sert à reconnaître l’ancienne liste. */
export function listStayTitle(
  title: string | null | undefined,
  destination: string | null | undefined,
  arrival?: string[] | null,
  route?: string[] | null,
  layovers?: string[] | null,
  fallback = "Séjour",
  homeCity?: string | null
) {
  const stayed = (arrival || []).map((place) => place.trim()).filter(Boolean);
  if (!stayed.length) {
    const routeCities = (route || []).map((place) => place.trim()).filter(Boolean);
    const rest = routeCities.filter((city) => !isOriginHub(city));
    const places = rest.length ? rest : routeCities;
    return stayHeadline(title, destination, places, fallback, stayExtras(places, routeCities, layovers, homeCity));
  }
  return stayHeadline(title, destination, stayed, fallback, stayExtras(stayed, route, layovers, homeCity));
}

/** Destination affichée : une liste de villes perd le domicile et les escales. Un nom choisi reste. */
export function listStayDestination(
  destination: string | null | undefined,
  arrival?: string[] | null,
  route?: string[] | null,
  layovers?: string[] | null,
  homeCity?: string | null
) {
  const current = (destination || "").trim();
  const stayed = (arrival || []).map((place) => place.trim()).filter(Boolean);
  if (!current || !stayed.length) return current;
  const extra = stayExtras(stayed, route, layovers, homeCity);
  if (!extra.some((city) => labelIncludesCity(current, city))) return current;
  const known = new Set([...stayed, ...extra].map((city) => cityPlaceKey(city)).filter(Boolean));
  const parts = splitPlaceLabel(current);
  if (!parts.length || !parts.every((part) => known.has(cityPlaceKey(part)))) return current;
  return stayed.join(" · ");
}

/**
 * Nom saisi dans l’en-tête. La valeur affichée est le brouillon :
 * elle ne revient pas au titre stocké quand on la raccourcit.
 * Enregistrer s’allume dès que le texte diffère du nom déjà montré.
 */
export function stayNameField(shown: string, draft: string) {
  return { value: draft, dirty: draft !== shown };
}

/** Ville d’arrivée pour la photo : on ignore Paris / CDG / ORY s’il y a une autre ville. */
export function coverQuery(destination: string | null, title: string | null) {
  const destTokens = coverTokens(destination || "");
  const fromDest = firstArrival(destTokens) || destTokens[0] || "";
  if (fromDest) return fromDest;
  const titleTokens = coverTokens(title || "");
  return firstArrival(titleTokens) || titleTokens[0] || "voyage";
}

export function whatsappModifyHref(
  phone: string,
  reference: string,
  destination: string | null,
  context?: {
    title?: string | null;
    homeCity?: string | null;
    items?: Parameters<typeof stayDestinationLine>[0]["items"];
  }
) {
  const dest =
    stayDestinationLine({
      destination,
      title: context?.title,
      homeCity: context?.homeCity,
      items: context?.items,
    }) || "";
  const text = dest
    ? `Bonjour, je voudrais modifier ${reference} — ${dest}.`
    : `Bonjour, je voudrais modifier ${reference}.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

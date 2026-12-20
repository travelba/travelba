import { timezoneForIata } from "./airport-time";

/** Grossistes et plateformes B2B : jamais sur une carte vue par le client. */
const B2B_SUPPLIER =
  /\b(little\s*emperors|rate\s*hawk|ratehawk|expedia(?:\s*taap)?|\btaap\b|hotelbeds|webbeds|dotw|travelgate|restel)\b/i;

const INTERNAL_NOTE =
  /\b(interne|commission|marge|prix de vente|pli?ant|tarif direct|document_amount|net fournisseur)\b/i;

type Details = Record<string, unknown> | null | undefined;

function text(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Première valeur texte parmi des clés FR et EN. Rien n’est inventé. */
export function detailAlias(details: Details, keys: string[]) {
  if (!details) return "";
  for (const key of keys) {
    const value = text(details[key]);
    if (value) return value;
  }
  return "";
}

export function isB2bSupplier(value: string | null | undefined) {
  return B2B_SUPPLIER.test(String(value || ""));
}

/** Nom montrable au client. Un grossiste disparaît. */
export function clientSafeSupplier(value: string | null | undefined) {
  const name = text(value);
  if (!name || isB2bSupplier(name)) return "";
  return name;
}

export function looksLikePersonName(value: string) {
  const raw = text(value);
  if (!raw || raw.length < 3) return false;
  if (/\d/.test(raw)) return false;
  if (/\b(adulte|adultes|enfant|enfants|bébé|bebe|chambre|guest|occupan)/i.test(raw)) return false;
  return /[A-Za-zÀ-ÿ]/.test(raw);
}

function roomRecords(details: Details) {
  const raw = details?.rooms;
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
}

/** Titulaire imprimé. Absent = vide. */
export function hotelHolderName(item: {
  details?: Details;
  confirmation_ref?: string | null;
}) {
  const details = item.details || {};
  const named = detailAlias(details, [
    "guest_name",
    "holder_name",
    "lead_guest",
    "nom_reservation",
    "titulaire",
    "reservation_name",
  ]);
  if (named && looksLikePersonName(named)) return named;
  for (const room of roomRecords(details)) {
    const guest = text(room.guest_name) || text(room.guests);
    if (guest && looksLikePersonName(guest.split(",")[0] || guest)) {
      return guest;
    }
  }
  const guests = text(details.guests);
  if (guests && looksLikePersonName(guests.split(",")[0] || guests)) return guests;
  return "";
}

function leLikeRef(value: string) {
  return /SH\d/i.test(value) || /little\s*emperors/i.test(value);
}

/** Confirmation hôtel, sans inventer. Une réf. grossiste cède la place à la confirmation hôtel. */
export function hotelConfirmationRef(item: {
  confirmation_ref?: string | null;
  details?: Details;
}) {
  const details = item.details || {};
  const roomRefs = roomRecords(details)
    .map((room) => text(room.confirmation_ref) || text(room.hotel_confirmation))
    .filter(Boolean);
  const hotelOnly = detailAlias(details, ["hotel_confirmation", "confirmation_hotel", "numero_confirmation"]);
  const joined = [item.confirmation_ref || "", hotelOnly, ...roomRefs, text(details.pnr)]
    .flatMap((value) => value.split(/[;/,]/))
    .map((part) => part.trim())
    .filter(Boolean);
  const unique = [...new Set(joined)];
  const hotelRefs = unique.filter((ref) => !leLikeRef(ref));
  if (hotelRefs.length) return hotelRefs.join(" · ");
  return unique[0] || "";
}

export function hotelReservationLine(item: {
  confirmation_ref?: string | null;
  details?: Details;
}) {
  const holder = hotelHolderName(item);
  const ref = hotelConfirmationRef(item);
  if (holder && ref) return `Réservation au nom de ${holder} · Réf. ${ref}`;
  if (holder) return `Réservation au nom de ${holder}`;
  if (ref) return `Réf. ${ref}`;
  return "";
}

export function mapsSearchHref(place: string) {
  const query = text(place);
  if (!query) return "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function hotelAddress(item: { details?: Details }) {
  return detailAlias(item.details, ["address", "adresse"]);
}

export function clientSafeNote(value: string) {
  const note = text(value);
  if (!note || INTERNAL_NOTE.test(note)) return "";
  return note;
}

export type CarClientFacts = {
  vehicle: string;
  pickup: string;
  dropoff: string;
  pickupNote: string;
  dropoffNote: string;
  driver: string;
  renter: string;
  notes: string;
  confirmation: string;
};

export function carClientFacts(item: {
  supplier?: string | null;
  confirmation_ref?: string | null;
  details?: Details;
}): CarClientFacts {
  const details = item.details || {};
  return {
    vehicle: detailAlias(details, ["vehicle", "vehicule", "voiture"]),
    pickup: detailAlias(details, ["pickup", "prise_en_charge", "lieu_prise", "lieu_prise_en_charge"]),
    dropoff: detailAlias(details, ["dropoff", "restitution", "lieu_restitution", "lieu_retour"]),
    pickupNote: clientSafeNote(detailAlias(details, ["pickup_note", "consigne_retrait", "consigne"])),
    dropoffNote: clientSafeNote(detailAlias(details, ["dropoff_note", "consigne_restitution"])),
    driver: detailAlias(details, ["driver", "conducteur", "conducteur_principal"]),
    renter: clientSafeSupplier(item.supplier) || clientSafeSupplier(detailAlias(details, ["loueur", "rental_company"])),
    notes: clientSafeNote(detailAlias(details, ["notes", "note", "conditions"])),
    confirmation: text(item.confirmation_ref) || detailAlias(details, ["pnr", "confirmation"]),
  };
}

export type TransferClientFacts = {
  pickup: string;
  dropoff: string;
  meetingPoint: string;
  pickupNote: string;
  sign: string;
  flight: string;
  vehicle: string;
  driver: string;
  phone: string;
  followHref: string;
  confirmation: string;
  holder: string;
  note: string;
};

function phoneFromText(value: string) {
  const match = value.match(/(\+?\d[\d\s().-]{7,}\d)/);
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

function hrefFromText(value: string) {
  const match = value.match(/https?:\/\/[^\s]+/i);
  return match ? match[0].replace(/[),.;]+$/, "") : "";
}

export function transferClientFacts(item: {
  supplier?: string | null;
  confirmation_ref?: string | null;
  details?: Details;
}): TransferClientFacts {
  const details = item.details || {};
  const assistance = detailAlias(details, ["assistance", "phone", "telephone", "tel"]);
  const note = clientSafeNote(detailAlias(details, ["note", "notes", "suivi"]));
  const follow =
    hrefFromText(detailAlias(details, ["suivi_url", "tracking_url", "lien_suivi"])) || hrefFromText(note);
  return {
    pickup: detailAlias(details, ["pickup", "depart", "prise_en_charge", "from", "lieu_depart"]),
    dropoff: detailAlias(details, ["dropoff", "arrivee", "destination", "to", "lieu_arrivee"]),
    meetingPoint: detailAlias(details, ["meeting_point", "point_rdv", "point_de_rendez_vous", "rendez_vous"]),
    pickupNote: clientSafeNote(detailAlias(details, ["pickup_note", "consigne"])),
    sign: detailAlias(details, ["pancarte", "name_board", "sign", "panneau"]),
    flight: detailAlias(details, ["vol", "flight", "flight_number", "vol_suivi"]),
    vehicle: detailAlias(details, ["vehicle", "vehicule"]),
    driver: detailAlias(details, ["driver", "chauffeur"]),
    phone: phoneFromText(assistance) || phoneFromText(detailAlias(details, ["driver_phone", "telephone_chauffeur"])),
    followHref: follow,
    confirmation: text(item.confirmation_ref) || detailAlias(details, ["pnr", "confirmation"]),
    holder: detailAlias(details, ["nom_reservation", "guest_name", "holder_name", "titulaire"]),
    note,
  };
}

function fill(details: Record<string, unknown>, canonical: string, keys: string[]) {
  if (text(details[canonical])) return;
  const value = detailAlias(details, keys);
  if (value) details[canonical] = value;
}

function stampFlightZones(details: Record<string, unknown>) {
  const from = text(details.from);
  const to = text(details.to);
  if (!text(details.departure_timezone)) {
    const zone = timezoneForIata(from);
    if (zone) details.departure_timezone = zone;
  }
  if (!text(details.arrival_timezone)) {
    const zone = timezoneForIata(to);
    if (zone) details.arrival_timezone = zone;
  }
}

/**
 * Recopie les clés FR vers les clés lues par le carnet.
 * Les clés d’origine restent. Un champ déjà rempli n’est pas écrasé.
 */
export function normalizeCardDetails(
  kind: string | null | undefined,
  details: Record<string, unknown> | null | undefined,
  item?: { confirmation_ref?: string | null; supplier?: string | null }
) {
  const next = { ...(details || {}) };
  const card = kind || "";
  const all = !card;
  if (all || card === "hotel") {
    fill(next, "guest_name", ["nom_reservation", "holder_name", "lead_guest", "titulaire", "reservation_name"]);
    fill(next, "address", ["adresse"]);
    const holder = hotelHolderName({ details: next, confirmation_ref: item?.confirmation_ref });
    if (holder && !text(next.guest_name)) next.guest_name = holder.split(",")[0]?.trim() || holder;
    const confirmation = hotelConfirmationRef({ details: next, confirmation_ref: item?.confirmation_ref });
    if (confirmation && !text(next.hotel_confirmation)) next.hotel_confirmation = confirmation.split(" · ")[0] || confirmation;
  }
  if (all || card === "car") {
    fill(next, "pickup", ["prise_en_charge", "lieu_prise", "lieu_prise_en_charge"]);
    fill(next, "dropoff", ["restitution", "lieu_restitution", "lieu_retour"]);
    fill(next, "pickup_note", ["consigne_retrait", "consigne"]);
    fill(next, "dropoff_note", ["consigne_restitution"]);
    fill(next, "driver", ["conducteur", "conducteur_principal"]);
    fill(next, "vehicle", ["vehicule", "voiture"]);
  }
  if (all || card === "transfer" || card === "chauffeur") {
    fill(next, "pickup", ["depart", "prise_en_charge", "from", "lieu_depart"]);
    fill(next, "dropoff", ["arrivee", "destination", "to", "lieu_arrivee"]);
    fill(next, "meeting_point", ["point_rdv", "point_de_rendez_vous", "rendez_vous"]);
    fill(next, "vehicle", ["vehicule"]);
    fill(next, "driver", ["chauffeur"]);
    fill(next, "flight_number", ["vol", "vol_suivi", "flight"]);
    fill(next, "name_board", ["pancarte", "sign", "panneau"]);
    fill(next, "guest_name", ["nom_reservation", "titulaire", "holder_name"]);
    if (!text(next.phone)) {
      const phone = phoneFromText(detailAlias(next, ["assistance", "telephone", "tel"]));
      if (phone) next.phone = phone;
    }
  }
  if (all || card === "flight" || card === "rail") {
    fill(next, "baggage", ["bagages", "bagage"]);
    fill(next, "terminal", ["terminal_depart"]);
    fill(next, "terminal_arrivee", ["arrival_terminal", "terminal_destination"]);
    fill(next, "pnr", ["reference"]);
    if (card === "flight" || (!card && (text(next.from) || text(next.to)))) stampFlightZones(next);
  }
  return next;
}

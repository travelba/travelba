import { groupAttachedEmails, type GroupableEmail } from "@/lib/crm/email-duplicates";
import { confirmationRefsAlign } from "@/lib/crm/email-match";
import {
  hotelBrandsAlign,
  hotelRefTokens,
  hotelRefsShareBooking,
  hotelStaysOverlapNights,
  joinConfirmationRefs,
} from "@/lib/crm/item-match";
import { isActiveItem } from "@/lib/crm/types";

/**
 * Rapprochement Little Emperors : l’API est la source des cartes hôtel.
 * Un mail déjà couvert rattache ses pièces. Un écart devient une anomalie,
 * pas une étape. Deux numéros …SH… distincts restent deux cartes.
 */

export type LeStay = {
  id?: string;
  kind?: string | null;
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | string | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

export type LeMailStay = LeStay & { document_status?: string | null };

export type LeAnomalyField = "dates" | "chambre" | "annulation" | "montant";

export type LeFieldValue = {
  start?: string | null;
  end?: string | null;
  chambre?: string | null;
  annule?: boolean | null;
  montant?: number | null;
  devise?: string | null;
};

export type LeAnomaly = {
  id: string;
  reference: string;
  champ: LeAnomalyField;
  api: string;
  mail: string;
  email_id: string | null;
  statut: "ouverte" | "api" | "mail" | "ignoree";
  api_brut: LeFieldValue;
  mail_brut: LeFieldValue;
};

export type LeMailDecision =
  | { kind: "avant_api" }
  | { kind: "rattacher"; carte_id: string; anomalies: LeAnomaly[] };

export type LeApiSnapshot = {
  confirmation_number?: string | null;
  hotel_confirmations?: string[] | null;
  hotel_id?: number | null;
  hotel_name?: string | null;
  check_in?: string | null;
  check_out?: string | null;
  state?: string | null;
  room_types?: string[] | null;
  rooms?: { room_type?: string | null; hotel_confirmation?: string | null }[] | null;
  total_cost?: string | number | null;
  currency?: string | null;
};

const LE_ROOM = /^\d{4,}SH\d+$/;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function day(value: string | null | undefined) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || "";
}

function detailsOf(stay: LeStay) {
  return stay.details && typeof stay.details === "object" ? stay.details : {};
}

function namesOf(stay: LeStay) {
  const details = detailsOf(stay);
  return [text(details.hotel_name), text(stay.title)].filter(Boolean);
}

function foldName(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\bhotel\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function namesAgree(a: LeStay, b: LeStay) {
  const left = namesOf(a);
  const right = namesOf(b);
  if (!left.length || !right.length) return false;
  return left.some((name) =>
    right.some((other) => {
      if (hotelBrandsAlign(name, other)) return true;
      const foldedLeft = foldName(name);
      const foldedRight = foldName(other);
      if (!foldedLeft || !foldedRight) return false;
      if (foldedLeft === foldedRight) return true;
      const [shorter, longer] =
        foldedLeft.length <= foldedRight.length ? [foldedLeft, foldedRight] : [foldedRight, foldedLeft];
      return shorter.length >= 8 && longer.includes(shorter);
    })
  );
}

function roomTokens(ref: string | null | undefined) {
  return hotelRefTokens(ref).filter((token) => LE_ROOM.test(token));
}

/** Deux chambres …SH… différentes. Le préfixe avant SH n’est pas la réservation. */
export function distinctLeRooms(a: string | null | undefined, b: string | null | undefined) {
  const left = roomTokens(a);
  const right = roomTokens(b);
  if (!left.length || !right.length) return false;
  return !hotelRefsShareBooking(a, b);
}

function refsAlign(a: LeStay, b: LeStay) {
  if (distinctLeRooms(a.confirmation_ref, b.confirmation_ref)) return false;
  if (confirmationRefsAlign(a.confirmation_ref, b.confirmation_ref)) return true;
  const stored = detailsOf(a).rooms;
  const rooms = (Array.isArray(stored) ? stored : []) as unknown[];
  return rooms.some((room) =>
    confirmationRefsAlign(
      room && typeof room === "object" ? text((room as { confirmation_ref?: string }).confirmation_ref) : "",
      b.confirmation_ref
    )
  );
}

function hotelIdsConflict(a: LeStay, b: LeStay) {
  const left = detailsOf(a).le_hotel_id;
  const right = detailsOf(b).le_hotel_id;
  if (left == null || left === "" || right == null || right === "") return false;
  return Number(left) !== Number(right);
}

/** Même référence, ou même hôtel avec des nuits qui se croisent. Pas deux …SH… distincts. */
export function leStaysMatch(a: LeStay, b: LeStay) {
  if ((a.kind || "hotel") !== "hotel" || (b.kind || "hotel") !== "hotel") return false;
  if (hotelIdsConflict(a, b)) return false;
  if (distinctLeRooms(a.confirmation_ref, b.confirmation_ref)) return false;
  if (refsAlign(a, b) || refsAlign(b, a)) return true;
  if (!namesAgree(a, b)) return false;
  return hotelStaysOverlapNights(a, b);
}

/** Carte déjà écrite par l’API (ou tamponnée avec l’identifiant catalogue). */
export function isLeApiCard(card: LeStay) {
  if ((card.kind || "hotel") !== "hotel") return false;
  const details = detailsOf(card);
  if (details.le_api === true) return true;
  const hotelId = details.le_hotel_id;
  const stamped = hotelId != null && hotelId !== "" && Number.isFinite(Number(hotelId));
  return stamped && details.source_family === "little_emperors";
}

function leSupplier(stay: LeStay) {
  return /little emperors|littleemperors|myler/i.test(`${stay.supplier || ""} ${text(detailsOf(stay).source_family)}`);
}

export function isLittleEmperorsMail(row: {
  from_email?: string | null;
  subject?: string | null;
  label?: string | null;
  extract?: unknown;
}) {
  const from = `${row.from_email || ""} ${row.label || ""}`.toLowerCase();
  if (from.includes("littleemperors") || from.includes("myler") || from.includes("little-emperors")) return true;
  const extract = row.extract && typeof row.extract === "object" ? (row.extract as { items?: LeStay[] }) : null;
  return (extract?.items || []).some(
    (item) => leSupplier(item) || roomTokens(item.confirmation_ref).length > 0 || detailsOf(item).source_family === "little_emperors"
  );
}

function money(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value * 100) / 100;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed * 100) / 100;
  }
  return null;
}

function currencyOf(details: Record<string, unknown>, fallback = "EUR") {
  return text(details.supplier_currency) || text(details.document_currency) || text(details.currency) || fallback;
}

function netOf(stay: LeStay) {
  const details = detailsOf(stay);
  const amount = money(details.supplier_net) ?? money(details.document_amount) ?? money(stay.amount);
  if (amount == null) return null;
  return { amount, currency: currencyOf(details) };
}

function roomLabel(stay: LeStay) {
  const details = detailsOf(stay);
  const rooms = Array.isArray(details.rooms) ? details.rooms : [];
  const labels = rooms
    .map((room) => {
      if (!room || typeof room !== "object") return "";
      const row = room as { type?: string; room?: string };
      return text(row.type) || text(row.room);
    })
    .filter(Boolean);
  const single = text(details.room_type) || text(details.room);
  if (single && !labels.includes(single)) labels.push(single);
  return [...new Set(labels)].sort((a, b) => a.localeCompare(b, "fr")).join(" · ");
}

function cancelled(value: string | null | undefined) {
  return /cancel|annul/i.test(value || "");
}

function clip(value: string) {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > 180 ? `${clean.slice(0, 177)}…` : clean;
}

function referenceOf(api: LeStay, mail: LeStay) {
  return text(api.confirmation_ref) || text(mail.confirmation_ref) || namesOf(api)[0] || namesOf(mail)[0] || "Little Emperors";
}

function anomaliesBetween(api: LeStay, mail: LeMailStay): LeAnomaly[] {
  const reference = clip(referenceOf(api, mail));
  const rows: LeAnomaly[] = [];
  const apiStart = day(api.start_at);
  const apiEnd = day(api.end_at);
  const mailStart = day(mail.start_at);
  const mailEnd = day(mail.end_at);
  if (apiStart && mailStart && (apiStart !== mailStart || (apiEnd && mailEnd && apiEnd !== mailEnd))) {
    rows.push({
      id: "",
      reference,
      champ: "dates",
      api: clip(`${apiStart} → ${apiEnd || apiStart}`),
      mail: clip(`${mailStart} → ${mailEnd || mailStart}`),
      email_id: null,
      statut: "ouverte",
      api_brut: { start: apiStart, end: apiEnd || null },
      mail_brut: { start: mailStart, end: mailEnd || null },
    });
  }
  const apiRoom = roomLabel(api);
  const mailRoom = roomLabel(mail);
  if (apiRoom && mailRoom && apiRoom.localeCompare(mailRoom, "fr", { sensitivity: "accent" }) !== 0) {
    rows.push({
      id: "",
      reference,
      champ: "chambre",
      api: clip(apiRoom),
      mail: clip(mailRoom),
      email_id: null,
      statut: "ouverte",
      api_brut: { chambre: apiRoom },
      mail_brut: { chambre: mailRoom },
    });
  }
  const apiCancelled = cancelled(api.lifecycle) || cancelled(text(detailsOf(api).state));
  const mailSays =
    cancelled(mail.document_status) || cancelled(mail.lifecycle) || cancelled(text(detailsOf(mail).state));
  const mailKnown =
    Boolean(text(mail.document_status) || text(mail.lifecycle) || text(detailsOf(mail).state));
  if (mailKnown && apiCancelled !== mailSays) {
    rows.push({
      id: "",
      reference,
      champ: "annulation",
      api: apiCancelled ? "annulée" : "réservée",
      mail: mailSays ? "annulée" : "réservée",
      email_id: null,
      statut: "ouverte",
      api_brut: { annule: apiCancelled },
      mail_brut: { annule: mailSays },
    });
  }
  const apiNet = netOf(api);
  const mailNet = netOf(mail);
  if (apiNet && mailNet && (apiNet.amount !== mailNet.amount || apiNet.currency !== mailNet.currency)) {
    rows.push({
      id: "",
      reference,
      champ: "montant",
      api: `${apiNet.amount} ${apiNet.currency}`,
      mail: `${mailNet.amount} ${mailNet.currency}`,
      email_id: null,
      statut: "ouverte",
      api_brut: { montant: apiNet.amount, devise: apiNet.currency },
      mail_brut: { montant: mailNet.amount, devise: mailNet.currency },
    });
  }
  return rows.map((row) => ({ ...row, id: anomalyId(api.id || "", row.champ) }));
}

export function anomalyId(cardId: string, champ: LeAnomalyField) {
  return `${cardId}:${champ}`;
}

function stayHits<T extends LeStay>(cards: T[], mail: LeStay) {
  return cards.filter((card) => (card.kind || "") === "hotel" && card.lifecycle !== "superseded" && leStaysMatch(card, mail));
}

/**
 * Mail sur une carte déjà connue par l’API : rattacher, sans nouvelle étape.
 * Pas encore de carte API : le mail garde le comportement actuel.
 */
export function reconcileLeMailToApi(cards: LeStay[], mail: LeMailStay): LeMailDecision {
  if ((mail.kind || "") !== "hotel") return { kind: "avant_api" };
  const apiCards = cards.filter((card) => isLeApiCard(card) && card.lifecycle !== "superseded");
  if (!apiCards.length) return { kind: "avant_api" };
  const hits = stayHits(apiCards, mail);
  if (hits.length !== 1 || !hits[0].id) return { kind: "avant_api" };
  return { kind: "rattacher", carte_id: hits[0].id, anomalies: anomaliesBetween(hits[0], mail) };
}

/** Cartes du même séjour. Plusieurs : l’API n’en crée pas une de plus. */
export function leStayOverlapCount(cards: LeStay[], api: LeStay) {
  return stayHits(cards, api).length;
}

/** Carte née du mail que l’API doit reprendre, s’il n’y en a qu’une. */
export function findLeStayCard<T extends LeStay>(cards: T[], api: LeStay): T | null {
  const hits = stayHits(cards, api);
  const active = hits.filter((card) => isActiveItem(card));
  const pool = active.length ? active : hits;
  return pool.length === 1 ? pool[0] : null;
}

export function leApiAsStay(booking: LeApiSnapshot): LeStay {
  const confirmation = [booking.confirmation_number, ...(booking.hotel_confirmations || [])]
    .map((ref) => text(ref))
    .filter(Boolean)
    .join(";");
  const rooms = (booking.rooms || [])
    .map((room) => ({ type: text(room.room_type) || null, confirmation_ref: text(room.hotel_confirmation) || null }))
    .filter((room) => room.type || room.confirmation_ref);
  const types = (booking.room_types || []).map((type) => text(type)).filter(Boolean);
  return {
    kind: "hotel",
    title: booking.hotel_name,
    supplier: "Little Emperors",
    confirmation_ref: confirmation || null,
    start_at: booking.check_in,
    end_at: booking.check_out,
    amount: money(booking.total_cost),
    lifecycle: cancelled(booking.state) ? "cancelled" : "active",
    details: {
      hotel_name: booking.hotel_name,
      source_family: "little_emperors",
      le_hotel_id: booking.hotel_id,
      le_api: true,
      state: booking.state,
      supplier_net: money(booking.total_cost),
      supplier_currency: text(booking.currency) || "EUR",
      rooms: rooms.length ? rooms : types.map((type) => ({ type, room: null })),
    },
  };
}

/** L’API reprend la carte du mail : dates, chambre, statut, référence. Pas la visibilité. */
export function leApiMergePatch(card: LeStay, booking: LeApiSnapshot) {
  const api = leApiAsStay(booking);
  const details: Record<string, unknown> = { ...detailsOf(card) };
  details.le_api = true;
  details.source_family = "little_emperors";
  if (booking.hotel_id != null) details.le_hotel_id = booking.hotel_id;
  if (text(booking.state)) details.state = text(booking.state);
  const apiRooms = detailsOf(api).rooms;
  if (Array.isArray(apiRooms) && apiRooms.length) details.rooms = apiRooms;
  let confirmation = card.confirmation_ref || null;
  confirmation = joinConfirmationRefs(confirmation, booking.confirmation_number);
  for (const ref of booking.hotel_confirmations || []) confirmation = joinConfirmationRefs(confirmation, ref);
  for (const room of booking.rooms || []) confirmation = joinConfirmationRefs(confirmation, room.hotel_confirmation);
  return {
    title: text(card.title) || text(booking.hotel_name) || "Hôtel",
    confirmation_ref: confirmation,
    start_at: day(booking.check_in) || card.start_at || null,
    end_at: day(booking.check_out) || card.end_at || null,
    details,
  };
}

function readAnomaly(value: unknown): LeAnomaly | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<LeAnomaly>;
  if (row.champ !== "dates" && row.champ !== "chambre" && row.champ !== "annulation" && row.champ !== "montant") {
    return null;
  }
  if (!text(row.id) || !text(row.reference)) return null;
  const statut = row.statut === "api" || row.statut === "mail" || row.statut === "ignoree" ? row.statut : "ouverte";
  return {
    id: text(row.id),
    reference: text(row.reference),
    champ: row.champ,
    api: text(row.api),
    mail: text(row.mail),
    email_id: text(row.email_id) || null,
    statut,
    api_brut: row.api_brut && typeof row.api_brut === "object" ? row.api_brut : {},
    mail_brut: row.mail_brut && typeof row.mail_brut === "object" ? row.mail_brut : {},
  };
}

export function readLeAnomalies(details: Record<string, unknown> | null | undefined) {
  const raw = details?.le_ecarts;
  if (!Array.isArray(raw)) return [];
  return raw.map(readAnomaly).filter((row): row is LeAnomaly => Boolean(row));
}

export function mergeAnomalies(current: LeAnomaly[], incoming: LeAnomaly[]) {
  const next = current.slice();
  for (const row of incoming) {
    const index = next.findIndex((item) => item.id === row.id);
    if (index < 0) {
      next.push(row);
      continue;
    }
    const prev = next[index];
    if (prev.statut !== "ouverte" && prev.api === row.api && prev.mail === row.mail) continue;
    next[index] = { ...row, statut: "ouverte" };
  }
  return next;
}

export function detailsWithAnomalies(
  details: Record<string, unknown> | null | undefined,
  incoming: LeAnomaly[],
  emailId?: string | null
) {
  const stamped = incoming.map((row) => ({ ...row, email_id: emailId || row.email_id || null }));
  const anomalies = mergeAnomalies(readLeAnomalies(details), stamped);
  const next: Record<string, unknown> = { ...(details || {}), le_ecarts: anomalies };
  if (anomalies.some((row) => row.statut === "ouverte")) next.le_ecarts_ouverts = "oui";
  else delete next.le_ecarts_ouverts;
  return next;
}

export type LeAnomalyDecision = "api" | "mail" | "ignorer";

export function applyAnomalyDecision(
  details: Record<string, unknown> | null | undefined,
  id: string,
  decision: LeAnomalyDecision
): { ok: true; anomalies: LeAnomaly[]; patch: Record<string, unknown> } | { ok: false; error: string } {
  const anomalies = readLeAnomalies(details);
  const index = anomalies.findIndex((row) => row.id === id);
  if (index < 0) return { ok: false, error: "Anomalie introuvable." };
  const row = anomalies[index];
  const statut = decision === "api" ? "api" : decision === "mail" ? "mail" : "ignoree";
  const next = anomalies.slice();
  next[index] = { ...row, statut };
  const base: Record<string, unknown> = { ...(details || {}), le_ecarts: next };
  if (next.some((item) => item.statut === "ouverte")) base.le_ecarts_ouverts = "oui";
  else delete base.le_ecarts_ouverts;
  const source = decision === "mail" ? row.mail_brut : row.api_brut;
  const patch: Record<string, unknown> = { details: base };
  if (decision === "ignorer") return { ok: true, anomalies: next, patch };
  if (row.champ === "dates") {
    if (source.start) patch.start_at = source.start;
    if (source.end) patch.end_at = source.end;
  }
  if (row.champ === "chambre" && source.chambre) {
    const rooms = Array.isArray(base.rooms) ? [...(base.rooms as unknown[])] : [];
    if (rooms[0] && typeof rooms[0] === "object") {
      rooms[0] = { ...(rooms[0] as Record<string, unknown>), type: source.chambre };
      base.rooms = rooms;
    } else base.room_type = source.chambre;
  }
  if (row.champ === "annulation") patch.lifecycle = source.annule ? "cancelled" : "active";
  if (row.champ === "montant" && source.montant != null) {
    base.supplier_net = source.montant;
    if (source.devise) base.supplier_currency = source.devise;
  }
  patch.details = base;
  return { ok: true, anomalies: next, patch };
}

type MailRow = GroupableEmail & { from_email?: string | null; label?: string | null };

function extractHotels(row: MailRow): LeMailStay[] {
  const extract =
    row.extract && typeof row.extract === "object"
      ? (row.extract as { document_status?: string | null; items?: LeMailStay[] })
      : null;
  return (extract?.items || [])
    .filter((item) => item?.kind === "hotel")
    .map((item) => ({ ...item, kind: "hotel", document_status: item.document_status || extract?.document_status || null }));
}

/** Les doublons Little Emperors ne s’affichent plus. Les autres fournisseurs restent. */
export function visibleEmailDuplicates(emails: MailRow[], cards: LeStay[]) {
  return groupAttachedEmails(emails).duplicates.filter((row) => {
    const mail = emails.find((item) => item.id === row.id);
    if (!mail) return true;
    if (isLittleEmperorsMail(mail)) return false;
    return !extractHotels(mail).some((hotel) => reconcileLeMailToApi(cards, hotel).kind === "rattacher");
  });
}

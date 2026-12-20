import { civilClock } from "@/lib/crm/airport-time";

/**
 * Ligne fermée d’un vol ou d’un train : heures locales saisies, lieu, terminal.
 * 00:00 et une date seule ne sont pas une heure. Rien n’est inventé.
 * « 06h15 ORY T4 → 09h35 RAK T1 », et « 09h35 J+1 » si l’arrivée est un autre jour.
 */

type ScheduleItem = {
  kind?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  details?: Record<string, unknown> | null;
};

function text(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function detail(details: Record<string, unknown> | null | undefined, keys: string[]) {
  if (!details) return "";
  for (const key of keys) {
    const value = text(details[key]);
    if (value) return value;
  }
  return "";
}

function watchText(details: Record<string, unknown> | null | undefined, keys: string[]) {
  const raw = details?.flight_watch;
  if (!raw || typeof raw !== "object") return "";
  return detail(raw as Record<string, unknown>, keys);
}

/** « 4 », « 2E », « Terminal 2E », « T1 » → T4, T2E, T1. Un libellé libre reste tel quel. */
export function compactTerminal(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  const stripped = raw.replace(/^terminalx?\s+/i, "").trim();
  const code = stripped.match(/^t\s*(\d{1,2}[a-z]?)$/i) || stripped.match(/^(\d{1,2}[a-z]?)$/i);
  if (code) return `T${code[1].toUpperCase()}`;
  return stripped;
}

/** Chiffres civils, sans conversion. Minuit et une date seule restent vides. */
export function scheduleClock(iso: string | null | undefined, fallback = "") {
  const civil = civilClock(iso);
  const match = civil?.match(/T(\d{2}):(\d{2})/);
  if (match && !(match[1] === "00" && match[2] === "00")) return `${match[1]}h${match[2]}`;
  const written = text(fallback);
  const clock = written.match(/^(\d{1,2})\s*(?:h|:)\s*(\d{2})$/i);
  if (!clock) return "";
  const hour = Number(clock[1]);
  const minute = Number(clock[2]);
  if (hour > 23 || minute > 59 || (hour === 0 && minute === 0)) return "";
  return `${String(hour).padStart(2, "0")}h${clock[2]}`;
}

function calendarGap(start: string | null | undefined, end: string | null | undefined) {
  const from = civilClock(start)?.slice(0, 10);
  const to = civilClock(end)?.slice(0, 10);
  if (!from || !to) return 0;
  const gap = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  return gap > 0 ? gap : 0;
}

function placeToken(place: string, terminal: string) {
  if (!place) return terminal;
  if (!terminal) return place;
  if (place.toUpperCase().endsWith(terminal.toUpperCase())) return place;
  return `${place} ${terminal}`;
}

function side(clock: string, place: string) {
  return [clock, place].filter(Boolean).join(" ");
}

function flightPlace(details: Record<string, unknown>, keys: string[]) {
  const raw = detail(details, keys);
  return /^[A-Za-z]{3}$/.test(raw) ? raw.toUpperCase() : raw;
}

function flightTerminal(details: Record<string, unknown>, keys: string[], watchKeys: string[]) {
  return compactTerminal(detail(details, keys) || watchText(details, watchKeys));
}

function railPlace(details: Record<string, unknown>, gareKeys: string[], placeKeys: string[]) {
  return detail(details, gareKeys) || detail(details, placeKeys);
}

export function legScheduleLine(item: ScheduleItem | null | undefined) {
  if (!item || (item.kind !== "flight" && item.kind !== "rail")) return "";
  const details = item.details || {};
  const departClock = scheduleClock(
    item.start_at,
    detail(details, ["heure_depart", "departure_time"])
  );
  const arriveClock = scheduleClock(
    item.end_at,
    detail(details, ["heure_arrivee", "arrival_time"])
  );
  const gap = arriveClock ? calendarGap(item.start_at, item.end_at) : 0;
  const arriveLabel = arriveClock && gap > 0 ? `${arriveClock} J+${gap}` : arriveClock;
  const flight = item.kind === "flight";
  const departPlace = flight
    ? placeToken(
        flightPlace(details, ["from", "depart_iata"]),
        flightTerminal(details, ["terminal_depart", "terminal", "terminal_origin"], ["terminal_origin", "terminal"])
      )
    : railPlace(details, ["gare_depart"], ["from"]);
  const arrivePlace = flight
    ? placeToken(
        flightPlace(details, ["to", "arrivee_iata"]),
        flightTerminal(
          details,
          ["terminal_arrivee", "terminal_destination", "arrival_terminal"],
          ["terminal_destination"]
        )
      )
    : railPlace(details, ["gare_arrivee"], ["to"]);
  const left = side(departClock, departPlace);
  const right = side(arriveLabel, arrivePlace);
  if (left && right) return `${left} → ${right}`;
  return left || right;
}

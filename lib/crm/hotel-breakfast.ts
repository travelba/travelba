import { foldHotelLabel } from "@/lib/crm/hotel-catalog";

/** Libellés demandés sur chaque carte hôtel. */
export const BREAKFAST_INCLUDED_LABEL = "Petit déjeuner inclus";
export const BREAKFAST_EXCLUDED_LABEL = "Petit déjeuner non inclus";

export type HotelBreakfastItem = {
  kind?: string | null;
  details?: Record<string, unknown> | null;
};

export type HotelBreakfastStatus = {
  included: boolean;
  label: typeof BREAKFAST_INCLUDED_LABEL | typeof BREAKFAST_EXCLUDED_LABEL;
  /** Régime écrit, s’il apporte plus que le statut petit-déjeuner. */
  pensionLine: string;
  /** Ligne de carte fermée : régime riche puis statut, sans doublon. */
  face: string;
  /** Un régime, une chambre ou un avantage a donné le statut. */
  stated: boolean;
};

const BOARD_KEYS = ["board", "regime", "meal_plan", "pension", "meal"] as const;
const LIST_KEYS = ["included", "avantages", "perks", "benefits"] as const;

const CREDIT_ONLY =
  /\bcredit\b.{0,48}\b(petit dejeuner|breakfast)\b|\b(petit dejeuner|breakfast)\b.{0,48}\bcredit\b/;
const NOT_HOTEL_MEAL =
  /\bpreparation du petit dejeuner\b|\bcuisinier\b|\bcourses a regler\b/;
const NOT_INCLUDED =
  /\bpetit dejeuner (non inclus|exclu|non compris)\b|\bbreakfast not included\b|\bsans petit dejeuner\b|\bchambre seule\b|\broom only\b|\blogement seul\b|\bhebergement seul\b|\bsans repas\b|\baucun repas\b|\bpas de repas\b|\bnomeal\b|\bno meals?\b|\bro\b/;
const INCLUDED =
  /\bpetit dejeuner\b|\bbreakfast\b|\bbed and breakfast\b|\bbb\b|\bdemi pension\b|\bhalf board\b|\bpension complete\b|\bfull board\b|\btout compris\b|\btout inclus\b|\ball inclusive\b|\bclub med\b/;

const PLAIN_INCLUDED =
  /^(petit dejeuner( inclus| buffet| buffet inclus| pour deux| compris)?|breakfast( included)?|bed and breakfast|bb|saver bb|chambre et petit dejeuner)$/;
const PLAIN_EXCLUDED =
  /^(petit dejeuner non inclus|petit dejeuner exclu|breakfast not included|sans petit dejeuner|chambre seule( sans petit dejeuner)?|room only|logement seul( petit dejeuner non inclus)?|hebergement seul|sans repas|aucun repas inclus|pas de repas inclus|ro|nomeal)$/;

function textOf(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function listOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => textOf(entry) || String(entry || "").trim()).filter(Boolean);
  const text = textOf(value);
  if (!text) return [];
  return text
    .split(/[;•\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function mealSignal(value: string): "in" | "out" | null {
  const text = foldHotelLabel(value);
  if (!text) return null;
  if (CREDIT_ONLY.test(text) || NOT_HOTEL_MEAL.test(text)) return null;
  if (NOT_INCLUDED.test(text)) return "out";
  if (INCLUDED.test(text)) return "in";
  return null;
}

function firstBoard(details: Record<string, unknown>) {
  for (const key of BOARD_KEYS) {
    const value = textOf(details[key]);
    if (value) return value;
  }
  return "";
}

function roomBoards(details: Record<string, unknown>) {
  const rooms = details.rooms;
  if (!Array.isArray(rooms)) return [];
  const boards: string[] = [];
  for (const row of rooms) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    for (const key of BOARD_KEYS) {
      const value = textOf(rec[key]);
      if (value) {
        boards.push(value);
        break;
      }
    }
  }
  return boards;
}

function extraLines(details: Record<string, unknown>) {
  const lines: string[] = [];
  for (const key of LIST_KEYS) lines.push(...listOf(details[key]));
  return lines;
}

function richerPension(board: string, label: string) {
  const folded = foldHotelLabel(board);
  if (!board || !folded) return "";
  if (folded === foldHotelLabel(label)) return "";
  if (PLAIN_INCLUDED.test(folded) || PLAIN_EXCLUDED.test(folded)) return "";
  return board;
}

function statusOf(included: boolean, board: string, stated: boolean): HotelBreakfastStatus {
  const label = included ? BREAKFAST_INCLUDED_LABEL : BREAKFAST_EXCLUDED_LABEL;
  const pensionLine = richerPension(board, label);
  return {
    included,
    label,
    pensionLine,
    face: [pensionLine, label].filter(Boolean).join(" · "),
    stated,
  };
}

/**
 * Petit-déjeuner d’une carte hôtel.
 * Le régime écrit gagne s’il parle de repas. Sinon les chambres, puis les avantages.
 * Un crédit petit-déjeuner n’est pas un petit-déjeuner inclus.
 * Sans indice, le statut est « Petit déjeuner non inclus ».
 */
export function resolveHotelBreakfastStatus(item: HotelBreakfastItem | null | undefined): HotelBreakfastStatus {
  const details = item?.details && typeof item.details === "object" ? item.details : {};
  const board = firstBoard(details);
  const boardSignal = mealSignal(board);
  if (boardSignal) return statusOf(boardSignal === "in", board, true);

  const rooms = roomBoards(details);
  const roomSignals = rooms.map(mealSignal).filter((signal): signal is "in" | "out" => Boolean(signal));
  if (roomSignals.length) {
    const included = roomSignals.some((signal) => signal === "in");
    return statusOf(included, board, true);
  }

  const extraSignals = extraLines(details)
    .map(mealSignal)
    .filter((signal): signal is "in" | "out" => Boolean(signal));
  if (extraSignals.some((signal) => signal === "in")) return statusOf(true, board, true);
  if (extraSignals.some((signal) => signal === "out")) return statusOf(false, board, true);

  return statusOf(false, board, false);
}

function storedBoardFor(status: HotelBreakfastStatus, details: Record<string, unknown>) {
  const rooms = roomBoards(details);
  const roomHit = rooms.find((board) => mealSignal(board));
  if (roomHit) return roomHit;
  return status.included ? "Petit-déjeuner inclus" : BREAKFAST_EXCLUDED_LABEL;
}

/**
 * Recopie le petit-déjeuner dans `board` quand la source le dit déjà
 * (régime de chambre, avantage, inclus). N’invente pas un régime absent.
 */
export function normalizeHotelBreakfastDetails(details: Record<string, unknown> | null | undefined) {
  const next = { ...(details || {}) };
  if (firstBoard(next) && mealSignal(firstBoard(next))) return next;
  const status = resolveHotelBreakfastStatus({ kind: "hotel", details: next });
  if (!status.stated) return next;
  if (!firstBoard(next)) next.board = storedBoardFor(status, next);
  return next;
}

/** Choix du formulaire : écrit un régime explicite, sans effacer une pension plus riche déjà alignée. */
export function applyHotelBreakfastChoice(
  details: Record<string, unknown> | null | undefined,
  included: boolean
) {
  const next = { ...(details || {}) };
  const current = resolveHotelBreakfastStatus({ kind: "hotel", details: next });
  const board = firstBoard(next);
  if (current.included === included && mealSignal(board) === (included ? "in" : "out")) return next;
  next.board = included ? "Petit-déjeuner inclus" : BREAKFAST_EXCLUDED_LABEL;
  return next;
}

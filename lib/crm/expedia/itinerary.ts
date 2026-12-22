import { absoluteExpediaTestHref } from "./hold";

export type ExpediaCancelLink = { href: string; method: "DELETE" };

/** Liens d’annulation d’un itinéraire, un par chambre quand Rapid les sépare. */
export function expediaCancelLinks(value: unknown): ExpediaCancelLink[] {
  const found: ExpediaCancelLink[] = [];
  walk(value, 0, (record) => {
    const node = record.cancel;
    if (!node || typeof node !== "object") return;
    const href = absoluteExpediaTestHref(typeof (node as { href?: unknown }).href === "string" ? (node as { href: string }).href : "");
    if (!href) return;
    const method = String((node as { method?: unknown }).method || "DELETE").toUpperCase();
    if (method !== "DELETE") return;
    if (found.some((item) => item.href === href)) return;
    found.push({ href, method: "DELETE" });
  });
  const perRoom = found.filter((item) => {
    try {
      return new URL(item.href).pathname.includes("/rooms/");
    } catch {
      return false;
    }
  });
  return (perRoom.length ? perRoom : found).slice(0, 8);
}

export function expediaRoomCount(value: unknown): number {
  const row = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (row && Array.isArray(row.rooms)) return row.rooms.length;
  let count = 0;
  walk(value, 0, (record) => {
    if (Array.isArray(record.rooms)) count = Math.max(count, record.rooms.length);
  });
  return count;
}

/** Montants d’acompte déjà chiffrés. Pas d’URL, pas de jeton. */
export function expediaDepositFigures(value: unknown): string[] {
  const figures: string[] = [];
  walk(value, 0, (record) => {
    for (const key of ["deposits", "deposit"] as const) {
      collectMoney(record[key], figures);
    }
  });
  return figures.slice(0, 8);
}

function collectMoney(value: unknown, figures: string[]) {
  if (figures.length >= 8 || value == null) return;
  if (typeof value === "string" && /^\d+\.\d{2}$/.test(value)) {
    figures.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMoney(item, figures);
    return;
  }
  if (typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const request = record.request_currency;
  if (request && typeof request === "object" && typeof (request as { value?: unknown }).value === "string") {
    const text = (request as { value: string }).value;
    if (/^\d+\.\d{2}$/.test(text)) figures.push(text);
  }
  if (typeof record.value === "string" && /^\d+\.\d{2}$/.test(record.value)) figures.push(record.value);
}

function walk(value: unknown, depth: number, visit: (record: Record<string, unknown>) => void) {
  if (!value || typeof value !== "object" || depth > 7) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, depth + 1, visit);
    return;
  }
  const record = value as Record<string, unknown>;
  visit(record);
  for (const item of Object.values(record)) walk(item, depth + 1, visit);
}

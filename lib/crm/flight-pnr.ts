/**
 * PNR montré au client sur une carte vol.
 * `confirmation_ref` est la référence du dossier (celle que `fiche_dossier` appelle `reference`).
 * `details.pnr` est la référence compagnie quand elle diffère.
 * Un passager ou un segment peut porter le sien.
 */

const LOCATOR = /^[A-Z0-9]{5,8}$/;

export type FlightPnrRow = {
  code: string;
  /** Passager ou trajet, seulement quand la carte a plusieurs codes. */
  label: string | null;
};

type PnrItem = {
  kind?: string | null;
  confirmation_ref?: string | null;
  details?: Record<string, unknown> | null;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function unique(values: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Codes d’un champ : « ZZFU5B;ZZEUC8 » ou « zzfu5b / zzeuc8 ». */
export function locatorTokens(value: unknown) {
  if (typeof value !== "string") return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of value.toUpperCase().split(/[\s;,/|]+/)) {
    const token = part.replace(/[^A-Z0-9]/g, "");
    if (!LOCATOR.test(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function personName(record: Record<string, unknown>) {
  return [text(record.first_name), text(record.last_name)].filter(Boolean).join(" ");
}

function namedCodes(
  rows: unknown,
  labelOf: (record: Record<string, unknown>) => string,
  codesOf: (record: Record<string, unknown>) => string[]
) {
  if (!Array.isArray(rows)) return [] as { code: string; label: string }[];
  const out: { code: string; label: string }[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    const label = labelOf(record);
    for (const code of codesOf(record)) out.push({ code, label });
  }
  return out;
}

function labelsFor(code: string, rows: { code: string; label: string }[]) {
  return unique(rows.filter((row) => row.code === code).map((row) => row.label));
}

export function flightPnrRows(item: PnrItem): FlightPnrRow[] {
  if ((item.kind || "") !== "flight") return [];
  const details = item.details || {};
  const card = unique([...locatorTokens(item.confirmation_ref), ...locatorTokens(details.pnr)]);
  const passengers = namedCodes(
    details.passengers,
    personName,
    (record) => locatorTokens(record.pnr)
  );
  const segments = namedCodes(
    details.segments,
    (record) => {
      const from = text(record.city_from) || text(record.from) || text(record.origin);
      const to = text(record.city_to) || text(record.to) || text(record.destination);
      return from && to ? `${from} → ${to}` : from || to;
    },
    (record) => unique([...locatorTokens(record.pnr), ...locatorTokens(record.confirmation_ref)])
  );
  const codes = unique([...card, ...passengers.map((row) => row.code), ...segments.map((row) => row.code)]);
  if (!codes.length) return [];
  if (codes.length === 1) return [{ code: codes[0], label: null }];
  return codes.map((code) => {
    const names = labelsFor(code, passengers);
    const routes = labelsFor(code, segments);
    const label = names.length ? names.join(", ") : routes.length ? routes.join(" · ") : null;
    return { code, label };
  });
}

/** La ligne « Réf. » du détail est inutile quand ces codes sont déjà en tête. */
export function pnrRowsCoverReference(item: PnrItem, rows: FlightPnrRow[]) {
  const tokens = locatorTokens(item.confirmation_ref);
  if (!tokens.length) return false;
  const shown = new Set(rows.map((row) => row.code));
  return tokens.every((code) => shown.has(code));
}

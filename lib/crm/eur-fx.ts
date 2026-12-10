/**
 * Équivalent en euros d’un montant fournisseur.
 * Cours BCE (Frankfurter republie le même tableau), au jour demandé,
 * sinon le dernier jour ouvré publié. Aucun cours figé de repli.
 * Les devises absentes de la BCE et arrimées au dollar utilisent
 * le cours BCE EUR/USD multiplié par la parité officielle.
 */

const FRANKFURTER_DAY = "https://api.frankfurter.dev/v1";
const ECB_HISTORY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
const FX_TIMEOUT_MS = 4_000;
const FX_TTL_MS = 6 * 60 * 60 * 1000;

/** Unités de devise pour 1 dollar, parité officielle fixe. Pas une bande, pas un flottant. */
export const USD_OFFICIAL_PEGS: Record<string, { perUsd: number; bank: string }> = {
  AED: { perUsd: 3.6725, bank: "Banque centrale des Émirats arabes unis (CBUAE), parité fixe depuis 1997" },
  SAR: { perUsd: 3.75, bank: "Banque centrale d’Arabie saoudite (SAMA), parité fixe" },
  QAR: { perUsd: 3.64, bank: "Banque centrale du Qatar (QCB), parité fixe" },
  BHD: { perUsd: 0.376, bank: "Banque centrale de Bahreïn (CBB), parité fixe" },
  OMR: { perUsd: 0.3845, bank: "Banque centrale d’Oman (CBO), parité fixe" },
  JOD: { perUsd: 0.709, bank: "Banque centrale de Jordanie (CBJ), parité fixe" },
};

export type FxBoard = { date: string; rates: Record<string, number> };

export type LeFxQuote = {
  eur: number | null;
  /** Unités de la devise d’origine pour 1 euro. */
  rate: number | null;
  rateDate: string | null;
  method: "eur" | "bce" | "bce_usd_peg" | null;
  source: string | null;
  peg: number | null;
  usdRate: number | null;
  warning: string | null;
};

const boardCache = new Map<string, { at: number; board: FxBoard }>();

export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundRate(value: number) {
  return Math.round(value * 1e6) / 1e6;
}

/** Jour calendaire à Paris, AAAA-MM-JJ. */
export function parisDay(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Jour du cours : date de réservation, sinon aujourd’hui. Une date future retombe sur aujourd’hui. */
export function leRateDay(bookedAt: string | null | undefined, now = new Date()) {
  const today = parisDay(now);
  const match = String(bookedAt || "").match(/^(\d{4}-\d{2}-\d{2})/);
  const day = match?.[1] || "";
  if (!day || day > today) return today;
  return day;
}

export function eurIdentity(amount: number, day: string): LeFxQuote {
  return {
    eur: roundMoney(amount),
    rate: 1,
    rateDate: day,
    method: "eur",
    source: "Montant déjà en euros",
    peg: null,
    usdRate: null,
    warning: null,
  };
}

export function parseFrankfurterBoard(json: unknown): FxBoard | null {
  if (!json || typeof json !== "object") return null;
  const row = json as { date?: unknown; rates?: unknown };
  if (typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  if (!row.rates || typeof row.rates !== "object") return null;
  const rates: Record<string, number> = {};
  for (const [key, value] of Object.entries(row.rates as Record<string, unknown>)) {
    if (/^[A-Z]{3}$/.test(key) && typeof value === "number" && value > 0) rates[key] = value;
  }
  if (!(rates.USD > 0)) return null;
  return { date: row.date, rates };
}

/** Jours du fichier historique BCE. Le dernier jour ouvré au plus égal à `day` sert. */
export function parseEcbHistory(xml: string): FxBoard[] {
  const boards: FxBoard[] = [];
  for (const chunk of xml.split(/<Cube time='/).slice(1)) {
    const date = chunk.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const rates: Record<string, number> = {};
    for (const match of chunk.matchAll(/currency='([A-Z]{3})' rate='([0-9.]+)'/g)) {
      const value = Number(match[2]);
      if (value > 0) rates[match[1]] = value;
    }
    if (rates.USD > 0) boards.push({ date, rates });
  }
  return boards;
}

export function boardOnOrBefore(boards: FxBoard[], day: string): FxBoard | null {
  let best: FxBoard | null = null;
  for (const board of boards) {
    if (board.date > day) continue;
    if (!best || board.date > best.date) best = board;
  }
  return best;
}

function missingRate(currency: string, day: string): LeFxQuote {
  const peg = USD_OFFICIAL_PEGS[currency];
  const why = peg
    ? `le cours BCE EUR/USD ou la parité ${peg.bank} est indisponible`
    : "la BCE ne publie pas cette devise et elle n’a pas de parité officielle sur le dollar";
  return {
    eur: null,
    rate: null,
    rateDate: null,
    method: null,
    source: null,
    peg: peg?.perUsd ?? null,
    usdRate: null,
    warning: `Cours indisponible pour le ${currency} au ${day} : ${why}. L’équivalent en euros n’a pas été calculé.`,
  };
}

/**
 * Convertit avec un tableau déjà lu. `null` si le cours n’est pas dans le tableau
 * et que la devise n’a pas de parité officielle sur le dollar.
 */
export function quoteFromBoard(amount: number, currency: string, day: string, board: FxBoard | null): LeFxQuote {
  const code = currency.trim().toUpperCase() || "EUR";
  if (!(amount > 0)) return missingRate(code, day);
  if (code === "EUR") return eurIdentity(amount, day);
  if (!board || !(board.rates.USD > 0)) return missingRate(code, day);
  const direct = board.rates[code];
  if (direct > 0) {
    return {
      eur: roundMoney(amount / direct),
      rate: roundRate(direct),
      rateDate: board.date,
      method: "bce",
      source: `BCE, cours du ${board.date} (${roundRate(direct)} ${code} pour 1 euro)`,
      peg: null,
      usdRate: null,
      warning: null,
    };
  }
  const peg = USD_OFFICIAL_PEGS[code];
  const usd = board.rates.USD;
  if (!peg || !(usd > 0)) return missingRate(code, day);
  const perEur = usd * peg.perUsd;
  if (!(perEur > 0)) return missingRate(code, day);
  return {
    eur: roundMoney(amount / perEur),
    rate: roundRate(perEur),
    rateDate: board.date,
    method: "bce_usd_peg",
    source: `BCE, cours EUR/USD du ${board.date} (${roundRate(usd)} USD pour 1 euro) × ${peg.bank} (${peg.perUsd} ${code} pour 1 USD)`,
    peg: peg.perUsd,
    usdRate: roundRate(usd),
    warning: null,
  };
}

async function readText(url: string, fetchImpl: typeof fetch) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(FX_TIMEOUT_MS) });
  if (!res.ok) return null;
  return res.text();
}

/** Tableau BCE du jour demandé, ou du dernier jour ouvré publié. `null` si les deux flux échouent. */
export async function loadEcbBoard(day: string, fetchImpl: typeof fetch = fetch): Promise<FxBoard | null> {
  const cached = boardCache.get(day);
  if (cached && Date.now() - cached.at < FX_TTL_MS) return cached.board;
  try {
    const res = await fetchImpl(`${FRANKFURTER_DAY}/${day}?from=EUR`, {
      signal: AbortSignal.timeout(FX_TIMEOUT_MS),
    });
    if (res.ok) {
      const board = parseFrankfurterBoard(await res.json());
      if (board) {
        boardCache.set(day, { at: Date.now(), board });
        return board;
      }
    }
  } catch {
    // Le fichier BCE reprend.
  }
  try {
    const xml = await readText(ECB_HISTORY_URL, fetchImpl);
    const board = xml ? boardOnOrBefore(parseEcbHistory(xml), day) : null;
    if (board) {
      boardCache.set(day, { at: Date.now(), board });
      return board;
    }
  } catch {
    return null;
  }
  return null;
}

export async function quoteForeignToEur(
  amount: number,
  currency: string,
  day: string,
  fetchImpl: typeof fetch = fetch
): Promise<LeFxQuote> {
  const code = currency.trim().toUpperCase() || "EUR";
  if (code === "EUR") return eurIdentity(amount, day);
  try {
    const board = await loadEcbBoard(day, fetchImpl);
    return quoteFromBoard(amount, code, day, board);
  } catch {
    return missingRate(code, day);
  }
}

/**
 * Franchise bagage d’un vol : lecture, totaux, phrase client.
 * Rien n’est inventé. Une carte sans bagage renseigné ne produit aucune phrase.
 */

export type BaggageKind = "soute" | "cabine" | "sous_siege";

export type BaggagePiece = {
  type: BaggageKind;
  quantite: number;
  poids_kg: number | null;
  dimensions: string | null;
};

export type PassengerBaggage = {
  nom: string;
  pieces: BaggagePiece[];
};

export type BaggageStatut = {
  type: BaggageKind;
  inclus: boolean;
  libelle: string;
};

export type FlightBaggageView = {
  /** Phrase courte, visible sur la carte fermée. */
  resume: string;
  /** Vrai quand chaque passager connu a la même franchise. */
  parPassager: boolean;
  passagers: { nom: string; ligne: string; statuts: BaggageStatut[] }[];
  pieces: BaggagePiece[];
  /** Catégories réellement lues sur ce vol. Une catégorie absente de cette liste n’est pas affichée. */
  categories: BaggageKind[];
};

const KIND_ORDER: BaggageKind[] = ["soute", "cabine", "sous_siege"];

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cleanText(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function positiveInt(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(",", ".")) : NaN;
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return rounded > 0 ? rounded : null;
}

function weightOf(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(String(value).replace(",", ".")) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 80) return null;
  return Math.round(n * 10) / 10;
}

export function normalizeDimensions(value: unknown) {
  const raw = cleanText(value);
  if (!raw) return null;
  const match = raw.match(/(\d{2,3})\s*[x×]\s*(\d{2,3})\s*[x×]\s*(\d{2,3})\s*(cm)?/i);
  if (!match) return null;
  return `${match[1]} × ${match[2]} × ${match[3]} cm`;
}

function underSeatDimensions(text: string) {
  return /40\s*[x×]\s*30\s*[x×]\s*20/i.test(text);
}

/** Dimensions d’une valise cabine (55/56 × 40/45 × 20/25), pas d’un sac sous le siège. */
function cabinDimensions(text: string) {
  return /(?:55|56)\s*[x×]\s*(?:35|40|45)\s*[x×]\s*(?:20|25)/i.test(text);
}

function explicitCabinProof(text: string, folded: string) {
  if (/bagage cabine|compartiment superieur|carry on|trolley|\bcabin\b/.test(folded)) return true;
  if (cabinDimensions(text)) return true;
  if (/(?:10|12)\s*kg/.test(text) && /cabine/.test(folded)) return true;
  return false;
}

function ambiguousHandBaggage(folded: string) {
  return /bagage a main|hand baggage|hand luggage/.test(folded);
}

function kindFromText(text: string): BaggageKind | null {
  const folded = fold(text);
  if (!folded) return null;
  if (/sous le siege|under seat|underseat|personal item|petit bagage|petit sac|sac sous/.test(folded)) return "sous_siege";
  if (underSeatDimensions(text)) return "sous_siege";
  if (explicitCabinProof(text, folded)) return "cabine";
  if (/soute|enregistr|checked|valise|hold/.test(folded)) return "soute";
  return null;
}

/** Libellé ambigu ou « No baggage assigned » : on n’affiche rien plutôt que de deviner. */
export function baggageLabelIsUncertain(value: unknown) {
  const raw = cleanText(value);
  if (!raw) return false;
  const folded = fold(raw);
  if (/^no baggage(?: assigned)?$/.test(folded)) return true;
  if (!ambiguousHandBaggage(folded)) return false;
  if (underSeatDimensions(raw) || /sous le siege|under seat|underseat/.test(folded)) return false;
  if (explicitCabinProof(raw, folded)) return false;
  return parseBaggageText(raw).length === 0;
}

function kindFromCode(value: unknown): BaggageKind | null {
  const raw = cleanText(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (raw === "soute" || raw === "checked" || raw === "hold") return "soute";
  if (raw === "cabine" || raw === "cabin" || raw === "carry_on") return "cabine";
  if (raw === "sous_siege" || raw === "soussiege" || raw === "underseat" || raw === "accessoire") return "sous_siege";
  return kindFromText(cleanText(value));
}

function pieceKey(piece: BaggagePiece) {
  return `${piece.type}|${piece.poids_kg ?? ""}|${piece.dimensions ?? ""}`;
}

function mergePieces(pieces: BaggagePiece[]) {
  const map = new Map<string, BaggagePiece>();
  for (const raw of pieces) {
    const piece = { ...raw, dimensions: normalizeDimensions(raw.dimensions) || raw.dimensions };
    if (piece.quantite <= 0) continue;
    const key = pieceKey(piece);
    const previous = map.get(key);
    if (previous) previous.quantite += piece.quantite;
    else map.set(key, { ...piece });
  }
  return KIND_ORDER.flatMap((kind) => [...map.values()].filter((piece) => piece.type === kind));
}

function signature(pieces: BaggagePiece[]) {
  return mergePieces(pieces)
    .map((piece) => `${piece.quantite}:${pieceKey(piece)}`)
    .join(";");
}

/** Lit une franchise Amadeus (`2PC`, `23K`) ou une phrase. */
export function parseBaggageText(value: unknown): BaggagePiece[] {
  const raw = cleanText(value);
  if (!raw) return [];
  const compact = raw.replace(/\s+/g, "").toUpperCase();
  const code = compact.match(/^(\d+)(PC|K)$/);
  if (code) {
    const amount = Number(code[1]);
    if (!amount) return [];
    if (code[2] === "PC") return [{ type: "soute", quantite: amount, poids_kg: null, dimensions: null }];
    return [{ type: "soute", quantite: 1, poids_kg: amount, dimensions: null }];
  }

  const chunks = splitBaggageChunks(raw);
  const pieces: BaggagePiece[] = [];
  for (const chunk of chunks) {
    const parsed = parseBaggageChunk(chunk);
    if (parsed) pieces.push(parsed);
  }
  return mergePieces(pieces);
}

/**
 * Découpe une franchise. La virgule sépare deux pièces, pas les dimensions
 * (« 1 bagage cabine 10 kg, 55 × 40 × 25 cm » reste une pièce).
 */
function splitBaggageChunks(raw: string) {
  const primary = raw
    .split(/\s*(?:\+|·|;|\n)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const part of primary) {
    const bits = part.split(
      /\s*,\s*(?=(?:\d+\s+)?(?:valises?|bagages?|sacs?|pi[eè]ces?|hand\b|cabin\b|carry|checked\b|personal\b))/i
    );
    for (const bit of bits) {
      const trimmed = bit.trim();
      if (trimmed) chunks.push(trimmed);
    }
  }
  return chunks;
}

/** Un poids (`20 kg`) n’est pas une quantité. Seul un nombre devant valise / bagage / sac compte. */
function quantityFromChunk(chunk: string) {
  const named = chunk.match(
    /(?:^|[^\d.,])(\d+)\s*(?:x|×)?\s*(?:valises?|bagages?|sacs?|pi[eè]ces?|pieces?)\b/i
  );
  if (named) return positiveInt(named[1]) || 1;
  const times = chunk.match(/(?:^|[^\d.,])(\d+)\s*[x×](?!\s*\d)/i);
  if (times) return positiveInt(times[1]) || 1;
  return 1;
}

function kindsMentioned(chunk: string): BaggageKind[] {
  const folded = fold(chunk);
  const kinds: BaggageKind[] = [];
  if (/sous le siege|under seat|underseat|personal item|petit bagage|petit sac|sac sous/.test(folded) || underSeatDimensions(chunk)) {
    kinds.push("sous_siege");
  }
  if (explicitCabinProof(chunk, folded)) kinds.push("cabine");
  if (/soute|enregistr|checked|valise|hold/.test(folded)) kinds.push("soute");
  return kinds;
}

/** Un poids n’est retenu que s’il est le seul kg de CE bagage. Deux poids dans le même morceau : aucun. */
function weightFromChunk(chunk: string) {
  const matches = [...chunk.matchAll(/(\d+(?:[.,]\d+)?)\s*kg/gi)];
  if (matches.length !== 1) return null;
  return weightOf(matches[0]?.[1]);
}

function parseBaggageChunk(chunk: string): BaggagePiece | null {
  if (kindsMentioned(chunk).length > 1) return null;
  const kind = kindFromText(chunk);
  if (!kind) return null;
  const quantite = quantityFromChunk(chunk);
  return {
    type: kind,
    quantite,
    poids_kg: weightFromChunk(chunk),
    dimensions: normalizeDimensions(chunk),
  };
}

function explicitNoCheckedBag(value: unknown) {
  const raw = fold(cleanText(value));
  if (!raw) return false;
  if (/^(0|0pc|0kg|0 bagages?|nil|none|aucun|sans bagage|no baggage|no checked bag)$/.test(raw)) return true;
  return /sans (?:bagage )?(?:en )?soute|pas de (?:valise|bagage en soute)|no checked(?: bag)?|checked bag(?:gage)? not included|soute non inclus/.test(
    raw
  );
}

function allPassengersToken(value: string) {
  return /^(tous|toutes|all|chaque passager|tous les passagers|all passengers)$/.test(fold(value));
}

function passengerNameTokens(details: Record<string, unknown> | null | undefined) {
  const rows = Array.isArray(details?.passengers) ? details.passengers : [];
  const names: string[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const nom = passengerName(entry as Record<string, unknown>);
    if (nom) names.push(nom);
  }
  return names;
}

function listedNameHits(token: string, names: string[]) {
  const needle = fold(token);
  if (!needle) return [];
  const exact = names.filter((nom) => fold(nom) === needle);
  if (exact.length) return exact;
  return names.filter((nom) => {
    const parts = fold(nom).split(" ").filter(Boolean);
    return parts[0] === needle || parts[parts.length - 1] === needle || namesClose(nom, token);
  });
}

/**
 * Phrase du type « Valise 20 kg : Rudy, Yael ; bagage cabine 10 kg : Rudy ».
 * Chaque nom cité reçoit cette catégorie. « tous » s’applique au groupe.
 */
function passengersFromNamedSummary(
  details: Record<string, unknown> | null | undefined
): PassengerBaggage[] {
  const raw = cleanText(details?.baggage);
  if (!raw || !raw.includes(":")) return [];
  const names = passengerNameTokens(details);
  if (!names.length) return [];
  const chunks = raw
    .split(/\s*;\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!chunks.some((chunk) => chunk.includes(":"))) return [];
  const byName = new Map<string, BaggagePiece[]>();
  for (const nom of names) byName.set(nom, []);
  let matched = 0;
  for (const chunk of chunks) {
    const split = chunk.split(/\s*:\s*/);
    if (split.length < 2) continue;
    const who = split.slice(1).join(":").trim();
    const pieces = parseBaggageText(split[0]);
    if (!pieces.length || !who) continue;
    const targets = allPassengersToken(who)
      ? names
      : who
          .split(/\s*,\s*|\s+et\s+/i)
          .map((part) => part.trim())
          .filter(Boolean)
          .flatMap((token) => listedNameHits(token, names));
    const unique = [...new Set(targets)];
    if (!unique.length) continue;
    matched += 1;
    for (const nom of unique) {
      byName.set(nom, mergePieces([...(byName.get(nom) || []), ...pieces]));
    }
  }
  if (!matched) return [];
  return names
    .map((nom) => ({ nom, pieces: byName.get(nom) || [] }))
    .filter((row) => row.pieces.length);
}

function readStructuredPiece(value: unknown): BaggagePiece | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const type = kindFromCode(row.type ?? row.kind ?? row.sorte);
  const quantite = positiveInt(row.quantite ?? row.quantity ?? row.nombre) ?? 1;
  if (!type || quantite <= 0) return null;
  return {
    type,
    quantite,
    poids_kg: weightOf(row.poids_kg ?? row.poids ?? row.weight_kg ?? row.weight),
    dimensions: normalizeDimensions(row.dimensions),
  };
}

export function readStructuredPieces(value: unknown): BaggagePiece[] {
  if (!Array.isArray(value)) return [];
  return mergePieces(value.map(readStructuredPiece).filter((piece): piece is BaggagePiece => Boolean(piece)));
}

function passengerName(row: Record<string, unknown>) {
  return [cleanText(row.first_name), cleanText(row.last_name)].filter(Boolean).join(" ").trim();
}

function readAllowance(details: Record<string, unknown> | null | undefined): PassengerBaggage[] {
  const allowance = details?.baggage_allowance;
  if (!allowance || typeof allowance !== "object" || Array.isArray(allowance)) return [];
  const passengers = (allowance as { passengers?: unknown }).passengers;
  if (!Array.isArray(passengers)) return [];
  const rows: PassengerBaggage[] = [];
  for (const entry of passengers) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const nom = cleanText(row.nom) || passengerName(row);
    const pieces = readStructuredPieces(row.pieces ?? row.bagages);
    if (!nom || !pieces.length) continue;
    rows.push({ nom, pieces });
  }
  return rows;
}

function passengersFromDetails(details: Record<string, unknown> | null | undefined): PassengerBaggage[] {
  const structured = readAllowance(details);
  if (structured.length) return structured;
  const rows = Array.isArray(details?.passengers) ? details.passengers : [];
  const parsed: PassengerBaggage[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const nom = passengerName(row);
    const pieces = parseBaggageText(row.baggage);
    if (!nom || !pieces.length) continue;
    parsed.push({ nom, pieces });
  }
  if (parsed.length) return parsed;
  return passengersFromNamedSummary(details);
}

function sumPieces(passengers: PassengerBaggage[]) {
  return mergePieces(passengers.flatMap((person) => person.pieces));
}

/** Totaux d’affichage : une ligne par catégorie, même si les dimensions diffèrent. */
function displayTotals(pieces: BaggagePiece[]) {
  return KIND_ORDER.flatMap((kind) => {
    const rows = pieces.filter((piece) => piece.type === kind);
    if (!rows.length) return [];
    const weights = [...new Set(rows.map((piece) => piece.poids_kg))];
    const dimensions = [...new Set(rows.map((piece) => piece.dimensions))];
    return [
      {
        type: kind,
        quantite: rows.reduce((sum, piece) => sum + piece.quantite, 0),
        poids_kg: weights.length === 1 ? weights[0] : null,
        dimensions: dimensions.length === 1 ? dimensions[0] : null,
      },
    ];
  });
}

function labelFor(piece: BaggagePiece, count = piece.quantite) {
  const n = count;
  const weight = piece.poids_kg != null ? ` (${formatWeight(piece.poids_kg)})` : "";
  const dims = piece.dimensions ? `, ${piece.dimensions}` : "";
  if (piece.type === "soute") {
    const noun = n > 1 ? "valises en soute" : "valise en soute";
    return `${n} ${noun}${weight}${dims}`;
  }
  if (piece.type === "cabine") {
    const noun = n > 1 ? "bagages cabine" : "bagage cabine";
    return `${n} ${noun}${weight}${dims}`;
  }
  const noun = n > 1 ? "sacs sous le siège" : "sac sous le siège";
  return `${n} ${noun}${weight}${dims}`;
}

function formatWeight(value: number) {
  return `${String(value).replace(".", ",")} kg`;
}

export function formatBaggagePieces(pieces: BaggagePiece[], options?: { dimensions?: boolean }) {
  const merged = mergePieces(pieces);
  if (!merged.length) return "";
  return merged
    .map((piece) => labelFor(options?.dimensions === false ? { ...piece, dimensions: null } : piece))
    .join(" · ");
}

const KIND_LABEL: Record<BaggageKind, string> = {
  soute: "Soute",
  cabine: "Cabine",
  sous_siege: "Sous le siège",
};

export function baggageKindLabel(kind: BaggageKind) {
  return KIND_LABEL[kind];
}

function categoriesOf(pieces: BaggagePiece[]) {
  return KIND_ORDER.filter((kind) => pieces.some((piece) => piece.type === kind));
}

function statutFor(kind: BaggageKind, pieces: BaggagePiece[]): BaggageStatut {
  const hit = mergePieces(pieces).find((piece) => piece.type === kind);
  if (!hit) return { type: kind, inclus: false, libelle: "" };
  const parts = ["Inclus"];
  if (hit.quantite > 1) parts.push(`${hit.quantite} ×`);
  if (hit.poids_kg != null) parts.push(formatWeight(hit.poids_kg));
  return { type: kind, inclus: true, libelle: parts.join(" · ") };
}

function sameAllowance(passengers: PassengerBaggage[]) {
  if (passengers.length < 2) return passengers.length === 1;
  const first = signature(passengers[0].pieces);
  return passengers.every((person) => signature(person.pieces) === first);
}

function fallbackSummary(details: Record<string, unknown> | null | undefined) {
  const raw = cleanText(details?.baggage);
  if (!raw) return "";
  const pieces = parseBaggageText(raw);
  if (pieces.length && /^(\d+\s*(PC|K)|(?:\d+\s+)?(?:valise|bagage|sac))/i.test(raw)) {
    const code = raw.replace(/\s+/g, "").toUpperCase();
    if (/^\d+(PC|K)$/.test(code) || pieces.length) {
      const line = formatBaggagePieces(pieces);
      if (/^\d+(PC|K)$/.test(code)) return `Par passager : ${line}`;
      return line;
    }
  }
  if (pieces.length) return formatBaggagePieces(pieces);
  if (explicitNoCheckedBag(raw) || /^0(\s|$)/.test(raw) || /^0\s*bagage/i.test(raw)) return "";
  if (baggageLabelIsUncertain(raw)) return "";
  return raw;
}

export const CHECKED_BAG_INCLUDED = "Bagage soute inclus";
export const CHECKED_BAG_EXCLUDED = "Bagage soute non inclus";

function piecesHaveCheckedBag(pieces: BaggagePiece[]) {
  return mergePieces(pieces).some((piece) => piece.type === "soute" && piece.quantite > 0);
}

function mentionFromPieces(pieces: BaggagePiece[] | null, raw?: unknown) {
  if (explicitNoCheckedBag(raw)) return CHECKED_BAG_EXCLUDED;
  if (!pieces) return null;
  if (piecesHaveCheckedBag(pieces)) return CHECKED_BAG_INCLUDED;
  return null;
}

function findPassengerBaggage(rows: PassengerBaggage[], passengerNameValue: string) {
  const needle = fold(passengerNameValue);
  if (!needle) return null;
  return (
    rows.find((row) => fold(row.nom) === needle) ||
    rows.find((row) => namesClose(row.nom, passengerNameValue)) ||
    null
  );
}

function passengerOwnPieces(
  details: Record<string, unknown> | null | undefined,
  passengerNameValue: string
): BaggagePiece[] | null {
  const rows = Array.isArray(details?.passengers) ? details.passengers : [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const nom = passengerName(row);
    if (!nom) continue;
    if (fold(nom) !== fold(passengerNameValue) && !namesClose(nom, passengerNameValue)) continue;
    if (explicitNoCheckedBag(row.baggage)) return [];
    const pieces = parseBaggageText(row.baggage);
    if (pieces.length) return pieces;
    return null;
  }
  return null;
}

function sharedFlightPieces(details: Record<string, unknown> | null | undefined): BaggagePiece[] | null {
  if (!details) return null;
  const shared = readStructuredPieces(
    details.baggage_allowance && typeof details.baggage_allowance === "object"
      ? (details.baggage_allowance as { pieces?: unknown }).pieces
      : null
  );
  if (shared.length) return shared;
  if (explicitNoCheckedBag(details.baggage)) return [];
  const raw = cleanText(details.baggage);
  if (!raw) return null;
  const pieces = parseBaggageText(raw);
  if (pieces.length) return pieces;
  return null;
}

/**
 * Mention client sous un voyageur. `null` si la soute n’est pas renseignée.
 * Le voyageur d’abord, le vol seulement si la franchise est la même pour tous.
 */
export function checkedBagMention(
  details: Record<string, unknown> | null | undefined,
  passengerNameValue: string
): string | null {
  if (!details) return null;
  const ownRaw = passengerOwnBaggageRaw(details, passengerNameValue);
  const own = passengerOwnPieces(details, passengerNameValue);
  if (own || explicitNoCheckedBag(ownRaw)) return mentionFromPieces(own, ownRaw);

  const named = passengersFromDetails(details);
  if (named.length) {
    const hit = findPassengerBaggage(named, passengerNameValue);
    if (hit) return mentionFromPieces(hit.pieces, passengerRawForName(details, hit.nom));
    return null;
  }

  const shared = sharedFlightPieces(details);
  if (shared || explicitNoCheckedBag(details.baggage)) return mentionFromPieces(shared, details.baggage);
  return null;
}

function passengerOwnBaggageRaw(
  details: Record<string, unknown> | null | undefined,
  passengerNameValue: string
) {
  const rows = Array.isArray(details?.passengers) ? details.passengers : [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const nom = passengerName(row);
    if (!nom) continue;
    if (fold(nom) !== fold(passengerNameValue) && !namesClose(nom, passengerNameValue)) continue;
    return row.baggage;
  }
  return null;
}

function passengerRawForName(details: Record<string, unknown> | null | undefined, nom: string) {
  return passengerOwnBaggageRaw(details, nom);
}

/** Pastilles vol : la mention soute suit le voyageur, sans bloc global. */
export function withCheckedBagMentions<T extends { name: string; checkedBag?: string | null }>(
  people: T[],
  details: Record<string, unknown> | null | undefined,
  returnDetails?: Record<string, unknown> | null
): T[] {
  return people.map((person) => {
    const outbound = checkedBagMention(details, person.name);
    const inbound = returnDetails ? checkedBagMention(returnDetails, person.name) : null;
    let checkedBag = outbound;
    if (returnDetails && outbound && inbound && outbound !== inbound) {
      checkedBag = `Aller · ${outbound} · Retour · ${inbound}`;
    } else {
      checkedBag = outbound || inbound;
    }
    return { ...person, checkedBag };
  });
}

/** Vue client d’une carte vol. `null` si aucun bagage n’est renseigné. */
export function flightBaggageView(details: Record<string, unknown> | null | undefined): FlightBaggageView | null {
  if (!details) return null;
  const passengers = passengersFromDetails(details);
  if (passengers.length) {
    const identical = sameAllowance(passengers);
    const totals = displayTotals(sumPieces(passengers));
    const resume = identical
      ? `Par passager : ${formatBaggagePieces(passengers[0].pieces, { dimensions: true })}`
      : formatBaggagePieces(totals, { dimensions: false });
    if (!resume) return null;
    const categories = categoriesOf(totals);
    return {
      resume,
      parPassager: identical,
      passagers: passengers.map((person) => ({
        nom: person.nom,
        ligne: formatBaggagePieces(person.pieces),
        statuts: categories.map((kind) => statutFor(kind, person.pieces)),
      })),
      pieces: totals,
      categories,
    };
  }

  const shared = readStructuredPieces(
    details.baggage_allowance && typeof details.baggage_allowance === "object"
      ? (details.baggage_allowance as { pieces?: unknown }).pieces
      : null
  );
  if (shared.length) {
    const line = formatBaggagePieces(shared);
    return {
      resume: `Par passager : ${line}`,
      parPassager: true,
      passagers: [],
      pieces: shared,
      categories: categoriesOf(shared),
    };
  }

  const resume = fallbackSummary(details);
  if (!resume) return null;
  const pieces = parseBaggageText(details.baggage);
  return { resume, parPassager: false, passagers: [], pieces, categories: categoriesOf(pieces) };
}

export function flightBaggageSummary(details: Record<string, unknown> | null | undefined) {
  return flightBaggageView(details)?.resume || "";
}

function stampPassengerBaggage(
  passengers: unknown,
  rows: PassengerBaggage[]
): Record<string, unknown>[] | null {
  if (!Array.isArray(passengers)) return null;
  return passengers.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry as Record<string, unknown>;
    const row = { ...(entry as Record<string, unknown>) };
    const nom = passengerName(row);
    const hit = rows.find((person) => fold(person.nom) === fold(nom) || namesClose(person.nom, nom));
    if (hit) row.baggage = formatBaggagePieces(hit.pieces);
    return row;
  });
}

function namesClose(left: string, right: string) {
  const a = fold(left);
  const b = fold(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const aParts = a.split(" ");
  const bParts = b.split(" ");
  return aParts[0] === bParts[0] && aParts[aParts.length - 1] === bParts[bParts.length - 1];
}

/** Écrit la franchise structurée et la phrase `details.baggage`. */
export function writeFlightBaggage(
  details: Record<string, unknown>,
  input: { pieces?: BaggagePiece[]; passengers?: PassengerBaggage[] }
) {
  const next = { ...details };
  const passengers = (input.passengers || []).filter((person) => person.nom && person.pieces.length);
  const pieces = mergePieces(input.pieces || []);
  if (!passengers.length && !pieces.length) {
    delete next.baggage;
    delete next.baggage_allowance;
    return next;
  }
  if (passengers.length) {
    next.baggage_allowance = { passengers };
    const stamped = stampPassengerBaggage(next.passengers, passengers);
    if (stamped) next.passengers = stamped;
  } else {
    next.baggage_allowance = { pieces };
  }
  const view = flightBaggageView(next);
  if (view?.resume) next.baggage = view.resume;
  else delete next.baggage;
  return next;
}

export function clearFlightBaggage(details: Record<string, unknown>) {
  const next = { ...details };
  delete next.baggage;
  delete next.baggage_allowance;
  if (Array.isArray(next.passengers)) {
    next.passengers = next.passengers.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const row = { ...(entry as Record<string, unknown>) };
      delete row.baggage;
      return row;
    });
  }
  return next;
}

function parseMcpPieces(value: unknown): BaggagePiece[] {
  if (typeof value === "string") return parseBaggageText(value);
  return readStructuredPieces(value);
}

function mcpPassengerName(row: Record<string, unknown>) {
  return cleanText(row.nom) || [cleanText(row.prenom), cleanText(row.nom_famille)].filter(Boolean).join(" ");
}

/**
 * Applique `bagages` / `bagages_passagers` d’un outil MCP.
 * Absent : ne touche pas. `null` ou liste vide : retire la franchise.
 */
export function applyMcpFlightBaggage(details: Record<string, unknown>, input: Record<string, unknown>) {
  const hasShared = "bagages" in input;
  const hasPeople = "bagages_passagers" in input;
  if (!hasShared && !hasPeople) return details;

  if (hasPeople) {
    if (input.bagages_passagers == null || (Array.isArray(input.bagages_passagers) && !input.bagages_passagers.length)) {
      return clearFlightBaggage(details);
    }
    if (!Array.isArray(input.bagages_passagers)) {
      throw new Error("Indiquez les bagages de chaque passager.");
    }
    const passengers: PassengerBaggage[] = [];
    for (const entry of input.bagages_passagers) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error("Chaque ligne de bagages nomme le passager.");
      }
      const row = entry as Record<string, unknown>;
      const nom = mcpPassengerName(row);
      const pieces = parseMcpPieces(row.bagages ?? row.pieces);
      if (!nom) throw new Error("Chaque ligne de bagages nomme le passager.");
      if (!pieces.length) throw new Error(`Indiquez les bagages de ${nom}.`);
      passengers.push({ nom, pieces });
    }
    return writeFlightBaggage(details, { passengers });
  }

  if (input.bagages == null || input.bagages === "") return clearFlightBaggage(details);
  const pieces = parseMcpPieces(input.bagages);
  if (!pieces.length) throw new Error("Indiquez les bagages inclus, ou retirez-les.");
  const existing = Array.isArray(details.passengers) ? details.passengers : [];
  if (existing.length) {
    const passengers = existing
      .map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
        const nom = passengerName(entry as Record<string, unknown>);
        return nom ? { nom, pieces } : null;
      })
      .filter((person): person is PassengerBaggage => Boolean(person));
    if (passengers.length) return writeFlightBaggage(details, { passengers });
  }
  return writeFlightBaggage(details, { pieces });
}

/** Relit une confirmation dont chaque passager a sa ligne de services. */
export function passengerBaggageFromConfirmation(text: string): PassengerBaggage[] {
  const rows: PassengerBaggage[] = [];
  const lineRe =
    /(?:^|\n)\s*[-•]?\s*([A-ZÀ-Ÿ][\wÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ÿ][\wÀ-ÿ'’-]+){0,4})\s*:\s*([^\n]+)/g;
  for (const match of text.matchAll(lineRe)) {
    const nom = match[1].replace(/\s+/g, " ").trim();
    const rest = match[2];
    if (!/bagage|valise|soute|cabine|si[eè]ge/i.test(rest)) continue;
    if (/si[eè]ge\s+\d/i.test(nom)) continue;
    const pieces = parseBaggageText(rest.replace(/si[eè]ge\s+\w+\s*;?/gi, " "));
    if (!pieces.length) continue;
    rows.push({ nom, pieces });
  }
  return rows;
}

export function baggagePiecesFromUnknown(value: unknown): BaggagePiece[] {
  if (typeof value === "string") return parseBaggageText(value);
  return readStructuredPieces(value);
}

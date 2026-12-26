import { looksLikePan } from "./pan";
import type { ConciergeHistoryTurn } from "./whatsapp-conversation";

export const MEMORY_KINDS = [
  "compagnie",
  "siege",
  "hotel",
  "chambre",
  "regime",
  "allergie",
  "famille",
  "accompagnant",
  "habitude",
  "note",
] as const;

export type MemoryKind = (typeof MEMORY_KINDS)[number];

export type ConciergeMemoryFact = {
  kind: MemoryKind;
  fact: string;
  source: "whatsapp" | "fiche" | "agence";
  updatedAt: string | null;
};

export type HistoryHit = {
  direction: "inbound" | "outbound";
  body: string;
  at: string | null;
};

const SENSITIVE =
  /\b(passeport|passport|mrz|iban|rib|cvv|cvc|cryptogramme|mot de passe|password|code secret|pin\b|prix net|co[uû]t net|commission|marge)\b/i;

export function memoryKind(value: string | null | undefined): MemoryKind {
  const raw = (value || "").trim().toLowerCase();
  return (MEMORY_KINDS as readonly string[]).includes(raw) ? (raw as MemoryKind) : "note";
}

export function memoryFactBlocked(fact: string) {
  const text = fact.replace(/\s+/g, " ").trim();
  if (text.length < 2 || text.length > 280) return true;
  if (looksLikePan(text)) return true;
  if (SENSITIVE.test(text)) return true;
  if (/\b[A-Z0-9<]{20,}\b/.test(text)) return true;
  if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(text.replace(/\s+/g, ""))) return true;
  if (/\b\d{6,}\b/.test(text) && /\b(passeport|carte|passport)\b/i.test(text)) return true;
  return false;
}

export function cleanMemoryFact(fact: string) {
  return fact.replace(/\s+/g, " ").trim().slice(0, 280);
}

export function formatMemory(rows: ConciergeMemoryFact[]) {
  if (!rows.length) return "Aucune préférence durable enregistrée.";
  return rows
    .map((row) => `${row.kind} : ${row.fact}${row.updatedAt ? ` (${row.updatedAt.slice(0, 10)})` : ""}`)
    .join(" ; ");
}

export function searchHistoryRows(
  rows: HistoryHit[],
  input: { query?: string; destination?: string; depuis?: string; jusqua?: string }
) {
  const tokens = [input.query, input.destination]
    .map((value) => (value || "").trim().toLowerCase())
    .filter((value) => value.length >= 2);
  return rows
    .filter((row) => {
      const at = row.at || "";
      if (input.depuis && at && at < input.depuis) return false;
      if (input.jusqua && at && at > `${input.jusqua}T23:59:59.999Z`) return false;
      if (!tokens.length) return true;
      const body = row.body.toLowerCase();
      return tokens.every((token) => body.includes(token));
    })
    .slice(0, 12);
}

export function formatHistoryHits(rows: HistoryHit[]) {
  if (!rows.length) return "Aucun message ancien ne correspond.";
  return rows
    .map((row) => `${row.at ? row.at.slice(0, 10) : "date inconnue"} ${row.direction === "inbound" ? "Client" : "Concierge"} : ${row.body.slice(0, 280)}`)
    .join("\n");
}

export function historyFromTurns(turns: ConciergeHistoryTurn[]): HistoryHit[] {
  return turns.map((row) => ({ direction: row.direction, body: row.body, at: row.at || null }));
}

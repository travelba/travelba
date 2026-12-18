import { type ClientFilter, type ClientSort } from "./admin-list";
import { csvDocument } from "./csv";
import { directoryRank } from "./directory-search";
import { smartSearchMatch } from "./smart-search";

export type ClientListShape = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  on_hold?: boolean | null;
  whatsapp_opt_in_at?: string | null;
  whatsapp_opt_out_at?: string | null;
};

/** Opt-in posé, et pas de Stop. */
export function whatsappActive(row: { whatsapp_opt_in_at?: string | null; whatsapp_opt_out_at?: string | null }) {
  return Boolean(row.whatsapp_opt_in_at) && !row.whatsapp_opt_out_at;
}

function nameKey(row: ClientListShape) {
  return `${row.last_name || ""} ${row.first_name || ""}`.trim();
}

function byName(a: ClientListShape, b: ClientListShape) {
  const compared = nameKey(a).localeCompare(nameKey(b), "fr", { sensitivity: "base" });
  if (compared !== 0) return compared;
  return a.id.localeCompare(b.id);
}

/**
 * Recherche, filtre et tri de la liste clients.
 * `debt` est le montant dû (positif). `lastStay` est le dernier départ `aaaa-mm-jj`.
 */
export function shapeClients<T extends ClientListShape>(
  rows: readonly T[],
  input: {
    q: string;
    filter: ClientFilter | null;
    sort: ClientSort;
    debtorIds: ReadonlySet<string>;
    dossierIds: ReadonlySet<string>;
    lastStay: ReadonlyMap<string, string>;
    debt: ReadonlyMap<string, number>;
    searchBlob: (row: T) => string;
  }
) {
  let next = rows.slice();
  if (input.filter === "veille") next = next.filter((row) => row.on_hold);
  if (input.filter === "debiteur") next = next.filter((row) => input.debtorIds.has(row.id));
  if (input.filter === "whatsapp") next = next.filter((row) => whatsappActive(row));
  if (input.filter === "sans_dossier") next = next.filter((row) => !input.dossierIds.has(row.id));
  const query = input.q.trim();
  if (query) {
    next = next.filter((row) => {
      const blob = input.searchBlob(row);
      return directoryRank(query, blob) != null || smartSearchMatch(query, blob);
    });
  }
  if (query && input.sort === "nom") {
    next.sort((a, b) => {
      const left = directoryRank(query, input.searchBlob(a)) ?? 3;
      const right = directoryRank(query, input.searchBlob(b)) ?? 3;
      if (left !== right) return left - right;
      return byName(a, b);
    });
    return next;
  }
  if (input.sort === "solde") {
    next.sort((a, b) => {
      const debt = (input.debt.get(b.id) || 0) - (input.debt.get(a.id) || 0);
      if (debt !== 0) return debt;
      return byName(a, b);
    });
    return next;
  }
  if (input.sort === "sejour") {
    next.sort((a, b) => {
      const left = input.lastStay.get(a.id) || "";
      const right = input.lastStay.get(b.id) || "";
      if (left !== right) return right.localeCompare(left);
      return byName(a, b);
    });
    return next;
  }
  next.sort(byName);
  return next;
}

/** Plus grand reste à payer, toutes devises confondues (la valeur la plus négative). */
export function clientDebt(rows: readonly { balance: number | string | null }[]) {
  let owed = 0;
  for (const row of rows) {
    const value = Number(row.balance) || 0;
    if (value < 0) owed = Math.max(owed, -value);
  }
  return Math.round(owed * 100) / 100;
}

export function clientsCsv(
  rows: readonly {
    name: string;
    email: string;
    phone: string;
    company: string;
    balance: string;
    whatsapp: string;
    dossiers: string;
  }[]
) {
  return csvDocument(
    ["Client", "E-mail", "Téléphone", "Société", "Encours", "WhatsApp", "Dossiers"],
    rows.map((row) => [row.name, row.email, row.phone, row.company, row.balance, row.whatsapp, row.dossiers])
  );
}

export function deadlinesCsv(
  rows: readonly { client: string; piece: string; holder: string; expires: string; email: string; phone: string }[]
) {
  return csvDocument(
    ["Client", "Pièce", "Titulaire", "Expiration", "E-mail", "Téléphone"],
    rows.map((row) => [row.client, row.piece, row.holder, row.expires, row.email, row.phone])
  );
}

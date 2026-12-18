/** Coordonnées SEPA du compte euros Revolut Business. L’IBAN n’est pas journalisé. */

export type RevolutAccountRow = {
  id: string;
  name?: string;
  currency?: string;
  state?: string;
  /** `current`, `merchant`, `savings`, `other`… La trésorerie est `other` et absente de la liste. */
  account_type?: string;
  /** Solde déjà en unité majeure (euros), tel que Revolut le renvoie. */
  balance?: number | string;
};

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRevolutAccountId(value: string) {
  return ACCOUNT_ID.test(value);
}

/** Comptes Revolut Business. Le solde reste ; l’IBAN n’est pas dans cette réponse. */
export function parseRevolutAccounts(data: unknown): RevolutAccountRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const rec = row as Record<string, unknown>;
    if (typeof rec.id !== "string" || !ACCOUNT_ID.test(rec.id)) return [];
    const balance =
      typeof rec.balance === "number" || typeof rec.balance === "string" ? rec.balance : undefined;
    return [
      {
        id: rec.id,
        name: typeof rec.name === "string" ? rec.name : undefined,
        currency: typeof rec.currency === "string" ? rec.currency : undefined,
        state: typeof rec.state === "string" ? rec.state : undefined,
        account_type: typeof rec.account_type === "string" ? rec.account_type : undefined,
        balance,
      },
    ];
  });
}

export type RevolutBankDetailRow = {
  iban?: string;
  bic?: string;
  beneficiary?: string;
  schemes?: string[];
};

export type AgencyWire = {
  iban: string;
  bic: string;
  accountHolder: string;
};

type WireCandidate = AgencyWire & { accountId: string; sepa: boolean; fr: boolean };

function cleanIban(value: string | undefined) {
  return (value || "").replace(/\s+/g, "").toUpperCase();
}

export function groupIban(iban: string) {
  return cleanIban(iban).replace(/(.{4})/g, "$1 ").trim();
}

function usableDetail(row: RevolutBankDetailRow, account: RevolutAccountRow): WireCandidate | null {
  const iban = cleanIban(row.iban);
  if (!/^FR[A-Z0-9]{25}$/.test(iban) && !/^[A-Z]{2}[A-Z0-9]{13,32}$/.test(iban)) return null;
  const schemes = (row.schemes || []).map((scheme) => scheme.toLowerCase());
  const sepa = schemes.includes("sepa");
  if (schemes.length > 0 && !sepa) return null;
  const holder = (row.beneficiary || account.name || "").trim();
  return {
    accountId: account.id,
    iban,
    bic: (row.bic || "").replace(/\s+/g, "").toUpperCase(),
    accountHolder: holder,
    sepa,
    fr: iban.startsWith("FR"),
  };
}

function isMainAccount(account: RevolutAccountRow) {
  return (account.name || "").trim().toLowerCase() === "main";
}

/** Un seul IBAN : SEPA puis français. Plusieurs IBAN distincts → rien. */
function chooseUnique(candidates: WireCandidate[]): AgencyWire | null {
  const sepa = candidates.filter((row) => row.sepa);
  const pool = sepa.length ? sepa : candidates;
  const french = pool.filter((row) => row.fr);
  const narrowed = french.length ? french : pool;
  const ibans = new Set(narrowed.map((row) => row.iban));
  if (ibans.size !== 1) return null;
  const chosen = narrowed[0];
  return { iban: chosen.iban, bic: chosen.bic, accountHolder: chosen.accountHolder };
}

/**
 * IBAN SEPA du compte euros actif nommé Main.
 * Les poches (autre nom) ne sont pas proposées dès qu’un Main existe.
 * Sans Main, un seul IBAN euros distinct. Sinon rien : pas de compte au hasard.
 */
export function pickEurSepaWire(
  accounts: RevolutAccountRow[],
  details: Array<{ accountId: string; rows: RevolutBankDetailRow[] }>
): AgencyWire | null {
  const byAccount = new Map(details.map((entry) => [entry.accountId, entry.rows]));
  const activeEur = accounts.filter(
    (account) =>
      (account.state || "active") === "active" && (account.currency || "").toUpperCase() === "EUR"
  );
  const candidates: WireCandidate[] = [];
  for (const account of activeEur) {
    for (const row of byAccount.get(account.id) || []) {
      const candidate = usableDetail(row, account);
      if (candidate) candidates.push(candidate);
    }
  }
  const mainIds = new Set(activeEur.filter(isMainAccount).map((account) => account.id));
  if (mainIds.size) {
    return chooseUnique(candidates.filter((row) => mainIds.has(row.accountId)));
  }
  return chooseUnique(candidates);
}

const HIDDEN_ACCOUNT_CAP = 4;

/** Poche d’épargne : la liste `/accounts` ne la renvoie pas. */
export function isRevolutSavingsPocket(account: { name?: string; account_type?: string }) {
  const type = (account.account_type || "").toLowerCase();
  if (type === "savings" || type === "other") return true;
  return /^SP:/i.test((account.name || "").trim());
}

function pocketAlias(raw: string) {
  const text = raw.trim();
  if (!text) return null;
  if (/^tr[ée]so(rerie)?$/i.test(text)) return "Trésorerie";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** « Interest earned - treso » ou « From treso » → Trésorerie. */
export function treasuryNameFromDescription(description: string) {
  const text = description.trim();
  const interest = text.match(/^interest earned\s*[-–:]\s*(.+)$/i);
  if (interest?.[1]) return pocketAlias(interest[1]);
  const from = text.match(/^from\s+(\S+)$/i);
  if (from?.[1]) return pocketAlias(from[1]);
  return null;
}

/** Le nom `SP:…` ou le type épargne devient le libellé lu sur les mouvements. */
export function withRevolutPocketName(account: RevolutAccountRow, descriptions: string[] = []): RevolutAccountRow {
  const current = (account.name || "").trim();
  if (/^tr[ée]so(rerie)?$/i.test(current)) return { ...account, name: "Trésorerie" };
  if (!isRevolutSavingsPocket(account)) return account;
  for (const description of descriptions) {
    const label = treasuryNameFromDescription(description);
    if (label) return { ...account, name: label };
  }
  return { ...account, name: "Trésorerie" };
}

export type HiddenRevolutClue = {
  descriptions: string[];
  /** Solde après le mouvement le plus récent. Null si la jambe ne le porte pas. */
  balance: number | null;
  currency: string | null;
};

function finiteAmount(value: unknown) {
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(amount) ? amount : null;
}

function legsOf(raw: unknown) {
  if (!raw || typeof raw !== "object") return [];
  const legs = (raw as { legs?: unknown }).legs;
  if (!Array.isArray(legs)) return [];
  return legs.flatMap((leg) => {
    if (!leg || typeof leg !== "object") return [];
    const rec = leg as { account_id?: unknown; description?: unknown; balance?: unknown; currency?: unknown };
    const id = typeof rec.account_id === "string" ? rec.account_id : "";
    if (!isRevolutAccountId(id)) return [];
    const description = typeof rec.description === "string" ? rec.description.trim() : "";
    const currency = typeof rec.currency === "string" && /^[A-Za-z]{3}$/.test(rec.currency) ? rec.currency.toUpperCase() : null;
    return [{ id, description, balance: finiteAmount(rec.balance), currency }];
  });
}

const missingRevolutAccounts = new Set<string>();

/** Un 404 Revolut : le compte est clos ou inaccessible. On ne le redemande pas sur cette instance. */
export function noteRevolutAccountMissing(id: string) {
  if (id) missingRevolutAccounts.add(id);
}

export function revolutAccountKnownMissing(id: string) {
  return missingRevolutAccounts.has(id);
}

export function resetRevolutMissingAccounts() {
  missingRevolutAccounts.clear();
}

/**
 * Comptes vus dans les mouvements et absents de la liste Revolut.
 * Quatre au plus, dans l’ordre d’apparition. Les lignes arrivent de la plus récente
 * à la plus ancienne : le premier solde lu est celui qu’on garde.
 */
export function collectHiddenRevolutAccounts(rows: unknown[], knownIds: Iterable<string>) {
  const known = new Set(knownIds);
  const found = new Map<string, HiddenRevolutClue>();
  for (const raw of rows) {
    for (const leg of legsOf(raw)) {
      if (known.has(leg.id)) continue;
      const clue = found.get(leg.id);
      if (!clue) {
        if (found.size >= HIDDEN_ACCOUNT_CAP) continue;
        found.set(leg.id, {
          descriptions: leg.description ? [leg.description] : [],
          balance: leg.balance,
          currency: leg.balance == null ? null : leg.currency,
        });
        continue;
      }
      if (leg.description) clue.descriptions.push(leg.description);
      if (clue.balance == null && leg.balance != null) {
        clue.balance = leg.balance;
        clue.currency = leg.currency;
      }
    }
  }
  return found;
}

/**
 * Poche absente de la liste. L’appel compte par compte prime.
 * S’il échoue, le solde reste celui de la dernière jambe synchronisée.
 */
export function revolutAccountFromHiddenClue(
  id: string,
  clue: HiddenRevolutClue,
  fetched: RevolutAccountRow | null
): RevolutAccountRow | null {
  if (fetched) return withRevolutPocketName(fetched, clue.descriptions);
  if (clue.balance == null || !clue.currency) return null;
  return withRevolutPocketName(
    {
      id,
      currency: clue.currency,
      state: "active",
      balance: clue.balance,
      account_type: "savings",
    },
    clue.descriptions
  );
}

/** Comptes listés, plus les poches cachées. Le chargeur des soldes s’appuie là-dessus. */
export function revolutAccountsForBalances(
  listed: RevolutAccountRow[],
  clues: ReadonlyMap<string, HiddenRevolutClue>,
  fetched: ReadonlyMap<string, RevolutAccountRow | null>
) {
  const hidden = [...clues.entries()].flatMap(([id, clue]) => {
    const row = revolutAccountFromHiddenClue(id, clue, fetched.get(id) ?? null);
    return row ? [row] : [];
  });
  return [...listed.map((account) => withRevolutPocketName(account)), ...hidden];
}

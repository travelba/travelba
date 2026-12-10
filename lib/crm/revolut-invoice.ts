import { mb3mReadInvoiceCustomer } from "@/lib/crm/mb3m";

/**
 * Numéro de facture cité par un virement, puis fiche CRM via les tables locales
 * et, seulement si elles ne l’ont pas, une lecture MB3M. Rien n’est écrit.
 */

const MARKER =
  /(?:^|[^a-z0-9])(?:factures?|facts?|fac|invoices?|inv|n\s*[°º])\s*[:.\-]*\s*0*([1-9]\d{2,7})(?!\d)/gi;
const PADDED = /(?:^|[^\d])(0\d{3,7})(?!\d)/g;

export function canonicalInvoiceNumber(value: string | null | undefined) {
  const digits = String(value || "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");
  return /^[1-9]\d{2,7}$/.test(digits) ? digits : null;
}

/** FAC, FACT, FACTURE, INV, N°, ou un numéro qui commence par zéro. 002296 et 2296 sont le même. */
export function invoiceNumbersIn(text: string | null | undefined) {
  const source = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const found = new Set<string>();
  for (const match of source.matchAll(MARKER)) {
    const number = canonicalInvoiceNumber(match[1]);
    if (number) found.add(number);
  }
  for (const match of source.matchAll(PADDED)) {
    const number = canonicalInvoiceNumber(match[1]);
    if (number) found.add(number);
  }
  return [...found];
}

export type StoredMb3mInvoice = {
  number: string;
  customerUid?: string | null;
  customerId?: string | null;
  billingCompanyId?: string | null;
  realm?: string | null;
};

export type Mb3mPartyLink = {
  customerId: string;
  billingCompanyId: string | null;
  mb3mUid: string;
  realm: string;
};

export type InvoiceCustomer = {
  customerId: string;
  billingCompanyId: string | null;
};

const PRODUCTION = "production";

function partyFor(uid: string, parties: Mb3mPartyLink[], realm?: string | null) {
  const rows = parties.filter((party) => party.mb3mUid === uid);
  if (!rows.length) return null;
  const wanted = realm || PRODUCTION;
  const preferred = rows.filter((party) => party.realm === wanted);
  const pool = preferred.length ? preferred : rows.filter((party) => party.realm === PRODUCTION);
  const chosen = pool.length ? pool : rows;
  const customers = new Set(chosen.map((party) => party.customerId));
  if (customers.size !== 1) return null;
  return chosen.find((party) => party.billingCompanyId) || chosen[0];
}

/**
 * Tables locales d’abord. « ambiguous » : deux fiches, on ne choisit pas.
 * null : rien de local, l’appelant peut lire MB3M.
 */
export function resolveStoredInvoice(
  number: string,
  rows: StoredMb3mInvoice[],
  parties: Mb3mPartyLink[]
): InvoiceCustomer | "ambiguous" | null {
  const hits = rows.filter((row) => canonicalInvoiceNumber(row.number) === number);
  if (!hits.length) return null;
  const production = hits.filter((row) => (row.realm || PRODUCTION) === PRODUCTION);
  const pool = production.length ? production : hits;
  const resolved: InvoiceCustomer[] = [];
  for (const row of pool) {
    if (row.customerUid) {
      const party = partyFor(row.customerUid, parties, row.realm);
      if (party) {
        resolved.push({
          customerId: party.customerId,
          billingCompanyId: party.billingCompanyId || row.billingCompanyId || null,
        });
        continue;
      }
    }
    if (row.customerId) {
      resolved.push({ customerId: row.customerId, billingCompanyId: row.billingCompanyId || null });
    }
  }
  const ids = new Set(resolved.map((item) => item.customerId));
  if (ids.size > 1) return "ambiguous";
  if (ids.size === 1) return resolved.find((item) => item.billingCompanyId) || resolved[0];
  return null;
}

export async function resolveInvoiceNumbers(
  numbers: string[],
  rows: StoredMb3mInvoice[],
  parties: Mb3mPartyLink[],
  readRemote?: (number: string) => Promise<string | null>,
  partiesForUid?: (uids: string[]) => Promise<Mb3mPartyLink[]>
) {
  const out = new Map<string, InvoiceCustomer>();
  const pending: string[] = [];
  for (const number of numbers) {
    const found = resolveStoredInvoice(number, rows, parties);
    if (found === "ambiguous") continue;
    if (found) {
      out.set(number, found);
      continue;
    }
    pending.push(number);
  }
  if (!readRemote || !pending.length) return out;
  const remote: { number: string; uid: string }[] = [];
  for (const number of pending.slice(0, 8)) {
    try {
      const uid = (await readRemote(number))?.trim();
      if (uid) remote.push({ number, uid });
    } catch {
      // Une lecture impossible laisse la proposition par le nom.
    }
  }
  const extra = partiesForUid && remote.length ? await partiesForUid(remote.map((item) => item.uid)) : [];
  const all = [...parties, ...(extra || [])];
  for (const item of remote) {
    const party = partyFor(item.uid, all, PRODUCTION);
    if (!party) continue;
    out.set(item.number, { customerId: party.customerId, billingCompanyId: party.billingCompanyId });
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvoiceAdmin = { from: (table: string) => any };

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

async function rowsOf(query: Promise<{ data?: unknown; error?: { message?: string } | null }>) {
  try {
    const { data, error } = await query;
    if (error) return [];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function numberFilter(column: string, numbers: string[]) {
  return numbers.map((number) => `${column}.ilike.%${number}%`).join(",");
}

async function loadParties(admin: InvoiceAdmin, uids: string[]): Promise<Mb3mPartyLink[]> {
  const unique = [...new Set(uids.map((uid) => uid.trim()).filter(Boolean))];
  if (!unique.length) return [];
  const data = await rowsOf(
    admin.from("crm_mb3m_parties").select("customer_id, billing_company_id, mb3m_uid, realm").in("mb3m_uid", unique)
  );
  return (data as { customer_id?: string; billing_company_id?: string | null; mb3m_uid?: string; realm?: string }[]).flatMap(
    (row) => {
      const customerId = text(row.customer_id);
      const mb3mUid = text(row.mb3m_uid);
      if (!customerId || !mb3mUid) return [];
      return [
        {
          customerId,
          billingCompanyId: text(row.billing_company_id) || null,
          mb3mUid,
          realm: text(row.realm) || PRODUCTION,
        },
      ];
    }
  );
}

async function loadStored(admin: InvoiceAdmin, numbers: string[]): Promise<StoredMb3mInvoice[]> {
  const filter = numberFilter("piece_number", numbers);
  const groupedFilter = numberFilter("mb3m_piece_number", numbers);
  const [pieces, accounts, grouped] = await Promise.all([
    rowsOf(
      admin.from("crm_mb3m_pieces").select("piece_number, customer_uid, booking_id, realm").or(filter).limit(40)
    ),
    rowsOf(
      admin
        .from("crm_mb3m_account_invoices")
        .select("piece_number, customer_id, billing_company_id, customer_uid, realm")
        .or(filter)
        .limit(40)
    ),
    rowsOf(
      admin
        .from("crm_grouped_invoices")
        .select("mb3m_piece_number, customer_id, billing_company_id, mb3m_customer_uid")
        .or(groupedFilter)
        .limit(40)
    ),
  ]);
  const bookingIds = [
    ...new Set(
      (pieces as { booking_id?: string | null }[]).map((row) => text(row.booking_id)).filter(Boolean)
    ),
  ];
  const bookings = bookingIds.length
    ? await rowsOf(
        admin
          .from("crm_bookings")
          .select("id, customer_id, billing_customer_id, billing_company_id")
          .in("id", bookingIds)
      )
    : [];
  const byBooking = new Map<string, { customerId: string; billingCompanyId: string | null }>();
  for (const row of bookings as {
    id?: string;
    customer_id?: string | null;
    billing_customer_id?: string | null;
    billing_company_id?: string | null;
  }[]) {
    const id = text(row.id);
    const customerId = text(row.billing_customer_id) || text(row.customer_id);
    if (id && customerId) {
      byBooking.set(id, { customerId, billingCompanyId: text(row.billing_company_id) || null });
    }
  }
  const stored: StoredMb3mInvoice[] = [];
  for (const row of pieces as {
    piece_number?: string | null;
    customer_uid?: string | null;
    booking_id?: string | null;
    realm?: string | null;
  }[]) {
    const number = text(row.piece_number);
    if (!canonicalInvoiceNumber(number)) continue;
    const booking = text(row.booking_id) ? byBooking.get(text(row.booking_id)) : undefined;
    stored.push({
      number,
      customerUid: text(row.customer_uid) || null,
      customerId: booking?.customerId || null,
      billingCompanyId: booking?.billingCompanyId || null,
      realm: text(row.realm) || PRODUCTION,
    });
  }
  for (const row of accounts as {
    piece_number?: string | null;
    customer_id?: string | null;
    billing_company_id?: string | null;
    customer_uid?: string | null;
    realm?: string | null;
  }[]) {
    const number = text(row.piece_number);
    if (!canonicalInvoiceNumber(number)) continue;
    stored.push({
      number,
      customerUid: text(row.customer_uid) || null,
      customerId: text(row.customer_id) || null,
      billingCompanyId: text(row.billing_company_id) || null,
      realm: text(row.realm) || PRODUCTION,
    });
  }
  for (const row of grouped as {
    mb3m_piece_number?: string | null;
    customer_id?: string | null;
    billing_company_id?: string | null;
    mb3m_customer_uid?: string | null;
  }[]) {
    const number = text(row.mb3m_piece_number);
    if (!canonicalInvoiceNumber(number)) continue;
    stored.push({
      number,
      customerUid: text(row.mb3m_customer_uid) || null,
      customerId: text(row.customer_id) || null,
      billingCompanyId: text(row.billing_company_id) || null,
      realm: PRODUCTION,
    });
  }
  return stored;
}

/** Lit les pièces locales, puis MB3M en lecture seule pour les numéros absents. */
export async function loadInvoiceHints(
  admin: InvoiceAdmin,
  numbers: string[],
  readRemote: (number: string) => Promise<string | null> = mb3mReadInvoiceCustomer
) {
  const unique = [...new Set(numbers.map((number) => canonicalInvoiceNumber(number)).filter((number): number is string => Boolean(number)))];
  if (!unique.length) return new Map<string, InvoiceCustomer>();
  const stored = await loadStored(admin, unique);
  const parties = await loadParties(
    admin,
    stored.map((row) => row.customerUid || "")
  );
  const known = new Set(parties.map((party) => party.mb3mUid));
  return resolveInvoiceNumbers(unique, stored, parties, readRemote, async (uids) => {
    const missing = uids.filter((uid) => !known.has(uid));
    return loadParties(admin, missing);
  });
}

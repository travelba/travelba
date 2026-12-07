import { collapseLegalForms, matchTokens, normalizeMatchText, stemCompanyToken, tokensSpell } from "@/lib/crm/revolut-match";
import {
  activeMembership,
  roundCompanyMoney,
  sharedCompanyStatement,
  type SharedLine,
  type SharedMember,
  type SharedRole,
} from "@/lib/crm/shared-company";

/**
 * Crédit d’un virement sur le compte société partagé.
 * La société est proposée avant les personnes. Rien n’est créé à l’encaissement.
 */

const LEGAL_SUFFIX = new Set([
  "ltd",
  "limited",
  "sas",
  "sarl",
  "sa",
  "sasu",
  "eurl",
  "gmbh",
  "inc",
  "llc",
  "bv",
  "ag",
  "spa",
  "plc",
  "se",
  "co",
  "company",
]);

export const COMPANY_ACCOUNT_OPTION = "Sans dossier (crédit au compte)";
export const COMPANY_TO_CREATE = "Compte société à créer";

export type CreditCompanyMember = {
  customerId: string;
  name: string;
  role: SharedRole;
  leftAt?: string | null;
};

export type CreditCompany = {
  id: string;
  legalName: string;
  siret: string | null;
  members: CreditCompanyMember[];
};

export type CreditCompanyOption = {
  id: string;
  legalName: string;
  siret: string | null;
  label: string;
  search: string;
};

export type BillingNameHint = {
  customerId: string;
  legalName: string;
  siret: string | null;
  sharedCompanyId?: string | null;
};

export type CompanyMatchReason = "siret" | "company_name" | "member_name";

export type CompanyMatch = {
  companyId: string;
  score: number;
  reason: CompanyMatchReason;
};

export type PendingCompany = {
  legalName: string;
  ficheCount: number;
  detail: string;
};

export type CreditChoice = { kind: "company" | "person"; id: string };

export type CompanyPreviewPerson = {
  id: string;
  name: string;
  companyRole: string | null;
  companyName?: string | null;
};

export type CompanyPreviewBooking = {
  reference: string;
  title: string;
  customerId: string;
  payerKind: string | null;
  archived?: boolean;
};

export type CompanyPreviewLine = {
  customerId: string;
  direction: "credit" | "debit";
  amount: number;
  status?: string | null;
  payerKind?: string | null;
  currency?: string | null;
};

export type CompanyAccountPreview = {
  legalName: string;
  siret: string | null;
  status: "a_creer" | "deja" | "introuvable";
  fiches: { customerId: string; name: string; companyRole: string | null }[];
  coAdmins: { customerId: string; name: string; proposedRole: "admin_payeur" | "co_admin" }[];
  membres: { customerId: string; name: string }[];
  dossiers: { reference: string; title: string; customerId: string; archived: boolean }[];
  encours: { currency: string; debits: number; credits: number; net: number; aPrelever: number };
  /** Les dossiers restent des dossiers. */
  mergesBookings: false;
  mergesCustomers: false;
  writes: false;
};

export function companyTokens(value: string | null | undefined) {
  return matchTokens(collapseLegalForms(value)).filter((token) => !LEGAL_SUFFIX.has(token));
}

export function companyNameKey(value: string | null | undefined) {
  return companyTokens(value).join("");
}

/** Même clé, avec energies → energy et un pluriel simple retiré. */
export function companyLooseKey(value: string | null | undefined) {
  return companyTokens(value).map(stemCompanyToken).join("");
}

/**
 * exact : les mots collés sont ceux de la société.
 * loose : une variante singulier/pluriel, un peu moins sûre.
 */
export function rankCompanyName(tokens: string[], name: string | null | undefined): "exact" | "loose" | null {
  const exact = companyNameKey(name);
  if (exact.length >= 3 && tokensSpell(tokens, exact)) return "exact";
  const loose = companyLooseKey(name);
  if (loose.length >= 3 && tokensSpell(tokens.map(stemCompanyToken), loose)) return "loose";
  return null;
}

export function sharedCompanyPickLabel(company: Pick<CreditCompany, "legalName" | "members">) {
  const admins = company.members.filter(
    (member) => activeMembership(member) && (member.role === "admin_payeur" || member.role === "co_admin")
  );
  const names = admins.map((member) => member.name.trim()).filter(Boolean);
  if (!names.length) return company.legalName.trim() || "Société";
  const word =
    admins.length > 0 && admins.every((member) => member.role === "co_admin") ? "co-admins" : "admins";
  return `${company.legalName.trim()} · ${word} : ${names.join(", ")}`;
}

export function toCreditCompanyOption(company: CreditCompany): CreditCompanyOption {
  const names = company.members
    .filter((member) => activeMembership(member))
    .map((member) => member.name.trim())
    .filter(Boolean);
  return {
    id: company.id,
    legalName: company.legalName.trim() || "Société",
    siret: company.siret,
    label: sharedCompanyPickLabel(company),
    search: [company.legalName, company.siret, ...names].filter(Boolean).join(" "),
  };
}

function haystackOf(text: string) {
  return matchTokens(collapseLegalForms(text));
}

function siretInText(text: string, siret: string | null) {
  const key = String(siret || "").replace(/\D/g, "");
  if (key.length < 9) return false;
  return text.replace(/\D/g, "").includes(key);
}

export function matchTransferToCompanies(text: string, companies: CreditCompany[]): CompanyMatch[] {
  const tokens = haystackOf(text);
  const matches: CompanyMatch[] = [];
  for (const company of companies) {
    if (siretInText(text, company.siret)) {
      matches.push({ companyId: company.id, score: 100, reason: "siret" });
      continue;
    }
    const rank = rankCompanyName(tokens, company.legalName);
    if (rank) {
      matches.push({ companyId: company.id, score: rank === "exact" ? 98 : 94, reason: "company_name" });
      continue;
    }
    const memberHit = company.members.some((member) => {
      if (!activeMembership(member)) return false;
      const parts = member.name.trim().split(/\s+/);
      const first = normalizeMatchText(parts[0]);
      const last = normalizeMatchText(parts[parts.length - 1]);
      if (first && last && first.length >= 2 && last.length >= 2) {
        if (tokensSpell(tokens, `${first}${last}`) || tokensSpell(tokens, `${last}${first}`)) return true;
      }
      return last.length >= 4 && tokensSpell(tokens, last);
    });
    if (memberHit) matches.push({ companyId: company.id, score: 90, reason: "member_name" });
  }
  return matches.sort((a, b) => b.score - a.score || a.companyId.localeCompare(b.companyId));
}

export function pendingSharedCompany(
  text: string,
  companies: CreditCompany[],
  billing: BillingNameHint[]
): PendingCompany | null {
  const matched = new Set(matchTransferToCompanies(text, companies).map((match) => match.companyId));
  const covered = new Set<string>();
  for (const company of companies) {
    if (!matched.has(company.id)) continue;
    const key = companyNameKey(company.legalName);
    const loose = companyLooseKey(company.legalName);
    if (key) covered.add(key);
    if (loose) covered.add(loose);
    const siret = String(company.siret || "").replace(/\D/g, "");
    if (siret) covered.add(siret);
  }
  const tokens = haystackOf(text);
  const groups = new Map<string, { legalName: string; customers: Set<string> }>();
  for (const row of billing) {
    const key = companyLooseKey(row.legalName);
    if (key.length < 3 || !rankCompanyName(tokens, row.legalName)) continue;
    if (row.sharedCompanyId && companies.some((company) => company.id === row.sharedCompanyId)) continue;
    const siret = String(row.siret || "").replace(/\D/g, "");
    if (covered.has(key) || covered.has(companyNameKey(row.legalName)) || (siret && covered.has(siret))) continue;
    const group = groups.get(key) || { legalName: row.legalName.trim(), customers: new Set<string>() };
    if (row.legalName.trim().length > group.legalName.length) group.legalName = row.legalName.trim();
    group.customers.add(row.customerId);
    groups.set(key, group);
  }
  const best = [...groups.values()].sort(
    (a, b) => b.customers.size - a.customers.size || b.legalName.length - a.legalName.length
  )[0];
  if (!best) return null;
  const ficheCount = best.customers.size;
  const fiches = ficheCount > 1 ? `${ficheCount} fiches` : "1 fiche";
  return {
    legalName: best.legalName,
    ficheCount,
    detail: `${best.legalName} · ${fiches}. ${COMPANY_TO_CREATE}. Rien n’est créé à l’encaissement.`,
  };
}

export function companyMatchesQuery(search: string, query: string) {
  const tokens = matchTokens(query);
  if (!tokens.length) return true;
  const haystack = matchTokens(search);
  return tokens.every((token) => haystack.includes(token) || tokensSpell(haystack, token));
}

/**
 * Société partagée d’abord, sinon l’unique personne fiable.
 * « Compte société à créer » ne bloque pas cette personne : le message reste une information.
 */
export function initialCreditChoice(input: {
  picked?: CreditChoice | null;
  companyIds: string[];
  personId?: string | null;
}): CreditChoice | null {
  if (input.picked?.id) return input.picked;
  if (input.companyIds.length === 1) return { kind: "company", id: input.companyIds[0] };
  if (input.personId) return { kind: "person", id: input.personId };
  return null;
}

export function isSharedCompanyCredit(row: {
  direction?: string | null;
  company_id?: string | null;
  payer_kind?: string | null;
}) {
  return row.direction === "credit" && Boolean(row.company_id) && row.payer_kind === "company";
}

function postedNet(
  rows: { direction?: string | null; amount?: number | string | null; status?: string | null; currency?: string | null; company_id?: string | null; payer_kind?: string | null }[],
  currency: string,
  excludeSharedCredits: boolean
) {
  let net = 0;
  for (const row of rows) {
    if (row.status && row.status !== "posted") continue;
    if ((row.currency || "EUR").toUpperCase() !== currency.toUpperCase()) continue;
    if (excludeSharedCredits && isSharedCompanyCredit(row)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) continue;
    net += row.direction === "credit" ? amount : -amount;
  }
  return roundCompanyMoney(net);
}

/**
 * Le solde personne ne compte pas le crédit société.
 * Si la vue l’inclut encore, on le retire. Si la vue l’a déjà exclu, on ne le retire pas deux fois.
 */
export function alignPersonalBalance(
  viewBalance: number,
  rows: { direction?: string | null; amount?: number | string | null; status?: string | null; currency?: string | null; company_id?: string | null; payer_kind?: string | null }[],
  currency: string
) {
  const view = roundCompanyMoney(Number(viewBalance) || 0);
  const all = postedNet(rows, currency, false);
  const personal = postedNet(rows, currency, true);
  if (Math.abs(view - all) <= 0.001) return personal;
  if (Math.abs(view - personal) <= Math.abs(view - all)) return view;
  return personal;
}

export function sharedCompanyCreditFields(input: {
  customerId: string;
  companyId: string;
  bookingId?: string | null;
  amount: number;
  currency: string;
}) {
  return {
    customer_id: input.customerId,
    company_id: input.companyId,
    booking_id: input.bookingId || null,
    payer_kind: "company" as const,
    billing_company_id: null,
    direction: "credit" as const,
    kind: "transfer" as const,
    amount: input.amount,
    currency: input.currency,
    status: "posted" as const,
  };
}

export type CompanyStay = {
  id: string;
  customer_id: string;
  payer_kind?: string | null;
  company_id?: string | null;
  archived_at?: string | null;
  status?: string | null;
};

/** Dossiers société des membres. Un dossier particulier reste à la personne. Rien n’est fusionné. */
export function bookingsOfSharedCompany<T extends CompanyStay>(rows: T[], companyId: string, memberIds: string[]) {
  const members = new Set(memberIds);
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!row.id || seen.has(row.id)) return false;
    if (row.archived_at || row.status === "cancelled") return false;
    if (row.payer_kind === "personal") return false;
    const attached = row.company_id === companyId || (members.has(row.customer_id) && row.payer_kind === "company");
    if (!attached) return false;
    seen.add(row.id);
    return true;
  });
}

export function payerMember<T extends Pick<SharedMember, "customerId" | "role" | "leftAt"> & { name?: string | null }>(
  members: T[]
): T | null {
  const active = members.filter((member) => activeMembership(member));
  const payers = active.filter((member) => member.role === "admin_payeur");
  const pool = payers.length ? payers : active.filter((member) => member.role === "co_admin");
  if (!pool.length) return null;
  return [...pool].sort((a, b) => (a.name || "").localeCompare(b.name || "", "fr") || a.customerId.localeCompare(b.customerId))[0];
}

export function ledgerVisibleTo<T extends { id: string; customer_id: string; booking_id?: string | null; direction?: string | null; company_id?: string | null; payer_kind?: string | null }>(input: {
  role: SharedRole | null;
  viewerId: string;
  ownBookingIds: string[];
  ownRows: T[];
  companyRows: T[];
}) {
  if (input.role === "membre") {
    const allowed = new Set(input.ownBookingIds);
    return input.ownRows.filter((row) => row.customer_id === input.viewerId && Boolean(row.booking_id) && allowed.has(row.booking_id || ""));
  }
  if (input.role !== "admin_payeur" && input.role !== "co_admin") return input.ownRows;
  const seen = new Set<string>();
  const rows: T[] = [];
  for (const row of [...input.ownRows, ...input.companyRows.filter((row) => isSharedCompanyCredit(row))]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  return rows;
}

export function companyCollectionAfterCredit(input: {
  companyId: string;
  members: SharedMember[];
  lines: SharedLine[];
}) {
  return sharedCompanyStatement(input);
}

function peopleNamed(people: CompanyPreviewPerson[], ids: Set<string>) {
  return [...ids].flatMap((id) => {
    const person = people.find((row) => row.id === id);
    return person ? [person] : [];
  });
}

/**
 * Aperçu de création. Aucune écriture : les dossiers restent séparés.
 * Les admins société déjà en fiche sont proposés co-admins (un seul devient admin payeur).
 */
export function previewSharedCompanyAccount(input: {
  names: string[];
  siret?: string | null;
  billing: BillingNameHint[];
  people: CompanyPreviewPerson[];
  bookings: CompanyPreviewBooking[];
  lines: CompanyPreviewLine[];
  existing: { id: string; legalName: string; siret: string | null }[];
}): CompanyAccountPreview {
  const keys = new Set(input.names.map((name) => companyNameKey(name)).filter((key) => key.length >= 3));
  const siret = String(input.siret || "").replace(/\D/g, "");
  const customerIds = new Set<string>();
  let legalName = input.names.map((name) => name.trim()).find(Boolean) || "Société";
  let foundSiret: string | null = siret || null;
  for (const row of input.billing) {
    const key = companyNameKey(row.legalName);
    const rowSiret = String(row.siret || "").replace(/\D/g, "");
    if (!keys.has(key) && !(siret && rowSiret === siret)) continue;
    customerIds.add(row.customerId);
    if (row.legalName.trim().length > legalName.length) legalName = row.legalName.trim();
    if (!foundSiret && rowSiret) foundSiret = rowSiret;
  }
  for (const person of input.people) {
    if (customerIds.has(person.id)) continue;
    if (keys.has(companyNameKey(person.companyName))) customerIds.add(person.id);
  }
  const existing = input.existing.find((company) => {
    if (foundSiret && String(company.siret || "").replace(/\D/g, "") === foundSiret) return true;
    return keys.has(companyNameKey(company.legalName));
  });
  const fiches = peopleNamed(input.people, customerIds).map((person) => ({
    customerId: person.id,
    name: person.name,
    companyRole: person.companyRole,
  }));
  const admins = fiches.filter((person) => person.companyRole === "admin");
  const coAdmins = admins.map((person) => ({
    customerId: person.customerId,
    name: person.name,
    proposedRole: (admins.length === 1 ? "admin_payeur" : "co_admin") as "admin_payeur" | "co_admin",
  }));
  const membres = fiches
    .filter((person) => person.companyRole === "member")
    .map((person) => ({ customerId: person.customerId, name: person.name }));
  const dossiers = input.bookings
    .filter((booking) => customerIds.has(booking.customerId) && booking.payerKind === "company")
    .map((booking) => ({
      reference: booking.reference,
      title: booking.title,
      customerId: booking.customerId,
      archived: Boolean(booking.archived),
    }));
  let debits = 0;
  let credits = 0;
  for (const line of input.lines) {
    if (!customerIds.has(line.customerId) || (line.status && line.status !== "posted")) continue;
    if (line.payerKind !== "company") continue;
    const amount = Number(line.amount);
    if (!Number.isFinite(amount)) continue;
    if (line.direction === "credit") credits = roundCompanyMoney(credits + amount);
    else debits = roundCompanyMoney(debits + amount);
  }
  const net = roundCompanyMoney(credits - debits);
  return {
    legalName: existing?.legalName || legalName,
    siret: foundSiret,
    status: !customerIds.size ? "introuvable" : existing ? "deja" : "a_creer",
    fiches,
    coAdmins,
    membres,
    dossiers,
    encours: { currency: "EUR", debits, credits, net, aPrelever: roundCompanyMoney(Math.max(0, debits - credits)) },
    mergesBookings: false,
    mergesCustomers: false,
    writes: false,
  };
}

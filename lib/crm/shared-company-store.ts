import "server-only";
import { recordAgencyJournal, recordClientPayAlert } from "@/lib/crm/agency-log";
import { missingDbColumn, queryWithOptionalColumn } from "@/lib/crm/optional-column";
import { isSepaLockId, SEPA_PENDING_TITLE } from "@/lib/crm/sepa-hold";
import { customerFullName } from "@/lib/crm/types";
import { bookingsOfSharedCompany, payerMember } from "@/lib/crm/shared-company-credit";
import { companySignedBalance } from "@/lib/crm/shared-company-ledger";
import {
  activeMembership,
  canManageSharedCompany,
  mandateLabel,
  parseSharedRole,
  payerForNewStay,
  planIbanChange,
  publicSharedCompany,
  resolveMemberById,
  sharedCompanyStatement,
  type CompanyStatement,
  type MandateStatus,
  type SharedCompanyPublic,
  type SharedLine,
  type SharedMember,
  type SharedRole,
} from "@/lib/crm/shared-company";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

const MISSING = new Set(["42P01", "PGRST205"]);

type MemberRow = {
  company_id: string;
  customer_id: string;
  role: string;
  spending_cap?: number | null;
  joined_at?: string | null;
  left_at?: string | null;
};

type CompanyRow = {
  id: string;
  legal_name: string;
  siret?: string | null;
  iban?: string | null;
  iban_last4?: string | null;
  mandate_status?: string | null;
};

export function missingSharedTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  if (error.code && MISSING.has(error.code)) return true;
  const message = error.message || "";
  return /crm_compan(y|ies)/i.test(message) && /does not exist|schema cache|could not find/i.test(message);
}

function asRole(value: string | null | undefined): SharedRole | null {
  return parseSharedRole(value);
}

function asMandate(value: string | null | undefined): MandateStatus | null {
  if (value === "active" || value === "revoked" || value === "failed") return value;
  return null;
}

function toMember(row: MemberRow, name?: string | null): SharedMember {
  return {
    customerId: row.customer_id,
    companyId: row.company_id,
    role: asRole(row.role) || "membre",
    name,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    spendingCap: row.spending_cap,
  };
}

async function namesOf(admin: Admin, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const names = new Map<string, string>();
  if (!unique.length) return names;
  const { data, error } = await admin.from("crm_customers").select("id, first_name, last_name").in("id", unique);
  if (error) return names;
  for (const row of (data || []) as { id: string; first_name?: string | null; last_name?: string | null }[]) {
    names.set(row.id, customerFullName({ first_name: row.first_name || "", last_name: row.last_name || "" }));
  }
  return names;
}

export async function listMemberships(admin: Admin, customerId: string) {
  const { data, error } = await admin
    .from("crm_company_members")
    .select("company_id, customer_id, role, spending_cap, joined_at, left_at")
    .eq("customer_id", customerId);
  if (error) {
    if (missingSharedTable(error)) return [] as MemberRow[];
    return [] as MemberRow[];
  }
  return (data || []) as MemberRow[];
}

/** Active, sinon parti, sinon aucune. La table absente ne change pas les dossiers. */
export async function sharedMembershipState(admin: Admin, customerId: string) {
  const rows = await listMemberships(admin, customerId);
  const active = rows.find((row) => activeMembership({ leftAt: row.left_at }));
  if (active) return { membership: "active" as const, companyId: active.company_id };
  if (rows.some((row) => row.left_at)) return { membership: "departed" as const, companyId: null };
  return { membership: "none" as const, companyId: null };
}

export function applySharedPayer<T extends { payer_kind: "company" | "personal"; billing_company_id: string | null }>(
  payer: T,
  input: { explicit: "company" | "personal" | null; state: { membership: "active" | "departed" | "none"; companyId: string | null } }
) {
  const next = payerForNewStay({
    explicit: input.explicit,
    suggested: payer.payer_kind,
    membership: input.state.membership,
    companyId: input.state.companyId,
  });
  if (next.payerKind === "personal") {
    return { ...payer, payer_kind: "personal" as const, billing_company_id: null, company_id: null as string | null };
  }
  return { ...payer, payer_kind: "company" as const, company_id: next.companyId };
}

async function companyRows(admin: Admin, ids: string[], withIban: boolean) {
  if (!ids.length) return [] as CompanyRow[];
  const columns =
    "id, legal_name, siret, iban_last4, mandate_status" + (withIban ? ", iban" : "");
  const { data, error } = await admin.from("crm_companies").select(columns).in("id", ids);
  if (error && withIban && missingDbColumn(error, "iban")) {
    const again = await admin.from("crm_companies").select("id, legal_name, siret, iban_last4, mandate_status").in("id", ids);
    if (again.error) return [] as CompanyRow[];
    return (again.data || []) as CompanyRow[];
  }
  if (error) return [] as CompanyRow[];
  return (data || []) as CompanyRow[];
}

export async function staffCompanyViews(admin: Admin, customerId: string) {
  const rows = await listMemberships(admin, customerId);
  const companyIds = [...new Set(rows.map((row) => row.company_id))];
  const views = [];
  for (const companyId of companyIds) {
    const { data: memberRows, error } = await admin
      .from("crm_company_members")
      .select("company_id, customer_id, role, spending_cap, joined_at, left_at")
      .eq("company_id", companyId);
    if (error || !memberRows?.length) continue;
    const names = await namesOf(admin, (memberRows as MemberRow[]).map((row) => row.customer_id));
    const members = (memberRows as MemberRow[]).map((row) => toMember(row, names.get(row.customer_id)));
    const companies = await companyRows(admin, [companyId], false);
    const company = companies[0];
    if (!company) continue;
    const lines = await linesOf(admin, companyId, members.map((member) => member.customerId));
    const statement = sharedCompanyStatement({ companyId, members, lines });
    views.push({
      id: company.id,
      legalName: company.legal_name,
      siret: company.siret || null,
      ibanLast4: company.iban_last4 || null,
      mandateLabel: mandateLabel(asMandate(company.mandate_status)),
      encours: statement.amount,
      signedBalance: companySignedBalance(statement),
      currency: statement.currency,
      members: statement.byMember.flatMap((member) => {
        const source = members.find((row) => row.customerId === member.customerId);
        if (!source) return [];
        return [{ ...member, role: source.role }];
      }),
    });
  }
  return views;
}

export async function listSharedForCustomer(admin: Admin, customerId: string): Promise<SharedCompanyPublic[]> {
  const rows = await listMemberships(admin, customerId);
  const active = rows.filter((row) => activeMembership({ leftAt: row.left_at }));
  if (!active.length) return [];
  const companies = await companyRows(admin, active.map((row) => row.company_id), false);
  return active.flatMap((row) => {
    const company = companies.find((item) => item.id === row.company_id);
    if (!company) return [];
    const role = asRole(row.role);
    const shown = publicSharedCompany({
      id: company.id,
      legalName: company.legal_name,
      siret: company.siret,
      role,
      iban: canManageSharedCompany(role) ? company.iban_last4 : null,
      mandate: asMandate(company.mandate_status),
    });
    return [shown];
  });
}

async function linesOf(admin: Admin, companyId: string, customerIds: string[]) {
  if (!customerIds.length) return [] as SharedLine[];
  const base = "customer_id, booking_id, direction, amount, status, currency, payer_kind, billing_company_id";
  const result = await queryWithOptionalColumn(
    (columns: string) => admin.from("crm_transactions").select(columns).in("customer_id", customerIds),
    base,
    "company_id"
  );
  if (result.error) return [] as SharedLine[];
  const rows = (result.data || []) as Record<string, unknown>[];
  const bookingIds = [...new Set(rows.map((row) => row.booking_id).filter(Boolean))] as string[];
  const bookingCompany = new Map<string, { company_id: string | null; payer_kind: string | null }>();
  if (bookingIds.length) {
    const bookings = await admin.from("crm_bookings").select("id, company_id, payer_kind").in("id", bookingIds);
    if (!bookings.error) {
      for (const booking of (bookings.data || []) as { id: string; company_id?: string | null; payer_kind?: string | null }[]) {
        bookingCompany.set(booking.id, {
          company_id: booking.company_id || null,
          payer_kind: booking.payer_kind || null,
        });
      }
    }
  }
  return rows.map((row): SharedLine => {
    const direction: "credit" | "debit" = row.direction === "credit" ? "credit" : "debit";
    const booking = row.booking_id ? bookingCompany.get(String(row.booking_id)) : undefined;
    const payerKind = (row.payer_kind as string | null) || null;
    const attached =
      (row.company_id as string | null) ||
      (payerKind !== "personal" && booking?.payer_kind !== "personal" ? booking?.company_id || null : null) ||
      (payerKind === "company" ? companyId : null);
    return {
      customerId: String(row.customer_id || ""),
      bookingId: (row.booking_id as string | null) || null,
      companyId: attached,
      direction,
      amount: row.amount as number,
      status: (row.status as string | null) || null,
      currency: (row.currency as string | null) || null,
      payerKind,
      billingCompanyId: (row.billing_company_id as string | null) || null,
    };
  });
}

export async function companyHold(admin: Admin, companyId: string) {
  const { data, error } = await admin
    .from("crm_transactions")
    .select("status, source, label, external_id, company_id")
    .eq("status", "pending")
    .eq("company_id", companyId);
  if (error) {
    if (missingDbColumn(error, "company_id") || missingSharedTable(error)) return false;
    return false;
  }
  return ((data || []) as { status?: string; source?: string; label?: string; external_id?: string }[]).some((row) => {
    const external = row.external_id || "";
    if (external.startsWith(`sepa-lock:company:${companyId}`)) return true;
    if (isSepaLockId(external) && external.includes(companyId)) return true;
    return row.source === "stripe" && (row.label || "").startsWith(SEPA_PENDING_TITLE);
  });
}

export async function loadSharedDesk(admin: Admin, companyId: string, viewerId: string) {
  const { data: memberRows, error } = await admin
    .from("crm_company_members")
    .select("company_id, customer_id, role, spending_cap, joined_at, left_at")
    .eq("company_id", companyId);
  if (error || !memberRows?.length) return null;
  const names = await namesOf(admin, (memberRows as MemberRow[]).map((row) => row.customer_id));
  const members = (memberRows as MemberRow[]).map((row) => toMember(row, names.get(row.customer_id)));
  const viewer = members.find((member) => member.customerId === viewerId && activeMembership(member));
  if (!viewer) return null;
  const companies = await companyRows(admin, [companyId], false);
  const company = companies[0];
  if (!company) return null;
  const lines = await linesOf(admin, companyId, members.map((member) => member.customerId));
  let statement = sharedCompanyStatement({ companyId, members, lines });
  if (viewer.role === "membre") {
    statement = {
      ...statement,
      byMember: statement.byMember.filter((row) => row.customerId === viewerId),
      amount: statement.byMember.find((row) => row.customerId === viewerId)?.expenses || 0,
      freeCredit: 0,
    };
  }
  const shown = publicSharedCompany({
    id: company.id,
    legalName: company.legal_name,
    siret: company.siret,
    role: viewer.role,
    iban: canManageSharedCompany(viewer.role) ? company.iban_last4 : null,
    mandate: asMandate(company.mandate_status),
    members: statement.byMember,
    encours: statement.amount,
    currency: statement.currency,
  });
  return { company: shown, statement };
}

/** Contexte serveur du prélèvement. `serverIban` ne doit pas être renvoyé au client. */
export async function loadSharedPayContext(admin: Admin, customerId: string) {
  const rows = await listMemberships(admin, customerId);
  const active = rows.find((row) => activeMembership({ leftAt: row.left_at }));
  if (!active) return null;
  const companies = await companyRows(admin, [active.company_id], true);
  const company = companies[0];
  if (!company) return null;
  const { data: team, error } = await admin
    .from("crm_company_members")
    .select("company_id, customer_id, role, joined_at, left_at")
    .eq("company_id", active.company_id);
  if (error) return null;
  const members = ((team || []) as MemberRow[]).map((row) => toMember(row));
  const lines = await linesOf(admin, active.company_id, members.map((member) => member.customerId));
  const statement = sharedCompanyStatement({ companyId: active.company_id, members, lines });
  const hold = await companyHold(admin, active.company_id);
  return {
    companyId: company.id,
    legalName: company.legal_name,
    role: asRole(active.role),
    mandate: asMandate(company.mandate_status),
    serverIban: company.iban || null,
    last4: company.iban_last4 || null,
    hold,
    statement,
  };
}

export async function saveSharedIban(
  admin: Admin,
  input: { companyId: string; customerId: string; iban: unknown }
) {
  const rows = await listMemberships(admin, input.customerId);
  const active = rows.find((row) => row.company_id === input.companyId && activeMembership({ leftAt: row.left_at }));
  const companies = await companyRows(admin, [input.companyId], false);
  const legalName = companies[0]?.legal_name || "Société";
  const plan = planIbanChange({ role: asRole(active?.role), iban: input.iban, legalName });
  if (!plan.ok) return plan;
  const { error } = await admin
    .from("crm_companies")
    .update({
      iban: plan.iban,
      mandate_status: null,
      stripe_payment_method_id: null,
      stripe_mandate_id: null,
      mandate_signed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.companyId);
  if (error) {
    if (missingSharedTable(error)) return { ok: false as const, status: 503, error: "Le compte société n’est pas encore en place." };
    return { ok: false as const, status: 400, error: "Le RIB n’a pas été enregistré." };
  }
  await recordAgencyJournal({
    staffId: null,
    action: "update",
    entityType: "finance",
    entityId: input.companyId,
    summary: plan.journal,
  });
  await recordClientPayAlert({ customerId: input.customerId, summary: plan.journal });
  return { ok: true as const, last4: plan.last4, mandateLabel: mandateLabel(null) };
}

export async function setSharedMember(
  admin: Admin,
  input: {
    companyId: string;
    customerId?: string | null;
    name?: string | null;
    role?: string | null;
    action: "ajouter" | "role" | "depart";
    spendingCap?: number | null;
  }
) {
  const customerId = (input.customerId || "").trim();
  if (input.name && !customerId) {
    return { ok: false as const, status: 400, error: "Indiquez l’identifiant de la fiche. Un homonyme ne se rattache pas par le nom." };
  }
  const found = resolveMemberById(
    customerId ? [{ customerId, companyId: input.companyId, role: "membre" }] : [],
    customerId
  );
  if (!found) return { ok: false as const, status: 400, error: "Indiquez l’identifiant de la fiche." };
  const { data: person, error: personError } = await admin.from("crm_customers").select("id").eq("id", customerId).maybeSingle();
  if (personError || !person) return { ok: false as const, status: 404, error: "Fiche introuvable." };
  const role = parseSharedRole(input.role) || "membre";
  if (input.action === "depart") {
    const { error } = await admin
      .from("crm_company_members")
      .update({ left_at: new Date().toISOString() })
      .eq("company_id", input.companyId)
      .eq("customer_id", customerId)
      .is("left_at", null);
    if (error) return { ok: false as const, status: 400, error: "Le départ n’a pas été enregistré." };
    return {
      ok: true as const,
      message: "Membre parti. Ses dossiers déjà à la société restent. Les nouveaux dossiers sont particuliers par défaut.",
    };
  }
  if (input.action === "role") {
    const { error } = await admin
      .from("crm_company_members")
      .update({ role, spending_cap: input.spendingCap ?? null })
      .eq("company_id", input.companyId)
      .eq("customer_id", customerId)
      .is("left_at", null);
    if (error) return { ok: false as const, status: 400, error: "Le rôle n’a pas été modifié." };
    return { ok: true as const, message: "Rôle mis à jour." };
  }
  const { error } = await admin.from("crm_company_members").insert({
    company_id: input.companyId,
    customer_id: customerId,
    role,
    spending_cap: input.spendingCap ?? null,
  });
  if (error && /duplicate|unique/i.test(String(error.message || ""))) {
    return { ok: false as const, status: 409, error: "Cette fiche est déjà membre de la société." };
  }
  if (error) return { ok: false as const, status: 400, error: "Le membre n’a pas été ajouté." };
  return { ok: true as const, message: "Membre ajouté par identifiant de fiche." };
}

export type CompanyEncoursRow = {
  id: string;
  legalName: string;
  ibanLast4: string | null;
  mandateLabel: string;
  currency: string;
  balance: number;
};

export async function listCompanyEncours(admin: Admin): Promise<CompanyEncoursRow[]> {
  const { data, error } = await admin.from("crm_companies").select("id, legal_name, iban_last4, mandate_status").order("legal_name");
  if (error) return [];
  const companies = (data || []) as CompanyRow[];
  if (!companies.length) return [];
  const balances = await admin.from("crm_company_balances").select("company_id, currency, balance");
  const nets = new Map<string, { currency: string; balance: number }>();
  if (!balances.error) {
    for (const row of (balances.data || []) as { company_id: string; currency?: string; balance?: number | string }[]) {
      nets.set(row.company_id, { currency: row.currency || "EUR", balance: Number(row.balance) || 0 });
    }
  }
  return companies.map((company) => {
    const net = nets.get(company.id);
    return {
      id: company.id,
      legalName: company.legal_name,
      ibanLast4: company.iban_last4 || null,
      mandateLabel: mandateLabel(asMandate(company.mandate_status)),
      currency: net?.currency || "EUR",
      balance: net?.balance || 0,
    };
  });
}

export async function stampSharedCompany(admin: Admin, externalId: string, companyId: string) {
  if (!externalId || !companyId) return;
  const { error } = await admin.from("crm_transactions").update({ company_id: companyId }).eq("external_id", externalId);
  if (error && !missingDbColumn(error, "company_id")) {
    console.error("[societe] rattachement", error.code || "update");
  }
}

export async function claimSharedCompanyLock(
  admin: Admin,
  input: { companyId: string; customerId: string; amount: number; currency: string }
) {
  const externalId = `sepa-lock:company:${input.companyId}`;
  const row = {
    customer_id: input.customerId,
    booking_id: null,
    payer_kind: "company" as const,
    direction: "credit" as const,
    kind: "transfer" as const,
    amount: input.amount,
    currency: input.currency.toUpperCase(),
    occurred_on: new Date().toISOString().slice(0, 10),
    label: "Verrou prélèvement",
    source: "stripe" as const,
    external_id: externalId,
    status: "pending" as const,
    company_id: input.companyId,
  };
  const inserted = await admin.from("crm_transactions").insert(row);
  if (!inserted.error) return true;
  if (missingDbColumn(inserted.error, "company_id")) {
    const { company_id: _ignored, ...without } = row;
    void _ignored;
    const again = await admin.from("crm_transactions").insert(without);
    return !again.error;
  }
  if (!/duplicate|unique/i.test(String(inserted.error.message || ""))) return false;
  const { data } = await admin
    .from("crm_transactions")
    .select("id, created_at, status")
    .eq("external_id", externalId)
    .maybeSingle();
  const created = Date.parse((data as { created_at?: string } | null)?.created_at || "");
  const fresh = (data as { status?: string } | null)?.status === "pending" && Number.isFinite(created) && Date.now() - created < 2 * 60 * 1000;
  if (fresh) return false;
  if ((data as { id?: string } | null)?.id) {
    await admin.from("crm_transactions").delete().eq("id", (data as { id: string }).id).eq("status", "pending");
  }
  const retry = await admin.from("crm_transactions").insert(row);
  return !retry.error;
}

export async function releaseSharedCompanyLock(admin: Admin, companyId: string) {
  await admin
    .from("crm_transactions")
    .delete()
    .eq("source", "stripe")
    .eq("external_id", `sepa-lock:company:${companyId}`)
    .eq("status", "pending");
}

export async function listCreditCompanies(admin: Admin) {
  const { data, error } = await admin.from("crm_companies").select("id, legal_name, siret").order("legal_name");
  if (error || !data?.length) return [];
  const companies = data as { id: string; legal_name: string; siret?: string | null }[];
  const ids = companies.map((company) => company.id);
  const { data: memberRows, error: memberError } = await admin
    .from("crm_company_members")
    .select("company_id, customer_id, role, spending_cap, joined_at, left_at")
    .in("company_id", ids);
  if (memberError) return [];
  const members = (memberRows || []) as MemberRow[];
  const names = await namesOf(admin, members.map((member) => member.customer_id));
  return companies.map((company) => ({
    id: company.id,
    legalName: company.legal_name,
    siret: company.siret || null,
    members: members
      .filter((member) => member.company_id === company.id)
      .map((member) => toMember(member, names.get(member.customer_id))),
  }));
}

export async function resolveSharedCredit(
  admin: Admin,
  input: { companyId: string; bookingId?: string | null }
) {
  const { data: company, error: companyError } = await admin
    .from("crm_companies")
    .select("id")
    .eq("id", input.companyId)
    .maybeSingle();
  if (companyError && missingSharedTable(companyError)) {
    return { ok: false as const, error: "Le compte société n’est pas encore en place." };
  }
  if (companyError || !company) {
    return { ok: false as const, error: "Compte société à créer. Rien n’est créé à l’encaissement." };
  }
  const { data: memberRows, error } = await admin
    .from("crm_company_members")
    .select("company_id, customer_id, role, joined_at, left_at")
    .eq("company_id", input.companyId);
  if (error) return { ok: false as const, error: "Les membres de la société ne sont pas lisibles." };
  const members = ((memberRows || []) as MemberRow[]).map((row) => toMember(row));
  const payer = payerMember(members);
  if (!payer) return { ok: false as const, error: "Cette société n’a pas d’admin pour porter le crédit." };
  const bookingId = (input.bookingId || "").trim();
  if (!bookingId) return { ok: true as const, customerId: payer.customerId };
  const loaded = await admin
    .from("crm_bookings")
    .select("id, customer_id, payer_kind, company_id, archived_at, status")
    .eq("id", bookingId)
    .maybeSingle();
  const booking = loaded.data as {
    id: string;
    customer_id: string;
    payer_kind?: string | null;
    company_id?: string | null;
    archived_at?: string | null;
    status?: string | null;
  } | null;
  if (loaded.error || !booking) return { ok: false as const, error: "Ce dossier n’est pas un dossier de cette société." };
  const allowed = bookingsOfSharedCompany([booking], input.companyId, members.map((member) => member.customerId));
  if (!allowed.length) return { ok: false as const, error: "Ce dossier n’est pas un dossier de cette société." };
  return { ok: true as const, customerId: payer.customerId };
}

export type { CompanyStatement };

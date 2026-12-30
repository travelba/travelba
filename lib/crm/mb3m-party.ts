import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveNationality } from "@/lib/crm/countries";
import { queryWithOptionalColumn } from "@/lib/crm/optional-column";
import { mb3mCompanyError, mb3mCompanyIsNamed, mb3mCompanyName, mb3mCompanyRefusal } from "@/lib/crm/mb3m-companies";
import {
  Mb3mError,
  mb3mCivilityFromSex,
  mb3mConfigured,
  mb3mPartnerCode,
  mb3mRealm,
  mb3mAddress,
  mb3mSaveCompany,
  mb3mSavePerson,
} from "@/lib/crm/mb3m";
import { createServiceClient } from "@/lib/supabase/admin";

const CUSTOMER_SELECT =
  "id, first_name, last_name, email, phone, phone_secondary, sex, birth_date, nationality, billing_email, billing_address_line, billing_postal_code, billing_city, billing_country, address_line, postal_code, city, country";

const COMPANY_COLUMNS =
  "id, company_name, siret, vat_number, billing_email, billing_address_line, billing_postal_code, billing_city, billing_country";

type PersonRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone?: string | null;
  phone_secondary?: string | null;
  sex?: string | null;
  birth_date?: string | null;
  nationality?: string | null;
  billing_email: string | null;
  billing_address_line: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_country: string | null;
  address_line: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
};

type CompanyRow = {
  id: string;
  company_name: string | null;
  siret?: string | null;
  vat_number?: string | null;
  registration_number?: string | null;
  billing_email: string | null;
  billing_address_line: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_country: string | null;
  shared_company_id?: string | null;
};

export type Mb3mHandCompany = {
  name: string;
  siret: string | null;
  vatNumber: string | null;
  registrationNumber: string | null;
};

function blank(value: string | null | undefined) {
  const text = (value || "").trim();
  return text || null;
}

type AddressCarrier = Pick<
  CompanyRow,
  "company_name" | "billing_address_line" | "billing_postal_code" | "billing_city" | "billing_country"
>;

/**
 * Adresse de la fiche personne. Si le client n’en a pas, une adresse de facturation
 * sans raison sociale sert : ce n’est pas une société.
 */
export function mb3mPersonSubject(customer: PersonRow, companies: AddressCarrier[] = []): PersonRow {
  if (mb3mPersonDraft(customer)) return customer;
  const address = companies.find(
    (row) =>
      !mb3mCompanyIsNamed(row) &&
      (row.billing_address_line || "").trim() &&
      (row.billing_city || "").trim()
  );
  if (!address) return customer;
  return {
    ...customer,
    billing_address_line: address.billing_address_line,
    billing_postal_code: address.billing_postal_code,
    billing_city: address.billing_city,
    billing_country: address.billing_country,
  };
}

export function mb3mPersonDraft(customer: PersonRow) {
  const firstName = (customer.first_name || "").trim();
  const lastName = (customer.last_name || "").trim();
  const name = [firstName, lastName].filter(Boolean).join(" ").trim() || "Client";
  const address =
    mb3mAddress({
      name,
      line: customer.billing_address_line,
      postal: customer.billing_postal_code,
      city: customer.billing_city,
      country: customer.billing_country,
    }) ||
    mb3mAddress({
      name,
      line: customer.address_line,
      postal: customer.postal_code,
      city: customer.city,
      country: customer.country,
    });
  if (!firstName || !lastName || !address) return null;
  return {
    partnerId: mb3mPartnerCode(customer.id),
    civility: mb3mCivilityFromSex(customer.sex),
    firstName,
    name: lastName,
    email: blank(customer.billing_email) || blank(customer.email) || undefined,
    address,
    birthDate: blank(customer.birth_date),
    country: resolveNationality(customer.nationality) || undefined,
    mobileNumber: blank(customer.phone) || undefined,
    phoneNumber: blank(customer.phone_secondary) || undefined,
  };
}

export function mb3mCompanyDraft(
  company: CompanyRow,
  customer?: { email?: string | null; phone?: string | null }
) {
  const name = (company.company_name || "").trim();
  const address = mb3mAddress({
    name: name || "Société",
    line: company.billing_address_line,
    postal: company.billing_postal_code,
    city: company.billing_city,
    country: company.billing_country,
    company: true,
  });
  if (!name || !address) return null;
  return {
    partnerId: mb3mPartnerCode(company.id),
    name,
    commercialName: name,
    email: blank(company.billing_email) || blank(customer?.email) || undefined,
    phoneNumber: blank(customer?.phone) || undefined,
    address,
  };
}

/** SIRET, TVA et lien du contact : à saisir dans MB3M. L’API Partners ne les porte pas. */
export function mb3mHandCompanies(
  companies: {
    company_name: string | null;
    siret: string | null;
    vat_number: string | null;
    registration_number?: string | null;
  }[]
): Mb3mHandCompany[] {
  return companies.map((company) => ({
    name: (company.company_name || "").trim() || "Société",
    siret: blank(company.siret),
    vatNumber: blank(company.vat_number),
    registrationNumber: blank(company.registration_number),
  }));
}

export type Mb3mCompanyPush = {
  id: string;
  name: string;
  ok: boolean;
  error: string | null;
};

async function loadCompanies(customerId: string) {
  const admin = createServiceClient();
  const withShared = await admin
    .from("crm_billing_companies")
    .select(`${COMPANY_COLUMNS}, registration_number, shared_company_id`)
    .eq("customer_id", customerId)
    .order("sort_order");
  if (!withShared.error) return (withShared.data || []) as unknown as CompanyRow[];
  const { data: companies, error } = await queryWithOptionalColumn(
    (columns) => admin.from("crm_billing_companies").select(columns).eq("customer_id", customerId).order("sort_order"),
    COMPANY_COLUMNS,
    "registration_number"
  );
  if (error) throw new Mb3mError(error.message || "Lecture de la société impossible.", -1);
  return (companies || []) as unknown as CompanyRow[];
}

async function saveOneCompany(customerId: string, company: CompanyRow, customer: PersonRow): Promise<Mb3mCompanyPush> {
  const name = mb3mCompanyName(company);
  const reason = mb3mCompanyRefusal(company);
  if (reason) return { id: company.id, name, ok: false, error: mb3mCompanyError(name, reason) };
  const draft = mb3mCompanyDraft(company, customer);
  if (!draft) return { id: company.id, name, ok: false, error: mb3mCompanyError(name, "Ajoutez l’adresse de facturation.") };
  const sharedId = (company.shared_company_id || "").trim();
  if (sharedId) draft.partnerId = mb3mPartnerCode(sharedId);
  try {
    const admin = createServiceClient();
    if (sharedId) {
      const reused = await adoptExistingSharedCustomer(admin, {
        customerId,
        billingCompanyId: company.id,
        sharedCompanyId: sharedId,
      });
      if (reused) return { id: company.id, name, ok: true, error: null };
    }
    const saved = await mb3mSaveCompany(draft);
    await remember(customerId, company.id, saved.uid, saved.partnerId);
    if (sharedId) {
      await writeSharedMb3mParty(admin, {
        customerId,
        sharedCompanyId: sharedId,
        billingCompanyId: company.id,
        uid: saved.uid,
        partnerId: saved.partnerId || null,
      });
    }
    return { id: company.id, name, ok: true, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "La fiche MB3M n’a pas abouti.";
    return { id: company.id, name, ok: false, error: mb3mCompanyError(name, message) };
  }
}

/** Pose company_id sur le client MB3M déjà lié à une fiche de la société. N’en crée pas un second. */
export async function adoptExistingSharedCustomer(
  admin: SupabaseClient,
  input: { customerId: string; billingCompanyId: string | null; sharedCompanyId: string }
) {
  const known = await readSharedMb3mParty(admin, input.sharedCompanyId, input.billingCompanyId);
  if (!known?.uid) return null;
  await writeSharedMb3mParty(admin, {
    customerId: input.customerId,
    sharedCompanyId: input.sharedCompanyId,
    billingCompanyId: input.billingCompanyId,
    uid: known.uid,
    partnerId: known.partnerId,
  });
  return known.uid;
}

/** Une société, et seulement celle-là. L’erreur nomme la société. */
export async function pushMb3mCompany(customerId: string, companyId: string) {
  if (!mb3mConfigured()) throw new Mb3mError("L’accès MB3M n’est pas configuré.", 0);
  const admin = createServiceClient();
  const { data: customer, error } = await admin.from("crm_customers").select(CUSTOMER_SELECT).eq("id", customerId).maybeSingle();
  if (error) throw new Mb3mError(error.message, -1);
  if (!customer) throw new Mb3mError("Client introuvable.", 0);
  const companies = await loadCompanies(customerId);
  const company = companies.find((row) => row.id === companyId);
  if (!company) throw new Mb3mError("Société introuvable.", 0);
  if (!mb3mCompanyIsNamed(company)) throw new Mb3mError("Cette adresse n’est pas une société.", 0);
  const updated = await companyPartyExists(customerId, companyId);
  const result = await saveOneCompany(customerId, company, customer as PersonRow);
  if (!result.ok) throw new Mb3mError(result.error || "La fiche MB3M n’a pas abouti.", -701);
  return { updated, company: result };
}

/** Envoie la fiche personne, puis chaque société qui a une raison sociale. `companies: false` n’envoie que la personne. Une société refusée est nommée. */
export async function pushMb3mCustomer(customerId: string, options?: { companies?: boolean }) {
  if (!mb3mConfigured()) throw new Mb3mError("L’accès MB3M n’est pas configuré.", 0);
  const admin = createServiceClient();
  const { data: customer, error } = await admin.from("crm_customers").select(CUSTOMER_SELECT).eq("id", customerId).maybeSingle();
  if (error) throw new Mb3mError(error.message, -1);
  if (!customer) throw new Mb3mError("Client introuvable.", 0);
  const companies = await loadCompanies(customerId);
  const person = mb3mPersonDraft(mb3mPersonSubject(customer as PersonRow, companies));
  if (!person) throw new Mb3mError("Ajoutez l’adresse avant d’envoyer la fiche.", 0);
  const updated = await partyExists(customerId);
  const saved = await mb3mSavePerson(person);
  await remember(customerId, null, saved.uid, saved.partnerId);
  if (options?.companies === false) return { updated, companies: [] as Mb3mCompanyPush[] };
  const sent: Mb3mCompanyPush[] = [];
  for (const company of companies.filter(mb3mCompanyIsNamed)) {
    sent.push(await saveOneCompany(customerId, company, customer as PersonRow));
  }
  const failed = sent.filter((row) => !row.ok);
  if (failed.length) throw new Mb3mError(failed.map((row) => row.error).filter(Boolean).join(" "), -701);
  return { updated, companies: sent };
}

export function mb3mFicheBlocker(customer: PersonRow, companies: AddressCarrier[] = []) {
  if (!mb3mConfigured()) return "L’accès MB3M n’est pas configuré.";
  if (!mb3mPersonDraft(mb3mPersonSubject(customer, companies))) return "Ajoutez l’adresse avant d’envoyer la fiche.";
  return null;
}

async function companyPartyExists(customerId: string, companyId: string) {
  const admin = createServiceClient();
  const { data, error } = await admin
    .from("crm_mb3m_parties")
    .select("id")
    .eq("customer_id", customerId)
    .eq("billing_company_id", companyId)
    .eq("realm", mb3mRealm())
    .maybeSingle();
  if (error) throw new Mb3mError(error.message, -1);
  return Boolean(data?.id);
}

async function partyExists(customerId: string) {
  const admin = createServiceClient();
  const { data, error } = await admin
    .from("crm_mb3m_parties")
    .select("id")
    .eq("customer_id", customerId)
    .eq("realm", mb3mRealm())
    .is("billing_company_id", null)
    .maybeSingle();
  if (error) throw new Mb3mError(error.message, -1);
  return Boolean(data?.id);
}

export const MB3M_SHARED_AMBIGUOUS =
  "Plusieurs clients MB3M sont liés à cette société. La facture n’en choisit pas un.";

/**
 * Client MB3M d’une société partagée.
 * La fiche de facturation du payeur l’emporte, puis `company_id`, puis l’unique fiche liée.
 * Plusieurs identifiants sans fiche du payeur : on n’en choisit pas un.
 */
export function pickSharedMb3mUid(input: {
  billingUid?: string | null;
  companyUid?: string | null;
  linkedUids: Array<string | null | undefined>;
}): { uid: string } | { ambiguous: true } | null {
  const billing = (input.billingUid || "").trim();
  if (billing) return { uid: billing };
  const company = (input.companyUid || "").trim();
  if (company) return { uid: company };
  const uids = [...new Set(input.linkedUids.map((uid) => (uid || "").trim()).filter(Boolean))];
  if (uids.length > 1) return { ambiguous: true };
  if (uids.length === 1) return { uid: uids[0] };
  return null;
}

async function partyUidForBillingCompany(admin: SupabaseClient, billingCompanyId: string, realm: string) {
  const found = await admin
    .from("crm_mb3m_parties")
    .select("mb3m_uid, partner_id")
    .eq("billing_company_id", billingCompanyId)
    .eq("realm", realm);
  if (found.error) throw new Mb3mError(found.error.message || "Le lien MB3M de la société n’est pas lisible.", -1);
  const rows = (found.data || []) as { mb3m_uid?: string | null; partner_id?: string | null }[];
  const uids = [...new Set(rows.map((row) => (row.mb3m_uid || "").trim()).filter(Boolean))];
  if (uids.length > 1) throw new Mb3mError(MB3M_SHARED_AMBIGUOUS, -1);
  if (uids.length !== 1) return null;
  const partner = (rows.find((row) => (row.mb3m_uid || "").trim() === uids[0])?.partner_id || "").trim();
  return { uid: uids[0], partnerId: partner || null };
}

/**
 * Client MB3M de la société partagée.
 * `billingCompanyId` : fiche du payeur ou du membre qui émet la facture.
 */
export async function readSharedMb3mParty(
  admin: SupabaseClient,
  companyId: string,
  billingCompanyId?: string | null
) {
  const realm = mb3mRealm();
  const billingId = (billingCompanyId || "").trim();
  const billing = billingId ? await partyUidForBillingCompany(admin, billingId, realm) : null;
  if (billing?.uid) return billing;
  const byCompany = await admin
    .from("crm_mb3m_parties")
    .select("mb3m_uid, partner_id")
    .eq("company_id", companyId)
    .eq("realm", realm)
    .maybeSingle();
  let companyUid = "";
  let companyPartner: string | null = null;
  if (!byCompany.error) {
    companyUid = ((byCompany.data as { mb3m_uid?: string | null } | null)?.mb3m_uid || "").trim();
    companyPartner = ((byCompany.data as { partner_id?: string | null } | null)?.partner_id || "").trim() || null;
  } else if (!missingSharedColumn(byCompany.error)) {
    throw new Mb3mError(byCompany.error.message || "Le lien MB3M de la société n’est pas lisible.", -1);
  }
  const links = await admin.from("crm_billing_companies").select("id").eq("shared_company_id", companyId);
  if (links.error) {
    if (missingSharedColumn(links.error)) {
      const picked = pickSharedMb3mUid({ billingUid: billing?.uid, companyUid, linkedUids: [] });
      if (picked && "uid" in picked) return { uid: picked.uid, partnerId: companyPartner };
      return null;
    }
    throw new Mb3mError(links.error.message || "Les fiches société ne sont pas lisibles.", -1);
  }
  const ids = ((links.data || []) as { id: string }[]).map((row) => row.id).filter(Boolean);
  let linkedUids: string[] = [];
  if (ids.length) {
    const parties = await admin
      .from("crm_mb3m_parties")
      .select("mb3m_uid")
      .in("billing_company_id", ids)
      .eq("realm", realm);
    if (parties.error) throw new Mb3mError(parties.error.message || "Le lien MB3M de la société n’est pas lisible.", -1);
    linkedUids = ((parties.data || []) as { mb3m_uid?: string | null }[]).map((row) => row.mb3m_uid || "");
  }
  const picked = pickSharedMb3mUid({ billingUid: billing?.uid, companyUid, linkedUids });
  if (picked && "ambiguous" in picked) throw new Mb3mError(MB3M_SHARED_AMBIGUOUS, -1);
  if (picked && "uid" in picked) {
    return { uid: picked.uid, partnerId: picked.uid === companyUid ? companyPartner : null };
  }
  return null;
}

async function adoptLinkedFiche(
  admin: SupabaseClient,
  sharedCompanyId: string,
  realm: string
): Promise<"one" | "several" | "none"> {
  const links = await admin.from("crm_billing_companies").select("id").eq("shared_company_id", sharedCompanyId);
  if (links.error) {
    if (missingSharedColumn(links.error)) return "none";
    throw new Mb3mError(links.error.message || "Les fiches société ne sont pas lisibles.", -1);
  }
  const ids = ((links.data || []) as { id: string }[]).map((row) => row.id).filter(Boolean);
  if (!ids.length) return "none";
  const parties = await admin
    .from("crm_mb3m_parties")
    .select("id, mb3m_uid, company_id")
    .in("billing_company_id", ids)
    .eq("realm", realm);
  if (parties.error) throw new Mb3mError(parties.error.message || "Le lien MB3M de la société n’est pas lisible.", -1);
  const rows = (parties.data || []) as { id: string; mb3m_uid?: string | null; company_id?: string | null }[];
  const uids = [...new Set(rows.map((row) => (row.mb3m_uid || "").trim()).filter(Boolean))];
  if (uids.length > 1) return "several";
  if (!uids.length) return "none";
  if (rows.some((row) => (row.company_id || "") === sharedCompanyId)) return "one";
  const first = rows[0];
  if (!first?.id) return "none";
  const { error } = await admin
    .from("crm_mb3m_parties")
    .update({ company_id: sharedCompanyId, updated_at: new Date().toISOString() })
    .eq("id", first.id);
  if (error && missingSharedColumn(error)) return "one";
  if (error) throw new Mb3mError(error.message || "Le lien MB3M de la société n’a pas été enregistré.", -1);
  return "one";
}

export async function writeSharedMb3mParty(
  admin: SupabaseClient,
  input: {
    customerId: string;
    sharedCompanyId: string;
    billingCompanyId: string | null;
    uid: string;
    partnerId: string | null;
  }
) {
  const realm = mb3mRealm();
  const existing = await admin
    .from("crm_mb3m_parties")
    .select("id, mb3m_uid")
    .eq("company_id", input.sharedCompanyId)
    .eq("realm", realm)
    .maybeSingle();
  if (existing.error && missingSharedColumn(existing.error)) {
    if (!input.billingCompanyId) return;
    await writeMb3mParty(admin, input.customerId, input.billingCompanyId, input.uid, input.partnerId);
    return;
  }
  if (existing.error) throw new Mb3mError(existing.error.message || "Le lien MB3M de la société n’est pas lisible.", -1);
  const row = {
    mb3m_uid: input.uid,
    partner_id: input.partnerId,
    company_id: input.sharedCompanyId,
    updated_at: new Date().toISOString(),
  };
  const already = existing.data as { id: string; mb3m_uid?: string | null } | null;
  if (already?.id) {
    const current = (already.mb3m_uid || "").trim();
    if (current && input.uid && current !== input.uid) {
      if (input.billingCompanyId) {
        const own = await partyUidForBillingCompany(admin, input.billingCompanyId, realm);
        if (own?.uid) return;
      }
      throw new Mb3mError(MB3M_SHARED_AMBIGUOUS, -1);
    }
    const { error } = await admin.from("crm_mb3m_parties").update({ ...row, mb3m_uid: current || input.uid }).eq("id", already.id);
    if (error && missingSharedColumn(error)) {
      if (input.billingCompanyId) await writeMb3mParty(admin, input.customerId, input.billingCompanyId, input.uid, input.partnerId);
      return;
    }
    if (error) throw new Mb3mError(error.message || "Le lien MB3M de la société n’a pas été enregistré.", -1);
    return;
  }
  const adopted = await adoptLinkedFiche(admin, input.sharedCompanyId, realm);
  if (adopted === "several") {
    if (!input.billingCompanyId) throw new Mb3mError(MB3M_SHARED_AMBIGUOUS, -1);
    const own = await partyUidForBillingCompany(admin, input.billingCompanyId, realm);
    if (own?.uid) return;
    await writeMb3mParty(admin, input.customerId, input.billingCompanyId, input.uid, input.partnerId);
    return;
  }
  if (adopted === "one") return;
  if (!input.billingCompanyId) {
    throw new Mb3mError("La société partagée n’a pas de fiche de facturation pour enregistrer le client MB3M.", 0);
  }
  const inserted = await admin.from("crm_mb3m_parties").insert({
    customer_id: input.customerId,
    billing_company_id: input.billingCompanyId,
    realm,
    ...row,
  });
  if (inserted.error && missingSharedColumn(inserted.error)) {
    await writeMb3mParty(admin, input.customerId, input.billingCompanyId, input.uid, input.partnerId);
    return;
  }
  if (inserted.error) throw new Mb3mError(inserted.error.message || "Le lien MB3M de la société n’a pas été enregistré.", -1);
}

function missingSharedColumn(error: { code?: string | null; message?: string | null }) {
  const code = error.code || "";
  if (code !== "42703" && code !== "PGRST204") return false;
  const message = (error.message || "").toLowerCase();
  return message.includes("company_id") || message.includes("shared_company_id") || !message;
}

export async function readMb3mParty(admin: SupabaseClient, customerId: string, companyId: string | null) {
  const realm = mb3mRealm();
  let query = admin.from("crm_mb3m_parties").select("mb3m_uid, partner_id").eq("customer_id", customerId).eq("realm", realm);
  query = companyId ? query.eq("billing_company_id", companyId) : query.is("billing_company_id", null);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Mb3mError(error.message, -1);
  const row = data as { mb3m_uid?: string | null; partner_id?: string | null } | null;
  const uid = (row?.mb3m_uid || "").trim();
  if (!uid) return null;
  return { uid, partnerId: (row?.partner_id || "").trim() || null };
}

export async function writeMb3mParty(
  admin: SupabaseClient,
  customerId: string,
  companyId: string | null,
  uid: string,
  partnerId: string | null
) {
  const realm = mb3mRealm();
  let query = admin.from("crm_mb3m_parties").select("id").eq("customer_id", customerId).eq("realm", realm);
  query = companyId ? query.eq("billing_company_id", companyId) : query.is("billing_company_id", null);
  const { data: existing, error: readError } = await query.maybeSingle();
  if (readError) throw new Mb3mError(readError.message, -1);
  const row = {
    mb3m_uid: uid,
    partner_id: partnerId || null,
    updated_at: new Date().toISOString(),
  };
  if (existing?.id) {
    const { error } = await admin.from("crm_mb3m_parties").update(row).eq("id", existing.id);
    if (error) throw new Mb3mError(error.message, -1);
    return;
  }
  const { error } = await admin.from("crm_mb3m_parties").insert({
    customer_id: customerId,
    billing_company_id: companyId,
    realm,
    ...row,
  });
  if (error) throw new Mb3mError(error.message, -1);
}

async function remember(customerId: string, companyId: string | null, uid: string, partnerId: string) {
  await writeMb3mParty(createServiceClient(), customerId, companyId, uid, partnerId || null);
}

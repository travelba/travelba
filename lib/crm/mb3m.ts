/** Client SOAP MB3M Partners (serveur). Les identifiants restent dans l’environnement. */

import { resolveCountryCode } from "@/lib/crm/countries";
import { productionOnlySecret } from "@/lib/crm/preview-secrets";
import { MB3M_AGENCY_PROVIDER_ID } from "@/lib/crm/mb3m-verified-providers";

export const MB3M_ORIGIN = "https://api.mb3m.com";

export type Mb3mRealm = "test" | "production";

export class Mb3mError extends Error {
  constructor(
    message: string,
    readonly resultCode: number
  ) {
    super(message);
    this.name = "Mb3mError";
  }
}

export type Mb3mCivility = "Unknown" | "Mme" | "Mlle" | "Mr";
export type Mb3mFolderType = "Prestation" | "Production" | "ProductionGIR";
export type Mb3mLineType = "Standard" | "Note" | "Custom";

export type Mb3mAddress = {
  name: string;
  line1: string;
  line2?: string;
  line3?: string;
  postalCode: string;
  city: string;
  countryCode?: string;
};

/**
 * Ordre DataContract de l’adresse Partners (`MainAddress`).
 * Déduit du refus « Expecting element Line2 | Line3 | PostalCode » quand City arrive trop tôt,
 * et des fiches déjà acceptées (Name, Line1, PostalCode, City, CountryCode).
 * PostalCode est exigé avant City. Un code postal vide n’est pas envoyé :
 * MB3M accepte le XML puis refuse l’insertion dans ContactAddress.
 * Line2 et Line3 sont omis s’ils sont vides.
 */
export const MB3M_ADDRESS_ELEMENTS = ["Name", "Line1", "Line2", "Line3", "PostalCode", "City", "CountryCode"] as const;

/**
 * Adresse MB3M. Une société hors France peut n’avoir ni code postal dans le CRM.
 * MB3M n’enregistre pas cette adresse : ContactAddress refuse un code postal vide.
 */
export function mb3mAddress(input: {
  name: string;
  line?: string | null;
  postal?: string | null;
  city?: string | null;
  country?: string | null;
  company?: boolean;
}): Mb3mAddress | null {
  const line1 = (input.line || "").trim();
  const postalCode = (input.postal || "").trim();
  const cityName = (input.city || "").trim();
  const countryCode = mb3mCountryCode(resolveCountryCode(input.country));
  const postalOptional = Boolean(input.company && countryCode && countryCode !== "FR");
  if (!line1 || !cityName) return null;
  if (!postalOptional && !postalCode) return null;
  return {
    name: input.name,
    line1,
    postalCode,
    city: cityName,
    ...(countryCode ? { countryCode } : {}),
  };
}

export type Mb3mPersonDraft = {
  partnerId?: string;
  /** M → Mr, F → Mme, sinon Unknown. */
  civility?: Mb3mCivility;
  firstName: string;
  name: string;
  email?: string;
  address: Mb3mAddress;
  /** YYYY-MM-DD. Envoyé en YYYY-MM-DDT00:00:00. */
  birthDate?: string | null;
  /** Code pays de la nationalité. */
  country?: string | null;
  /** Téléphone principal → MobileNumber. */
  mobileNumber?: string | null;
  /** Téléphone secondaire → PhoneNumber. */
  phoneNumber?: string | null;
};

export type Mb3mCompanyDraft = {
  partnerId?: string;
  name: string;
  /** Nom commercial. À défaut, la raison sociale. */
  commercialName?: string | null;
  email?: string;
  /** Téléphone du client, pas un contact distinct. */
  phoneNumber?: string | null;
  address: Mb3mAddress;
};

export function mb3mCivilityFromSex(sex: string | null | undefined): Mb3mCivility {
  const value = (sex || "").trim().toUpperCase();
  if (value === "M") return "Mr";
  if (value === "F") return "Mme";
  return "Unknown";
}

export type Mb3mTraveler = {
  firstName: string;
  name: string;
};

export type Mb3mCustomerHit = {
  uid: string;
  name: string;
  altName: string;
  company: boolean;
  partnerId?: string;
  email?: string;
  countryCode?: string;
  /** SIRET ou identifiant renvoyé par MB3M, s’il est dans le résumé. */
  siret?: string;
  commercialName?: string;
};

/**
 * Code pays envoyé à MB3M. Le Kosovo (XK) n’est pas dans la table des pays MB3M :
 * ContactAddress refuse l’insertion. L’agence l’envoie en Serbie (RS).
 * Le CRM garde XK.
 */
export function mb3mCountryCode(value: string | null | undefined) {
  const code = (value || "").trim().toUpperCase();
  if (!code) return undefined;
  return code === "XK" ? "RS" : code;
}

export type Mb3mLine = {
  label: string;
  quantity: number;
  netPriceUnit: number;
  netPriceTotal: number;
  activityId?: number;
  type?: Mb3mLineType;
  /** Marge unitaire : prix vendu − coûts rattachés. Peut être négative. Absente sur un frais d’agence. */
  marginUnit?: number | null;
  /**
   * CommissionId MB3M, seulement si `MB3M_FLIGHT_COMMISSION=1`.
   * Hors WSDL aujourd’hui : le provisoire envoie CommissionNetTotal et CommissionTotal, pas cet id.
   */
  commissionId?: number | null;
  /** Frais d’agence : Type Custom, LineType 4, code 401, 12, 13 ou 4. */
  customType?: { complementary: string; lineType: 4 } | null;
  /** Fournisseur déjà dans le catalogue. L’agence pour un frais. Jamais un fournisseur créé. */
  providerId?: string | null;
  providerRole?: "agency" | "supplier" | null;
  /** Hôtel ou transfert : n° de réservation. Vol : billet à 10 chiffres. */
  refPiece?: string | null;
  /** Vol : PNR, recopié sur la pièce s’il n’y en a qu’un. */
  refCommand?: string | null;
  /**
   * Note du « + » MB3M. Seule « Pliant : 1 245,00 € » part, sur la ligne Dépense
   * (Standard, activité 22) ou sur un complémentaire 12 déjà enregistré avec cette note.
   * Aucune autre note. Les avoirs suivent la même règle.
   */
  note?: string | null;
};

type FetchImpl = typeof fetch;

/** travelba.fr parle à la base de l’agence. Le local et les previews restent sur la base partners. */
export function mb3mRealm(): Mb3mRealm {
  return process.env.VERCEL_ENV === "production" ? "production" : "test";
}

/** Les identifiants @partner ne servent pas sur travelba.fr. */
export function mb3mBlockedOnProduction() {
  return mb3mRealm() === "production";
}

function mb3mUser() {
  if (mb3mRealm() === "production") return productionOnlySecret(process.env.MB3M_PROD_API_USER);
  return (process.env.MB3M_API_USER || "").trim();
}

function mb3mPassword() {
  if (mb3mRealm() === "production") return productionOnlySecret(process.env.MB3M_PROD_API_PASSWORD);
  return (process.env.MB3M_API_PASSWORD || "").trim();
}

export function mb3mConfigured() {
  return Boolean(mb3mUser() && mb3mPassword());
}

/** Activité d’une ligne standard. Le 3 de la base partners ne vaut pas pour l’agence. */
export function mb3mActivityId() {
  const raw =
    mb3mRealm() === "production"
      ? productionOnlySecret(process.env.MB3M_PROD_ACTIVITY_ID)
      : (process.env.MB3M_ACTIVITY_ID || "").trim();
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** Identifiant partenaire MB3M : 14 caractères, tiré d’un UUID Travelba. */
export function mb3mPartnerCode(id: string) {
  const code = id.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 14);
  if (code.length < 8) throw new Mb3mError("Identifiant partenaire MB3M invalide.", -1);
  return code;
}

export function escapeMb3mXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function decodeMb3mXml(value: string) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&#xD;", "\n")
    .replaceAll("&amp;", "&");
}

/** Retire les préfixes de namespace (`a:Invoice` → `Invoice`) avant les lectures. */
export function mb3mLocalNames(xml: string) {
  return xml.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, "<$1");
}

export function mb3mXmlText(xml: string, name: string) {
  const match = mb3mLocalNames(xml).match(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`));
  return match ? decodeMb3mXml(match[1]).trim() : "";
}

export function mb3mXmlTexts(xml: string, name: string) {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`, "g"))].map((match) =>
    decodeMb3mXml(match[1]).trim()
  );
}

function tag(name: string, value: string | number | undefined | null) {
  if (value === undefined || value === null || value === "") return "";
  return `<${name}>${escapeMb3mXml(String(value))}</${name}>`;
}


function money(value: number) {
  if (!Number.isFinite(value)) throw new Mb3mError("Montant MB3M invalide.", -1);
  return String(value);
}

function quantity(value: number) {
  if (!Number.isInteger(value) || value < 1) throw new Mb3mError("Quantité MB3M invalide.", -1);
  return String(value);
}

function dayStamp(value: string) {
  const day = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Mb3mError("Date MB3M invalide.", -1);
  return day;
}

function birthStamp(value: string | null | undefined) {
  const day = (value || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00` : "";
}

function addressXml(address: Mb3mAddress, fallbackName: string) {
  const postal = address.postalCode.trim();
  // Élément vide : le désérialiseur accepte, puis SQL refuse l’insertion ContactAddress (-701).
  if (!postal) throw new Mb3mError("MB3M refuse l’adresse sans code postal.", -701);
  // Name, Line1, Line2, Line3, PostalCode, City, CountryCode. Pas d’autre ordre : WCF refuse City avant PostalCode.
  return `${tag("Name", address.name.trim() || fallbackName)}${tag("Line1", address.line1.trim())}${tag("Line2", address.line2?.trim())}${tag("Line3", address.line3?.trim())}${tag("PostalCode", postal)}${tag("City", address.city.trim())}${tag("CountryCode", mb3mCountryCode(address.countryCode))}`;
}

/**
 * Actions réellement utilisées : lecture, pro forma (AddPieces), fiche client, dossier,
 * annulation d’une pièce non imprimée, encaissement et lettrage.
 * Impression, validation et finalisation n’y sont pas.
 */
export const MB3M_ALLOWED_CALLS = [
  ["ConfigurationService", "GetAgencies"],
  ["ConfigurationService", "GetBankAccounts"],
  ["CustomerService", "FindAll"],
  ["CustomerService", "Save"],
  ["FolderService", "Get"],
  ["FolderService", "FindAllPieces"],
  ["FolderService", "Save"],
  ["FolderService", "AddPieces"],
  ["FolderService", "CancelInvoice"],
  ["FolderService", "SavePayment"],
  ["PieceService", "WriteMatching"],
  ["PieceService", "Get"],
  ["PieceService", "GetInvoice"],
  ["PieceService", "ChangeFolder"],
  ["RenderService", "Piece"],
] as const;

const MB3M_ISSUE_ACTION = /print|validate|validation|finali[sz]e|impress|valider|imprimer/i;

const MB3M_ISSUE_FIELD =
  /<(?:[\w.]+:)?(DatePrint|PrintedDate|PrintDate|DatePrinted|Printed|IsPrinted|ToPrint|PrintInvoice|Print|Impression|DateImpression|Validate|Validated|IsValidated|DateValidate|ValidationDate|ValidateInvoice|Validation|Finalize|Finalized|DateFinalize|FinalizeInvoice|Finalise|Finalised|DateFinalise)\b/i;

/** Seule valeur qui autorise un avoir. Absente en production. */
export function mb3mCreditNoteAllowed() {
  return process.env.MB3M_ALLOW_CREDIT_NOTE === "true";
}

export const MB3M_CREDIT_NOTE_REFUSAL =
  "L’avoir MB3M n’est pas émis depuis le CRM. Les pièces restent des pro forma.";

export function assertMb3mCreditNoteAllowed() {
  if (mb3mCreditNoteAllowed()) return;
  console.error(`[mb3m] avoir refusé : ${MB3M_CREDIT_NOTE_REFUSAL}`);
  throw new Mb3mError(MB3M_CREDIT_NOTE_REFUSAL, -1);
}

/** Nom du champ d’impression ou de validation, s’il est dans le corps SOAP. */
export function mb3mIssueField(inner: string) {
  return inner.match(MB3M_ISSUE_FIELD)?.[1] || null;
}

function mb3mCallAllowed(service: string, action: string) {
  return MB3M_ALLOWED_CALLS.some(([allowedService, allowedAction]) => allowedService === service && allowedAction === action);
}

function refuseMb3mCall(service: string, action: string, reason: string): never {
  console.error(`[mb3m] ${service}/${action} refusé : ${reason}`);
  throw new Mb3mError(`Le CRM refuse ${service}/${action}. ${reason}`, -1);
}

/** Dernier appel parti : un refus (ResultCode ≠ 1) est journalisé avec sa requête, pour le support MB3M. */
let lastCall: { service: string; action: string; inner: string } | null = null;

/** Message MB3M pour l’écran : le texte générique, puis Details (code interne). */
export function mb3mOperationMessage(xml: string) {
  const message = (mb3mXmlText(xml, "Message") || "L’opération MB3M a échoué.").replace(/\s+/g, " ").trim();
  const details = mb3mXmlText(xml, "Details").replace(/\s+/g, " ").trim();
  if (!details || message.includes(details)) return message;
  return `${message} — ${details}`;
}

function assertOperation(xml: string) {
  const raw = mb3mXmlText(xml, "ResultCode");
  if (!raw) return;
  const code = Number(raw);
  if (code === 1) return;
  const message = mb3mOperationMessage(xml);
  const body = xml.replace(/^[\s\S]*?<s:Body>/, "").replace(/<\/s:Body>[\s\S]*$/, "").slice(0, 3000);
  console.error(
    `[mb3m] ${lastCall ? `${lastCall.service}/${lastCall.action}` : "?"} ResultCode ${raw} ${message}\nréponse : ${body}\nrequête : ${(lastCall?.inner || "").slice(0, 6000)}`
  );
  throw new Mb3mError(message, Number.isFinite(code) ? code : -1);
}

export async function mb3mSoap(
  service: string,
  contract: string,
  action: string,
  inner: string,
  fetchImpl: FetchImpl = fetch
) {
  if (MB3M_ISSUE_ACTION.test(action) || !mb3mCallAllowed(service, action)) {
    refuseMb3mCall(
      service,
      action,
      "Le CRM n’imprime pas, ne valide pas et ne finalise pas une pièce MB3M. Elle reste une pro forma."
    );
  }
  if (action === "AddPieces") {
    const field = mb3mIssueField(inner);
    if (field) {
      refuseMb3mCall(
        service,
        action,
        `Le corps contient le champ ${field}. Une pro forma n’est ni imprimée ni validée.`
      );
    }
  }
  if (action === "Save" && /<CreditNote\b/i.test(inner)) assertMb3mCreditNoteAllowed();
  const user = mb3mUser();
  const password = mb3mPassword();
  if (!user || !password) {
    throw new Mb3mError(
      mb3mRealm() === "production"
        ? "L’accès MB3M de production n’est pas configuré."
        : "L’accès MB3M n’est pas configuré.",
      0
    );
  }
  lastCall = { service, action, inner };
  const response = await fetchImpl(`${MB3M_ORIGIN}/Partners/1.0/${service}.svc/Soap`, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: `"http://schemas.mb3m.fr/Partners/${contract}/${action}"`,
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
    },
    body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${inner}</s:Body></s:Envelope>`,
  });
  const xml = await response.text();
  const fault = mb3mXmlText(xml, "faultstring");
  if (!response.ok || fault) {
    // Le détail de la faute (type d’exception, pile .NET) ne passe pas à l’écran : il va dans les logs.
    const detail = mb3mFaultDetail(xml);
    console.error(`[mb3m] ${service}/${action} ${response.status} ${fault || "sans faultstring"}${detail ? `\n${detail}` : ""}`);
    throw new Mb3mError(fault || "L’API MB3M n’a pas répondu.", response.ok ? -1 : response.status);
  }
  return xml;
}

/** Type d’exception et premières lignes de pile d’une faute SOAP, sans le corps de la requête. */
export function mb3mFaultDetail(xml: string) {
  const type = mb3mXmlText(xml, "Type");
  const message = mb3mXmlText(xml, "Message");
  const stack = mb3mXmlText(xml, "StackTrace")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
    .join("\n");
  return [type, message, stack].filter(Boolean).join("\n").slice(0, 2000);
}

export async function mb3mAgencyNames(fetchImpl?: FetchImpl) {
  const xml = await mb3mSoap(
    "ConfigurationService",
    "IConfigurationService",
    "GetAgencies",
    `<GetAgencies xmlns="http://schemas.mb3m.fr/Partners"/>`,
    fetchImpl
  );
  return mb3mXmlTexts(xml, "DisplayName").filter(Boolean);
}

/**
 * Agence à poser sur le dossier et la pièce. Une seule agence sur la base : son Uid.
 * Plusieurs (base partners) : rien, le serveur prend celle du compte.
 * Sans agence sur la pièce, la base de l’agence répond « Nullable object must have a value ».
 */
export async function mb3mSingleAgencyUid(fetchImpl?: FetchImpl) {
  const xml = await mb3mSoap(
    "ConfigurationService",
    "IConfigurationService",
    "GetAgencies",
    `<GetAgencies xmlns="http://schemas.mb3m.fr/Partners"/>`,
    fetchImpl
  );
  const blocks = xml.match(/<Agency>[\s\S]*?<\/Agency>/g) || [];
  if (blocks.length !== 1) return null;
  return mb3mXmlText(blocks[0], "Uid") || null;
}

function agencyXml(uid: string | null | undefined) {
  const value = (uid || "").trim();
  return value ? `<Agency><Uid>${escapeMb3mXml(value)}</Uid></Agency>` : "";
}

/**
 * Client déjà dans MB3M. Même balise que SaveFolder, AddInvoice et l’avoir :
 * Uid seul. Pas de PartnerId : CustomerIdentity n’en porte pas ici
 * (l’Id partenaire est le champ Id de Customer, à la création de la fiche).
 */
export function mb3mCustomerIdentityXml(uid: string) {
  return `<CustomerIdentity><Uid>${escapeMb3mXml(uid.trim())}</Uid></CustomerIdentity>`;
}

function customerFindXml(query: {
  firstName?: string;
  email?: string;
  name?: string;
  companies: boolean;
  persons: boolean;
  pageSize: number;
}) {
  return `<CustomerFindRequest xmlns="http://schemas.mb3m.fr/Partners">${tag("AltName", query.firstName)}${tag("Email", query.email)}<IncludeCompanies>${query.companies}</IncludeCompanies><IncludePersons>${query.persons}</IncludePersons>${tag("Name", query.name)}<PageIndex>0</PageIndex><PageSize>${query.pageSize}</PageSize></CustomerFindRequest>`;
}

function parseCustomerHits(xml: string, assumeCompany: boolean): Mb3mCustomerHit[] {
  const blocks = xml.match(/<CustomerSummary>[\s\S]*?<\/CustomerSummary>/g) || [];
  const customers: Mb3mCustomerHit[] = [];
  for (const block of blocks) {
    const uid = mb3mXmlText(block, "Uid");
    if (!uid) continue;
    const flag = mb3mXmlText(block, "IsCompany").toLowerCase();
    const company = flag === "true" || (assumeCompany && flag !== "false");
    customers.push({
      uid,
      name: mb3mXmlText(block, "Name"),
      altName: mb3mXmlText(block, "AltName"),
      company,
      partnerId: mb3mXmlText(block, "Id"),
      email: mb3mXmlText(block, "Email"),
      countryCode: mb3mXmlText(block, "CountryCode"),
      siret: mb3mXmlText(block, "Siret") || mb3mXmlText(block, "RegistrationNumber"),
      commercialName: mb3mXmlText(block, "CommercialName"),
    });
  }
  return customers;
}

function findTotal(xml: string, count: number) {
  const total = Number(mb3mXmlText(xml, "TotalCount"));
  return Number.isFinite(total) ? total : count;
}

export async function mb3mFindPersons(
  query: { email?: string; name?: string; firstName?: string },
  fetchImpl?: FetchImpl
) {
  const inner = customerFindXml({
    firstName: query.firstName,
    email: query.email,
    name: query.name,
    companies: false,
    persons: true,
    pageSize: 10,
  });
  const xml = await mb3mSoap("CustomerService", "ICustomerService", "FindAll", inner, fetchImpl);
  const customers = parseCustomerHits(xml, false);
  return { customers, total: findTotal(xml, customers.length) };
}

/** Sociétés seulement. Le contrat Partners cherche par nom et par e-mail. Le SIRET n’y est pas. */
export async function mb3mFindCompanies(
  query: { email?: string; name?: string },
  fetchImpl?: FetchImpl
) {
  const inner = customerFindXml({
    email: query.email,
    name: query.name,
    companies: true,
    persons: false,
    pageSize: 50,
  });
  const xml = await mb3mSoap("CustomerService", "ICustomerService", "FindAll", inner, fetchImpl);
  const companies = parseCustomerHits(xml, true).filter((row) => row.company);
  return { companies, total: findTotal(xml, companies.length) };
}

/** Nom, puis e-mail s’il est connu. Les doublons d’Uid sont fusionnés. */
export async function mb3mCollectCompanies(
  query: { name?: string | null; email?: string | null },
  fetchImpl?: FetchImpl
) {
  const byUid = new Map<string, Mb3mCustomerHit>();
  const take = async (part: { name?: string; email?: string }) => {
    const found = await mb3mFindCompanies(part, fetchImpl);
    for (const row of found.companies) {
      if (row.uid) byUid.set(row.uid, row);
    }
  };
  const name = (query.name || "").trim();
  const email = (query.email || "").trim();
  if (name) await take({ name });
  if (email) await take({ email });
  return [...byUid.values()];
}

function foldMb3mPartyName(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function partyEmail(value: string | null | undefined) {
  return (value || "").trim().toLowerCase();
}

function partyIdent(value: string | null | undefined) {
  return (value || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export type Mb3mCompanyMatchQuery = {
  name: string;
  email?: string | null;
  countryCode?: string | null;
  siret?: string | null;
  registrationNumber?: string | null;
};

export type Mb3mCompanyPick =
  | { status: "match"; company: Mb3mCustomerHit }
  | { status: "none" }
  | { status: "ambiguous" };

function companyNameMatches(hit: Mb3mCustomerHit, wanted: string) {
  const name = foldMb3mPartyName(hit.name);
  const commercial = foldMb3mPartyName(hit.commercialName || hit.altName);
  if (name === wanted) return true;
  return !name && commercial === wanted;
}

function wantedIdents(query: Mb3mCompanyMatchQuery) {
  return [partyIdent(query.siret), partyIdent(query.registrationNumber)].filter(Boolean);
}

function companyContradicts(hit: Mb3mCustomerHit, query: Mb3mCompanyMatchQuery) {
  const email = partyEmail(query.email);
  const hitEmail = partyEmail(hit.email);
  if (email && hitEmail && email !== hitEmail) return true;
  const wanted = wantedIdents(query);
  const found = partyIdent(hit.siret);
  if (wanted.length && found && !wanted.includes(found)) return true;
  const country = mb3mCountryCode(query.countryCode) || "";
  const hitCountry = mb3mCountryCode(hit.countryCode) || "";
  return Boolean(country && hitCountry && country !== hitCountry);
}

/**
 * Société déjà dans MB3M. Le nom normalisé doit être exactement celui de la fiche.
 * Une seule : on la reprend. Plusieurs : e-mail, SIRET ou pays n’en laisse qu’une,
 * sans contredire les autres champs présents. Sinon on n’en choisit pas.
 */
export function selectMb3mCompany(hits: Mb3mCustomerHit[], query: Mb3mCompanyMatchQuery): Mb3mCompanyPick {
  const wanted = foldMb3mPartyName(query.name);
  if (!wanted) return { status: "none" };
  const exact = hits.filter((hit) => hit.company && hit.uid && companyNameMatches(hit, wanted));
  if (!exact.length) return { status: "none" };
  if (exact.length === 1) return { status: "match", company: exact[0] };
  const open = exact.filter((hit) => !companyContradicts(hit, query));
  const email = partyEmail(query.email);
  if (email) {
    const byEmail = open.filter((hit) => partyEmail(hit.email) === email);
    if (byEmail.length === 1) return { status: "match", company: byEmail[0] };
  }
  const idents = wantedIdents(query);
  if (idents.length) {
    const byIdent = open.filter((hit) => idents.includes(partyIdent(hit.siret)));
    if (byIdent.length === 1) return { status: "match", company: byIdent[0] };
  }
  const country = mb3mCountryCode(query.countryCode) || "";
  if (country) {
    const byCountry = open.filter((hit) => (mb3mCountryCode(hit.countryCode) || "") === country);
    if (byCountry.length === 1) return { status: "match", company: byCountry[0] };
  }
  return { status: "ambiguous" };
}

export async function mb3mSavePerson(draft: Mb3mPersonDraft, fetchImpl?: FetchImpl) {
  const firstName = draft.firstName.trim();
  const name = draft.name.trim();
  if (!firstName || !name) throw new Mb3mError("Le nom et le prénom sont requis.", -1);
  // Pas de XSD dans le dépôt (WSDL Partners en 401). L’ordre déjà accepté est Id puis Person.
  // Person : BirthDate, Civility, Country, Email, FirstName, MainAddress, MobileNumber, Name, PhoneNumber.
  const person = `<Person>${tag("BirthDate", birthStamp(draft.birthDate))}${tag("Civility", draft.civility)}${tag("Country", draft.country?.trim())}${tag("Email", draft.email?.trim())}${tag("FirstName", firstName)}<MainAddress>${addressXml(draft.address, name)}</MainAddress>${tag("MobileNumber", draft.mobileNumber?.trim())}${tag("Name", name)}${tag("PhoneNumber", draft.phoneNumber?.trim())}</Person>`;
  const inner = `<CustomerSaveRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Customer>${tag("Id", draft.partnerId?.trim())}${person}</Customer></CustomerSaveRequest>`;
  const xml = await mb3mSoap("CustomerService", "ICustomerService", "Save", inner, fetchImpl);
  assertOperation(xml);
  const uid = mb3mXmlText(xml, "Uid");
  if (!uid) throw new Mb3mError("MB3M n’a pas renvoyé de fiche.", -1);
  return { uid, partnerId: mb3mXmlText(xml, "Id") };
}

export async function mb3mSaveCompany(draft: Mb3mCompanyDraft, fetchImpl?: FetchImpl) {
  const name = draft.name.trim();
  if (!name) throw new Mb3mError("La raison sociale est requise.", -1);
  const commercial = (draft.commercialName || name).trim() || name;
  // Company : CommercialName, Email, MainAddress, Name, PhoneNumber, puis Id du client.
  // SIRET, TVA et lien du contact : absents du schéma Partners (société étrangère comprise).
  // Pas d’export Supplier : le catalogue fournisseur est déjà dans MB3M. La même adresse sert Person et Company.
  const company = `<Company>${tag("CommercialName", commercial)}${tag("Email", draft.email?.trim())}<MainAddress>${addressXml(draft.address, name)}</MainAddress>${tag("Name", name)}${tag("PhoneNumber", draft.phoneNumber?.trim())}</Company>`;
  const inner = `<CustomerSaveRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Customer>${company}${tag("Id", draft.partnerId?.trim())}</Customer></CustomerSaveRequest>`;
  const xml = await mb3mSoap("CustomerService", "ICustomerService", "Save", inner, fetchImpl);
  assertOperation(xml);
  const uid = mb3mXmlText(xml, "Uid");
  if (!uid) throw new Mb3mError("MB3M n’a pas renvoyé de fiche.", -1);
  return { uid, partnerId: mb3mXmlText(xml, "Id") };
}

export async function mb3mSaveFolder(
  input: {
    customerUid: string;
    title: string;
    folderType: Mb3mFolderType;
    dateStart: string;
    dateEnd: string;
    destination?: string;
    destinationIso?: string;
    codeRef?: string;
    id?: string;
    agencyUid?: string | null;
  },
  fetchImpl?: FetchImpl
) {
  const inner = `<FolderSaveRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Folder>${agencyXml(input.agencyUid)}${tag("CodeRef", input.codeRef?.trim())}${mb3mCustomerIdentityXml(input.customerUid)}${tag("DateEnd", `${dayStamp(input.dateEnd)}T00:00:00`)}${tag("DateStart", `${dayStamp(input.dateStart)}T00:00:00`)}${tag("Destination", input.destination?.trim())}${tag("DestinationIso", input.destinationIso?.trim())}${tag("FolderType", input.folderType)}${tag("Id", input.id?.trim())}${tag("Title", input.title.trim())}</Folder></FolderSaveRequest>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "Save", inner, fetchImpl);
  assertOperation(xml);
  const id = mb3mXmlTexts(xml, "Id")[0] || "";
  const known = new Set([input.customerUid.trim(), (input.agencyUid || "").trim()].filter(Boolean));
  const own = mb3mEntityUid(xml);
  const uid = (own && !known.has(own) ? own : "") || mb3mXmlTexts(withoutNestedIdentities(xml), "Uid").find((value) => !known.has(value)) || "";
  if (!id) throw new Mb3mError("MB3M n’a pas renvoyé de dossier.", -1);
  return { id, uid };
}

/**
 * Le maritime (9, code 142) reste de la billetterie sans commission : il part en Divers terrestre (22).
 * Le train (5, ferroviaire) garde son activité et part avec la commission fixe de 1 €,
 * la même que les vols. Sans cette commission, MB3M répond -22
 * (« prestation de billetterie n'a pas de commission renseignée »).
 * Un choix déjà posé sur la carte (`mb3m_activity` = divers terrestres) arrive ici en 22 : il reste.
 * FTI TICKET (34) n’est jamais choisi. Les frais généraux (14) ne sont pas une ligne de facture.
 */
const MB3M_LAND_ACTIVITY = 22;
const MB3M_TICKETING_AS_LAND = new Set<number>([9]);

export function mb3mPrestationActivityId(activityId: number | null | undefined) {
  if (activityId == null) return undefined;
  if (activityId === 14) throw new Mb3mError("Les frais généraux ne sont pas une ligne de facture.", -1);
  if (MB3M_TICKETING_AS_LAND.has(activityId)) return MB3M_LAND_ACTIVITY;
  return activityId;
}

const MB3M_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mb3mGuid(value: string | null | undefined) {
  const text = (value || "").trim();
  return MB3M_GUID.test(text) ? text : "";
}

/** Fournisseur par défaut. Production : `MB3M_PROD_PROVIDER_ID`. Ailleurs : `MB3M_PROVIDER_ID`. */
export function mb3mDefaultProviderId() {
  const raw =
    mb3mRealm() === "production"
      ? productionOnlySecret(process.env.MB3M_PROD_PROVIDER_ID)
      : (process.env.MB3M_PROVIDER_ID || "").trim();
  return mb3mGuid(raw);
}

/**
 * Commission fixe de 1 € sur les vols (activités 2, 1001, 27) et sur le train (5).
 * `MB3M_FLIGHT_EURO_COMMISSION=0` retire la commission des vols : le vol part alors en activité 22.
 * Le train garde l’activité 5 et cette commission, sinon MB3M répond -22.
 * Le maritime reste en activité 22. Ce n’est pas un CommissionId : le WSDL ne l’a pas.
 */
export const MB3M_FLIGHT_EURO_COMMISSION_AMOUNT = 1;

export function mb3mFlightEuroCommissionEnabled() {
  return process.env.MB3M_FLIGHT_EURO_COMMISSION !== "0";
}

function flightEuroActivity(activityId: number | null | undefined) {
  return activityId === 2 || activityId === 1001 || activityId === 27;
}

function commissionIdXml(line: Mb3mLine) {
  if (mb3mFlightEuroCommissionEnabled()) return "";
  const id = line.commissionId;
  if (id == null || !Number.isInteger(id) || id <= 0) return "";
  return tag("CommissionId", id);
}

function euroCommissionXml(line: Mb3mLine) {
  if (line.type === "Custom") return "";
  const rail = line.activityId === 5;
  const flight = mb3mFlightEuroCommissionEnabled() && flightEuroActivity(line.activityId);
  if (!rail && !flight) return "";
  const amount = money(MB3M_FLIGHT_EURO_COMMISSION_AMOUNT);
  return `${tag("CommissionNetTotal", amount)}${tag("CommissionTotal", amount)}`;
}

function customTypeXml(line: Mb3mLine) {
  const custom = line.customType;
  if (!custom || custom.lineType !== 4 || !custom.complementary.trim()) return "";
  return `<CustomType>${tag("Complementary", custom.complementary.trim())}${tag("LineType", 4)}</CustomType>`;
}

function providerXml(line: Mb3mLine, fallback?: string | null) {
  if (line.providerRole === "agency" || line.type === "Custom") {
    return tag("ProviderId", mb3mGuid(fallback) || mb3mGuid(line.providerId));
  }
  const id = mb3mGuid(line.providerId);
  if (line.providerRole === "supplier" && (!id || id.toLowerCase() === MB3M_AGENCY_PROVIDER_ID)) {
    throw new Mb3mError(`Ligne « ${(line.label || "").trim() || "sans libellé"} » sans fournisseur MB3M.`, -1);
  }
  return tag("ProviderId", id);
}

export function linesXml(kind: "InvoiceLine" | "CreditNoteLine", lines: Mb3mLine[], providerFallback?: string | null) {
  if (!lines.length) throw new Mb3mError("La pièce MB3M n’a pas de ligne.", -1);
  return lines
    .map((line) => {
      const type = line.type || "Standard";
      if (line.activityId != null && (!Number.isInteger(line.activityId) || line.activityId <= 0)) {
        throw new Mb3mError("Activité MB3M invalide.", -1);
      }
      const activityId = line.type === "Custom" ? undefined : mb3mPrestationActivityId(line.activityId);
      const activity = activityId == null ? "" : tag("ActivityId", activityId);
      const margin =
        line.type === "Custom" || line.marginUnit == null || !Number.isFinite(line.marginUnit)
          ? ""
          : tag("MarginUnit", money(line.marginUnit));
      const refPiece = tag("RefPiece", (line.refPiece || "").trim().slice(0, 40));
      const pliantNote = (line.note || "").trim();
      const custom = line.type === "Custom" || Boolean(line.customType);
      const note =
        pliantNote.startsWith("Pliant : ") && (!custom || line.customType?.complementary === "12")
          ? tag("Note", pliantNote.slice(0, 250))
          : "";
      // Ordre WCF : ActivityId, CommissionNetTotal, CommissionTotal, CustomType, Label,
      // MarginUnit, NetPriceTotal, NetPriceUnit, Note, ProviderId, Quantity, RefPiece, Type.
      // Note seulement « Pliant : … », sur une ligne Dépense ou un complémentaire 12 déjà noté.
      // CommissionId n’est pas dans le WSDL.
      return `<${kind}>${activity}${commissionIdXml(line)}${euroCommissionXml(line)}${customTypeXml(line)}${tag("Label", line.label.trim())}${margin}${tag("NetPriceTotal", money(line.netPriceTotal))}${tag("NetPriceUnit", money(line.netPriceUnit))}${note}${providerXml(line, providerFallback)}${tag("Quantity", quantity(line.quantity))}${refPiece}${tag("Type", type)}</${kind}>`;
    })
    .join("");
}

function pieceIdentity(xml: string, kind: "Invoice" | "CreditNote") {
  const blocks = [...xml.matchAll(new RegExp(`<${kind}>([\\s\\S]*?)</${kind}>`, "g"))].map((match) => match[1]);
  const scope = blocks.at(-1) || xml;
  const number = mb3mXmlTexts(scope, "Number").filter(Boolean).at(-1) || "";
  if (!number) throw new Mb3mError("MB3M n’a pas renvoyé de numéro de pièce.", -1);
  return { number, uid: mb3mEntityUid(scope) || "" };
}

function pieceNumber(xml: string, kind: "Invoice" | "CreditNote") {
  return pieceIdentity(xml, kind).number;
}

function travelersXml(travelers: Mb3mTraveler[] | undefined) {
  const rows = (travelers || [])
    .map((traveler) => ({ firstName: traveler.firstName.trim(), name: traveler.name.trim() }))
    .filter((traveler) => traveler.firstName && traveler.name);
  if (!rows.length) return "";
  const inner = rows
    .map(
      (traveler) =>
        `<Traveler><Traveler><Person>${tag("FirstName", traveler.firstName)}${tag("Name", traveler.name)}</Person></Traveler></Traveler>`
    )
    .join("");
  return `<Travelers>${inner}</Travelers>`;
}

/**
 * PaymentMode du WSDL Partners (FolderService singleWsdl).
 * None, BankTransfer, BankOrder, OnlinePaymentCard, PaymentCard, Check, Cash, Custom.
 * Custom vaut 99. Il exige CustomModeId.
 */
export const MB3M_PAYMENT_MODES = [
  "None",
  "BankTransfer",
  "BankOrder",
  "OnlinePaymentCard",
  "PaymentCard",
  "Check",
  "Cash",
  "Custom",
] as const;

export type Mb3mPaymentMode = (typeof MB3M_PAYMENT_MODES)[number];

export type Mb3mPaymentAccount = {
  mode: Mb3mPaymentMode;
  bank: string;
  customModeId: number | null;
  warning: string | null;
};

const PAYMENT_MODE_UNKNOWN = "Mode de règlement non reconnu. MB3M reçoit None.";

function paymentText(source: string | null | undefined, label: string | null | undefined) {
  return `${source || ""} ${label || ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function isPliantVirtualCard(text: string) {
  return text.includes("carte virtuelle pliant");
}

/**
 * Mode CRM → PaymentMode du schéma.
 * Carte virtuelle Pliant : Custom si un CustomModeId est déjà configuré, sinon PaymentCard.
 */
export function mb3mPaymentMode(
  source: string | null | undefined,
  label: string | null | undefined,
  pliantCustomModeId?: number | null
): Mb3mPaymentMode {
  return mb3mPaymentAccount(source, label, pliantCustomModeId).mode;
}

/** Compte bancaire MB3M d’un crédit CRM, et le PaymentMode du schéma. */
export function mb3mPaymentAccount(
  source: string | null | undefined,
  label: string | null | undefined,
  pliantCustomModeId?: number | null
): Mb3mPaymentAccount {
  const text = paymentText(source, label);
  const raw = `${source || ""} ${label || ""}`.toLowerCase();
  const bank = source === "revolut" || raw.includes("revolut")
    ? "REVOLUT"
    : source === "stripe" || raw.includes("stripe")
      ? "STRIPE"
      : source === "pliant" || raw.includes("pliant")
        ? "PLIANT"
        : raw.includes("qonto")
          ? "QONTO"
          : "VIREMENT";
  const customId = Number.isInteger(pliantCustomModeId) && (pliantCustomModeId as number) > 0 ? (pliantCustomModeId as number) : null;
  const none = (warning: string | null = PAYMENT_MODE_UNKNOWN): Mb3mPaymentAccount => ({
    mode: "None",
    bank,
    customModeId: null,
    warning,
  });
  if (/\bcheque\b/.test(text)) return { mode: "Check", bank, customModeId: null, warning: null };
  if (text.includes("prelevement") || text.includes("sepa") || /\bordre\b/.test(text)) {
    return { mode: "BankOrder", bank, customModeId: null, warning: null };
  }
  if (text.includes("espece") || /\bcash\b/.test(text)) return { mode: "Cash", bank, customModeId: null, warning: null };
  if (isPliantVirtualCard(text)) {
    if (customId) return { mode: "Custom", bank, customModeId: customId, warning: null };
    return { mode: "PaymentCard", bank, customModeId: null, warning: null };
  }
  if (source === "stripe" || text.includes("stripe") || text.includes("apple pay") || text.includes("paiement en ligne") || text.includes("en ligne")) {
    // OnlinePaymentCard (« Carte bancaire (paiement en ligne) ») est refusé par MB3M pour un acompte
    // client, donc sur une pro forma non imprimée. PaymentCard (carte simple) est le mode sûr.
    return { mode: "PaymentCard", bank, customModeId: null, warning: null };
  }
  if (source === "pliant" || /carte|card|visa|mastercard|amex/.test(text)) {
    return { mode: "PaymentCard", bank, customModeId: null, warning: null };
  }
  if (source === "revolut" || /revolut|qonto|virement|transfer|wire/.test(text)) {
    return { mode: "BankTransfer", bank, customModeId: null, warning: null };
  }
  if (!text.trim()) return none();
  return none();
}

export function mb3mPaymentReference(transactionId: string) {
  return `CRM ${transactionId.trim()}`;
}

/** Compte bancaire MB3M (guid) par son nom : le règlement le demande en BankAccountId. */
let bankAccountCache: { at: number; rows: { uid: string; name: string }[] } | null = null;

export async function mb3mBankAccountUid(name: string, fetchImpl?: FetchImpl) {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  if (!bankAccountCache || Date.now() - bankAccountCache.at > 10 * 60 * 1000) {
    const xml = await mb3mSoap(
      "ConfigurationService",
      "IConfigurationService",
      "GetBankAccounts",
      '<GetBankAccounts xmlns="http://schemas.mb3m.fr/Partners"/>',
      fetchImpl
    );
    const rows = [...xml.matchAll(/<BankAccount>\s*<Uid>([^<]+)<\/Uid>\s*<Name>([^<]*)<\/Name>/g)].map((match) => ({
      uid: match[1].trim(),
      name: match[2].trim(),
    }));
    bankAccountCache = { at: Date.now(), rows };
  }
  const hits = bankAccountCache.rows.filter((row) => row.name.toLowerCase() === wanted);
  return hits.length === 1 ? hits[0].uid : null;
}

/** Pour les tests : oublie les comptes bancaires lus. */
export function mb3mResetBankAccountCache() {
  bankAccountCache = null;
}

/** Personne ou société : les deux propriétés du client Partners. */
export type Mb3mCustomerKind = "person" | "company";

/**
 * Encaissement client (FolderService.SavePayment). Le schéma est : FolderId au niveau de la requête,
 * puis Payment. Les champs de Piece (CreationDate, puis l’identité du client) viennent avant ceux du règlement
 * (Amount, CustomModeId, Mode, RefNumber, BankAccountId). Un champ hors de cet ordre est ignoré sans erreur :
 * c’est ce qui laissait MB3M sans client (-609 « Un règlement doit toujours être associé à un client »).
 * Un client déjà créé (Uid connu) part en CustomerIdentity, à la place de Customer.
 * Customer crée une fiche à la volée ; ce chemin n’en crée pas, donc Customer n’est pas envoyé.
 * Le type personne ou société n’est pas exigé : l’Uid suffit.
 * FolderId est l’Id du dossier (01-0002007). Un Uid à cet endroit est refusé (-401
 * « Il n'existe pas de dossier avec l'identifiant donné »). Sans Id, le champ est omis.
 */
export async function mb3mSavePayment(
  input: {
    folderId: string;
    amount: number;
    date: string;
    reference: string;
    bank: string;
    mode: string;
    customModeId?: number | null;
    customerUid: string;
    /** Ignoré : un Uid connu part en CustomerIdentity, sans Customer. */
    customerKind?: Mb3mCustomerKind | null;
    bankAccountUid?: string | null;
  },
  fetchImpl?: FetchImpl
) {
  const customerUid = (input.customerUid || "").trim();
  if (!customerUid) throw new Mb3mError("Le règlement n’a pas de client MB3M.", -1);
  const folderId = input.folderId.trim();
  const bankUid = (input.bankAccountUid || "").trim() || (await mb3mBankAccountUid(input.bank, fetchImpl));
  const custom = input.mode === "Custom" && input.customModeId ? tag("CustomModeId", input.customModeId) : "";
  const customer = mb3mCustomerIdentityXml(customerUid);
  const inner = `<FolderSavePaymentRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${tag("FolderId", folderId)}<Payment>${tag("CreationDate", `${dayStamp(input.date)}T00:00:00`)}${customer}${tag("Amount", money(input.amount))}${custom}${tag("Mode", input.mode.trim())}${tag("RefNumber", input.reference.trim())}${tag("BankAccountId", bankUid)}</Payment></FolderSavePaymentRequest>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "SavePayment", inner, fetchImpl);
  assertOperation(xml);
  const number = mb3mXmlText(xml, "Number");
  if (!number) throw new Mb3mError("MB3M n’a pas renvoyé de numéro de règlement.", -1);
  return { number };
}

/**
 * Pièce de règlement, lue par son numéro (FindAllPieces). Rien n’est écrit.
 * Sert quand la liste du client ne ramène pas un règlement déjà connu :
 * le solde (`Balance`) est le reste non lettré.
 */
export async function mb3mReadPayment(number: string, fetchImpl?: FetchImpl): Promise<Mb3mRemotePayment | null> {
  const wanted = number.trim();
  if (!/^[1-9]\d*$/.test(wanted)) return null;
  const xml = await mb3mSoap(
    "FolderService",
    "IFolderService",
    "FindAllPieces",
    mb3mLettragePieceQuery(wanted),
    fetchImpl
  );
  assertOperation(xml);
  for (const block of paymentBlocks(mb3mLocalNames(xml))) {
    const payment = paymentFromBlock(block);
    if (payment?.number === wanted) return payment;
  }
  return null;
}

/**
 * Lettrage du règlement sur la facture, pour le montant qui reste dû.
 * WriteMatching est une opération de PieceService (PieceMatchingRequest), pas de FolderService
 * (ContractFilter). Source : le règlement. Cible : la facture en cours, jamais une pièce barrée.
 * Les deux sont des PieceIdentity.
 */
export async function mb3mWriteMatching(
  input: { paymentNumber: string; invoiceNumber: string; amount: number },
  fetchImpl?: FetchImpl
) {
  const inner = `<PieceMatchingRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Source>${tag("Number", input.paymentNumber.trim())}</Source><Target>${tag("Number", input.invoiceNumber.trim())}</Target>${tag("Amount", money(input.amount))}</PieceMatchingRequest>`;
  const xml = await mb3mSoap("PieceService", "IPieceService", "WriteMatching", inner, fetchImpl);
  assertOperation(xml);
  return { id: mb3mXmlText(xml, "Uid") || mb3mXmlText(xml, "Id") || mb3mXmlText(xml, "Number") };
}

export type Mb3mRemotePayment = {
  number: string;
  reference: string;
  amount: number;
  date: string;
  /** Dossier MB3M du règlement. Vide si la liste ne le porte pas. */
  folderId?: string | null;
  invoiceNumber: string | null;
  /** Reste à lettrer. 0 : déjà entièrement lettré. */
  unmatched: number;
  /** Pièce barrée ou annulée dans MB3M. On ne la réutilise pas. */
  cancelled?: boolean;
};

/**
 * Règlements du client. FolderService n’a pas d’opération FindPayments
 * (ContractFilter). La même recherche que les factures, avec IncludePayments.
 * `folderId` limite à un dossier ; sans lui, la recherche est celle du client.
 */
export function mb3mFindPaymentsQuery(customerUid: string, pageIndex: number, pageSize = PIECE_PAGE_SIZE, folderId?: string | null) {
  const folder = (folderId || "").trim();
  const folderXml = folder ? `<FolderId>${escapeMb3mXml(folder)}</FolderId>` : "";
  return `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><Customer><Uid>${escapeMb3mXml(customerUid.trim())}</Uid></Customer>${folderXml}<IncludeInvoices>true</IncludeInvoices><IncludePayments>true</IncludePayments><PageIndex>${pageIndex}</PageIndex><PageSize>${pageSize}</PageSize></FolderFindPiecesQuery>`;
}

const PAYMENT_BLOCK_TAGS = new Set(["Payment", "PaymentSummary", "Piece", "PieceSummary", "Invoice", "InvoiceSummary"]);

/** Balises de premier niveau. Un lettrage imbriqué dans une facture n’est pas un encaissement. */
function topLevelBlocks(xml: string, names: Set<string>) {
  const re = /<(\/?)([A-Za-z][\w]*)(?:\s[^>]*)?>/g;
  const blocks: string[] = [];
  let depth = 0;
  let start = -1;
  let name = "";
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const closing = match[1] === "/";
    const tag = match[2];
    if (!names.has(tag)) continue;
    if (!closing && depth === 0) {
      start = match.index;
      name = tag;
      depth = 1;
      continue;
    }
    if (tag !== name || depth === 0) continue;
    depth += closing ? -1 : 1;
    if (depth === 0 && start >= 0) {
      blocks.push(xml.slice(start, re.lastIndex));
      start = -1;
    }
  }
  return blocks;
}

function paymentKind(block: string) {
  return ["Type", "PieceType", "Kind", "Nature", "DocumentType", "PieceKind", "Category"]
    .map((name) => mb3mXmlText(block, name))
    .filter(Boolean)
    .join(" ");
}

function isPaymentBlock(block: string) {
  const tag = /^<([A-Za-z]+)/.exec(block)?.[1] || "";
  if (tag === "Payment" || tag === "PaymentSummary") return true;
  const flag = /<IsPayment>\s*(true|false)\s*</i.exec(block)?.[1];
  if (flag) return flag.toLowerCase() === "true";
  return /paye?ment|r[eè]glement|encaissement/i.test(paymentKind(block));
}

function paymentBlocks(xml: string) {
  const local = mb3mLocalNames(xml);
  return topLevelBlocks(local, PAYMENT_BLOCK_TAGS).filter(isPaymentBlock);
}

function withoutMatchings(block: string) {
  const line = /<(?:Matching|Lettering|Pointage|Affectation|Settlement)(?:\s[^>]*)?>[\s\S]*?<\/(?:Matching|Lettering|Pointage|Affectation|Settlement)>/g;
  const empty = /<(?:Matchings|Letterings|Pointages|Affectations|Settlements)(?:\s[^>]*)?>\s*<\/(?:Matchings|Letterings|Pointages|Affectations|Settlements)>/g;
  let current = block;
  let previous = "";
  while (current !== previous) {
    previous = current;
    current = current.replace(line, "").replace(empty, "");
  }
  return current;
}

/** Montant, numéro et reste de l’encaissement, pas ceux du lettrage déjà fait. */
function paymentHead(block: string) {
  return withoutMatchings(withoutNestedIdentities(block));
}

function paymentNumber(block: string) {
  const head = paymentHead(block);
  const identity = head.match(/<Identity(?:\s[^>]*)?>[\s\S]*?<\/Identity>/)?.[0] || "";
  return mb3mXmlText(identity, "Number") || mb3mXmlText(head, "Number");
}

function paymentFromBlock(block: string): Mb3mRemotePayment | null {
  const head = paymentHead(block);
  const number = paymentNumber(block);
  const amount = Number(mb3mXmlText(head, "Amount") || mb3mXmlText(head, "Total") || mb3mXmlText(head, "TotalPrice"));
  const date = (
    mb3mXmlText(head, "Date") ||
    mb3mXmlText(head, "CreationDate") ||
    mb3mXmlText(head, "DateCreation") ||
    mb3mXmlText(head, "PieceDate") ||
    mb3mXmlText(head, "DatePayment") ||
    mb3mXmlText(head, "PaymentDate")
  ).slice(0, 10);
  if (!number || !Number.isFinite(amount) || amount <= 0) return null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const invoiceNumber = mb3mXmlText(head, "PieceNumber") || mb3mXmlText(head, "InvoiceNumber") || mb3mXmlText(block, "PieceNumber") || null;
  return {
    number,
    reference: mb3mXmlText(head, "Reference"),
    amount,
    date,
    folderId: paymentFolderId(block),
    invoiceNumber,
    unmatched: paymentUnmatched(block, amount),
    ...(blockCancelled(block) ? { cancelled: true } : {}),
  };
}

function paymentFolderId(block: string) {
  const direct = mb3mXmlText(block, "FolderId");
  if (direct) return direct;
  const folder = mb3mLocalNames(block).match(/<Folder(?:\s[^>]*)?>[\s\S]*?<\/Folder>/)?.[0] || "";
  return mb3mXmlText(folder, "Id") || null;
}

async function readPaymentPage(customerUid: string, page: number, pageSize: number, folderId: string | null, fetchImpl?: FetchImpl) {
  const xml = await mb3mSoap(
    "FolderService",
    "IFolderService",
    "FindAllPieces",
    mb3mFindPaymentsQuery(customerUid, page, pageSize, folderId),
    fetchImpl
  );
  assertOperation(xml);
  const local = mb3mLocalNames(xml);
  const payments = paymentBlocks(local).flatMap((block) => {
    const payment = paymentFromBlock(block);
    return payment ? [payment] : [];
  });
  const reported = Number(mb3mXmlText(local, "TotalCount"));
  const pageItems = topLevelBlocks(local, PAYMENT_BLOCK_TAGS);
  const done = !pageItems.length || pageItems.length < pageSize || (Number.isFinite(reported) && reported >= 0 && (page + 1) * pageSize >= reported);
  return { payments, done };
}

/**
 * Règlements du client, d’abord dans les dossiers donnés (le dossier de la facture en tête),
 * puis sur tout le client. Un règlement déjà lu dans un dossier n’est pas écrasé.
 */
export async function mb3mFindCustomerPayments(
  customerUid: string,
  fetchImpl?: FetchImpl,
  pageSize = PIECE_PAGE_SIZE,
  folderIds: string[] = []
): Promise<Mb3mRemotePayment[]> {
  const scopes: (string | null)[] = [
    ...new Set(folderIds.map((id) => id.trim()).filter(Boolean)),
    null,
  ];
  const seen = new Set<string>();
  const payments: Mb3mRemotePayment[] = [];
  let any = false;
  let lastError: Error | null = null;
  for (const folderId of scopes) {
    try {
      for (let page = 0; page < 40; page += 1) {
        const batch = await readPaymentPage(customerUid, page, pageSize, folderId, fetchImpl);
        any = true;
        for (const payment of batch.payments) {
          if (seen.has(payment.number)) continue;
          seen.add(payment.number);
          payments.push(payment);
        }
        if (batch.done) break;
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("lecture");
      console.error(`[mb3m] règlements ${folderId || "client"}`, lastError.message);
    }
  }
  if (!any && lastError) throw lastError;
  console.info(
    `[mb3m] règlements : ${payments.map((payment) => `${payment.number} dossier ${payment.folderId || "?"} reste ${payment.unmatched} sur ${payment.amount}`).join(", ") || "aucun"}`
  );
  return payments;
}

function paymentUnmatched(block: string, amount: number) {
  const head = paymentHead(block);
  const named = firstAmount(head, [
    "UnmatchedAmount",
    "RemainingAmount",
    "AmountToMatch",
    "LeftAmount",
    "LeftToPay",
    "AmountLeft",
    "Balance",
    "Solde",
    "UnletteredAmount",
    "LeftToLetter",
    "ResteALettrer",
    "NotMatchedAmount",
    "AmountNotMatched",
    "OpenAmount",
  ]);
  if (named != null) return Math.max(0, Math.round(named * 100) / 100);
  const matched = firstAmount(head, ["MatchedAmount", "AmountMatched", "LetteredAmount", "Matched"]);
  if (matched != null) return Math.max(0, Math.round((amount - matched) * 100) / 100);
  const parts = [...block.matchAll(/<(?:Matching|Lettering|Pointage|Affectation)(?:\s[^>]*)?>[\s\S]*?<\/(?:Matching|Lettering|Pointage|Affectation)>/g)];
  if (parts.length) {
    const used = parts.reduce((sum, part) => sum + (Number(mb3mXmlText(part[0], "Amount")) || 0), 0);
    return Math.max(0, Math.round((amount - used) * 100) / 100);
  }
  const lettered = Boolean(mb3mXmlText(head, "PieceNumber") || mb3mXmlText(head, "InvoiceNumber"));
  return lettered ? 0 : amount;
}

function firstAmount(block: string, names: string[]) {
  for (const name of names) {
    const raw = mb3mXmlText(block, name);
    if (!raw) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

const LETTRAGE_CENT = 0.005;

export type Mb3mLettrageSnapshot = {
  /** Un règlement est lettré sur la facture, ou un règlement du dossier a un reste inférieur à son montant. */
  lettered: boolean;
  /** Montant TTC de la facture visée, quand la liste le porte. */
  amount: number | null;
  /** Solde de la facture visée. */
  balance: number | null;
  /** La facture visée était dans la réponse. */
  seen: boolean;
};

function lettrageCents(value: number) {
  return Math.round(value * 100) / 100;
}

/** Reste strictement inférieur au montant : une partie est lettrée. */
function balanceIsLettered(balance: number, amount: number) {
  return balance < amount - LETTRAGE_CENT;
}

/**
 * Lettrage lu dans une réponse FindAllPieces.
 * La facture est lettrée si son solde (Balance) est inférieur à son TTC.
 * Un règlement du dossier l’est aussi si son reste est inférieur à son montant.
 */
export function mb3mLettrageFromXml(
  xml: string,
  invoiceNumber: string,
  options?: { folderId?: string | null; folderScoped?: boolean }
): Mb3mLettrageSnapshot {
  const wanted = invoiceNumber.trim();
  const folderId = (options?.folderId || "").trim();
  const folderScoped = Boolean(options?.folderScoped);
  let lettered = false;
  let amount: number | null = null;
  let balance: number | null = null;
  let seen = false;
  for (const block of topLevelBlocks(mb3mLocalNames(xml), PAYMENT_BLOCK_TAGS)) {
    if (isPaymentBlock(block)) {
      const payment = paymentFromBlock(block);
      if (!payment) continue;
      const actual = (payment.folderId || "").trim();
      if (folderId && actual && actual !== folderId) continue;
      if (folderId && !actual && !folderScoped) continue;
      if (balanceIsLettered(payment.unmatched, payment.amount)) lettered = true;
      continue;
    }
    if (paymentNumber(block) !== wanted) continue;
    seen = true;
    const head = paymentHead(block).split(/<Lines>/)[0] || paymentHead(block);
    const total = firstAmount(head, ["Amount", "Total", "TotalPrice"]);
    const left = firstAmount(head, ["Balance", "Solde"]);
    if (total != null && total > 0) amount = lettrageCents(total);
    if (left != null) balance = lettrageCents(Math.max(0, left));
    if (amount != null && balance != null && balanceIsLettered(balance, amount)) lettered = true;
  }
  return { lettered, amount, balance, seen };
}

function mergeLettrage(left: Mb3mLettrageSnapshot, right: Mb3mLettrageSnapshot): Mb3mLettrageSnapshot {
  return {
    lettered: left.lettered || right.lettered,
    amount: left.amount ?? right.amount,
    balance: left.balance ?? right.balance,
    seen: left.seen || right.seen,
  };
}

function lettrageKnown(snap: Mb3mLettrageSnapshot) {
  return snap.lettered || (snap.seen && snap.amount != null && snap.balance != null);
}

function mb3mLettragePieceQuery(number: string) {
  return `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><IncludeInvoices>true</IncludeInvoices><IncludePayments>true</IncludePayments><Number>${escapeMb3mXml(number)}</Number><PageIndex>0</PageIndex><PageSize>20</PageSize></FolderFindPiecesQuery>`;
}

/**
 * Solde de la facture et règlements du dossier, via FindAllPieces
 * (Balance, IsPayment, Identity/Number). Ne crée ni n’annule rien.
 */
export async function mb3mReadLettrage(
  input: { number: string; folderId?: string | null; customerUid?: string | null },
  fetchImpl?: FetchImpl
): Promise<Mb3mLettrageSnapshot> {
  const number = input.number.trim();
  if (!/^[1-9]\d*$/.test(number)) throw new Mb3mError("Numéro de facture MB3M invalide.", -1);
  const folderId = (input.folderId || "").trim() || null;
  const customerUid = (input.customerUid || "").trim();
  let snap: Mb3mLettrageSnapshot = { lettered: false, amount: null, balance: null, seen: false };
  let folderError: Error | null = null;
  if (customerUid && folderId) {
    try {
      for (let page = 0; page < 40 && !lettrageKnown(snap); page += 1) {
        const xml = await mb3mSoap(
          "FolderService",
          "IFolderService",
          "FindAllPieces",
          mb3mFindPaymentsQuery(customerUid, page, PIECE_PAGE_SIZE, folderId),
          fetchImpl
        );
        assertOperation(xml);
        snap = mergeLettrage(snap, mb3mLettrageFromXml(xml, number, { folderId, folderScoped: true }));
        const local = mb3mLocalNames(xml);
        const pageItems = topLevelBlocks(local, PAYMENT_BLOCK_TAGS);
        const reported = Number(mb3mXmlText(local, "TotalCount"));
        const done =
          !pageItems.length ||
          pageItems.length < PIECE_PAGE_SIZE ||
          (Number.isFinite(reported) && reported >= 0 && (page + 1) * PIECE_PAGE_SIZE >= reported);
        if (done || snap.lettered) break;
      }
    } catch (err) {
      folderError = err instanceof Error ? err : new Error("lecture");
    }
  }
  if (!lettrageKnown(snap)) {
    try {
      const xml = await mb3mSoap(
        "FolderService",
        "IFolderService",
        "FindAllPieces",
        mb3mLettragePieceQuery(number),
        fetchImpl
      );
      assertOperation(xml);
      snap = mergeLettrage(snap, mb3mLettrageFromXml(xml, number, { folderId, folderScoped: false }));
    } catch (err) {
      if (!snap.lettered) throw folderError || err;
    }
  }
  if (folderError && !snap.lettered) throw folderError;
  if (!lettrageKnown(snap)) throw new Mb3mError("Le lettrage de la pro forma n’a pas pu être lu.", -1);
  console.info(
    `[mb3m] lettrage ${number} ${snap.lettered ? "lettré" : "ouvert"} solde ${snap.balance ?? "?"} sur ${snap.amount ?? "?"}`
  );
  return snap;
}

export type Mb3mRemotePiece = {
  number: string;
  refCommand: string;
  folderId: string | null;
  cancelled: boolean;
  printed: boolean;
  /** Total TTC quand la liste le porte déjà (sinon le détail). */
  amount: number | null;
  /** Uid de la pièce, pas celui du client. */
  uid: string | null;
};

/** Client, dossier imbriqué et agence : leur Uid n’est pas celui de la pièce. */
function withoutNestedIdentities(xml: string) {
  return mb3mLocalNames(xml)
    .replace(/<CustomerIdentity(?:\s[^>]*)?>[\s\S]*?<\/CustomerIdentity>/g, "")
    .replace(/<FolderIdentity(?:\s[^>]*)?>[\s\S]*?<\/FolderIdentity>/g, "")
    .replace(/<Agency(?:\s[^>]*)?>[\s\S]*?<\/Agency>/g, "")
    .replace(/<Customer(?:\s[^>]*)?>[\s\S]*?<\/Customer>/g, "")
    .replace(/<Folder(?:\s[^>]*)?>[\s\S]*?<\/Folder>/g, "");
}

/**
 * Uid de la pièce elle-même. D’abord le bloc Identity, jamais le client ni le dossier
 * qui précèdent dans FindAllPieces.
 */
export function mb3mEntityUid(block: string) {
  const stripped = withoutNestedIdentities(block);
  const identity = stripped.match(/<Identity(?:\s[^>]*)?>[\s\S]*?<\/Identity>/)?.[0];
  if (identity) {
    const uid = mb3mXmlText(identity, "Uid");
    if (uid) return uid;
  }
  return mb3mXmlText(stripped, "Uid") || null;
}

function pieceOwnUid(block: string) {
  return mb3mEntityUid(block);
}

function pieceBlocks(xml: string) {
  const local = mb3mLocalNames(xml);
  return (
    local.match(
      /<(?:PieceSummary|InvoiceSummary|Piece|Invoice)(?:\s[^>]*)?>[\s\S]*?<\/(?:PieceSummary|InvoiceSummary|Piece|Invoice)>/g
    ) || []
  ).filter((block) => !/^<InvoiceLine[\s>]/.test(block));
}

function blockAmount(block: string) {
  const head = block.split(/<Lines>/)[0] || block;
  const headAmount = Number(mb3mXmlText(head, "Total") || mb3mXmlText(head, "Amount") || mb3mXmlText(head, "TotalPrice"));
  if (Number.isFinite(headAmount) && headAmount > 0) return Math.round(headAmount * 100) / 100;
  const lines = block.match(/<InvoiceLine(?:\s[^>]*)?>[\s\S]*?<\/InvoiceLine>/g) || [];
  const sum = lines.reduce((total, line) => {
    const net = Number(mb3mXmlText(line, "NetPriceTotal"));
    const margin = Number(mb3mXmlText(line, "MarginUnit"));
    return total + (Number.isFinite(net) ? net : 0) + (Number.isFinite(margin) ? margin : 0);
  }, 0);
  return sum > 0 ? Math.round(sum * 100) / 100 : null;
}

function blockCancelled(block: string) {
  if (/<(?:Cancelled|IsCancelled|Canceled|IsCanceled)>\s*true\s*</i.test(block)) return true;
  const status = ["Status", "State", "PieceStatus", "DocumentStatus"]
    .map((name) => mb3mXmlText(block, name))
    .filter(Boolean)
    .join(" ");
  return /^(?:cancelled|canceled|annul[eé]e?|barr[eé]e?)$/i.test(status.trim());
}

function blockPrinted(block: string) {
  return /<(?:DatePrint|PrintedDate)(?:\s[^>]*)?>\s*[^<\s][^<]*</.test(block);
}

const PIECE_PAGE_SIZE = 50;

/** Corps de FindAllPieces. Le contrat attend FolderFindPiecesQuery, pas une requête inventée. */
export function mb3mFindPiecesQuery(customerUid: string, pageIndex: number, pageSize = PIECE_PAGE_SIZE) {
  return `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><Customer><Uid>${escapeMb3mXml(customerUid.trim())}</Uid></Customer><IncludeInvoices>true</IncludeInvoices><PageIndex>${pageIndex}</PageIndex><PageSize>${pageSize}</PageSize></FolderFindPiecesQuery>`;
}

function piecesOf(xml: string): Mb3mRemotePiece[] {
  return pieceBlocks(xml).flatMap((block) => {
    const number = mb3mXmlText(block, "Number");
    if (!number) return [];
    return [
      {
        number,
        refCommand: mb3mXmlText(block, "RefCommand"),
        folderId: mb3mXmlText(block, "FolderId") || null,
        cancelled: blockCancelled(block),
        printed: blockPrinted(block),
        amount: blockAmount(block),
        uid: pieceOwnUid(block),
      },
    ];
  });
}

/** Factures du client, toutes les pages. Le filtre est le client : un PNR ou un dossier ne filtre pas. */
export async function mb3mFindCustomerPieces(
  customerUid: string,
  fetchImpl?: FetchImpl,
  pageSize = PIECE_PAGE_SIZE
): Promise<Mb3mRemotePiece[]> {
  const seen = new Set<string>();
  const pieces: Mb3mRemotePiece[] = [];
  let total = Number.POSITIVE_INFINITY;
  for (let page = 0; page < 40 && pieces.length < total; page += 1) {
    const xml = await mb3mSoap(
      "FolderService",
      "IFolderService",
      "FindAllPieces",
      mb3mFindPiecesQuery(customerUid, page, pageSize),
      fetchImpl
    );
    assertOperation(xml);
    const reported = Number(mb3mXmlText(xml, "TotalCount"));
    if (Number.isFinite(reported) && reported >= 0) total = reported;
    const batch = piecesOf(xml).filter((piece) => {
      if (seen.has(piece.number)) return false;
      seen.add(piece.number);
      return true;
    });
    pieces.push(...batch);
    if (!batch.length || batch.length < pageSize) break;
  }
  return pieces;
}

export type Mb3mRemoteInvoice = {
  number: string;
  refCommand: string;
  folderId: string | null;
  cancelled: boolean;
  amount: number | null;
  date: string | null;
  activityIds: number[];
  travelers: { firstName: string; lastName: string }[];
  printed: boolean;
  uid: string | null;
  /** Référence fournisseur de chaque ligne (billet ou PNR). */
  lineRefs?: string[];
};

/** Corps accepté par IPieceService : PieceGetRequest, avec les lignes. PieceGetInvoiceRequest répond 500. */
export function mb3mPieceGetRequest(number: string) {
  return `<PieceGetRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${tag("Number", number.trim())}<Options><IncludeLines>true</IncludeLines></Options></PieceGetRequest>`;
}

/** Détail d’une facture : PNR (`RefCommand`), billets (`RefPiece`), activité, voyageurs. */
export async function mb3mGetInvoice(number: string, fetchImpl?: FetchImpl): Promise<Mb3mRemoteInvoice> {
  const pieceNumber = number.trim();
  const inner = mb3mPieceGetRequest(pieceNumber);
  const attempts = [
    { action: "Get", inner },
    { action: "GetInvoice", inner },
  ];
  let xml = "";
  let last: unknown;
  for (const attempt of attempts) {
    try {
      xml = await mb3mSoap("PieceService", "IPieceService", attempt.action, attempt.inner, fetchImpl);
      last = null;
      break;
    } catch (err) {
      last = err;
      const message = err instanceof Error ? err.message : "";
      if (!/ContractFilter|deserializ/i.test(message)) throw err;
    }
  }
  if (last) throw last;
  assertOperation(xml);
  const local = mb3mLocalNames(xml);
  const invoice = local.match(/<Invoice(?:\s[^>]*)?>[\s\S]*?<\/Invoice>/)?.[0] || local;
  const head = invoice.split("<Lines>")[0] || invoice;
  const lineBlocks = invoice.match(/<InvoiceLine(?:\s[^>]*)?>[\s\S]*?<\/InvoiceLine>/g) || [];
  const activityIds = lineBlocks.flatMap((block) => {
    const id = Number(mb3mXmlText(block, "ActivityId"));
    return Number.isInteger(id) && id > 0 ? [id] : [];
  });
  const lineSum = lineBlocks.reduce((sum, block) => {
    const net = Number(mb3mXmlText(block, "NetPriceTotal"));
    const margin = Number(mb3mXmlText(block, "MarginUnit"));
    const part = (Number.isFinite(net) ? net : 0) + (Number.isFinite(margin) ? margin : 0);
    return sum + part;
  }, 0);
  const headAmount = Number(mb3mXmlText(head, "Total") || mb3mXmlText(head, "Amount"));
  const amount = Number.isFinite(headAmount) && headAmount > 0 ? headAmount : lineSum > 0 ? Math.round(lineSum * 100) / 100 : null;
  const date = (mb3mXmlText(head, "Date") || mb3mXmlText(head, "DateStart")).slice(0, 10);
  const lineRefs = lineBlocks.map((block) => mb3mXmlText(block, "RefPiece")).filter(Boolean);
  const travelers = [...invoice.matchAll(/<Traveler(?:\s[^>]*)?>[\s\S]*?<\/Traveler>/g)].flatMap((match) => {
    const person = match[0].match(/<Person(?:\s[^>]*)?>[\s\S]*?<\/Person>/)?.[0] || match[0];
    const firstName = mb3mXmlText(person, "FirstName");
    const lastName = mb3mXmlText(person, "Name");
    return firstName || lastName ? [{ firstName, lastName }] : [];
  });
  return {
    number: mb3mXmlText(head, "Number") || number.trim(),
    refCommand: mb3mXmlText(head, "RefCommand") || mb3mXmlText(invoice, "RefCommand"),
    folderId: mb3mXmlText(head, "FolderId") || null,
    cancelled: blockCancelled(invoice),
    amount,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    activityIds,
    travelers,
    printed: blockPrinted(invoice),
    uid: pieceOwnUid(invoice),
    lineRefs,
  };
}

/**
 * Corps de IPieceService/ChangeFolder. NewFolder est une FolderIdentity.
 * IFolderService/ChangeFolder n’existe pas (ContractFilter).
 */
export function mb3mChangeFolderBody(input: {
  number: string;
  folderId: string;
  folderUid?: string | null;
  pieceUid?: string | null;
}) {
  const number = input.number.trim();
  const folderId = input.folderId.trim();
  const folderUid = (input.folderUid || "").trim();
  const pieceUid = (input.pieceUid || "").trim();
  return `<PieceChangeFolderRequest xmlns="http://schemas.mb3m.fr/Partners"><Uid>${escapeMb3mXml(pieceUid)}</Uid><Number>${escapeMb3mXml(number)}</Number><NewFolder><Id>${escapeMb3mXml(folderId)}</Id><Uid>${escapeMb3mXml(folderUid)}</Uid></NewFolder></PieceChangeFolderRequest>`;
}

/** Range une facture sans dossier dans le dossier du séjour. */
export async function mb3mChangeFolder(
  input: { number: string; folderId: string; folderUid?: string | null; pieceUid?: string | null },
  fetchImpl?: FetchImpl
) {
  const xml = await mb3mSoap("PieceService", "IPieceService", "ChangeFolder", mb3mChangeFolderBody(input), fetchImpl);
  assertOperation(xml);
  return { number: input.number.trim(), folderId: input.folderId.trim() };
}

export async function mb3mAddInvoice(
  input: {
    folderId: string;
    customerUid: string;
    title: string;
    lines: Mb3mLine[];
    dateStart?: string;
    dateEnd?: string;
    destination?: string;
    destinationIso?: string;
    refCommand?: string;
    travelers?: Mb3mTraveler[];
    agencyUid?: string | null;
    /** Pièce que celle-ci remplace. Relue juste avant l’envoi : une pièce imprimée bloque l’ajout. */
    replacesNumber?: string | null;
  },
  fetchImpl?: FetchImpl
) {
  const replaces = (input.replacesNumber || "").trim();
  if (replaces) await mb3mGuardOpenPiece(replaces, "remplacer", fetchImpl);
  const inner = `<FolderAddPiecesRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><FolderId>${escapeMb3mXml(input.folderId.trim())}</FolderId><Invoice>${agencyXml(input.agencyUid)}${mb3mCustomerIdentityXml(input.customerUid)}${tag("Title", input.title.trim())}${tag("RefCommand", input.refCommand?.trim())}${tag("DateEnd", input.dateEnd ? dayStamp(input.dateEnd) : "")}${tag("DateStart", input.dateStart ? dayStamp(input.dateStart) : "")}${tag("Destination", input.destination?.trim())}${tag("DestinationIso", input.destinationIso?.trim())}<Lines>${linesXml("InvoiceLine", input.lines, input.agencyUid)}</Lines>${travelersXml(input.travelers)}</Invoice></FolderAddPiecesRequest>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "AddPieces", inner, fetchImpl);
  assertOperation(xml);
  return pieceIdentity(xml, "Invoice");
}

/** PDF d’une pièce. ResultCode 0 avec un fichier est un succès : l’exemple officiel renvoie 0. */
export function mb3mPdfBytes(xml: string) {
  const payload = mb3mXmlText(xml, "Payload").replace(/\s+/g, "");
  if (!payload) {
    const raw = mb3mXmlText(xml, "ResultCode");
    const code = Number(raw);
    const spoken = mb3mXmlText(xml, "Message") || mb3mXmlText(xml, "Details");
    throw new Mb3mError(spoken ? mb3mOperationMessage(xml) : "MB3M n’a pas renvoyé le PDF.", Number.isFinite(code) ? code : -1);
  }
  const bytes = Buffer.from(payload, "base64");
  if (bytes.length < 5 || bytes.subarray(0, 4).toString("utf8") !== "%PDF") {
    throw new Mb3mError("Le fichier MB3M n’est pas un PDF.", -1);
  }
  return {
    bytes,
    contentType: mb3mXmlText(xml, "ContentType") || "application/pdf",
    fileName: mb3mXmlText(xml, "SuggestedFilename"),
  };
}

export async function mb3mRenderPiece(input: { number: string }, fetchImpl?: FetchImpl) {
  const number = input.number.trim();
  if (!/^[1-9]\d*$/.test(number)) throw new Mb3mError("Numéro de facture MB3M invalide.", -1);
  const inner = `<RenderPieceRequest xmlns="http://schemas.mb3m.fr/Partners"><Format>Pdf</Format><Id><Number>${number}</Number></Id></RenderPieceRequest>`;
  const xml = await mb3mSoap("RenderService", "IRenderService", "Piece", inner, fetchImpl);
  return mb3mPdfBytes(xml);
}

/**
 * Une pièce filtrée par numéro. DatePrint ou PrintedDate veut dire qu’elle est émise.
 * Une pièce barrée ou annulée est absente : on n’écrit plus dessus.
 */
export function mb3mPieceState(xml: string, number?: string): "printed" | "open" | "missing" {
  if (mb3mXmlText(xml, "TotalCount") === "0") return "missing";
  const local = mb3mLocalNames(xml);
  const blocks = pieceBlocks(local).filter((block) => mb3mXmlText(block, "Number"));
  const wanted = (number || "").trim();
  const mine = wanted ? blocks.filter((block) => mb3mXmlText(block, "Number") === wanted) : blocks;
  if (mine.length && mine.every(blockCancelled)) return "missing";
  const alive = mine.filter((block) => !blockCancelled(block));
  const body = (alive.length ? alive : mine).join("") || local;
  if (blockPrinted(body)) return "printed";
  if (mb3mXmlText(body, "Number") || mb3mXmlText(local, "Number")) return "open";
  return "missing";
}

export async function mb3mFindPiece(number: string, fetchImpl?: FetchImpl) {
  const pieceNumber = number.trim();
  if (!/^[1-9]\d*$/.test(pieceNumber)) throw new Mb3mError("Numéro de facture MB3M invalide.", -1);
  const inner = `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><IncludeInvoices>true</IncludeInvoices><Number>${pieceNumber}</Number><PageIndex>0</PageIndex><PageSize>5</PageSize></FolderFindPiecesQuery>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "FindAllPieces", inner, fetchImpl);
  const fault = mb3mXmlText(xml, "faultstring");
  if (fault) throw new Mb3mError(fault, -1);
  return mb3mPieceState(xml, pieceNumber);
}

function invoiceBlockNumber(block: string) {
  const stripped = block
    .replace(/<CustomerIdentity(?:\s[^>]*)?>[\s\S]*?<\/CustomerIdentity>/g, "")
    .replace(/<Customer(?:\s[^>]*)?>[\s\S]*?<\/Customer>/g, "")
    .replace(/<FolderIdentity(?:\s[^>]*)?>[\s\S]*?<\/FolderIdentity>/g, "")
    .replace(/<Folder(?:\s[^>]*)?>[\s\S]*?<\/Folder>/g, "");
  const identity = stripped.match(/<Identity(?:\s[^>]*)?>[\s\S]*?<\/Identity>/)?.[0] || "";
  return (mb3mXmlText(identity, "Number") || mb3mXmlText(stripped, "Number")).replace(/^0+/, "");
}

function invoiceCustomerUid(block: string) {
  const identity = block.match(/<CustomerIdentity(?:\s[^>]*)?>[\s\S]*?<\/CustomerIdentity>/)?.[0] || "";
  const fromIdentity = mb3mXmlText(identity, "Uid");
  if (fromIdentity) return fromIdentity;
  const customer = block.match(/<Customer(?:\s[^>]*)?>[\s\S]*?<\/Customer>/)?.[0] || "";
  return mb3mXmlText(customer, "Uid");
}

/** Uid du compte MB3M porté par la facture. Une pièce barrée ou un règlement ne compte pas. */
export function mb3mInvoiceCustomerUid(xml: string, number: string) {
  const wanted = number.replace(/^0+/, "");
  if (!wanted) return null;
  const local = mb3mLocalNames(xml);
  const blocks =
    local.match(
      /<(?:PieceSummary|InvoiceSummary|Piece|Invoice)(?:\s[^>]*)?>[\s\S]*?<\/(?:PieceSummary|InvoiceSummary|Piece|Invoice)>/g
    ) || [];
  for (const block of blocks) {
    if (/^<InvoiceLine[\s>]/.test(block)) continue;
    if (invoiceBlockNumber(block) !== wanted) continue;
    if (/<IsPayment>\s*true\s*</i.test(block)) continue;
    if (/<(?:Cancelled|IsCancelled)>\s*true\s*</i.test(block)) continue;
    const uid = invoiceCustomerUid(block);
    if (uid) return uid;
  }
  return null;
}

/**
 * Lecture seule de la facture (FindAllPieces). Aucune écriture.
 * Sans accès MB3M, ou si la pièce n’a pas de compte, renvoie null.
 */
export async function mb3mReadInvoiceCustomer(number: string, fetchImpl?: FetchImpl): Promise<string | null> {
  const pieceNumber = number.trim().replace(/^0+/, "");
  if (!/^[1-9]\d*$/.test(pieceNumber)) return null;
  if (!mb3mConfigured()) return null;
  const inner = `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><IncludeInvoices>true</IncludeInvoices><Number>${pieceNumber}</Number><PageIndex>0</PageIndex><PageSize>5</PageSize></FolderFindPiecesQuery>`;
  try {
    const xml = await mb3mSoap("FolderService", "IFolderService", "FindAllPieces", inner, fetchImpl);
    return mb3mInvoiceCustomerUid(xml, pieceNumber);
  } catch {
    return null;
  }
}

/**
 * Relit la pièce juste avant de l’annuler ou de la remplacer.
 * DatePrint ou PrintedDate : refus, l’appel d’écriture ne part pas.
 */
export async function mb3mGuardOpenPiece(
  number: string,
  purpose: "annuler" | "remplacer",
  fetchImpl?: FetchImpl
) {
  const pieceNumber = number.trim();
  const state = await mb3mFindPiece(pieceNumber, fetchImpl);
  if (state !== "printed") return state;
  const message =
    purpose === "annuler"
      ? `La pièce MB3M n° ${pieceNumber} est imprimée. Le CRM ne l’annule pas.`
      : `La pièce MB3M n° ${pieceNumber} est imprimée. Le CRM n’ajoute pas de pièce à la place.`;
  console.error(`[mb3m] ${message}`);
  throw new Mb3mError(message, -1);
}

export async function mb3mCancelInvoice(folderId: string, number: string, fetchImpl?: FetchImpl) {
  const pieceNumber = number.trim();
  if (!/^[1-9]\d*$/.test(pieceNumber)) throw new Mb3mError("Numéro de facture MB3M invalide.", -1);
  await mb3mGuardOpenPiece(pieceNumber, "annuler", fetchImpl);
  const inner = `<FolderCancelPieceRequest xmlns="http://schemas.mb3m.fr/Partners"><FolderId>${escapeMb3mXml(folderId.trim())}</FolderId><Number>${pieceNumber}</Number></FolderCancelPieceRequest>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "CancelInvoice", inner, fetchImpl);
  assertOperation(xml);
}

export async function mb3mAddCreditNote(
  input: {
    folderId: string;
    customerUid: string;
    folderTitle: string;
    folderType: Mb3mFolderType;
    dateStart: string;
    dateEnd: string;
    title: string;
    lines: Mb3mLine[];
    destinationIso?: string;
    refCommand?: string;
    agencyUid?: string | null;
  },
  fetchImpl?: FetchImpl
) {
  assertMb3mCreditNoteAllowed();
  const agency = agencyXml(input.agencyUid);
  const inner = `<FolderSaveRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Folder>${agency}<CreditNotes><CreditNote>${agency}${mb3mCustomerIdentityXml(input.customerUid)}${tag("Title", input.title.trim())}${tag("RefCommand", input.refCommand?.trim())}${tag("DateEnd", dayStamp(input.dateEnd))}${tag("DateStart", dayStamp(input.dateStart))}${tag("DestinationIso", input.destinationIso?.trim())}<Lines>${linesXml("CreditNoteLine", input.lines, input.agencyUid)}</Lines></CreditNote></CreditNotes>${mb3mCustomerIdentityXml(input.customerUid)}${tag("DateEnd", `${dayStamp(input.dateEnd)}T00:00:00`)}${tag("DateStart", `${dayStamp(input.dateStart)}T00:00:00`)}${tag("FolderType", input.folderType)}${tag("Id", input.folderId.trim())}${tag("Title", input.folderTitle.trim())}</Folder></FolderSaveRequest>`;
  const xml = await mb3mSoap("FolderService", "IFolderService", "Save", inner, fetchImpl);
  assertOperation(xml);
  return { number: pieceNumber(xml, "CreditNote") };
}

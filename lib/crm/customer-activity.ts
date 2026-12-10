import {
  activityDetailWithContext,
  sanitizeActivityContext,
  type ActivityContext,
} from "./activity-story";
import { countryName } from "./countries";
import { formatDateFr } from "./dates";
import { filledLoyaltyLabels, type LoyaltyMap } from "./loyalty";
import { formatDateRangeShort, formatMoney } from "./money";
import type { TravelDocType } from "./types";

/** Deux ouvertures de la même page dans cette fenêtre ne font qu’une ligne. */
export const VIEW_DEBOUNCE_MS = 90_000;

const ADDRESS_KEYS = new Set(["address_line", "postal_code", "city", "country"]);
const BILLING_KEYS = new Set([
  "company_name",
  "siret",
  "vat_number",
  "billing_email",
  "billing_address_line",
  "billing_postal_code",
  "billing_city",
  "billing_country",
]);

const PROFILE_LABELS: Record<string, string> = {
  first_name: "prénom",
  last_name: "nom",
  usage_name: "nom d’usage",
  email: "e-mail",
  phone: "téléphone",
  phone_secondary: "second téléphone",
  birth_date: "date de naissance",
  sex: "sexe",
  nationality: "nationalité",
  flying_blue: "Flying Blue",
  loyalty: "cartes de fidélité",
  iban: "IBAN",
};

const CORRIDOR_LABELS: Record<string, string> = {
  IL: "Israël",
  US: "les États-Unis",
  GB: "le Royaume-Uni",
};

export function cleanClientPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.split("?")[0].split("#")[0].trim();
  if (!path.startsWith("/mon-compte") || path.includes("..") || path.length > 180) return null;
  return path.replace(/\/+$/, "") || "/mon-compte";
}

/** Libellé d’une page de l’espace. Null si le chemin n’est pas une page client. */
export function clientPathSummary(path: string): string | null {
  const clean = cleanClientPath(path);
  if (!clean) return null;
  if (clean === "/mon-compte") return "A ouvert l’accueil";
  if (clean === "/mon-compte/hotels") return "A ouvert les hôtels";
  if (clean === "/mon-compte/reservations") return "A ouvert ses séjours";
  const stay = clean.match(/^\/mon-compte\/reservations\/([^/]+)$/);
  if (stay) return `A ouvert le séjour ${decodeStay(stay[1])}`;
  if (clean === "/mon-compte/transactions") return "A ouvert ses transactions";
  if (clean === "/mon-compte/profil") return "A ouvert sa fiche";
  if (clean === "/mon-compte/profil/documents") return "A ouvert ses pièces";
  if (clean === "/mon-compte/profil/compagnons") return "A ouvert ses voyageurs";
  if (clean === "/mon-compte/profil/facturation") return "A ouvert sa facturation";
  if (clean === "/mon-compte/bienvenue") return "A ouvert la bienvenue";
  if (clean === "/mon-compte/carnet") return "A ouvert son carnet";
  if (clean === "/mon-compte/messages") return "A ouvert ses messages";
  return null;
}

function decodeStay(reference: string) {
  try {
    return decodeURIComponent(reference);
  } catch {
    return reference;
  }
}

export function stayReferenceFromPath(path: string) {
  const clean = cleanClientPath(path);
  const stay = clean?.match(/^\/mon-compte\/reservations\/([^/]+)$/);
  return stay ? decodeStay(stay[1]) : null;
}

/** Nom lu par le client : le titre choisi, sinon la destination. */
export function stayDisplayName(title?: string | null, destination?: string | null) {
  return tidyName(title) || tidyName(destination);
}

/** « Tel-Aviv (TB-2026-0055) », ou la référence seule si le séjour n’a pas de nom. */
export function stayMention(reference: string, title?: string | null, destination?: string | null) {
  const ref = tidyName(reference);
  const name = stayDisplayName(title, destination);
  if (name && ref && !sameLabel(name, ref)) return `${name} (${ref})`;
  return name || ref;
}

export function openedStaySummary(reference: string, title?: string | null, destination?: string | null) {
  return `A ouvert le séjour ${stayMention(reference, title, destination)}`;
}

export function stayActivityDetail(input: {
  destination?: string | null;
  title?: string | null;
  start?: string | null;
  end?: string | null;
  /** Nom déjà écrit dans le libellé : on ne le répète pas. */
  shown?: string | null;
}) {
  const shown = tidyName(input.shown);
  const place = tidyName(input.destination);
  const title = tidyName(input.title);
  const extra =
    place && !sameLabel(place, shown) ? place : title && !sameLabel(title, shown) ? title : "";
  const dates = input.start || input.end ? formatDateRangeShort(input.start, input.end) : "";
  const when = dates && dates !== "Dates à confirmer" ? dates : "";
  const text = [extra, when].filter(Boolean).join(" · ");
  return text || null;
}

function sameLabel(a: string, b: string) {
  return a.localeCompare(b, "fr", { sensitivity: "accent" }) === 0;
}

function tidyName(value: string | null | undefined) {
  const text = (value || "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 80) return "";
  return text;
}

/** Champs touchés, jamais leurs valeurs. */
export function profileActivitySummary(keys: string[], billingCompanies = false) {
  const labels: string[] = [];
  let address = false;
  let billing = false;
  for (const key of keys) {
    if (ADDRESS_KEYS.has(key)) {
      address = true;
      continue;
    }
    if (BILLING_KEYS.has(key)) {
      billing = true;
      continue;
    }
    const label = PROFILE_LABELS[key];
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (address) labels.push("adresse");
  if (billing || billingCompanies) labels.push("facturation");
  if (!labels.length) return "A mis à jour sa fiche";
  return `A mis à jour sa fiche : ${labels.join(", ")}`;
}

/** Valeurs saisies. L’IBAN n’est jamais recopié. */
export function profileActivityDetail(values: Record<string, unknown>, ibanTouched = false) {
  const text = (key: string) => (typeof values[key] === "string" ? values[key] : null);
  const parts: string[] = [];
  const name = [tidyName(text("first_name")), tidyName(text("last_name"))].filter(Boolean).join(" ");
  if (name) parts.push(name);
  if (tidyName(text("usage_name"))) parts.push(`nom d’usage ${tidyName(text("usage_name"))}`);
  if (tidyName(text("phone"))) parts.push(`téléphone ${tidyName(text("phone"))}`);
  if (tidyName(text("phone_secondary"))) parts.push(`second téléphone ${tidyName(text("phone_secondary"))}`);
  if (tidyName(text("email"))) parts.push(tidyName(text("email")));
  if (text("birth_date")) parts.push(`né(e) le ${formatDateFr(text("birth_date"))}`);
  if (text("sex") === "F") parts.push("femme");
  else if (text("sex") === "M") parts.push("homme");
  if (text("nationality")) parts.push(countryName(text("nationality") || ""));
  const cityLine = [tidyName(text("postal_code")), tidyName(text("city"))].filter(Boolean).join(" ");
  const address = [tidyName(text("address_line")), cityLine, text("country") ? countryName(text("country") || "") : ""]
    .filter(Boolean)
    .join(", ");
  if (address) parts.push(address);
  if (tidyName(text("flying_blue"))) parts.push(`Flying Blue ${tidyName(text("flying_blue"))}`);
  if (tidyName(text("company_name"))) parts.push(tidyName(text("company_name")));
  if (ibanTouched || text("iban")) parts.push("IBAN modifié");
  const line = parts.join(" · ");
  return line ? line.slice(0, 400) : null;
}

export function pieceActivityDetail(piece: {
  first_name?: string | null;
  last_name?: string | null;
  issuing_country?: string | null;
  expires_on?: string | null;
} | null | undefined) {
  if (!piece) return null;
  const who = [tidyName(piece.first_name), tidyName(piece.last_name)].filter(Boolean).join(" ");
  const country = piece.issuing_country ? countryName(piece.issuing_country) : "";
  const expiry = piece.expires_on ? `expire le ${formatDateFr(piece.expires_on)}` : "";
  const text = [who, country, expiry].filter(Boolean).join(" · ");
  return text || null;
}

const DOC_PHRASES: Record<TravelDocType, string> = {
  passport: "un passeport",
  id_card: "une carte d’identité",
  visa: "un visa",
  eta: "une autorisation de voyage (ETA)",
  insurance: "une assurance",
  other: "une pièce",
};

export function documentActivitySummary(
  change: "add" | "remove" | "reuse" | "scan",
  docType?: string | null,
  stay?: string | null
) {
  const where = tidyName(stay);
  const onStay = where ? ` sur le séjour ${where}` : "";
  if (change === "scan") {
    const phrase = docType && docType in DOC_PHRASES ? DOC_PHRASES[docType as TravelDocType] : "une pièce";
    return `A lancé la lecture d’${phrase}`;
  }
  if (change === "remove") return "A retiré une pièce";
  if (change === "reuse") return where ? `A repris une pièce sur le séjour ${where}` : "A repris une pièce sur un séjour";
  const phrase = docType && docType in DOC_PHRASES ? DOC_PHRASES[docType as TravelDocType] : "une pièce";
  return `A ajouté ${phrase}${onStay}`;
}

export function companionActivitySummary(change: "add" | "edit" | "remove", name?: string | null) {
  const who = tidyName(name);
  if (change === "remove") return who ? `A retiré le voyageur ${who}` : "A retiré un voyageur";
  if (change === "edit") return who ? `A modifié le voyageur ${who}` : "A modifié un voyageur";
  return who ? `A ajouté le voyageur ${who}` : "A ajouté un voyageur";
}

const RELATION_LABELS: Record<string, string> = {
  conjoint: "conjoint(e)",
  enfant: "enfant",
  parent: "parent",
  famille: "famille",
  ami: "ami(e)",
  autre: "autre",
};

export function companionActivityDetail(input: {
  relationship?: string | null;
  birthDate?: string | null;
  nationality?: string | null;
  phone?: string | null;
  email?: string | null;
  loyalty?: LoyaltyMap | null;
}) {
  const programs = filledLoyaltyLabels(input.loyalty);
  const parts = [
    input.relationship ? RELATION_LABELS[input.relationship] || "" : "",
    input.birthDate ? `né(e) le ${formatDateFr(input.birthDate)}` : "",
    input.nationality ? countryName(input.nationality) : "",
    tidyName(input.phone),
    tidyName(input.email),
    programs.length ? programs.join(", ") : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ").slice(0, 400) : null;
}

export function serviceActivitySummary(input: {
  change: "ask" | "cancel" | "decline" | "resume" | "address";
  kind: string;
  leg?: string | null;
  reference: string;
  title?: string | null;
  destination?: string | null;
}) {
  const service = serviceName(input.kind, input.leg);
  const stay = `le séjour ${stayMention(input.reference, input.title, input.destination)}`;
  if (input.change === "cancel") return `A annulé ${service} sur ${stay}`;
  if (input.change === "decline") return `A refusé ${service} sur ${stay}`;
  if (input.change === "resume") return `A repris ${service} sur ${stay}`;
  if (input.change === "address") return `A modifié l’adresse de ${service} sur ${stay}`;
  return `A demandé ${service} sur ${stay}`;
}

function serviceName(kind: string, leg?: string | null) {
  const side = leg === "departure" ? "à l’aller" : leg === "arrival" ? "au retour" : "";
  if (kind === "chauffeur") return side ? `un transfert ${side}` : "un transfert";
  if (kind === "greeter") return side ? `un accueil VIP ${side}` : "un accueil VIP";
  if (kind === "checkin") return "l’enregistrement en ligne";
  if (kind === "visa") return "une formalité";
  return "un service";
}

export function payActivitySummary(method: string, payer: "company" | "personal" | "total") {
  const part = payer === "company" ? "société" : payer === "total" ? "reste à régler" : "particulier";
  if (method === "revolut") return `A demandé un virement pour l’encours ${part}`;
  if (method === "sepa_debit") return `A lancé un prélèvement pour l’encours ${part}`;
  if (method === "apple_pay") return `A commencé un règlement par Apple Pay de l’encours ${part}`;
  return `A commencé un règlement par carte de l’encours ${part}`;
}

export function payFailureSummary(method: string, payer: "company" | "personal" | "total") {
  const part = payer === "company" ? "société" : payer === "total" ? "reste à régler" : "particulier";
  if (method === "sepa_debit") return `Le prélèvement de l’encours ${part} n’a pas démarré`;
  if (method === "revolut") return `La demande de virement de l’encours ${part} n’a pas abouti`;
  return `Le règlement de l’encours ${part} n’a pas démarré`;
}

export function payActivityDetail(amount: number, currency: string, next?: string | null) {
  const step = (next || "").replace(/\s+/g, " ").trim();
  if (!Number.isFinite(amount)) return step ? step.slice(0, 400) : null;
  const money = formatMoney(amount, currency);
  if (!step) return money;
  return `${money} · ${step}`.slice(0, 400);
}

export type PayOutcome = "reçu" | "refusé" | "abandonné" | "non finalisé";

const PAY_CONFIRM = /Paiement à confirmer dans le formulaire\.?/i;
const PAY_STALE_MS = 2 * 60 * 60 * 1000;

export function payMethodPhrase(method: string, wallet?: string | null) {
  if (wallet === "google_pay" || method === "google_pay") return "Google Pay";
  if (wallet === "apple_pay" || method === "apple_pay") return "Apple Pay";
  if (method === "sepa_debit") return "prélèvement SEPA";
  return "carte";
}

/** Ligne du journal une fois le PaymentIntent terminé. */
export function paySettledSummary(input: {
  payer: "company" | "personal";
  method: string;
  wallet?: string | null;
  amount: number;
  currency: string;
  reference?: string | null;
  result: "reçu" | "refusé" | "abandonné";
}) {
  const how = payMethodPhrase(input.method, input.wallet);
  const money = formatMoney(input.amount, input.currency);
  const target = (input.reference || "").trim()
    ? `le dossier ${(input.reference || "").trim()}`
    : `l’encours ${input.payer === "company" ? "société" : "particulier"}`;
  const end = input.result === "reçu" ? "Paiement reçu" : input.result === "abandonné" ? "Paiement abandonné" : "Paiement refusé";
  return `A réglé ${target} par ${how} · ${money} · ${end}`.slice(0, 180);
}

export function payOutcomePhrase(outcome: PayOutcome) {
  if (outcome === "reçu") return "Paiement reçu";
  if (outcome === "refusé") return "Paiement refusé";
  if (outcome === "abandonné") return "Paiement abandonné";
  return "Paiement non finalisé";
}

/**
 * Confirmation SEPA écrite par le webhook. Ce n’est pas une visite de l’espace,
 * même si l’ancienne ligne disait « A réglé … par prélèvement SEPA ».
 */
export function isStripeSystemActivity(row: { action?: string | null; summary?: string | null; detail?: string | null }) {
  if (row.action === "stripe_sepa") return true;
  if (row.action !== "pay_settled") return false;
  return /prélèvement sepa|confirmé par stripe/i.test(`${row.summary || ""} ${row.detail || ""}`);
}

export function payIntentPath(intentId: string) {
  const id = intentId.trim();
  return id ? `pi:${id}` : null;
}

function moneyInDetail(detail: string | null | undefined) {
  const match = (detail || "").replace(/\s/g, "").match(/(\d{1,3}(?:[.\s]\d{3})*,\d{2}|\d+[.,]\d{2})/);
  if (!match) return null;
  const amount = Number(match[1].replace(/\./g, "").replace(",", "."));
  return Number.isFinite(amount) ? amount : null;
}

export type PayCreditHint = {
  customerId: string;
  externalId: string;
  amount: number;
  createdAt: string;
  status: string;
};

/** Le « à confirmer » prend le statut déjà connu. Rien n’est réécrit en base. */
export function settleStartedPayDetail(
  event: { summary: string; detail?: string | null; path?: string | null; created_at: string; customer_id: string },
  credits: PayCreditHint[],
  now = Date.now(),
  settled: { intentId: string; outcome: PayOutcome }[] = []
) {
  const blob = `${event.summary} ${event.detail || ""}`;
  if (!/commencé un règlement|à confirmer/i.test(blob)) return event.detail || null;
  const pi = (event.path || "").startsWith("pi:") ? (event.path || "").slice(3) : "";
  const known = pi ? settled.find((row) => row.intentId === pi) : undefined;
  const amount = moneyInDetail(event.detail);
  const credit = credits.find((row) => {
    if (row.customerId !== event.customer_id) return false;
    if (pi && row.externalId === pi) return true;
    if (pi || amount == null) return false;
    if (Math.abs(row.amount - amount) > 0.02) return false;
    const delta = Math.abs(Date.parse(row.createdAt) - Date.parse(event.created_at));
    return Number.isFinite(delta) && delta < 24 * 60 * 60 * 1000;
  });
  let outcome: PayOutcome | null = known?.outcome || null;
  if (!outcome && credit && credit.status === "posted") outcome = "reçu";
  else if (!outcome && credit && (credit.status === "void" || credit.status === "failed")) outcome = "refusé";
  else if (!outcome) {
    const age = now - Date.parse(event.created_at);
    if (Number.isFinite(age) && age > PAY_STALE_MS) outcome = "non finalisé";
  }
  if (!outcome) return event.detail || null;
  const phrase = payOutcomePhrase(outcome);
  if (event.detail && PAY_CONFIRM.test(event.detail)) return event.detail.replace(PAY_CONFIRM, phrase);
  return event.detail ? `${event.detail} · ${phrase}`.slice(0, 400) : phrase;
}

export function visaActivitySummary(
  reference: string,
  country: string,
  title?: string | null,
  destination?: string | null
) {
  const where = CORRIDOR_LABELS[country] || "une formalité";
  return `A validé la formalité pour ${where} sur le séjour ${stayMention(reference, title, destination)}`;
}

export function formalitiesActivitySummary(reference: string, title?: string | null, destination?: string | null) {
  return `A envoyé des pièces de formalité pour le séjour ${stayMention(reference, title, destination)}`;
}

export function shareActivitySummary(firstName: string, stay?: string | null) {
  const who = tidyName(firstName);
  const where = tidyName(stay);
  if (who && where) return `A envoyé le lien du séjour ${where} à ${who}`;
  if (where) return `A envoyé le lien du séjour ${where}`;
  return who ? `A envoyé le lien du séjour à ${who}` : "A envoyé le lien du séjour";
}

export function calendarActivitySummary(reference: string, title?: string | null, destination?: string | null) {
  return `A téléchargé le calendrier du séjour ${stayMention(reference, title, destination)}`;
}

export function billingActivitySummary(reference: string, title?: string | null, destination?: string | null) {
  return `A changé la facturation du séjour ${stayMention(reference, title, destination)}`;
}

export function shouldRecordView(previousAt: string | null, now: Date, windowMs = VIEW_DEBOUNCE_MS) {
  if (!previousAt) return true;
  const previous = new Date(previousAt).getTime();
  if (Number.isNaN(previous)) return true;
  return now.getTime() - previous > windowMs;
}

/** Une page revue, ou le même fichier retéléchargé, ne s’écrit qu’une fois dans la fenêtre. */
export function activitySharesViewWindow(action: string) {
  return action === "view" || action === "download";
}

/**
 * Repli quand la pièce n’est pas retrouvée.
 * Le libellé précis (nom du fichier, ou « Passeport de <prénom> ») est `describeDownload`.
 */
export function clientDownloadSummary(input: {
  scope: "booking" | "own";
  path: string;
  customerId: string;
  reference?: string | null;
  title?: string | null;
  destination?: string | null;
}) {
  if (input.scope === "booking") {
    const mention = tidyName(input.reference)
      ? stayMention(input.reference || "", input.title, input.destination)
      : "";
    return mention ? `A téléchargé un document du séjour ${mention}` : "A téléchargé un document";
  }
  const prefix = `customers/${input.customerId}/`;
  if (!input.path.startsWith(prefix) || input.path.includes("..")) return null;
  const rest = input.path.slice(prefix.length);
  if (rest.startsWith("documents/")) return "A téléchargé une pièce";
  if (rest.startsWith("releves/")) return "A téléchargé un relevé";
  return null;
}

/** Clé de dédoublonnage. Un identifiant reste lisible ; un chemin de fichier n’est pas recopié. */
export function downloadActivityPath(seed: string) {
  const clean = seed.trim();
  if (!clean || clean.length > 500) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return `download/${clean.toLowerCase()}`;
  }
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `download/${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export type CustomerActivityInput = {
  customerId: string;
  authUserId: string;
  action: string;
  summary: string;
  path?: string | null;
  bookingId?: string | null;
  detail?: string | null;
  documentId?: string | null;
  documentTable?: "crm_booking_documents" | "crm_travel_documents" | null;
  documentKind?: string | null;
  documentName?: string | null;
  /** Rôle, surface, appareil, avant/après, recherche. Jamais un secret. */
  context?: ActivityContext | null;
  /** Déjà lu : l’écriture différée ne rappelle pas les cookies. */
  knownDesk?: boolean;
};

const DOCUMENT_TABLES = new Set(["crm_booking_documents", "crm_travel_documents"]);

function stripDownloadSecrets(value: string) {
  return value
    .replace(/[A-Z0-9<]{20,}/gi, " ")
    .replace(/\b\d{2}[A-Z]{2}\d{5}\b/gi, " ")
    .replace(/\b[A-Z]{1,2}\d{6,9}\b/gi, " ")
    .replace(/\b\d{6,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function documentInsert(input: CustomerActivityInput) {
  const id = input.documentId?.trim().toLowerCase() || "";
  const table = input.documentTable || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return null;
  if (!DOCUMENT_TABLES.has(table)) return null;
  const name = input.documentName ? stripDownloadSecrets(input.documentName).slice(0, 180) : null;
  return {
    document_id: id,
    document_table: table,
    document_kind: input.documentKind?.replace(/\s+/g, " ").trim().slice(0, 40) || null,
    document_name: name || null,
  };
}

/** Écrit une ligne d’activité. Une ouverture par l’agence n’est pas celle du client. */
export async function recordCustomerActivity(input: CustomerActivityInput) {
  const raw = input.summary.replace(/\s+/g, " ").trim();
  const summary = (input.action === "download" ? stripDownloadSecrets(raw) : raw).slice(0, 180);
  const context = sanitizeActivityContext(input.context);
  const detail = activityDetailWithContext(input.detail, context);
  const customerId = input.customerId.trim();
  const authUserId = input.authUserId.trim();
  if (!summary || !customerId || !authUserId) return;
  try {
    if (input.knownDesk === true) return;
    if (input.knownDesk !== false) {
      const { cookies } = await import("next/headers");
      const { DESK_COOKIE, deskBypass } = await import("./desk-mode");
      const jar = await cookies();
      if (deskBypass(jar.get(DESK_COOKIE)?.value, authUserId)) return;
    }

    const { createServiceClient } = await import("@/lib/supabase/admin");
    const admin = createServiceClient();
    if (activitySharesViewWindow(input.action) && input.path) {
      const { data } = await admin
        .from("crm_customer_activity")
        .select("created_at")
        .eq("customer_id", customerId)
        .eq("action", input.action)
        .eq("path", input.path)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const previousAt = typeof data?.created_at === "string" ? data.created_at : null;
      if (!shouldRecordView(previousAt, new Date())) return;
    }
    const row: Record<string, unknown> = {
      customer_id: customerId,
      auth_user_id: authUserId,
      action: input.action,
      summary,
      detail,
      path: input.path || null,
      booking_id: input.bookingId || null,
      ...(context ? { context } : {}),
      ...(documentInsert(input) || {}),
    };
    const { error } = await admin.from("crm_customer_activity").insert(row);
    const missingColumn =
      error &&
      (error.code === "42703" ||
        error.code === "PGRST204" ||
        /document_id|document_table|document_kind|document_name|context/.test(error.message || ""));
    const message = error?.message || "";
    const mentionsContext = /context/.test(message);
    const mentionsDocument = /document_/.test(message);
    if (missingColumn && ("document_id" in row || "context" in row)) {
      if (mentionsContext || !mentionsDocument) delete row.context;
      if (mentionsDocument || !mentionsContext) {
        delete row.document_id;
        delete row.document_table;
        delete row.document_kind;
        delete row.document_name;
      }
      const retry = await admin.from("crm_customer_activity").insert(row);
      if (retry.error) throw new Error(retry.error.message || "insert");
    } else if (error) {
      throw new Error(error.message || "insert");
    }
  } catch {
    console.error("[customer-activity] enregistrement impossible");
  }
}

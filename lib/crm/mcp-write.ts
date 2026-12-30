import type { SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { createTransactionSchema, isIsoDate, parseBody } from "@/lib/crm/admin-schemas";
import {
  agencyFeeForBooking,
  agencyFeeRateColumn,
  agencyFeeRateField,
  formatAgencyFeePercent,
} from "@/lib/crm/agency-fee-rate";
import { BookingIssuesError, collectPublishIssues } from "@/lib/crm/booking-issues";
import { toAuditRow } from "@/lib/crm/audit-events";
import { businessAuditRows, withoutUiUsage } from "@/lib/crm/ui-usage";
import { bookingCoverPlan, catalogCoverChoice, catalogPhotoFromPlan } from "@/lib/crm/covers";
import {
  classifyProvidedCover,
  coverCreditText,
  materializeProvidedCover,
  providedCoverFailure,
  type ProvidedCoverImage,
} from "@/lib/crm/cover-provided";
import {
  bookingMetaPatch,
  setCarnetPublished,
  syncBookingLedger,
  syncBookingTotalFromItems,
  syncInheritedAgencyFees,
} from "@/lib/crm/bookings";
import { discountLineMirror, discountLinePublic } from "@/lib/crm/commercial-discount";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { deleteEmptyBillingCompany, upsertBillingCompany, type BillingCompanyInput } from "@/lib/crm/billing-companies";
import { customerEmailError, normalizeCustomerEmail, otherCustomerEmailBlock, CUSTOMER_EMAIL_COPY } from "@/lib/crm/customer-email";
import { customerPatchFromBody } from "@/lib/crm/customer-patch";
import { applyCustomerZeroFees } from "@/lib/crm/zero-fees";
import { dbErrorMessage, type DbErrorLike } from "@/lib/crm/db-error";
import { extraMomentOf, extraPlaceOf, extraServiceLeg } from "@/lib/crm/extras";
import { hotelsACompleter } from "@/lib/crm/hotel-card-completeness";
import { isCancellationExtract } from "@/lib/crm/ingest-types";
import { bookingBelongsToCustomer, revolutExpenseError } from "@/lib/crm/revolut-debit";
import { applyRevolutToCustomer } from "@/lib/crm/revolut-match";
import { applyStripeToCustomer } from "@/lib/crm/stripe-match";
import {
  customerFullName,
  isActiveItem,
  isLedgerExpenseKind,
  type BookingStatus,
  type CrmBooking,
  type CrmBookingItem,
  type CrmCustomer,
  type CrmEmailIngest,
  type CrmRevolutTransaction,
  type CrmStripeTransaction,
} from "@/lib/crm/types";
import { columnsForFace, dossierFace, dossierFaceFromWord, dossierFaceLabel } from "@/lib/crm/dossier-status";
import { staffStayLabel } from "@/lib/crm/staff-stay";
import { attachOutgoing, TripCostError } from "@/lib/crm/trip-costs-db";
import { patchStaffBookingCard } from "@/lib/crm/booking-item-write";
import { readExpensePricing } from "@/lib/crm/expense-pricing";
import { pliantExpenseOrigin } from "@/lib/crm/pliant-expense";
import { expenseAwaitsValidation } from "@/lib/crm/expense-validation";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  MCP_BOOKING_COLUMNS,
  MCP_CUSTOMER_SERVICE_COLUMNS,
  MCP_EMAIL_COLUMNS,
  MCP_ITEM_COLUMNS,
  MCP_REVOLUT_COLUMNS,
  MCP_STRIPE_COLUMNS,
} from "@/lib/crm/mcp-columns";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Refus métier renvoyé tel quel à Grok. Le détail technique reste dans les logs. */
export class McpWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpWriteError";
  }
}

export type McpAdmin = SupabaseClient;

function client(admin?: McpAdmin) {
  if (admin) return admin;
  if (typeof globalThis.WebSocket !== "function") {
    globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
  }
  return createServiceClient();
}

function failDb(error: DbErrorLike, fallback: string): never {
  console.error("[mcp]", error?.code ?? "?");
  throw new McpWriteError(dbErrorMessage(error, fallback));
}

function raise(err: unknown, fallback: string): never {
  if (err instanceof McpWriteError) throw err;
  if (err instanceof BookingIssuesError) {
    const message = err.issues.map((issue) => issue.message).filter(Boolean).join(" ");
    throw new McpWriteError(message || err.message);
  }
  console.error("[mcp]", err instanceof Error ? err.message : "error");
  throw new McpWriteError(fallback);
}

function uuid(value: unknown, label: string) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(id)) throw new McpWriteError(`${label} invalide.`);
  return id;
}

function text(value: unknown, label: string, max: number) {
  if (typeof value !== "string") throw new McpWriteError(`${label} invalide.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new McpWriteError(`${label} : ${max} caractères maximum.`);
  return trimmed;
}

/** Même saisie que l’espace agence : virement crédit seulement. */
export function prepareManualCredit(input: Record<string, unknown>) {
  const parsed = parseBody(createTransactionSchema, {
    customer_id: input.client_id,
    booking_id: input.dossier_id,
    amount: input.montant,
    currency: input.devise,
    occurred_on: input.date,
    label: input.libelle,
    kind: input.type,
    direction: input.sens,
  });
  if (parsed.error !== null || !parsed.data) throw new McpWriteError(parsed.error || "Crédit impossible.");
  const credit = parsed.data;
  const wantsOtherKind = Boolean(credit.kind) && credit.kind !== "transfer";
  const wantsDebit = credit.direction === "debit";
  if (wantsOtherKind || wantsDebit) {
    throw new McpWriteError("L’espace agence n’enregistre que les virements crédit.");
  }
  return credit;
}

export function prepareRevolutCredit(input: Record<string, unknown>) {
  return {
    virementId: uuid(input.virement_id, "Virement"),
    clientId: uuid(input.client_id, "Client"),
  };
}

export function prepareRevolutExpense(input: Record<string, unknown>) {
  return {
    depenseId: uuid(input.depense_id, "Dépense"),
    clientId: uuid(input.client_id, "Client"),
    dossierId: uuid(input.dossier_id, "Dossier"),
  };
}

export function prepareStripeCredit(input: Record<string, unknown>) {
  return {
    paiementId: uuid(input.paiement_id, "Paiement"),
    clientId: uuid(input.client_id, "Client"),
  };
}

export function prepareCarnetTarget(input: Record<string, unknown>) {
  const id = typeof input.id === "string" ? input.id.trim() : "";
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (!id && !reference) throw new McpWriteError("Indiquez l’identifiant ou la référence du dossier.");
  if (id && !UUID.test(id)) throw new McpWriteError("Dossier invalide.");
  return { id, reference };
}

/** Garde-fous de « Montrer au client », avant toute écriture. */
export function publishBlock(
  booking: { archived_at?: string | null; visible_to_client?: boolean | null },
  items: { kind: string; lifecycle?: string | null }[]
) {
  if (booking.archived_at) {
    throw new McpWriteError("Réactivez le dossier avant de le montrer au client.");
  }
  if (booking.visible_to_client) return { deja_montre: true as const };
  const issues = collectPublishIssues(items);
  if (issues.length) throw new McpWriteError(issues.map((issue) => issue.message).join(" "));
  return { deja_montre: false as const };
}

/** non_visible, visible, annule — et les anciens mots brouillon, devis, confirme. */
export function bookingStatusFromWord(value: unknown): BookingStatus | null {
  const face = dossierFaceFromWord(value);
  return face ? columnsForFace(face).status : null;
}

export function prepareBookingUpdate(input: Record<string, unknown>) {
  const target = prepareCarnetTarget(input);
  const body: Record<string, unknown> = {};
  if ("notes_client" in input) body.notes_client = text(input.notes_client, "Notes client", 5000);
  if ("infos_pratiques" in input) body.practical_info = text(input.infos_pratiques, "Infos pratiques", 4000);
  if ("notes_internes" in input) body.notes_internal = text(input.notes_internes, "Notes internes", 5000);
  if ("date_depart" in input) {
    const raw = text(input.date_depart ?? "", "Date de départ", 40);
    if (raw && !isIsoDate(raw)) throw new McpWriteError("Date de départ invalide (AAAA-MM-JJ).");
    body.start_date = raw;
  }
  if ("date_retour" in input) {
    const raw = text(input.date_retour ?? "", "Date de retour", 40);
    if (raw && !isIsoDate(raw)) throw new McpWriteError("Date de retour invalide (AAAA-MM-JJ).");
    body.end_date = raw;
  }
  if ("commission_agence" in input) {
    const parsed = agencyFeeRateField(input.commission_agence);
    if ("error" in parsed) throw new McpWriteError(parsed.error);
    body.agency_fee_rate = parsed.rate;
  }
  if ("titre" in input) {
    const title = text(input.titre, "Titre", 200);
    if (!title) throw new McpWriteError("Le titre est vide.");
    body.title = title;
  }
  let face: ReturnType<typeof dossierFaceFromWord> = null;
  if ("statut" in input && input.statut != null && String(input.statut).trim() !== "") {
    face = dossierFaceFromWord(input.statut);
    if (!face) throw new McpWriteError("Statut inconnu. non_visible, visible ou annule.");
    const columns = columnsForFace(face);
    body.status = columns.status;
    body.visible_to_client = columns.visible_to_client;
  }
  const patch = bookingMetaPatch(body);
  if (face) {
    const columns = columnsForFace(face);
    patch.status = columns.status;
    patch.visible_to_client = columns.visible_to_client;
    if (face !== "visible") patch.prices_visible = false;
  }
  let cover: { clear: true } | { photo: string } | { image: ProvidedCoverImage; credit: string } | null = null;
  if ("couverture" in input && input.couverture != null) {
    if (typeof input.couverture !== "string") throw new McpWriteError("Couverture invalide.");
    const provided = classifyProvidedCover(input.couverture);
    if ("error" in provided) throw new McpWriteError(provided.error);
    if (provided.kind === "catalog") {
      const choice = catalogCoverChoice(input.couverture);
      if ("error" in choice) throw new McpWriteError(choice.error);
      cover = choice;
      patch.cover_image_path = null;
      patch.cover_credit = null;
    } else {
      const credit = coverCreditText(input.credit);
      if ("error" in credit) throw new McpWriteError(credit.error);
      const image: ProvidedCoverImage =
        provided.source === "url"
          ? { source: "url", url: provided.url }
          : { source: "file", bytes: provided.bytes, mime: provided.mime };
      cover = { image, credit: credit.credit };
    }
  }
  let particulier = false;
  let societeId = "";
  if ("particulier" in input && input.particulier != null && input.particulier !== "") {
    if (input.particulier !== true && input.particulier !== false) {
      throw new McpWriteError("Particulier : vrai ou faux.");
    }
    particulier = input.particulier === true;
  }
  if ("societe_id" in input && input.societe_id != null && String(input.societe_id).trim() !== "") {
    societeId = uuid(input.societe_id, "Société");
  }
  if (particulier && societeId) {
    throw new McpWriteError("Un séjour particulier ne se facture pas à une société.");
  }
  if (input.prix_par_carte === true) {
    patch.price_mode = "cartes";
    patch.forfait_amount = null;
  }
  if ("prix_forfait" in input && input.prix_forfait != null && input.prix_forfait !== "") {
    const amount = Number(String(input.prix_forfait).replace(",", "."));
    if (!(amount > 0)) throw new McpWriteError("Indiquez le prix forfait du voyage.");
    patch.price_mode = "forfait";
    patch.forfait_amount = Math.round(amount * 100) / 100;
  }
  const billing = particulier || societeId ? { particulier, societeId } : null;
  if (!Object.keys(patch).length && !billing && !cover) throw new McpWriteError("Rien à modifier.");
  return { ...target, patch, billing, cover };
}

export type ExpenseUpdateInput = {
  carteId: string;
  title?: string;
  quantity?: number | string;
  unitPrice?: number | string;
  amount?: number | string;
  /** true : valider (la dépense compte côté client) ; false : remettre à valider (cachée). */
  validate?: boolean;
};

/** `depense` de mettre_a_jour_dossier : la ligne, puis libellé, quantité, prix unitaire ou montant. */
export function prepareExpenseUpdate(input: unknown): ExpenseUpdateInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new McpWriteError("Dépense invalide.");
  const row = input as Record<string, unknown>;
  const out: ExpenseUpdateInput = { carteId: uuid(row.carte_id, "Dépense") };
  if (row.libelle != null && row.libelle !== "") {
    const title = text(row.libelle, "Libellé", 200);
    if (!title) throw new McpWriteError("Le libellé est vide.");
    out.title = title;
  }
  for (const [key, field] of [
    ["quantite", "quantity"],
    ["prix_unitaire", "unitPrice"],
    ["montant", "amount"],
  ] as const) {
    const value = row[key];
    if (value == null || value === "") continue;
    if (typeof value !== "number" && typeof value !== "string") throw new McpWriteError(`${key} : un nombre.`);
    out[field] = value;
  }
  if (row.valider != null && row.valider !== "") {
    if (row.valider !== true && row.valider !== false) throw new McpWriteError("valider : vrai ou faux.");
    out.validate = row.valider;
  }
  if (!out.title && out.quantity == null && out.unitPrice == null && out.amount == null && out.validate == null) {
    throw new McpWriteError("Indiquez le libellé, la quantité, le prix unitaire, le montant ou valider.");
  }
  return out;
}

/**
 * Corrige une dépense du dossier : quantité × prix unitaire donne le montant ; le montant seul
 * recalcule le prix unitaire. Une dépense née d’une transaction Pliant garde son origine, et la
 * transaction Pliant ne change pas. Le grand livre suit (un séjour caché ne débite pas).
 */
export async function updateBookingExpense(input: Record<string, unknown>, admin?: McpAdmin) {
  const target = prepareCarnetTarget(input);
  const depense = prepareExpenseUpdate(input.depense);
  const db = client(admin);
  const booking = await loadBooking(db, target);
  const { data: current, error } = await db
    .from("crm_booking_items")
    .select("id, kind, lifecycle")
    .eq("id", depense.carteId)
    .eq("booking_id", booking.id)
    .maybeSingle();
  if (error) failDb(error, "Dépense introuvable.");
  const row = current as { id: string; kind: string | null; lifecycle?: string | null } | null;
  if (!row) throw new McpWriteError("Cette dépense n’est pas sur ce dossier.");
  if (!isLedgerExpenseKind(row.kind)) throw new McpWriteError("Cette carte n’est pas une dépense : modifier_vol ou modifier_hotel.");
  if (!isActiveItem(row)) throw new McpWriteError("Cette dépense est archivée.");
  const body: Record<string, unknown> = {};
  if (depense.title) body.title = depense.title;
  if (depense.quantity != null) body.quantity = depense.quantity;
  if (depense.unitPrice != null) body.unit_price = depense.unitPrice;
  if (depense.amount != null) body.amount = depense.amount;
  if (depense.validate != null) body.validate = depense.validate;
  const saved = await patchStaffBookingCard(db, booking.id, depense.carteId, body);
  if ("error" in saved) throw new McpWriteError(saved.error);
  const item = saved.item as { id: string; title?: string | null; amount?: number | string | null; details?: unknown };
  const amount = item.amount == null ? null : Number(item.amount);
  const pricing = readExpensePricing(item.details, amount);
  const origin = pliantExpenseOrigin(item.details, amount);
  const awaiting = expenseAwaitsValidation({ kind: "expense", details: item.details });
  return {
    depense: {
      carte_id: item.id,
      dossier_id: booking.id,
      reference: booking.reference,
      libelle: item.title,
      quantite: pricing.quantity,
      prix_unitaire: pricing.unitPrice,
      montant: pricing.amount,
      a_valider: awaiting,
      visible_client: !awaiting && booking.visible_to_client === true,
      pliant: origin
        ? { commercant: origin.merchant, date: origin.date, montant_pliant: origin.amount, montant_modifie: origin.edited }
        : null,
    },
    ...(saved.ledgerWarning ? { avertissement: saved.ledgerWarning } : {}),
  };
}

export function prepareServiceConfirm(input: Record<string, unknown>) {
  return {
    dossierId: uuid(input.dossier_id, "Dossier"),
    carteId: uuid(input.carte_id, "Carte"),
  };
}

export function prepareEmailAction(input: Record<string, unknown>) {
  const action =
    input.action === "rattacher" ||
    input.action === "mettre_a_jour" ||
    input.action === "refuser" ||
    input.action === "creer_dossier"
      ? input.action
      : "";
  if (!action) throw new McpWriteError("Action inconnue.");
  const id = uuid(input.id, "E-mail");
  const dossierId =
    action === "rattacher" || action === "mettre_a_jour" ? uuid(input.dossier_id, "Dossier") : "";
  return {
    action,
    id,
    dossierId,
    cartes: action === "rattacher" ? (input.cartes === false ? false : input.cartes === true ? true : null) : false,
    forcer: action === "rattacher" && input.forcer === true,
  };
}

export function prepareClientCreate(input: Record<string, unknown>) {
  const raw = String(input.email ?? "").trim();
  let email: string | null = null;
  if (raw) {
    email = normalizeCustomerEmail(raw);
    const emailErr = customerEmailError(email);
    if (emailErr) throw new McpWriteError(emailErr);
  }
  const firstName = text(input.prenom, "Prénom", 80);
  const lastName = text(input.nom, "Nom", 80);
  if (!firstName || !lastName) throw new McpWriteError("Prénom et nom requis");
  const phone = input.telephone == null || input.telephone === "" ? null : text(input.telephone, "Téléphone", 40);
  return { email, firstName, lastName, phone };
}

const CLIENT_FIELDS = {
  prenom: "first_name",
  nom: "last_name",
  nom_usage: "usage_name",
  email: "email",
  telephone: "phone",
  societe: "company_name",
} as const;

/** Champs société de l’outil. `societe` et `raison_sociale` sont la même raison sociale. */
export function clientBillingInput(input: Record<string, unknown>): BillingCompanyInput | null {
  const body: BillingCompanyInput = {};
  let any = false;
  if ("societe" in input) {
    body.company_name = input.societe;
    any = true;
  }
  if ("raison_sociale" in input) {
    body.company_name = input.raison_sociale;
    any = true;
  }
  if ("siret" in input) {
    body.siret = input.siret;
    any = true;
  }
  if ("identifiant_entreprise" in input) {
    body.registration_number = input.identifiant_entreprise;
    any = true;
  }
  if ("tva" in input) {
    body.vat_number = input.tva;
    any = true;
  }
  if ("adresse" in input) {
    body.billing_address_line = input.adresse;
    any = true;
  }
  if ("code_postal" in input) {
    body.billing_postal_code = input.code_postal;
    any = true;
  }
  if ("ville" in input) {
    body.billing_city = input.ville;
    any = true;
  }
  if ("pays" in input) {
    body.billing_country = input.pays;
    any = true;
  }
  return any ? body : null;
}

export function prepareClientUpdate(input: Record<string, unknown>) {
  const id = uuid(input.id, "Client");
  const body: Record<string, unknown> = {};
  for (const [from, key] of Object.entries(CLIENT_FIELDS)) {
    if (from in input) body[key] = input[from];
  }
  const company = clientBillingInput(input);
  const { patch, error } = customerPatchFromBody(body, { allowEmail: true });
  if (error) throw new McpWriteError(error);
  if ("commission_agence" in input) {
    const parsed = agencyFeeRateField(input.commission_agence);
    if ("error" in parsed) throw new McpWriteError(parsed.error);
    patch.agency_fee_rate = agencyFeeRateColumn(parsed.rate);
  }
  if ("masquer_prix" in input) {
    if (typeof input.masquer_prix !== "boolean") throw new McpWriteError("masquer_prix : vrai ou faux.");
    patch.hide_client_prices = input.masquer_prix;
  }
  if ("zero_frais" in input) {
    if (typeof input.zero_frais !== "boolean") throw new McpWriteError("zero_frais : vrai ou faux.");
    patch.zero_fees = input.zero_frais;
  }
  const removeCompanyId =
    input.supprimer_societe_id == null || input.supprimer_societe_id === ""
      ? ""
      : uuid(input.supprimer_societe_id, "Société");
  if (!Object.keys(patch).length && !company && !removeCompanyId) throw new McpWriteError("Rien à modifier.");
  return { id, patch, company, removeCompanyId };
}

async function loadBooking(admin: McpAdmin, target: { id: string; reference: string }) {
  let query = admin.from("crm_bookings").select(MCP_BOOKING_COLUMNS);
  query = target.id ? query.eq("id", target.id) : query.eq("reference", target.reference);
  const { data, error } = await query.limit(2);
  if (error) failDb(error, "Dossier introuvable.");
  const rows = (data || []) as CrmBooking[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  return rows[0];
}

export async function creditManualTransfer(input: Record<string, unknown>, admin?: McpAdmin) {
  const credit = prepareManualCredit(input);
  const db = client(admin);
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("id")
    .eq("id", credit.customer_id)
    .maybeSingle();
  if (customerError) failDb(customerError, "Client introuvable.");
  if (!customer) throw new McpWriteError("Client introuvable.");
  if (credit.booking_id) {
    const { data: booking, error: bookingError } = await db
      .from("crm_bookings")
      .select("id")
      .eq("id", credit.booking_id)
      .maybeSingle();
    if (bookingError) failDb(bookingError, "Dossier introuvable.");
    if (!booking) throw new McpWriteError("Dossier introuvable.");
  }
  const { data, error } = await db
    .from("crm_transactions")
    .insert({
      customer_id: credit.customer_id,
      booking_id: credit.booking_id || null,
      direction: "credit",
      kind: "transfer",
      amount: credit.amount,
      currency: credit.currency,
      occurred_on: credit.occurred_on || undefined,
      label: credit.label || "Virement manuel",
      source: "manual",
      status: "posted",
    })
    .select("id, customer_id, booking_id, amount, currency, label, occurred_on")
    .single();
  if (error || !data) failDb(error, "Crédit impossible.");
  const row = data as {
    id: string;
    customer_id: string;
    booking_id: string | null;
    amount: number;
    currency: string;
    label: string | null;
    occurred_on: string | null;
  };
  return {
    mouvement: {
      id: row.id,
      client_id: row.customer_id,
      dossier_id: row.booking_id,
      montant: row.amount,
      devise: row.currency,
      libelle: row.label,
      date: row.occurred_on,
      source: "manual",
    },
  };
}

export async function creditRevolutTransfer(input: Record<string, unknown>, admin?: McpAdmin) {
  const { virementId, clientId } = prepareRevolutCredit(input);
  const db = client(admin);
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("id")
    .eq("id", clientId)
    .maybeSingle();
  if (customerError) failDb(customerError, "Client introuvable.");
  if (!customer) throw new McpWriteError("Client introuvable.");
  const { data: row, error } = await db
    .from("crm_revolut_transactions")
    .select(MCP_REVOLUT_COLUMNS)
    .eq("id", virementId)
    .maybeSingle();
  if (error) failDb(error, "Virement introuvable.");
  if (!row) throw new McpWriteError("Virement introuvable.");
  const movement = row as CrmRevolutTransaction;
  const result = await applyRevolutToCustomer(db, movement, clientId);
  if (!result.ok) {
    if (result.error === "already_matched") throw new McpWriteError("Déjà rapprochée.");
    if (result.error === "account_required") {
      throw new McpWriteError("Choisissez le compte : crédit ou Pro.");
    }
    if (result.error === "not_a_credit") {
      throw new McpWriteError("Le rapprochement ne porte que sur les crédits reçus.");
    }
    if (result.error === "not_collectable") {
      throw new McpWriteError("Ce mouvement ne se crédite pas à un client.");
    }
    if (result.error === "already_credited") {
      throw new McpWriteError("Déjà encaissé via Stripe.");
    }
    console.error("[mcp] revolut");
    throw new McpWriteError("Rapprochement impossible.");
  }
  const posted = result.transaction as { id?: string; amount?: number; currency?: string };
  return {
    deja_encaisse: "already" in result && result.already === true,
    mouvement: {
      id: posted.id ?? null,
      client_id: clientId,
      virement_id: virementId,
      montant: posted.amount ?? null,
      devise: posted.currency ?? movement.currency,
      source: movement.category === "stripe_paiement" ? "stripe" : "revolut",
    },
  };
}

/**
 * Sortie Revolut → coût du dossier désigné. Le client doit être celui du dossier (voyageur ou payeur).
 * Aucune ligne au grand livre : la sortie devient un coût rattaché au montant du séjour.
 */
export async function matchRevolutExpense(input: Record<string, unknown>, admin?: McpAdmin) {
  const { depenseId, clientId, dossierId } = prepareRevolutExpense(input);
  const db = client(admin);
  const { data: customer, error: customerError } = await db.from("crm_customers").select("id").eq("id", clientId).maybeSingle();
  if (customerError) failDb(customerError, "Client introuvable.");
  if (!customer) throw new McpWriteError(revolutExpenseError("customer_not_found"));
  const { data: row, error } = await db
    .from("crm_revolut_transactions")
    .select(MCP_REVOLUT_COLUMNS)
    .eq("id", depenseId)
    .maybeSingle();
  if (error) failDb(error, "Dépense introuvable.");
  if (!row) throw new McpWriteError("Dépense introuvable.");
  const movement = row as CrmRevolutTransaction & { matched_booking_id?: string | null; settled_at?: string | null };
  if (movement.direction !== "debit") throw new McpWriteError(revolutExpenseError("not_a_debit"));
  if (movement.status === "matched" || movement.matched_booking_id) throw new McpWriteError(revolutExpenseError("already_matched"));
  const { data: booking, error: bookingError } = await db
    .from("crm_bookings")
    .select("id, reference, customer_id, billing_customer_id")
    .eq("id", dossierId)
    .maybeSingle();
  if (bookingError) failDb(bookingError, "Dossier introuvable.");
  const stay = booking as { id: string; reference: string; customer_id: string; billing_customer_id: string | null } | null;
  if (!stay) throw new McpWriteError(revolutExpenseError("booking_not_found"));
  if (!bookingBelongsToCustomer(stay, clientId)) throw new McpWriteError(revolutExpenseError("booking_not_for_customer"));
  try {
    await attachOutgoing({ source: "revolut", sourceId: depenseId, bookingId: dossierId, actor: { label: "mcp" } }, db);
  } catch (err) {
    if (err instanceof TripCostError) throw new McpWriteError(err.message);
    throw err;
  }
  return {
    depense: {
      id: depenseId,
      client_id: clientId,
      dossier_id: dossierId,
      reference: stay.reference,
    },
  };
}

export function preparePliantReconcile(input: Record<string, unknown>) {
  const modeRaw = typeof input.mode === "string" ? input.mode : "";
  const carte = typeof input.carte_id === "string" ? input.carte_id.trim() : "";
  return {
    mouvementId: uuid(input.mouvement_id, "Dépense"),
    dossierId: uuid(input.dossier_id, "Dossier"),
    mode: modeRaw,
    carteId: carte ? uuid(carte, "Carte") : null,
    confirmDuplicate: input.confirmer_doublon === true || input.confirm_duplicate === true,
  };
}

/** Dépense Pliant → coût de la réservation désignée. Rien n’est écrit au grand livre du client. */
export async function reconcilePliantDebit(input: Record<string, unknown>, admin?: McpAdmin) {
  const { parsePliantReconcileMode } = await import("@/lib/crm/pliant-usage");
  const prepared = preparePliantReconcile(input);
  const { mouvementId, dossierId } = prepared;
  const mode = parsePliantReconcileMode(prepared.mode) || (prepared.carteId ? "cout_carte" : "cout_sejour");
  if (mode === "cout_carte" && !prepared.carteId) throw new McpWriteError("Indiquez la carte.");
  const db = client(admin);
  const { data: booking, error: bookingError } = await db
    .from("crm_bookings")
    .select("id, reference")
    .eq("id", dossierId)
    .maybeSingle();
  if (bookingError) failDb(bookingError, "Dossier introuvable.");
  const stay = booking as { id: string; reference: string } | null;
  if (!stay) throw new McpWriteError("Dossier introuvable.");
  let cost: Awaited<ReturnType<typeof attachOutgoing>>;
  try {
    cost = await attachOutgoing(
      {
        source: "pliant",
        sourceId: mouvementId,
        bookingId: dossierId,
        actor: { label: "mcp" },
        itemId: mode === "cout_carte" ? prepared.carteId : null,
        stayOnly: mode === "cout_sejour",
        asExtra: mode === "extra",
        confirmDuplicate: prepared.confirmDuplicate,
      },
      db
    );
  } catch (err) {
    if (err instanceof TripCostError) throw new McpWriteError(err.status === 409 ? err.message || "Déjà rapprochée." : err.message);
    throw err;
  }
  return {
    mouvement: {
      id: cost.id,
      depense_id: mouvementId,
      dossier_id: dossierId,
      reference: stay.reference,
      montant: cost.amountEur,
      devise: "EUR",
      sens: cost.amountEur < 0 ? "credit" : "debit",
      source: "pliant",
      mode,
      carte_id: cost.bookingItemId,
      /** Ligne Dépense du dossier créée pour un extra ; null pour un coût de prestation. */
      ligne_depense_id: mode === "extra" ? cost.bookingItemId : null,
    },
  };
}

export async function creditStripePayment(input: Record<string, unknown>, admin?: McpAdmin) {
  const { paiementId, clientId } = prepareStripeCredit(input);
  const db = client(admin);
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("id")
    .eq("id", clientId)
    .maybeSingle();
  if (customerError) failDb(customerError, "Client introuvable.");
  if (!customer) throw new McpWriteError("Client introuvable.");
  const { data: row, error } = await db
    .from("crm_stripe_transactions")
    .select(MCP_STRIPE_COLUMNS)
    .eq("id", paiementId)
    .maybeSingle();
  if (error) failDb(error, "Paiement introuvable.");
  if (!row) throw new McpWriteError("Paiement introuvable.");
  const movement = row as CrmStripeTransaction;
  const result = await applyStripeToCustomer(db, movement, clientId);
  if (!result.ok) {
    if (result.error === "already_matched") throw new McpWriteError("Déjà rapproché.");
    if (result.error === "not_a_credit") {
      throw new McpWriteError("Le rapprochement ne porte que sur les crédits reçus.");
    }
    if (result.error === "already_credited") {
      throw new McpWriteError("Ce paiement est déjà crédité à un autre client.");
    }
    console.error("[mcp] stripe");
    throw new McpWriteError("Rapprochement impossible.");
  }
  const posted = result.transaction as { id?: string; amount?: number; currency?: string };
  return {
    mouvement: {
      id: posted.id ?? null,
      client_id: clientId,
      paiement_id: paiementId,
      montant: posted.amount ?? null,
      devise: posted.currency ?? movement.currency,
      source: "stripe",
    },
  };
}

async function hotelsACompleterOf(db: SupabaseClient, bookingId: string) {
  const { data, error } = await db
    .from("crm_booking_items")
    .select("id, kind, title, start_at, end_at, lifecycle, details")
    .eq("booking_id", bookingId);
  if (error) {
    console.error("[mcp] hotels", error.code ?? "?");
    return null;
  }
  return hotelsACompleter((data || []) as Parameters<typeof hotelsACompleter>[0]);
}

export async function readHotelsACompleter(input: Record<string, unknown>, admin?: McpAdmin) {
  const target = prepareCarnetTarget(input);
  const db = client(admin);
  const booking = await loadBooking(db, target);
  return (await hotelsACompleterOf(db, booking.id)) || [];
}

export async function publishCarnet(input: Record<string, unknown>, admin?: McpAdmin) {
  const target = prepareCarnetTarget(input);
  const db = client(admin);
  const booking = await loadBooking(db, target);
  const { data: items, error: itemsError } = await db
    .from("crm_booking_items")
    .select("kind, lifecycle")
    .eq("booking_id", booking.id);
  if (itemsError) failDb(itemsError, "Publication impossible.");
  const decision = publishBlock(booking, (items || []) as { kind: string; lifecycle?: string | null }[]);
  if (decision.deja_montre) {
    const gaps = await hotelsACompleterOf(db, booking.id);
    return {
      deja_montre: true,
      id: booking.id,
      reference: booking.reference,
      ...(gaps ? { hotels_a_completer: gaps } : {}),
    };
  }
  try {
    await setCarnetPublished(db, booking.id, true);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    console.error("[mcp] publier", message || "error");
    throw new McpWriteError(message.startsWith("Ajoutez") ? message : "Publication impossible.");
  }
  const { notifyStayPublished, remindMissingPieces, safeConcierge } = await import("@/lib/crm/concierge-send");
  await safeConcierge(() => notifyStayPublished(booking.id));
  await safeConcierge(() => remindMissingPieces(booking.id));
  try {
    await syncBookingTotalFromItems(db, booking.id);
    const { data: priced, error: pricedError } = await db
      .from("crm_bookings")
      .select(MCP_BOOKING_COLUMNS)
      .eq("id", booking.id)
      .maybeSingle();
    if (pricedError) failDb(pricedError, "Le grand livre n’a pas suivi cette écriture.");
    const next = (priced || { ...booking, visible_to_client: true }) as CrmBooking;
    await syncBookingLedger(db, next, booking.status);
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    console.error("[mcp] livre", err instanceof Error ? err.message : "error");
    throw new McpWriteError("Le carnet est montré, mais le grand livre n’a pas pu être mis à jour.");
  }
  const gaps = await hotelsACompleterOf(db, booking.id);
  return { montre: true, id: booking.id, reference: booking.reference, ...(gaps ? { hotels_a_completer: gaps } : {}) };
}

function coverPhotoId(booking: CrmBooking, items: { kind?: string | null; title?: string | null; start_at?: string | null; end_at?: string | null; sort_order?: number | null; details?: Record<string, unknown> | null }[]) {
  const plan = bookingCoverPlan(booking, { items });
  return catalogPhotoFromPlan(plan);
}

function remiseDraft(row: Record<string, unknown>, current?: { label: string; kind: "amount" | "percent"; quantity: number; unitPrice: number | null; percent: number | null }) {
  const legacy =
    "valeur" in row &&
    !("libelle" in row) &&
    !("prix_unitaire" in row) &&
    !("pourcentage" in row) &&
    !("montant" in row) &&
    !("id" in row);
  if (legacy) {
    const percent = row.type === "pourcentage" || row.type === "percent";
    return {
      label: "Remise commerciale",
      kind: row.type,
      quantity: 1,
      unit_price: percent ? undefined : row.valeur,
      percent: percent ? row.valeur : undefined,
    };
  }
  const kind = row.type ?? (current ? (current.kind === "percent" ? "pourcentage" : "montant") : undefined);
  const percentKind = kind === "pourcentage" || kind === "percent";
  return {
    label: row.libelle ?? current?.label,
    kind,
    quantity: row.quantite ?? current?.quantity,
    unit_price: "prix_unitaire" in row ? row.prix_unitaire : !percentKind ? current?.unitPrice ?? undefined : undefined,
    percent: "pourcentage" in row ? row.pourcentage : percentKind ? current?.percent ?? undefined : undefined,
    amount: "montant" in row ? row.montant : undefined,
  };
}

/** Ajoute, modifie ou retire des lignes. null retire toutes les remises. L’ancienne forme { type, valeur } ajoute une ligne. */
async function applyBookingRemise(db: SupabaseClient, bookingId: string, remise: unknown) {
  const { deleteBookingDiscounts, deleteDiscountLine, insertDiscountLine, loadDiscountLines, updateDiscountLine, DISCOUNT_MIGRATION_MESSAGE } =
    await import("@/lib/crm/booking-discounts-db");
  try {
    if (remise == null) {
      await deleteBookingDiscounts(bookingId, db);
      return;
    }
    if (typeof remise !== "object" || Array.isArray(remise)) throw new McpWriteError("Remise invalide.");
    const row = remise as Record<string, unknown>;
    if (row.retirer === true) {
      const lineId = String(row.id || "").trim();
      if (!lineId) throw new McpWriteError("Indiquez la remise à retirer.");
      await deleteDiscountLine(bookingId, lineId, db);
      return;
    }
    const lineId = typeof row.id === "string" ? row.id.trim() : "";
    if (lineId) {
      const loaded = await loadDiscountLines([bookingId], db);
      if (!loaded) throw new Error(DISCOUNT_MIGRATION_MESSAGE);
      const current = (loaded.get(bookingId) || []).find((line) => line.id === lineId);
      if (!current) throw new McpWriteError("Cette remise n’est pas sur le dossier.");
      await updateDiscountLine(bookingId, lineId, remiseDraft(row, current), db);
      return;
    }
    await insertDiscountLine(bookingId, remiseDraft(row), db);
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    throw new McpWriteError(err instanceof Error && err.message ? err.message : "Remise non enregistrée.");
  }
}

export async function updateBooking(input: Record<string, unknown>, admin?: McpAdmin) {
  const { id, reference, patch, billing, cover } = prepareBookingUpdate(input);
  const db = client(admin);
  const prev = await loadBooking(db, { id, reference });
  const nextPatch = { ...patch };
  type StayCoverItem = {
    kind?: string | null;
    title?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    sort_order?: number | null;
    details?: Record<string, unknown> | null;
  };
  let stayItems: StayCoverItem[] | null = null;
  async function readStayItems(strict: boolean) {
    if (stayItems) return stayItems;
    const { data: itemRows, error: itemsError } = await db
      .from("crm_booking_items")
      .select("kind, title, start_at, end_at, sort_order, details, lifecycle")
      .eq("booking_id", prev.id);
    if (itemsError) {
      if (strict) failDb(itemsError, "Couverture non enregistrée.");
      console.error("[mcp] cartes couverture", itemsError.code ?? "?");
      stayItems = [];
      return stayItems;
    }
    stayItems = (itemRows || []) as StayCoverItem[];
    return stayItems;
  }
  if (cover && "image" in cover) {
    try {
      const stored = await materializeProvidedCover({ bookingId: prev.id, image: cover.image });
      nextPatch.cover_image_path = stored.path;
      nextPatch.cover_credit = cover.credit;
    } catch (err) {
      throw new McpWriteError(providedCoverFailure(err));
    }
  }
  if (cover && "photo" in cover) {
    const preview = {
      ...prev,
      ...(typeof nextPatch.title === "string" ? { title: nextPatch.title } : {}),
      cover_image_path: null,
      cover_credit: null,
    } as CrmBooking;
    const photo = coverPhotoId(preview, await readStayItems(true));
    if (photo !== cover.photo) {
      throw new McpWriteError(
        photo
          ? `La couverture de ce séjour est ${photo}. « catalogue » l’affiche.`
          : "Ce séjour n’a pas encore de photo de catalogue."
      );
    }
  }
  if (billing?.particulier) {
    nextPatch.payer_kind = "personal";
    nextPatch.billing_company_id = null;
  } else if (billing?.societeId) {
    const { data: companyRows, error: companyError } = await db
      .from("crm_billing_companies")
      .select("id")
      .eq("id", billing.societeId)
      .eq("customer_id", prev.customer_id);
    if (companyError) failDb(companyError, "Société introuvable.");
    if (!(companyRows || []).length) throw new McpWriteError("Cette société n’est pas sur la fiche du client.");
    nextPatch.payer_kind = "company";
    nextPatch.billing_company_id = billing.societeId;
  }
  const faceVisible = nextPatch.visible_to_client === true || nextPatch.status === "confirmed";
  const faceHidden = nextPatch.status === "draft";
  if ((faceVisible || faceHidden) && prev.archived_at) {
    throw new McpWriteError("Réactivez le dossier avant de changer sa visibilité.");
  }
  if (faceVisible) {
    const { data: itemRows, error: itemsError } = await db
      .from("crm_booking_items")
      .select("kind, lifecycle")
      .eq("booking_id", prev.id);
    if (itemsError) failDb(itemsError, "Dossier non enregistré.");
    publishBlock({ archived_at: null, visible_to_client: false }, (itemRows || []) as { kind: string; lifecycle?: string | null }[]);
    try {
      await setCarnetPublished(db, prev.id, true);
    } catch (err) {
      throw new McpWriteError(err instanceof Error ? err.message : "Publication impossible.");
    }
    delete nextPatch.status;
    delete nextPatch.visible_to_client;
  } else if (faceHidden) {
    try {
      await setCarnetPublished(db, prev.id, false);
    } catch (err) {
      throw new McpWriteError(err instanceof Error ? err.message : "Le carnet n’a pas pu être caché.");
    }
    delete nextPatch.status;
    delete nextPatch.visible_to_client;
    delete nextPatch.prices_visible;
  }
  let booking = prev;
  if (Object.keys(nextPatch).length) {
    const { data, error } = await db
      .from("crm_bookings")
      .update(nextPatch)
      .eq("id", prev.id)
      .select(MCP_BOOKING_COLUMNS)
      .single();
    if (error || !data) {
      if (
        ("remise_type" in nextPatch || "remise_value" in nextPatch) &&
        (missingDbColumn(error, "remise_type") || missingDbColumn(error, "remise_value"))
      ) {
        throw new McpWriteError("La remise commerciale n’est pas encore en place. Appliquez la migration, puis réessayez.");
      }
      if (
        ("price_mode" in nextPatch || "forfait_amount" in nextPatch) &&
        (missingDbColumn(error, "price_mode") || missingDbColumn(error, "forfait_amount"))
      ) {
        throw new McpWriteError("Le prix forfait n’est pas encore en place. Appliquez la migration, puis réessayez.");
      }
      failDb(error, "Dossier non enregistré.");
    }
    booking = data as CrmBooking;
  } else {
    const { data, error } = await db.from("crm_bookings").select(MCP_BOOKING_COLUMNS).eq("id", prev.id).maybeSingle();
    if (error || !data) failDb(error, "Dossier non enregistré.");
    booking = data as CrmBooking;
  }
  if ("remise" in input) await applyBookingRemise(db, booking.id, input.remise);
  try {
    await syncBookingTotalFromItems(db, booking.id);
    const { data: priced } = await db.from("crm_bookings").select(MCP_BOOKING_COLUMNS).eq("id", booking.id).maybeSingle();
    await syncBookingLedger(db, (priced || booking) as CrmBooking, prev.status as BookingStatus);
  } catch (err) {
    console.error("[mcp] livre", err instanceof Error ? err.message : "error");
    throw new McpWriteError("Le dossier est enregistré, mais le grand livre n’a pas pu être mis à jour.");
  }
  const saved = (await db.from("crm_bookings").select("id, reference, title, destination, status, visible_to_client, archived_at, start_date, end_date, notes_client, notes_internal, payer_kind, billing_company_id, cover_image_path, cover_credit").eq("id", booking.id).maybeSingle()).data as
    | Pick<
        CrmBooking,
        | "id"
        | "reference"
        | "title"
        | "destination"
        | "status"
        | "visible_to_client"
        | "archived_at"
        | "start_date"
        | "end_date"
        | "notes_client"
        | "notes_internal"
        | "payer_kind"
        | "billing_company_id"
        | "cover_image_path"
        | "cover_credit"
      >
    | null;
  const row = saved || booking;
  let societe: string | null = null;
  if (row.billing_company_id) {
    const { data: company } = await db
      .from("crm_billing_companies")
      .select("company_name")
      .eq("id", row.billing_company_id)
      .maybeSingle();
    societe = (company as { company_name?: string | null } | null)?.company_name || null;
  }
  const factureSociete = row.payer_kind === "company" || Boolean(row.billing_company_id);
  let commission_agence = "10 %";
  let commission_source: "dossier" | "compte" | "defaut" = "defaut";
  try {
    const fee = await agencyFeeForBooking(db, booking);
    commission_agence = formatAgencyFeePercent(fee.rate);
    commission_source = fee.source;
  } catch (err) {
    console.error("[mcp] commission", err instanceof Error ? err.message : "error");
  }
  const titleChanged = (prev.title || "") !== (row.title || "");
  const imageCover = Boolean(cover && "image" in cover);
  const coverChanged =
    imageCover || (Boolean(cover) && (prev.cover_image_path || "") !== (row.cover_image_path || ""));
  const coverItems = await readStayItems(false);
  if (titleChanged || coverChanged) {
    const photo = coverPhotoId(row as CrmBooking, coverItems);
    const { error: auditError } = await db.from("crm_audit_events").insert(
      toAuditRow({
        actorKind: "auto",
        action: "titre_couverture",
        bookingId: row.id,
        customerId: booking.customer_id,
        summary: "Titre ou couverture du dossier",
        detail: {
          reference: row.reference,
          ...(titleChanged ? { titre_avant: prev.title, titre_apres: row.title } : {}),
          ...(coverChanged
            ? imageCover
              ? { couverture: "image", credit: cover && "image" in cover ? cover.credit : null }
              : { couverture: photo, import_retire: true }
            : {}),
        },
      })
    );
    if (auditError) console.error("[mcp] journal titre", auditError.code ?? "?");
  }
  const shownPhoto = coverPhotoId(row as CrmBooking, coverItems);
  let remises: ReturnType<typeof discountLinePublic>[] | undefined;
  if ("remise" in input) {
    const { loadStayPricedDiscounts } = await import("@/lib/crm/displayed-stay");
    const loaded = await loadStayPricedDiscounts(db, booking.id);
    remises = loaded.source === "lines" ? loaded.lines.map(discountLinePublic) : [];
  }
  const seule = remises?.length === 1 ? remises[0] : null;
  const remise = discountLineMirror(seule);
  const savedFace = {
    id: row.id,
    reference: row.reference,
    titre: row.title,
    couverture: row.cover_image_path ? null : shownPhoto,
    credit: row.cover_credit,
    statut: dossierFace(row),
    statut_libelle: dossierFaceLabel(row),
    statut_reel: dossierFace(row),
    etat: staffStayLabel(row),
    date_depart: row.start_date,
    date_retour: row.end_date,
    notes_client: row.notes_client,
    notes_internes: row.notes_internal,
    commission_agence,
    commission_source,
    ...(remises
      ? {
          remises,
          remise,
        }
      : {}),
    paye_par: factureSociete ? ("société" as const) : ("particulier" as const),
    societe: factureSociete ? societe : null,
    societe_id: factureSociete ? row.billing_company_id || null : null,
  };
  if (!faceVisible) return savedFace;
  const gaps = await hotelsACompleterOf(db, booking.id);
  return gaps ? { ...savedFace, hotels_a_completer: gaps } : savedFace;
}

export async function confirmService(input: Record<string, unknown>, admin?: McpAdmin) {
  const { dossierId, carteId } = prepareServiceConfirm(input);
  const db = client(admin);
  const booking = await loadBooking(db, { id: dossierId, reference: "" });
  const { data: itemRows, error: itemsError } = await db
    .from("crm_booking_items")
    .select(MCP_ITEM_COLUMNS)
    .eq("booking_id", booking.id);
  if (itemsError) failDb(itemsError, "Service introuvable.");
  const items = (itemRows || []) as CrmBookingItem[];
  const target = items.find((item) => item.id === carteId);
  if (!target) throw new McpWriteError("Service introuvable.");
  const { confirmBookingExtra, confirmCheckinExtra } = await import("@/lib/crm/extras-write");
  try {
    if (target.kind === "checkin") {
      await confirmCheckinExtra(db, { booking, items });
    } else if (target.kind === "chauffeur" || target.kind === "greeter") {
      const { data: holder } = await db.from("crm_customers").select(MCP_CUSTOMER_SERVICE_COLUMNS).eq("id", booking.customer_id).maybeSingle();
      await confirmBookingExtra(db, {
        booking,
        items,
        kind: target.kind,
        leg: extraServiceLeg(target),
        place: extraPlaceOf(target),
        moment: extraMomentOf(target),
        holder: (holder as CrmCustomer | null) || null,
      });
    } else {
      throw new McpWriteError("Seuls le chauffeur, VIP Airport et l’enregistrement se confirment.");
    }
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    if (err instanceof BookingIssuesError) {
      throw new McpWriteError(err.issues.map((issue) => issue.message).filter(Boolean).join(" ") || err.message);
    }
    console.error("[mcp] service", err instanceof Error ? err.message : "error");
    throw new McpWriteError("Confirmation impossible.");
  }
  return { confirme: true, dossier_id: booking.id, carte_id: carteId };
}

export async function settleEmail(input: Record<string, unknown>, admin?: McpAdmin) {
  const action = prepareEmailAction(input);
  if (action.action === "creer_dossier") {
    const { createDossierFromEmail } = await import("@/lib/crm/mcp-email");
    return createDossierFromEmail(input, admin);
  }
  const db = client(admin);
  const { data, error } = await db.from("crm_email_ingest").select(MCP_EMAIL_COLUMNS).eq("id", action.id).maybeSingle();
  if (error) failDb(error, "E-mail introuvable.");
  const row = data as CrmEmailIngest | null;
  if (!row) throw new McpWriteError("E-mail introuvable.");
  const { emailDepositedFilesOnly, treatedEmailGate } = await import("@/lib/crm/email-reattach");
  const audited = await withoutUiUsage(
    db.from("crm_audit_events").select("action, entity_type").eq("email_ingest_id", row.id).limit(40)
  );
  const actions = audited.error
    ? []
    : businessAuditRows((audited.data || []) as { action?: string | null; entity_type?: string | null }[]).map(
        (entry) => entry.action || ""
      );
  const gate = treatedEmailGate(
    row.status,
    row.created_booking_id,
    action.dossierId,
    action.action === "rattacher" && input.repartir === true,
    { forcer: action.forcer, piecesSeules: emailDepositedFilesOnly(actions) }
  );
  if ("error" in gate) throw new McpWriteError(gate.error);
  if (action.action === "refuser") {
    const { error: updateError } = await db.from("crm_email_ingest").update({ status: "refused" }).eq("id", row.id);
    if (updateError) failDb(updateError, "E-mail non traité.");
    return { id: row.id, statut: "refused" as const };
  }
  const booking = await loadBooking(db, { id: action.dossierId, reference: "" });
  const { depositEmailAttachments, markEmailAttached, attachFilesSummary, resolveEmailCardId } = await import(
    "@/lib/crm/email-attach-run"
  );
  const { parseExtractPayloadSafe } = await import("@/lib/crm/ingest-types");
  const extract = row.extract ? parseExtractPayloadSafe(row.extract) : null;
  let cardId: string | null = null;
  try {
    cardId = await resolveEmailCardId(db, booking.id, extract);
  } catch (err) {
    raise(err, "E-mail non traité.");
  }
  if (action.action === "mettre_a_jour") {
    const { applyBookingSteps, EmailStepError, previewBookingSteps } = await import("@/lib/crm/email-step-run");
    let preview;
    try {
      preview = await previewBookingSteps(db, booking.id, extract);
    } catch (err) {
      if (err instanceof EmailStepError) throw new McpWriteError(err.message);
      raise(err, "E-mail non traité.");
    }
    if (input.confirmer !== true) {
      return { envoye: false, ecrit: false, apercu: true, id: row.id, dossier_id: booking.id, ...preview };
    }
    if (!extract) throw new McpWriteError("Ce mail n’a pas d’étapes à lire.");
    try {
      await applyBookingSteps({
        admin: db,
        bookingId: booking.id,
        customerId: booking.customer_id,
        extract,
        staffUserId: null,
        emailIngestId: row.id,
        visibleToClient: booking.visible_to_client === true,
      });
      await markEmailAttached(db, row, {
        bookingId: booking.id,
        customerId: booking.customer_id,
        actorId: null,
        summary: "Les étapes sont mises à jour. Le prix de vente n’a pas changé.",
        cards: true,
      });
    } catch (err) {
      if (err instanceof EmailStepError) throw new McpWriteError(err.message);
      raise(err, "E-mail non traité.");
    }
    return {
      ecrit: true as const,
      id: row.id,
      statut: "attached" as const,
      dossier_id: booking.id,
      apercu: preview,
    };
  }
  if (action.action === "rattacher") {
    if (action.cartes !== false && extract && !isCancellationExtract(extract)) {
      const { depositCardsOnBooking } = await import("@/lib/crm/email-card-deposit-run");
      try {
        const flown = await depositCardsOnBooking(db, row, booking.id, booking.customer_id, null);
        if (flown.wrote) {
            if (gate.repartir) {
              const { noteEmailRepartition } = await import("@/lib/crm/email-attach-run");
              await noteEmailRepartition(db, {
                emailId: row.id,
                sourceBookingId: gate.conserver,
                targetBookingId: booking.id,
                customerId: booking.customer_id,
                actorId: null,
              });
            }
          return {
            id: row.id,
            statut: "attached" as const,
            dossier_id: booking.id,
            pieces: flown.pieces,
            cartes: true as const,
            message: flown.message,
            etapes: "etapes" in flown ? flown.etapes : undefined,
            depenses_pliant: "pliant" in flown ? flown.pliant : [],
            repartir: gate.repartir,
          };
        }
      } catch (err) {
        raise(err, "E-mail non traité.");
      }
    }
    let deposited;
    try {
      deposited = await depositEmailAttachments(db, booking.id, row.id, row.attachments, cardId, {
        subject: row.subject,
        text: row.body_text,
        html: row.body_html,
      });
    } catch (err) {
      raise(err, "E-mail non traité.");
    }
    const message = attachFilesSummary(deposited, Boolean(cardId));
    try {
      if (gate.repartir) {
        const { noteEmailRepartition } = await import("@/lib/crm/email-attach-run");
        await noteEmailRepartition(db, {
          emailId: row.id,
          sourceBookingId: gate.conserver,
          targetBookingId: booking.id,
          customerId: booking.customer_id,
          actorId: null,
        });
      } else {
        await markEmailAttached(db, row, {
          bookingId: booking.id,
          customerId: booking.customer_id,
          actorId: null,
          summary: message,
          cards: false,
        });
      }
    } catch (err) {
      raise(err, "E-mail non traité.");
    }
    return {
      id: row.id,
      statut: "attached" as const,
      dossier_id: booking.id,
      pieces: deposited.added,
      sans_piece: deposited.empty,
      carte_id: cardId,
      cartes: false as const,
      repartir: gate.repartir,
    };
  }
  throw new McpWriteError("Action inconnue.");
}

export async function createClient(input: Record<string, unknown>, admin?: McpAdmin) {
  const draft = prepareClientCreate(input);
  const db = client(admin);
  if (draft.email) {
    const { data: taken, error: takenError } = await db.from("crm_customers").select("id").eq("email", draft.email);
    if (takenError) failDb(takenError, "Client non créé.");
    if ((taken || []).length) throw new McpWriteError(CUSTOMER_EMAIL_COPY.taken);
  }
  const { data, error } = await db
    .from("crm_customers")
    .insert({
      email: draft.email,
      first_name: draft.firstName,
      last_name: draft.lastName,
      phone: draft.phone,
      language: "fr",
    })
    .select("id, first_name, last_name, email")
    .single();
  if (error || !data) {
    if (error?.code === "23505") throw new McpWriteError(CUSTOMER_EMAIL_COPY.taken);
    failDb(error, "Client non créé.");
  }
  const row = data as Pick<CrmCustomer, "id" | "first_name" | "last_name" | "email">;
  const company = clientBillingInput(input);
  let saved: { id: string; company_name: string | null; siret: string | null; vat_number: string | null } | null = null;
  if (company) {
    const result = await upsertBillingCompany(db, row.id, company);
    if ("error" in result) throw new McpWriteError(result.error);
    saved = result.company;
  }
  return {
    id: row.id,
    nom: customerFullName(row),
    email: row.email,
    invite: false,
    societe: saved?.company_name ?? null,
    societe_id: saved?.id ?? null,
    siret: saved?.siret ?? null,
    tva: saved?.vat_number ?? null,
  };
}

export async function updateClient(input: Record<string, unknown>, admin?: McpAdmin) {
  const { id, patch, company, removeCompanyId } = prepareClientUpdate(input);
  const db = client(admin);
  const { data: current, error: currentError } = await db
    .from("crm_customers")
    .select("id, email, auth_user_id, first_name, last_name")
    .eq("id", id)
    .maybeSingle();
  if (currentError) failDb(currentError, "Client introuvable.");
  if (!current) throw new McpWriteError("Client introuvable.");
  const holder = current as Pick<CrmCustomer, "id" | "email" | "auth_user_id" | "first_name" | "last_name">;
  if ("email" in patch) {
    const email = String(patch.email || "");
    const { data: matches, error: matchError } = await db.from("crm_customers").select("id").eq("email", email);
    if (matchError) failDb(matchError, "Client non enregistré.");
    const taken = otherCustomerEmailBlock({
      customerId: id,
      matches: (matches || []) as { id: string }[],
    });
    if (taken) throw new McpWriteError(taken);
    if (holder.auth_user_id && holder.email !== email) {
      const { error: authError } = await db.auth.admin.updateUserById(holder.auth_user_id, {
        email,
        email_confirm: true,
      });
      if (authError) {
        const message = /already|exists|registered|duplicate/i.test(authError.message || "")
          ? CUSTOMER_EMAIL_COPY.taken
          : CUSTOMER_EMAIL_COPY.auth;
        throw new McpWriteError(message);
      }
    }
  }
  let turnOnZeroFees = false;
  if (patch.zero_fees === true) {
    const before = await db.from("crm_customers").select("zero_fees").eq("id", id).maybeSingle();
    turnOnZeroFees = Boolean(before.error) || (before.data as { zero_fees?: boolean | null } | null)?.zero_fees !== true;
  }
  let row = holder as Pick<CrmCustomer, "id" | "first_name" | "last_name" | "email"> & {
    phone?: string | null;
    company_name?: string | null;
    usage_name?: string | null;
  };
  if (Object.keys(patch).length) {
    const { data, error } = await db
      .from("crm_customers")
      .update(patch)
      .eq("id", id)
      .select("id, first_name, last_name, usage_name, email, phone, company_name")
      .single();
    if (error || !data) {
      if ("hide_client_prices" in patch && (error?.code === "42703" || error?.code === "PGRST204")) {
        throw new McpWriteError("Le masquage des prix n’est pas encore en place. Appliquez la migration, puis réessayez.");
      }
      if ("zero_fees" in patch && (error?.code === "42703" || error?.code === "PGRST204")) {
        throw new McpWriteError("Zéro frais n’est pas encore en place. Appliquez la migration, puis réessayez.");
      }
      failDb(error, "Client non enregistré.");
    }
    row = data as typeof row;
  }
  let saved: { id: string; company_name: string | null; siret: string | null; vat_number: string | null } | null = null;
  if (company) {
    const result = await upsertBillingCompany(db, id, company);
    if ("error" in result) throw new McpWriteError(result.error);
    saved = result.company;
  }
  let societeRetiree = false;
  if (removeCompanyId) {
    const removed = await deleteEmptyBillingCompany(db, id, removeCompanyId);
    if ("error" in removed) throw new McpWriteError(removed.error);
    societeRetiree = true;
    const refreshed = await db.from("crm_customers").select("company_name").eq("id", id).maybeSingle();
    if (!refreshed.error && refreshed.data) {
      row = { ...row, company_name: (refreshed.data as { company_name?: string | null }).company_name ?? null };
    }
  }
  let frais_retires = 0;
  let frais_laisses = 0;
  if (turnOnZeroFees) {
    try {
      const cleared = await applyCustomerZeroFees(db, id);
      frais_retires = cleared.retires;
      frais_laisses = cleared.laisses;
    } catch (err) {
      console.error("[mcp] zéro frais", err instanceof Error ? err.message : "error");
    }
  }
  if ("agency_fee_rate" in patch) {
    try {
      await syncInheritedAgencyFees(db, id);
    } catch (err) {
      console.error("[mcp] commission", err instanceof Error ? err.message : "error");
    }
  }
  const rateRead = await db.from("crm_customers").select("agency_fee_rate").eq("id", id).maybeSingle();
  const withZero = await db.from("crm_customers").select("hide_client_prices, zero_fees").eq("id", id).maybeSingle();
  const hideRead =
    withZero.error && /zero_fees/i.test(withZero.error.message || "")
      ? await db.from("crm_customers").select("hide_client_prices").eq("id", id).maybeSingle()
      : withZero;
  const storedRate = rateRead.error
    ? "agency_fee_rate" in patch
      ? patch.agency_fee_rate
      : null
    : rateRead.data?.agency_fee_rate;
  const commission_agence = formatAgencyFeePercent(typeof storedRate === "number" ? storedRate : Number(storedRate));
  const flags = hideRead.data as { hide_client_prices?: boolean | null; zero_fees?: boolean | null } | null;
  const masquer_prix = hideRead.error ? patch.hide_client_prices === true : flags?.hide_client_prices === true;
  const zero_frais = hideRead.error ? patch.zero_fees === true : flags?.zero_fees === true;
  return {
    id: row.id,
    nom: customerFullName(row),
    email: row.email,
    telephone: row.phone ?? null,
    societe: saved?.company_name ?? row.company_name ?? null,
    societe_id: saved?.id ?? null,
    siret: saved?.siret ?? null,
    tva: saved?.vat_number ?? null,
    societe_retiree: societeRetiree,
    commission_agence,
    masquer_prix,
    zero_frais,
    frais_retires,
    frais_laisses,
    ...("usage_name" in patch ? { nom_usage: row.usage_name ?? null } : {}),
  };
}

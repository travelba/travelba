import { sharedCompanyCreditFields } from "./shared-company-credit";
import { resolveWireAccount } from "./funding-wallet";
import { classifyStoredRevolut, revolutRowCollectable } from "./revolut-classify";
import { isRevolutCredit, revolutSenderName } from "./revolut-inbox";
import { stripePaymentExternalId } from "./stripe-payout";
import { shownPersonName } from "./identity";
import type { CrmCustomer, CrmRevolutTransaction } from "./types";

export type RevolutMatchReason =
  | "iban"
  | "full_name"
  | "unique_last_name"
  | "company_name"
  | "partial"
  | "stripe"
  | "email"
  | "stripe_history"
  | "piece"
  | "metadata"
  | "stripe_customer";

export type RevolutMatchCandidate = {
  customer_id: string;
  score: number;
  reason: RevolutMatchReason;
  label: string;
};

export type RevolutMatchResult = {
  autoCustomerId: string | null;
  candidates: RevolutMatchCandidate[];
};

/** Fiche minimale pour le rapprochement. L’IBAN reste côté serveur : il n’est jamais envoyé au navigateur. */
export type RevolutMatchCustomer = Pick<CrmCustomer, "id" | "first_name" | "last_name" | "company_name"> &
  Partial<Pick<CrmCustomer, "iban">>;

/** Colonnes de l’index de rapprochement (auto-match et pages serveur). */
export const REVOLUT_MATCH_SELECT = "id, first_name, last_name, company_name, iban";

export type RevolutMatchRow = Pick<CrmRevolutTransaction, "counterparty_name" | "reference"> & {
  raw?: unknown;
  counterparty_iban?: string | null;
};

/** Loose admin client shape used by credit helper (avoids pulling Supabase into unit tests). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RevolutAdmin = { from: (table: string) => any };

/** Normalize for fuzzy person/company matching (accents, punctuation). */
export function normalizeMatchText(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Mots normalisés, séparateurs conservés : « Jean Martineau » → [jean, martineau], « DUPONT2026 » → [dupont, 2026]. */
export function matchTokens(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, "$1$2 ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Vrai si une suite de mots entiers, collés, vaut exactement `glued`.
 * « jean martineau » n’épelle pas « jeanmartin » ; « leroy » n’épelle pas « roy » ; « le roy » épelle « leroy ».
 */
export function tokensSpell(tokens: string[], glued: string) {
  if (!glued) return false;
  for (let start = 0; start < tokens.length; start += 1) {
    let acc = "";
    for (let end = start; end < tokens.length; end += 1) {
      acc += tokens[end];
      if (acc === glued) return true;
      if (acc.length >= glued.length) break;
    }
  }
  return false;
}

/** IBAN comparable : sans espaces, majuscules, forme plausible. Un simple numéro de compte ne compte pas. */
export function ibanMatchKey(value: string | null | undefined) {
  const key = String(value || "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(key) ? key : "";
}

/** Présélection : un seul candidat certain (≥ 90), sinon l’agent choisit. */
export function suggestedCustomerId(candidates: { customer_id: string; score: number }[]) {
  const strong = candidates.filter((c) => c.score >= 90);
  return strong.length === 1 ? strong[0].customer_id : "";
}

function haystackTokens(row: RevolutMatchRow) {
  return matchTokens(`${revolutSenderName(row)} ${row.counterparty_name || ""} ${row.reference || ""}`);
}

function customerLabel(c: Pick<CrmCustomer, "first_name" | "last_name" | "company_name">) {
  const name = shownPersonName(c);
  if (c.company_name?.trim()) {
    return name ? `${name} · ${c.company_name.trim()}` : c.company_name.trim();
  }
  return name || "Client";
}

/**
 * Classe les clients face à une ligne Revolut.
 * Les noms se comparent mot à mot, jamais par sous-chaîne.
 * `autoCustomerId` reste vide : aucun score n’écrit un crédit. La proposition
 * (candidats, présélection) attend le clic Valider.
 */
export function scoreRevolutMatches(row: RevolutMatchRow, customers: RevolutMatchCustomer[]): RevolutMatchResult {
  const klass = classifyStoredRevolut(row);
  if (klass.category !== "client" && klass.category !== "stripe_paiement") {
    return { autoCustomerId: null, candidates: [] };
  }
  const tokens = haystackTokens(row);
  const rowIban = ibanMatchKey(row.counterparty_iban);
  if ((!tokens.length && !rowIban) || !customers.length) {
    return { autoCustomerId: null, candidates: [] };
  }

  const lastNameCounts = new Map<string, number>();
  const companyCounts = new Map<string, number>();
  for (const c of customers) {
    const last = normalizeMatchText(c.last_name);
    if (last) lastNameCounts.set(last, (lastNameCounts.get(last) || 0) + 1);
    const company = normalizeMatchText(c.company_name);
    if (company.length >= 3) {
      companyCounts.set(company, (companyCounts.get(company) || 0) + 1);
    }
  }

  const byId = new Map<string, RevolutMatchCandidate>();

  function upsert(customer: RevolutMatchCustomer, score: number, reason: RevolutMatchReason) {
    const prev = byId.get(customer.id);
    if (prev && prev.score >= score) return;
    byId.set(customer.id, {
      customer_id: customer.id,
      score,
      reason,
      label: customerLabel(customer),
    });
  }

  for (const c of customers) {
    if (rowIban && ibanMatchKey(c.iban) === rowIban) {
      upsert(c, 100, "iban");
      continue;
    }

    const first = normalizeMatchText(c.first_name);
    const last = normalizeMatchText(c.last_name);
    const company = normalizeMatchText(c.company_name);

    if (first && last && first.length >= 2 && last.length >= 2) {
      if (tokensSpell(tokens, `${first}${last}`) || tokensSpell(tokens, `${last}${first}`)) {
        upsert(c, 100, "full_name");
        continue;
      }
    }

    if (company.length >= 3 && tokensSpell(tokens, company)) {
      const unique = (companyCounts.get(company) || 0) === 1;
      upsert(c, unique ? 95 : 70, unique ? "company_name" : "partial");
      continue;
    }

    if (last.length >= 3 && tokensSpell(tokens, last)) {
      const unique = (lastNameCounts.get(last) || 0) === 1;
      if (unique) {
        upsert(c, 90, "unique_last_name");
      } else if (first && tokensSpell(tokens, first)) {
        upsert(c, 80, "partial");
      } else {
        upsert(c, 55, "partial");
      }
    }
  }

  const candidates = [...byId.values()].sort(
    (a, b) => b.score - a.score || a.label.localeCompare(b.label, "fr")
  );

  return { autoCustomerId: null, candidates };
}

/**
 * Cibles qu’une synchro aurait le droit de créditer seule.
 * Toujours vide : IBAN, nom complet, société ou nom de famille restent une proposition.
 */
export function revolutAutoCreditPlan(
  rows: RevolutMatchRow[],
  customers: RevolutMatchCustomer[]
): { customerId: string }[] {
  return rows.flatMap((row) => {
    const { autoCustomerId } = scoreRevolutMatches(row, customers);
    return autoCustomerId ? [{ customerId: autoCustomerId }] : [];
  });
}

/**
 * Virements qui désignent ce client. `population` = l’index complet, pour détecter les homonymes :
 * `certain` n’est vrai que si ce client est le seul candidat ≥ 90.
 */
export function suggestionsForCustomer(
  customer: RevolutMatchCustomer,
  rows: CrmRevolutTransaction[],
  population: RevolutMatchCustomer[] = [customer]
) {
  const people = population.some((p) => p.id === customer.id) ? population : [customer, ...population];
  return rows
    .filter((r) => r.status === "unmatched" && isRevolutCredit(r.direction))
    .map((row) => {
      const { candidates } = scoreRevolutMatches(row, people);
      const hit = candidates.find((c) => c.customer_id === customer.id);
      return hit ? { row, candidate: hit, certain: suggestedCustomerId(candidates) === customer.id } : null;
    })
    .filter(
      (x): x is { row: CrmRevolutTransaction; candidate: RevolutMatchCandidate; certain: boolean } => Boolean(x)
    )
    .sort((a, b) => b.candidate.score - a.candidate.score);
}

async function customerFundingCompanies(admin: RevolutAdmin, customerId: string) {
  const query = admin.from("crm_billing_companies");
  if (!query || typeof query.select !== "function") return [];
  const { data } = await query.select("id, company_name, funding").eq("customer_id", customerId);
  return (Array.isArray(data) ? data : []) as { id: string; funding?: string | null }[];
}

/** Même refus que l’écran Argent : le mouvement quitte la file, un débit est soldé. */
export async function refuseRevolutInbox(admin: RevolutAdmin, row: CrmRevolutTransaction) {
  if (row.status === "matched") return { ok: false as const, error: "already_matched" as const };
  const patch =
    row.direction === "debit"
      ? { status: "ignored", settled_at: new Date().toISOString() }
      : { status: "ignored" };
  const { error } = await admin.from("crm_revolut_transactions").update(patch).eq("id", row.id);
  if (error) return { ok: false as const, error: "refuse_failed" as const };
  return { ok: true as const };
}

async function linkStripeSplit(
  admin: RevolutAdmin,
  row: CrmRevolutTransaction,
  customerId: string,
  transactionId: string
) {
  const line = row.stripe_line ? { ...row.stripe_line, deja_encaisse: true, customer_id: row.stripe_line.customer_id || customerId } : row.stripe_line;
  await admin
    .from("crm_revolut_transactions")
    .update({
      status: "matched",
      matched_customer_id: customerId,
      matched_transaction_id: transactionId,
      stripe_line: line,
    })
    .eq("id", row.id);
  const externalId = stripePaymentExternalId(row.stripe_line);
  if (!externalId) return;
  await admin
    .from("crm_stripe_transactions")
    .update({
      status: "matched",
      matched_customer_id: customerId,
      matched_transaction_id: transactionId,
    })
    .eq("stripe_payment_intent_id", externalId)
    .eq("status", "unmatched");
}

/**
 * Crédit du brut payé chez Stripe. Les frais restent la ligne d’agence :
 * aucun débit client, sinon l’encours recevrait le net.
 */
async function creditStripeSplitLine(
  admin: RevolutAdmin,
  row: CrmRevolutTransaction,
  customerId: string,
  billingCompanyId?: string | null
) {
  if (row.status === "ignored" || row.category === "frais") {
    return { ok: false as const, error: "not_collectable" };
  }
  const externalId = stripePaymentExternalId(row.stripe_line);
  if (!externalId) return { ok: false as const, error: "not_collectable" };
  const account = resolveWireAccount(await customerFundingCompanies(admin, customerId), billingCompanyId);
  if ("error" in account) return { ok: false as const, error: "account_required" as const };
  const { data: existing } = await admin
    .from("crm_transactions")
    .select("*")
    .eq("source", "stripe")
    .eq("external_id", externalId)
    .eq("status", "posted")
    .maybeSingle();
  if (existing?.id) {
    if (existing.customer_id && existing.customer_id !== customerId) {
      return { ok: false as const, error: "already_credited" };
    }
    await linkStripeSplit(admin, row, customerId, existing.id);
    return { ok: true as const, already: true as const, transaction: existing };
  }
  const name = (row.stripe_line?.name || row.counterparty_name || "Payeur").replace(/^Stripe ·\s*/, "");
  const payload = {
    customer_id: customerId,
    booking_id: row.stripe_line?.customer_id === customerId ? row.stripe_line.booking_id || null : null,
    direction: "credit" as const,
    kind: "card_payment" as const,
    amount: Math.abs(Number(row.amount)),
    currency: row.currency,
    occurred_on: row.booked_at ? String(row.booked_at).slice(0, 10) : null,
    label: `Règlement Stripe · ${name}`.trim(),
    source: "stripe" as const,
    external_id: externalId,
    status: "posted" as const,
    ...(account.billingCompanyId
      ? { billing_company_id: account.billingCompanyId, payer_kind: "company" as const }
      : {}),
  };
  const { data: tx, error } = await admin.from("crm_transactions").insert(payload).select("*").single();
  let posted = tx;
  if (error) {
    if (!/duplicate|unique/i.test(String(error.message || ""))) {
      return { ok: false as const, error: error.message as string };
    }
    const { data: raced } = await admin
      .from("crm_transactions")
      .select("*")
      .eq("source", "stripe")
      .eq("external_id", externalId)
      .eq("status", "posted")
      .maybeSingle();
    if (!raced) return { ok: false as const, error: error.message as string };
    if (raced.customer_id && raced.customer_id !== customerId) {
      return { ok: false as const, error: "already_credited" };
    }
    posted = raced;
  }
  if (!posted?.id) return { ok: false as const, error: "insert_failed" };
  await linkStripeSplit(admin, row, customerId, posted.id);
  return { ok: true as const, already: Boolean(error), transaction: posted };
}

export async function applyRevolutToCustomer(
  admin: RevolutAdmin,
  row: CrmRevolutTransaction,
  customerId: string,
  billingCompanyId?: string | null,
  link?: {
    bookingId?: string | null;
    payerKind?: "company" | "personal" | null;
    companyId?: string | null;
    sharedCompanyId?: string | null;
  } | null
) {
  if (row.status === "matched") {
    return { ok: false as const, error: "already_matched" };
  }
  const category = row.category || classifyStoredRevolut(row).category;
  if (category === "stripe_paiement") {
    return creditStripeSplitLine(admin, row, customerId, billingCompanyId);
  }
  if (!revolutRowCollectable({ ...row, category })) {
    return { ok: false as const, error: "not_collectable" };
  }
  if (!isRevolutCredit(row.direction)) {
    return { ok: false as const, error: "not_a_credit" };
  }
  const sender = revolutSenderName(row);
  const designation = (row.reference || "").trim();
  const labelBase = [sender, designation].filter(Boolean).join(" — ") || row.revolut_transaction_id;
  const sharedCompanyId = (link?.sharedCompanyId || "").trim();
  const label = sharedCompanyId
    ? `Virement Revolut ${labelBase} · compte société`.trim()
    : `Virement Revolut ${labelBase}`.trim();
  if (sharedCompanyId) {
    const fields = sharedCompanyCreditFields({
      customerId,
      companyId: sharedCompanyId,
      bookingId: link?.bookingId,
      amount: Math.abs(Number(row.amount)),
      currency: row.currency,
    });
    const { data: tx, error } = await admin
      .from("crm_transactions")
      .insert({
        ...fields,
        occurred_on: row.booked_at ? String(row.booked_at).slice(0, 10) : null,
        label,
        source: "revolut",
        external_id: row.revolut_transaction_id,
      })
      .select("*")
      .single();
    if (error) {
      if (/company_id/i.test(String(error.message || "")) && /column|schema cache|could not find/i.test(String(error.message || ""))) {
        return { ok: false as const, error: "company_column" };
      }
      if (!/duplicate|unique/i.test(String(error.message || ""))) {
        return { ok: false as const, error: error.message as string };
      }
    }
    let posted = tx;
    if (error) {
      const { data: existing } = await admin
        .from("crm_transactions")
        .select("*")
        .eq("source", "revolut")
        .eq("external_id", row.revolut_transaction_id)
        .eq("status", "posted")
        .maybeSingle();
      if (!existing) return { ok: false as const, error: error.message as string };
      posted = existing;
    }
    if (!posted) return { ok: false as const, error: "insert_failed" };
    await admin
      .from("crm_revolut_transactions")
      .update({
        status: "matched",
        matched_customer_id: customerId,
        matched_transaction_id: posted.id,
      })
      .eq("id", row.id);
    return { ok: true as const, transaction: posted };
  }
  const account = resolveWireAccount(await customerFundingCompanies(admin, customerId), billingCompanyId);
  if ("error" in account) return { ok: false as const, error: "account_required" as const };

  const payerKind = link?.payerKind || (account.billingCompanyId ? ("company" as const) : null);
  const companyId =
    account.billingCompanyId || (payerKind === "company" ? link?.companyId || null : null);
  const { data: tx, error } = await admin
    .from("crm_transactions")
    .insert({
      customer_id: customerId,
      booking_id: link?.bookingId || null,
      direction: "credit",
      kind: "transfer",
      amount: Math.abs(Number(row.amount)),
      currency: row.currency,
      occurred_on: row.booked_at ? String(row.booked_at).slice(0, 10) : null,
      label,
      source: "revolut",
      external_id: row.revolut_transaction_id,
      status: "posted",
      ...(payerKind ? { payer_kind: payerKind } : {}),
      ...(companyId ? { billing_company_id: companyId } : {}),
    })
    .select("*")
    .single();

  let posted = tx;
  if (error) {
    if (!/duplicate|unique/i.test(String(error.message || ""))) {
      return { ok: false as const, error: error.message as string };
    }
    const { data: existing } = await admin
      .from("crm_transactions")
      .select("*")
      .eq("source", "revolut")
      .eq("external_id", row.revolut_transaction_id)
      .eq("status", "posted")
      .maybeSingle();
    if (!existing) return { ok: false as const, error: error.message as string };
    posted = existing;
  }
  if (!posted) return { ok: false as const, error: "insert_failed" };

  await admin
    .from("crm_revolut_transactions")
    .update({
      status: "matched",
      matched_customer_id: customerId,
      matched_transaction_id: posted.id,
    })
    .eq("id", row.id);

  return { ok: true as const, transaction: posted };
}

/** @deprecated use applyRevolutToCustomer */
export async function creditRevolutToCustomer(
  admin: RevolutAdmin,
  row: CrmRevolutTransaction,
  customerId: string
) {
  return applyRevolutToCustomer(admin, row, customerId);
}

/**
 * Synchro, cron et webhook ne postent aucun crédit.
 * Le montant part seulement dans `applyRevolutToCustomer`, au clic Valider.
 */
export async function autoMatchUnmatchedRevolut(limit = 100) {
  void limit;
  return { scanned: 0, matched: 0 };
}

export function matchReasonLabel(reason: RevolutMatchReason) {
  switch (reason) {
    case "iban":
      return "IBAN du client";
    case "full_name":
      return "Nom complet";
    case "unique_last_name":
      return "Nom de famille unique";
    case "company_name":
      return "Société";
    case "stripe":
      return "Paiement Stripe";
    case "email":
      return "E-mail";
    case "stripe_history":
      return "Paiement déjà rapproché";
    case "piece":
      return "Facture";
    case "metadata":
      return "Client du paiement";
    case "stripe_customer":
      return "Compte Stripe";
    default:
      return "Correspondance partielle";
  }
}

/** Dossier facultatif d’un crédit entrant. Le payeur reste obligatoire. */

export const NO_BOOKING_OPTION = "Sans dossier (crédit au compte du client)";
export const PAYER_REQUIRED = "Choisissez le payeur.";
export const BOOKING_AND_PAYER_REQUIRED = "Choisissez le dossier et le payeur.";
export const COMPANY_REQUIRED = "Choisissez la société.";

export type CreditTarget = {
  bookingId?: string | null;
  payerKind?: string | null;
  companyId?: string | null;
  /** Compte société partagé. Distinct de la société de facturation. */
  sharedCompanyId?: string | null;
};

export function creditPayerKind(value: string | null | undefined): "company" | "personal" | null {
  if (value === "company" || value === "personal") return value;
  return null;
}

/**
 * À encaisser : le dossier peut manquer. La saisie du grand livre et Rattacher
 * gardent les deux (`bookingOptional` faux).
 */
export function creditTargetError(value: CreditTarget, options?: { bookingOptional?: boolean }): string | null {
  if ((value.sharedCompanyId || "").trim()) return null;
  const bookingId = (value.bookingId || "").trim();
  const payerKind = creditPayerKind(value.payerKind);
  const companyId = (value.companyId || "").trim();
  const payerReady = payerKind === "personal" || (payerKind === "company" && Boolean(companyId));
  if (!options?.bookingOptional) {
    if (!bookingId || !payerReady) return BOOKING_AND_PAYER_REQUIRED;
    return null;
  }
  if (!payerKind) return PAYER_REQUIRED;
  if (payerKind === "company" && !companyId) return COMPANY_REQUIRED;
  return null;
}

/** Ligne de crédit telle qu’elle entre au grand livre. Rien n’est écrit ici. */
export function postedCreditShape(input: {
  customerId: string;
  amount: number;
  currency: string;
  target: CreditTarget;
}) {
  const error = creditTargetError(input.target, { bookingOptional: true });
  if (error) return { ok: false as const, error };
  const payerKind = creditPayerKind(input.target.payerKind);
  const companyId = (input.target.companyId || "").trim() || null;
  return {
    ok: true as const,
    row: {
      customer_id: input.customerId,
      booking_id: (input.target.bookingId || "").trim() || null,
      direction: "credit" as const,
      kind: "transfer" as const,
      amount: input.amount,
      currency: input.currency,
      status: "posted" as const,
      payer_kind: payerKind,
      billing_company_id: payerKind === "company" ? companyId : null,
    },
  };
}

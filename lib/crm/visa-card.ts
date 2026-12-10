import { customerPliantCardCount, etaIlPliantCard } from "./eta-il-fee";
import { paymentHold } from "./visa-flow";
import { centsToEur, type EurFx } from "./visa-fees";
import type { Db } from "../supabase/db";

type CardRow = { pliant_card_id?: string | null; ceiling_cents?: number | null };

/**
 * Une carte qui n’a plus assez de paiements pour cette demande est remplacée.
 * Sans lecture du nombre utilisé, la carte déjà ouverte reste (on ne devine pas).
 */
export function ilCardHasRoom(input: {
  maxTransactions: number | null;
  usedTransactions: number | null;
  needed: number;
}) {
  if (input.maxTransactions == null || input.usedTransactions == null) return true;
  const remaining = input.maxTransactions - Math.max(0, input.usedTransactions);
  return remaining >= Math.max(1, Math.floor(input.needed) || 1);
}

/** Ajoute le plafond des voyageurs nouveaux au plafond déjà ouvert. Ne le réduit pas. */
export function stackedIlCeiling(input: {
  previousCents: number;
  addedCents: number;
  addedCount: number;
  addedTransactions: number;
}) {
  const previous = Math.max(0, Math.round(Number(input.previousCents) || 0));
  const added = Math.max(0, Math.round(Number(input.addedCents) || 0));
  const count = Math.max(1, Math.floor(Number(input.addedCount) || 1));
  const per = Math.max(1, Math.round(added / count));
  const previousPeople = previous > 0 ? Math.max(1, Math.round(previous / per)) : 0;
  return {
    cents: previous > 0 ? previous + added : added,
    transactions: Math.max(input.addedTransactions, previousPeople + count),
  };
}

export type VisaCardDb = Db;

export type IlPliantCardResult = {
  issued: boolean;
  ceilingEur: number;
  feeIls: number;
  cardId: string | null;
  label: string;
  journal: string;
  level: "fini" | "attente" | "erreur";
};

/** Une carte par dossier, plafond 30 % au-dessus de 25 ILS par voyageur. Pas de second émission. */
export async function ensureIlPliantCard(opts: {
  db: VisaCardDb;
  bookingId: string;
  customerId: string;
  firstName: string;
  lastName: string;
  travelerCount: number;
  bookingReference: string;
  startDate?: string | null;
  endDate?: string | null;
  rates?: EurFx;
  configured?: boolean;
  organizationId?: string;
  cardholderId?: string;
  /** Paiements déjà faits sur la carte du dossier. Null : usage inconnu, la carte est gardée. */
  usedTransactions?: number | null;
  maxTransactions?: number | null;
  /** Ajoute le plafond des voyageurs nouveaux sans remplacer celui des autres. */
  stackAdded?: boolean;
  issue?: (cardholderId: string, body: unknown) => Promise<{ cardId: string | null }>;
  raise?: (cardId: string, limit: { value: number; currency: "EUR" }, count: number) => Promise<void>;
  preserveLimit?: boolean;
}): Promise<IlPliantCardResult> {
  const count = Math.max(1, Math.floor(Number(opts.travelerCount)) || 1);
  const spec = etaIlPliantCard({
    firstName: opts.firstName,
    lastName: opts.lastName,
    travelerCount: count,
    bookingReference: opts.bookingReference,
    rates: opts.rates,
    organizationId: opts.organizationId ?? process.env.PLIANT_ORGANIZATION_ID ?? "",
    startDate: opts.startDate,
    endDate: opts.endDate,
    existingCards: await customerPliantCardCount(opts.db, opts.customerId),
  });
  const feeIls = spec.feeIls;
  const base = { ceilingEur: spec.ceilingEur, feeIls, cardId: null as string | null, label: spec.body.label };
  if (!(spec.body.limit.value > 0)) {
    return { ...base, issued: false, level: "erreur", journal: "Cours indisponible pour le plafond Pliant." };
  }
  const ready = opts.configured ?? (await import("./pliant")).pliantConfigured();
  if (!ready) {
    return { ...base, ceilingEur: spec.ceilingEur, issued: false, level: "attente", journal: paymentHold(false) || "" };
  }

  const { data } = await opts.db
    .from("crm_visa_cards")
    .select("pliant_card_id, ceiling_cents")
    .eq("booking_id", opts.bookingId)
    .maybeSingle();
  const existing = data as CardRow | null;
  const limit = { value: spec.body.limit.value, currency: "EUR" as const };
  const room = ilCardHasRoom({
    maxTransactions: opts.maxTransactions ?? null,
    usedTransactions: opts.usedTransactions ?? null,
    needed: count,
  });
  const journal =
    existing?.pliant_card_id && !room
      ? `Nouvelle carte Pliant ${spec.body.label}. La précédente n’a plus assez de paiements. Plafond ${spec.ceilingEur} € pour ${feeIls} ILS.`
      : `Carte Pliant ${spec.body.label}. Plafond ${spec.ceilingEur} € pour ${feeIls} ILS.`;
  if (existing?.pliant_card_id && opts.stackAdded) {
    const stacked = stackedIlCeiling({
      previousCents: Number(existing.ceiling_cents) || 0,
      addedCents: spec.body.limit.value,
      addedCount: count,
      addedTransactions: spec.body.maxTransactionCount,
    });
    const ceilingEur = centsToEur(stacked.cents);
    const stackedJournal = `Plafond relevé à ${ceilingEur} € pour les voyageurs ajoutés (${feeIls} ILS). La carte déjà ouverte est gardée.`;
    try {
      const raise = opts.raise || (await import("./pliant")).raisePliantLimit;
      await raise(existing.pliant_card_id, { value: stacked.cents, currency: "EUR" }, stacked.transactions);
      await opts.db.from("crm_visa_cards").upsert(
        {
          booking_id: opts.bookingId,
          pliant_card_id: existing.pliant_card_id,
          ceiling_cents: stacked.cents,
          countries: ["IL"],
        },
        { onConflict: "booking_id" }
      );
    } catch (err) {
      const failed = err instanceof Error && err.message.startsWith("Pliant") ? err.message : "Pliant n’a pas créé la carte.";
      return { ...base, ceilingEur: spec.ceilingEur, issued: false, level: "erreur", journal: failed };
    }
    return {
      issued: true,
      ceilingEur,
      feeIls,
      cardId: existing.pliant_card_id,
      label: spec.body.label,
      level: "fini",
      journal: stackedJournal,
    };
  }
  if (existing?.pliant_card_id && room) {
    if (opts.preserveLimit) {
      return {
        issued: true,
        ceilingEur: spec.ceilingEur,
        feeIls,
        cardId: existing.pliant_card_id,
        label: spec.body.label,
        level: "fini",
        journal,
      };
    }
    try {
      const raise = opts.raise || (await import("./pliant")).raisePliantLimit;
      await raise(existing.pliant_card_id, limit, spec.body.maxTransactionCount);
      await opts.db.from("crm_visa_cards").upsert(
        {
          booking_id: opts.bookingId,
          pliant_card_id: existing.pliant_card_id,
          ceiling_cents: spec.body.limit.value,
          countries: ["IL"],
        },
        { onConflict: "booking_id" }
      );
    } catch (err) {
      const journal = err instanceof Error && err.message.startsWith("Pliant") ? err.message : "Pliant n’a pas créé la carte.";
      return { ...base, ceilingEur: spec.ceilingEur, issued: false, level: "erreur", journal };
    }
    return {
      issued: true,
      ceilingEur: spec.ceilingEur,
      feeIls,
      cardId: existing.pliant_card_id,
      label: spec.body.label,
      level: "fini",
      journal,
    };
  }

  try {
    const issue = opts.issue || (await import("./pliant")).issuePliantCard;
    const issued = await issue(opts.cardholderId ?? process.env.PLIANT_CARDHOLDER_ID ?? "", spec.body);
    if (!issued.cardId) {
      return { ...base, ceilingEur: spec.ceilingEur, issued: false, level: "erreur", journal: "Pliant n’a pas créé la carte." };
    }
    await opts.db.from("crm_visa_cards").upsert(
      {
        booking_id: opts.bookingId,
        pliant_card_id: issued.cardId,
        ceiling_cents: spec.body.limit.value,
        countries: ["IL"],
      },
      { onConflict: "booking_id" }
    );
    return {
      issued: true,
      ceilingEur: spec.ceilingEur,
      feeIls,
      cardId: issued.cardId,
      label: spec.body.label,
      level: "fini",
      journal,
    };
  } catch (err) {
    const journal = err instanceof Error && err.message.startsWith("Pliant") ? err.message : "Pliant n’a pas créé la carte.";
    return { ...base, ceilingEur: spec.ceilingEur, issued: false, level: "erreur", journal };
  }
}

import { addIsoDays } from "@/lib/crm/dates";
import { formatMoney } from "@/lib/crm/money";

/**
 * Découpage d’un prélèvement SEPA.
 * Stripe refuse au-dessus du plafond par transaction, et le compte a un plafond
 * hebdomadaire. Un seul clic du client planifie toutes les tranches. Rien ne part
 * avant ce clic. Les suivantes partent seules, sur le même mandat.
 */

export const SEPA_TRANCHE_MAX_EUR = 10_000;
export const SEPA_WEEKLY_MAX_EUR = 10_000;
export const SEPA_TRANCHE_DAYS = 7;
export const SEPA_MIN_CENTS = 50;

export const SEPA_LIMIT_CODES = [
  "charge_exceeds_transaction_limit",
  "charge_exceeds_weekly_limit",
  "charge_exceeds_source_limit",
] as const;

export const SEPA_LIMIT_MESSAGE =
  "Stripe refuse ce montant pour le moment : il dépasse le plafond d’un prélèvement ou le plafond de la semaine. La tranche reste prévue et repartira seule sept jours après la précédente. Vous n’avez rien à relancer.";

export type SepaTrancheStatus = "attente" | "en_cours" | "encaissee" | "echouee" | "annulee";

export type PlannedTranche = {
  index: number;
  count: number;
  /** Euros. */
  amount: number;
  /** Jour civil, `yyyy-mm-dd`. */
  plannedOn: string;
  reference: string;
};

export type SepaTrancheView = PlannedTranche & {
  status: SepaTrancheStatus;
};

export type SepaScheduleView = {
  id: string;
  customerId: string;
  companyId: string | null;
  payer: "company" | "personal";
  mention: string;
  currency: string;
  total: number;
  collected: number;
  remaining: number;
  status: "active" | "stopped" | "done";
  stoppedReason: string | null;
  tranches: SepaTrancheView[];
};

const MONEY_ENV = /^\d+(\.\d{1,2})?$/;

export function roundSepaTranche(amount: number) {
  return Math.round(amount * 100) / 100;
}

export function sepaCents(amount: number) {
  return Math.round(amount * 100);
}

export function eurosFromSepaCents(cents: number) {
  return roundSepaTranche(cents / 100);
}

type SepaCeilingEnv = { SEPA_TRANCHE_MAX_EUR?: string; SEPA_WEEKLY_MAX_EUR?: string };

function ceilingEnv(env?: SepaCeilingEnv): SepaCeilingEnv {
  return (
    env ?? {
      SEPA_TRANCHE_MAX_EUR: process.env.SEPA_TRANCHE_MAX_EUR,
      SEPA_WEEKLY_MAX_EUR: process.env.SEPA_WEEKLY_MAX_EUR,
    }
  );
}

/** Plafond par transaction. Variable `SEPA_TRANCHE_MAX_EUR`, défaut 10 000 €. */
export function sepaTrancheMaxEur(env?: SepaCeilingEnv) {
  return readEuroCeiling(ceilingEnv(env).SEPA_TRANCHE_MAX_EUR, SEPA_TRANCHE_MAX_EUR);
}

/** Plafond hebdomadaire du compte. Variable `SEPA_WEEKLY_MAX_EUR`, défaut 10 000 €. */
export function sepaWeeklyMaxEur(env?: SepaCeilingEnv) {
  return readEuroCeiling(ceilingEnv(env).SEPA_WEEKLY_MAX_EUR, SEPA_WEEKLY_MAX_EUR);
}

function readEuroCeiling(raw: string | undefined, fallback: number) {
  const text = (raw || "").trim().replace(",", ".");
  if (!text || !MONEY_ENV.test(text)) return fallback;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0.5) return fallback;
  return roundSepaTranche(value);
}

export function isSepaLimitCode(code: string | null | undefined) {
  const token = (code || "").toLowerCase();
  return SEPA_LIMIT_CODES.some((item) => token.includes(item));
}

export function parisToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** `07/12`, sans l’année. Une date seule ne change pas de jour. */
export function sepaDayMonth(iso: string) {
  const match = (iso || "").slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  return `${match[3]}/${match[2]}`;
}

export function trancheReference(mention: string, index: number, count: number) {
  const name = mention.replace(/\s+/g, " ").trim() || "Encours";
  return `${name} ${index}/${count}`;
}

/** Montant affiché : « 10 000 € » quand il tombe juste, sinon les centimes. */
export function sepaTrancheMoney(amount: number, currency = "EUR") {
  const rounded = roundSepaTranche(amount);
  const label =
    Math.abs(rounded - Math.round(rounded)) < 0.001
      ? `${Math.round(rounded).toLocaleString("fr-FR")} €`
      : formatMoney(rounded, currency);
  return label.replace(/[\u00a0\u202f]/g, " ");
}

/** « Tranche 2/3 de 10 000 € prévue le 07/12 ». */
export function sepaTrancheClientLine(tranche: {
  index: number;
  count: number;
  amount: number;
  plannedOn: string;
  currency?: string;
}) {
  const when = sepaDayMonth(tranche.plannedOn);
  const money = sepaTrancheMoney(tranche.amount, tranche.currency || "EUR");
  return when
    ? `Tranche ${tranche.index}/${tranche.count} de ${money} prévue le ${when}`
    : `Tranche ${tranche.index}/${tranche.count} de ${money} est prévue`;
}

export function scheduledSepaLabel(index: number, count: number, plannedOn: string) {
  const when = sepaDayMonth(plannedOn);
  return when
    ? `Prélèvement SEPA · tranche ${index}/${count} · prévue le ${when}`
    : `Prélèvement SEPA · tranche ${index}/${count}`;
}

export function sepaTrancheExternalId(trancheId: string) {
  return `sepa-tranche:${trancheId}`;
}

export function isSepaTrancheExternalId(externalId: string | null | undefined) {
  return (externalId || "").startsWith("sepa-tranche:");
}

export function sepaTrancheLockId(trancheId: string) {
  return `sepa-lock:tranche:${trancheId}`;
}

/**
 * Découpe en morceaux ≤ plafond de transaction, puis groupe par semaine
 * sans dépasser le plafond hebdomadaire. La semaine suivante est 7 jours après.
 */
export function planSepaTranches(input: {
  amount: number;
  mention: string;
  startOn: string;
  trancheMax?: number;
  weeklyMax?: number;
}): PlannedTranche[] {
  const trancheMax = input.trancheMax ?? SEPA_TRANCHE_MAX_EUR;
  const weeklyMax = input.weeklyMax ?? SEPA_WEEKLY_MAX_EUR;
  const chunk = Math.min(trancheMax, weeklyMax);
  const maxCents = sepaCents(chunk);
  const weeklyCents = sepaCents(weeklyMax);
  if (maxCents < SEPA_MIN_CENTS || weeklyCents < SEPA_MIN_CENTS) return [];
  const pieces = balanceSepaPieces(splitSepaCents(sepaCents(input.amount), maxCents), maxCents);
  if (!pieces.length) return [];
  const weeks: number[][] = [];
  let bucket: number[] = [];
  let sum = 0;
  for (const piece of pieces) {
    if (bucket.length && sum + piece > weeklyCents) {
      weeks.push(bucket);
      bucket = [];
      sum = 0;
    }
    bucket.push(piece);
    sum += piece;
  }
  if (bucket.length) weeks.push(bucket);
  const count = weeks.reduce((total, week) => total + week.length, 0);
  const planned: PlannedTranche[] = [];
  let index = 0;
  weeks.forEach((week, weekIndex) => {
    const plannedOn = addIsoDays(input.startOn.slice(0, 10), weekIndex * SEPA_TRANCHE_DAYS);
    for (const cents of week) {
      index += 1;
      planned.push({
        index,
        count,
        amount: eurosFromSepaCents(cents),
        plannedOn,
        reference: trancheReference(input.mention, index, count),
      });
    }
  });
  return planned;
}

function splitSepaCents(totalCents: number, maxCents: number) {
  const pieces: number[] = [];
  let left = Math.round(totalCents);
  if (left < SEPA_MIN_CENTS || maxCents < SEPA_MIN_CENTS) return pieces;
  while (left > 0) {
    const take = Math.min(maxCents, left);
    pieces.push(take);
    left -= take;
  }
  return pieces;
}

/** Le dernier morceau reste au minimum Stripe (0,50 €), sans dépasser le plafond. */
function balanceSepaPieces(pieces: number[], maxCents: number) {
  if (pieces.length < 2) return pieces;
  const next = [...pieces];
  const last = next[next.length - 1];
  if (last >= SEPA_MIN_CENTS) return next;
  const prev = next[next.length - 2];
  const need = SEPA_MIN_CENTS - last;
  if (prev - need >= SEPA_MIN_CENTS && prev - need <= maxCents) {
    next[next.length - 2] = prev - need;
    next[next.length - 1] = SEPA_MIN_CENTS;
    return next;
  }
  if (prev + last <= maxCents) {
    next[next.length - 2] = prev + last;
    next.pop();
  }
  return next;
}

export function scheduleTotals(tranches: { amount: number; status: SepaTrancheStatus }[]) {
  const collected = roundSepaTranche(
    tranches.filter((tranche) => tranche.status === "encaissee").reduce((sum, tranche) => sum + tranche.amount, 0)
  );
  const remaining = roundSepaTranche(
    tranches
      .filter((tranche) => tranche.status === "attente" || tranche.status === "en_cours")
      .reduce((sum, tranche) => sum + tranche.amount, 0)
  );
  return { collected, remaining };
}

/**
 * La part déjà engagée (en attente ou à la banque) ne bloque pas le surplus.
 * Elle ne bloque pas non plus les tranches suivantes du même échéancier.
 */
export function sepaRemainder(owed: number, engaged: number) {
  return roundSepaTranche(Math.max(0, owed - engaged));
}

export function sepaEngagedCovers(owed: number, engaged: number) {
  return engaged >= 0.5 && sepaRemainder(owed, engaged) < 0.5;
}

/** Tranches à envoyer aujourd’hui, dans l’ordre, dans la place hebdomadaire restante. */
export function dueTrancheIndexes(input: {
  tranches: { index: number; status: SepaTrancheStatus; plannedOn: string; amount: number }[];
  today: string;
  weeklyMax: number;
}): { launch: number[]; defer: number | null } {
  const ordered = [...input.tranches].sort((a, b) => a.index - b.index);
  const windowStart = addIsoDays(input.today.slice(0, 10), -(SEPA_TRANCHE_DAYS - 1));
  const recent = ordered
    .filter(
      (tranche) =>
        (tranche.status === "en_cours" || tranche.status === "encaissee") &&
        tranche.plannedOn >= windowStart &&
        tranche.plannedOn <= input.today
    )
    .reduce((sum, tranche) => sum + tranche.amount, 0);
  let room = roundSepaTranche(input.weeklyMax - recent);
  const launch: number[] = [];
  for (const tranche of ordered) {
    if (tranche.status === "echouee" || tranche.status === "annulee") break;
    if (tranche.status === "attente" && tranche.plannedOn > input.today) break;
    if (tranche.status !== "attente" || tranche.plannedOn > input.today) continue;
    if (roundSepaTranche(tranche.amount) > room + 0.001) return { launch, defer: tranche.index };
    launch.push(tranche.index);
    room = roundSepaTranche(room - tranche.amount);
  }
  return { launch, defer: null };
}

/**
 * Un refus de plafond reporte la tranche 7 jours après la précédente,
 * et décale les suivantes pour garder le même écart.
 */
export function rescheduleAfterLimit<T extends { index: number; status: SepaTrancheStatus; plannedOn: string }>(
  tranches: T[],
  failedIndex: number,
  today: string
): T[] {
  const ordered = [...tranches].sort((a, b) => a.index - b.index);
  const failed = ordered.find((tranche) => tranche.index === failedIndex);
  if (!failed) return tranches;
  const previous = [...ordered].reverse().find((tranche) => tranche.index < failedIndex);
  const anchor = previous && previous.plannedOn <= today ? previous.plannedOn : today.slice(0, 10);
  let target = addIsoDays(anchor, SEPA_TRANCHE_DAYS);
  if (target <= today) target = addIsoDays(today.slice(0, 10), SEPA_TRANCHE_DAYS);
  if (failed.plannedOn > today && failed.plannedOn >= target) return tranches;
  const shift = isoDaySpan(failed.plannedOn <= today ? failed.plannedOn : today.slice(0, 10), target);
  const days = Math.max(shift, SEPA_TRANCHE_DAYS);
  const from = failed.plannedOn <= today ? failed.plannedOn : today.slice(0, 10);
  const move = isoDaySpan(from, addIsoDays(from, days));
  return ordered.map((tranche) => {
    if (tranche.index < failedIndex) return tranche;
    if (tranche.index !== failedIndex && tranche.status !== "attente") return tranche;
    return { ...tranche, status: "attente" as const, plannedOn: addIsoDays(tranche.plannedOn, move) };
  });
}

function isoDaySpan(from: string, to: string) {
  const start = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

/** Un refus autre que le plafond arrête les tranches encore en attente. Celles déjà à la banque continuent. */
export function stopAfterFailure<T extends { index: number; status: SepaTrancheStatus }>(tranches: T[], failedIndex: number): T[] {
  return tranches.map((tranche) => {
    if (tranche.index === failedIndex) return { ...tranche, status: "echouee" as const };
    if (tranche.index > failedIndex && tranche.status === "attente") return { ...tranche, status: "annulee" as const };
    return tranche;
  });
}

export function sepaScheduleStoppedAlert(input: { mention: string; index: number; count: number; message: string }) {
  const why = input.message.replace(/\s+/g, " ").trim();
  return `Échéancier de prélèvement arrêté · ${input.mention} · tranche ${input.index}/${input.count}. ${why} Les tranches suivantes ne partiront pas.`.replace(
    /\s+/g,
    " "
  ).trim().slice(0, 240);
}

export function sepaPlanMessage(input: {
  launched: { index: number; count: number; amount: number }[];
  waiting: { index: number; count: number; amount: number; plannedOn: string }[];
  currency?: string;
}) {
  const parts: string[] = [];
  for (const tranche of input.launched) {
    parts.push(
      `Prélèvement de ${sepaTrancheMoney(tranche.amount, input.currency)} lancé (tranche ${tranche.index}/${tranche.count}).`
    );
  }
  for (const tranche of input.waiting) {
    parts.push(`${sepaTrancheClientLine(tranche)}.`);
  }
  if (!parts.length) return "Le prélèvement est déjà planifié. Vous n’avez rien à relancer.";
  if (!input.waiting.length) return parts.join(" ");
  return `${parts.join(" ")} Vous n’avez rien d’autre à faire : les tranches suivantes partent seules.`;
}

export function sepaCoveredMessage(input: {
  waiting: { index: number; count: number; amount: number; plannedOn: string } | null;
  inflightAmount: number;
  currency?: string;
}) {
  if (input.waiting) {
    return `${sepaTrancheClientLine(input.waiting)}. Vous n’avez rien à relancer.`;
  }
  if (input.inflightAmount >= 0.5) {
    return `Un prélèvement de ${sepaTrancheMoney(input.inflightAmount, input.currency)} est déjà à la banque. Attendez sa confirmation.`;
  }
  return "Ce prélèvement est déjà planifié. Vous n’avez rien à relancer.";
}

export const SEPA_TRANCHE_STATUS_LABEL: Record<SepaTrancheStatus, string> = {
  attente: "En attente",
  en_cours: "En cours",
  encaissee: "Encaissée",
  echouee: "Échouée",
  annulee: "Annulée",
};

/** Le PaymentIntent resté sans moyen se annule. Un `processing` ne se touche pas. */
export function shouldCancelSepaIntent(status: string | null | undefined) {
  return (status || "") === "requires_payment_method";
}

export function clientTrancheLines(schedule: SepaScheduleView) {
  if (schedule.status === "stopped") {
    const why = (schedule.stoppedReason || "").trim();
    return [why || "L’échéancier de prélèvement est arrêté. L’agence est prévenue."];
  }
  return schedule.tranches
    .filter((tranche) => tranche.status === "attente")
    .map((tranche) => sepaTrancheClientLine({ ...tranche, currency: schedule.currency }));
}

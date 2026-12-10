import { formatMoney } from "@/lib/crm/money";

export const BALANCE_NOTICE_TITLE = "Reste à régler";

/** Clé stable : le montant n’en fait pas partie, sinon chaque variation ouvre une seconde carte. */
export function balanceNoticeKey(customerId: string, bookingId: string) {
  return `travel:balance:${customerId}:${bookingId}`.slice(0, 180);
}

/** La clé stable, ou une ancienne clé qui y ajoutait les centimes. */
export function balanceNoticeMatches(key: string | null | undefined, stable: string) {
  if (!key || !stable) return false;
  return key === stable || key.startsWith(`${stable}:`);
}

export function isBalanceNotice(notice: { title?: string | null; idempotencyKey?: string | null }) {
  const key = notice.idempotencyKey || "";
  if (key.startsWith("travel:balance:")) return true;
  return (notice.title || "").trim() === BALANCE_NOTICE_TITLE;
}

export function balanceNoticeBody(owed: number, currency: string) {
  return `Il reste ${formatMoney(owed, currency)} à régler avant le départ.`
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export type StoredBalanceNotice = {
  id: string;
  idempotencyKey: string | null;
  title: string;
  message: string;
  url: string | null;
  createdAt: string;
};

export type BalanceNoticePlan =
  | { action: "insert"; dropIds: string[] }
  | { action: "keep"; id: string; dropIds: string[] }
  | { action: "update"; id: string; dropIds: string[] };

/**
 * Une notice par client et par séjour. On réécrit la plus récente.
 * Les doublons (ancienne clé avec le montant) sont retirés avant, pour libérer
 * la clé stable. Rien n’est inséré si une notice existe déjà : pas de second envoi.
 */
export function planBalanceNoticeSync(
  rows: StoredBalanceNotice[],
  next: { key: string; title: string; body: string; url: string }
): BalanceNoticePlan {
  const matching = rows.filter((row) => balanceNoticeMatches(row.idempotencyKey, next.key));
  if (!matching.length) return { action: "insert", dropIds: [] };
  const sorted = [...matching].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const keeper = sorted[0];
  const dropIds = sorted.filter((row) => row.id !== keeper.id).map((row) => row.id);
  const same =
    keeper.idempotencyKey === next.key &&
    keeper.title === next.title &&
    keeper.message === next.body &&
    (keeper.url || "") === next.url;
  if (same) return { action: "keep", id: keeper.id, dropIds };
  return { action: "update", id: keeper.id, dropIds };
}

export type BalanceNoticeDb = {
  list(customerId: string, keyPrefix: string): Promise<StoredBalanceNotice[] | null>;
  save(
    id: string,
    patch: { title: string; message: string; url: string; key: string; bookingId: string }
  ): Promise<void>;
  remove(ids: string[]): Promise<void>;
};

/** `insert` : premier rappel, l’appelant envoie la notification. `refreshed` : la carte est à jour, aucun envoi. */
export async function reconcileBalanceNotice(
  db: BalanceNoticeDb,
  notice: { customerId: string; bookingId: string; title: string; body: string; url: string; key: string }
): Promise<"insert" | "refreshed"> {
  const rows = await db.list(notice.customerId, notice.key);
  if (!rows) return "refreshed";
  const plan = planBalanceNoticeSync(rows, {
    key: notice.key,
    title: notice.title,
    body: notice.body,
    url: notice.url,
  });
  if (plan.action === "insert") return "insert";
  if (plan.dropIds.length) await db.remove(plan.dropIds);
  if (plan.action === "update") {
    await db.save(plan.id, {
      title: notice.title,
      message: notice.body,
      url: notice.url,
      key: notice.key,
      bookingId: notice.bookingId,
    });
  }
  return "refreshed";
}

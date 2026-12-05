import { balanceNoticeBody, isBalanceNotice } from "@/lib/crm/balance-notice";

export const CLIENT_NOTICE_LIMIT = 8;

export type ClientNotice = {
  id: string;
  title: string;
  message: string;
  url: string;
  createdAt: string;
  idempotencyKey?: string | null;
  bookingId?: string | null;
};

export type ClientBalance = { currency: string; balance: number };

/** Encours négatif = reste à payer. Euro d’abord. Zéro ou positif : rien à montrer. */
export function owedFromBalances(balances: ClientBalance[]) {
  const owing: { owed: number; currency: string }[] = [];
  for (const row of balances) {
    const balance = Number(row.balance);
    if (!Number.isFinite(balance) || balance >= 0) continue;
    const owed = Math.round(-balance * 100) / 100;
    if (owed < 0.01) continue;
    owing.push({ owed, currency: (row.currency || "EUR").trim().toUpperCase() || "EUR" });
  }
  if (!owing.length) return null;
  return owing.find((row) => row.currency === "EUR") || owing[0];
}

/**
 * Au plus une carte « Reste à régler », au solde du moment.
 * Les notices sont les plus récentes d’abord. Un solde nul ou positif retire la carte.
 * `balances` null : le solde n’a pas pu être lu, on garde seulement le rappel le plus récent.
 */
export function presentClientNotices(
  notices: ClientNotice[],
  input: { balances: ClientBalance[] | null; hidePrices?: boolean }
): ClientNotice[] {
  const ordered = [...notices].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const latest = ordered.find((notice) => isBalanceNotice(notice)) || null;
  const live = input.hidePrices || input.balances == null ? null : owedFromBalances(input.balances);
  const card: ClientNotice | null =
    !latest || input.hidePrices
      ? null
      : input.balances == null
        ? latest
        : live
          ? {
              ...latest,
              title: "Reste à régler",
              message: balanceNoticeBody(live.owed, live.currency),
            }
          : null;

  const out: ClientNotice[] = [];
  let placed = false;
  for (const notice of ordered) {
    if (isBalanceNotice(notice)) {
      if (!placed && card && notice.id === latest?.id) {
        out.push(card);
        placed = true;
      }
      continue;
    }
    out.push(notice);
  }
  return out.slice(0, CLIENT_NOTICE_LIMIT);
}

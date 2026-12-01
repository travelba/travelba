/**
 * Marge Ratehawk sur le prix d’achat ETG (`show_amount`).
 * 0 : le tarif affiché et les montants de devis / réservation sont le net.
 * Remettre 12 pour rétablir l’ancienne marge. Ce n’est pas une variable d’environnement.
 */
export const RATEHAWK_MARGIN_PERCENT = 0;

export function marginPercent(raw: unknown = RATEHAWK_MARGIN_PERCENT): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0) return RATEHAWK_MARGIN_PERCENT;
  return value;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function moneyNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Prix = net × (1 + marge). À 0 %, c’est le prix d’achat. Les taxes non incluses ne s’ajoutent pas. */
export function sellFromNet(net: number, margin = RATEHAWK_MARGIN_PERCENT): number {
  return roundMoney(net * (1 + marginPercent(margin) / 100));
}

export function priceDelta(before: number, after: number) {
  const delta = roundMoney(after - before);
  const percent = before > 0 ? (delta / before) * 100 : 0;
  return {
    increased: delta > 0.009,
    delta,
    percent,
  };
}

export function formPriceNeedsAcceptance(quoted: number, formAmount: number, accepted: boolean) {
  return priceDelta(quoted, formAmount).increased && !accepted;
}

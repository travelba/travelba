/** Centimes entiers depuis une chaîne décimale à deux chiffres au plus. Au-delà, on n’arrondit pas. */
export function decimalStringToCents(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const fraction = match[2] || "";
  if (fraction.length > 2) return null;
  const cents = Number(match[1]) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function sumCents(values: Array<number | null | undefined>): number | null {
  let total = 0;
  let seen = false;
  for (const value of values) {
    if (value == null) continue;
    if (!Number.isSafeInteger(value)) return null;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

/** Chaîne à deux décimales, depuis des centimes entiers. Pas d’arrondi. */
export function exactCentsToDecimal(cents: number): string | null {
  if (!Number.isSafeInteger(cents) || cents < 0) return null;
  const whole = Math.trunc(cents / 100);
  const frac = cents % 100;
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

/** Multiplie une chaîne décimale par un entier. Le montant d’une chambre reste la chaîne d’origine. */
export function scaleExactDecimal(value: string, count: number): string | null {
  const text = value.trim();
  const cents = decimalStringToCents(text);
  if (cents == null || !Number.isInteger(count) || count < 1) return null;
  if (count === 1) return text;
  return exactCentsToDecimal(cents * count);
}

/** Somme de chaînes décimales. Une valeur illisible ou à plus de deux décimales bloque le total. */
export function sumExactDecimals(values: string[]): string | null {
  if (!values.length) return null;
  const cents = values.map((value) => decimalStringToCents(value.trim()));
  if (cents.some((value) => value == null)) return null;
  const total = (cents as number[]).reduce((sum, value) => sum + value, 0);
  return exactCentsToDecimal(total);
}

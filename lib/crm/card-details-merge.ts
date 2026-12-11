const DETAIL_KEY = /^[A-Za-z0-9_]{1,80}$/;

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Fusion profonde. `null` retire la clé. Un tableau remplace le tableau. Les clés absentes restent. */
export function mergeCardDetails(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!DETAIL_KEY.test(key)) continue;
    if (value === null) {
      delete next[key];
      continue;
    }
    if (plainObject(value) && plainObject(next[key])) {
      next[key] = mergeCardDetails(next[key] as Record<string, unknown>, value);
      continue;
    }
    next[key] = value;
  }
  return next;
}

/** Clés de premier niveau à retirer. Une clé inconnue ou imbriquée est refusée par l’appelant. */
export function detailKeysToErase(value: unknown): string[] | { error: string } {
  if (value == null || value === "") return [];
  const list = Array.isArray(value) ? value : [value];
  const keys: string[] = [];
  for (const entry of list) {
    if (typeof entry !== "string" || !DETAIL_KEY.test(entry.trim())) {
      return { error: "Clé à effacer illisible. Une clé simple, sans point." };
    }
    keys.push(entry.trim());
  }
  return keys;
}

export function eraseDetailKeys(details: Record<string, unknown>, keys: string[]) {
  const next = { ...details };
  for (const key of keys) {
    if (DETAIL_KEY.test(key)) delete next[key];
  }
  return next;
}

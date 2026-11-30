/** Retire clés, signatures, jetons et numéros de carte avant un journal. */
export function redactExpedia(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/EAN APIKey=[^,\s"]+/gi, "EAN APIKey=***")
      .replace(/Signature=[^,\s"]+/gi, "Signature=***")
      .replace(/([?&]token=)[^&\s"]+/gi, "$1***")
      .replace(/\b\d{13,19}\b/g, "****")
      .replace(/("security_code"\s*:\s*")[^"]+"/gi, '$1***"');
  }
  if (Array.isArray(value)) return value.map(redactExpedia);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/authorization|signature|api_?key|security_code|number/i.test(key) && typeof item === "string") {
        out[key] = key.toLowerCase().includes("number") && item.length > 4 ? `****${item.slice(-4)}` : "***";
        continue;
      }
      out[key] = redactExpedia(item);
    }
    return out;
  }
  return value;
}

export function assertExpediaTestHost(url: string) {
  const host = new URL(url).hostname;
  if (host !== "test.ean.com") {
    throw new Error("Hors test.ean.com.");
  }
}

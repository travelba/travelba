/** Infos pratiques montrées au client. Le mot null n’est pas une info. */
export function shownPracticalInfo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\u0000/g, "").trim();
  if (!text || /^(null|undefined)$/i.test(text)) return null;
  return text.slice(0, 4000);
}

export function hotelPrecheckinUrl(details: Record<string, unknown> | null | undefined) {
  const raw = details && typeof details.precheckin_url === "string" ? details.precheckin_url.trim() : "";
  if (!/^https:\/\/[^\s]+$/i.test(raw) || raw.length > 400) return "";
  return raw;
}

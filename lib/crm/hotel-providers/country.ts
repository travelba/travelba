import { resolveCountryCode } from "@/lib/crm/countries";
import { foldLetters } from "@/lib/crm/text";

const EXTRA = new Map<string, string>();

function englishAndFrenchNames() {
  if (EXTRA.size) return EXTRA;
  const regions: string[] = [];
  for (let code = 65; code <= 90; code += 1) {
    for (let second = 65; second <= 90; second += 1) {
      regions.push(String.fromCharCode(code, second));
    }
  }
  for (const locale of ["fr", "en"]) {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    for (const iso of regions) {
      let label = "";
      try {
        label = names.of(iso) || "";
      } catch {
        label = "";
      }
      if (!label || label.toUpperCase() === iso) continue;
      const key = foldLetters(label);
      if (key && !EXTRA.has(key)) EXTRA.set(key, iso);
    }
  }
  return EXTRA;
}

/**
 * Code ISO à partir d’un code ou d’un nom de pays (français ou anglais).
 * Le catalogue Little Emperors envoie le nom, pas le code.
 */
export function hotelCountryCode(value: string | null | undefined): string | null {
  const direct = resolveCountryCode(value);
  if (direct) return direct;
  if (!value?.trim()) return null;
  return englishAndFrenchNames().get(foldLetters(value)) || null;
}

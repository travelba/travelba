export type ExpediaRapidPhone = { country_code: string; area_code: string; number: string };

/**
 * Téléphone Rapid v3 : indicatif, zone, reste.
 * La France suit le même découpage que le cycle de certification (indicatif 33, premier chiffre en zone).
 */
export function parseExpediaRapidPhone(raw: string): ExpediaRapidPhone | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) return null;
  let digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  let country = "";
  let national = "";
  if (digits.startsWith("+")) {
    const body = digits.slice(1);
    if (!/^\d{8,15}$/.test(body)) return null;
    if (body.startsWith("33") && body.length === 11) {
      country = "33";
      national = body.slice(2);
    } else if (body.startsWith("1") && body.length === 11) {
      country = "1";
      national = body.slice(1);
    } else {
      const width = [3, 2, 1].find((size) => body.length - size >= 6 && body.length - size <= 12);
      if (!width) return null;
      country = body.slice(0, width);
      national = body.slice(width);
    }
  } else if (digits.startsWith("0") && digits.length === 10) {
    country = "33";
    national = digits.slice(1);
  } else if (digits.startsWith("33") && digits.length === 11) {
    country = "33";
    national = digits.slice(2);
  } else {
    return null;
  }
  if (!/^\d{6,12}$/.test(national)) return null;
  const areaLen = country === "33" ? 1 : country === "1" ? 3 : national.length >= 10 ? 3 : 2;
  if (national.length <= areaLen + 3) return null;
  const phone = {
    country_code: country,
    area_code: national.slice(0, areaLen),
    number: national.slice(areaLen),
  };
  if (!/^\d{1,3}$/.test(phone.country_code) || !/^\d{1,4}$/.test(phone.area_code) || !/^\d{4,12}$/.test(phone.number)) return null;
  if (/\d{13,19}/.test(`${phone.country_code}${phone.area_code}${phone.number}`)) return null;
  return phone;
}

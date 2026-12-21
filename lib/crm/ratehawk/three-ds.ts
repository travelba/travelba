/**
 * Paiement carte RateHawk (type now) et défi 3D Secure.
 * Aucun numéro de carte n’est conservé ici : seulement la forme du défi et le nettoyage des textes.
 */

export const RH_3DS_COOKIE = "rh_3ds";
export const RH_3DS_STORAGE = "rh_3ds_order";
export const RATEHAWK_3DS_RETURN_PATH = "/admin/hotels/recherche/retour-3ds";
export const RATEHAWK_3DS_RETURN_DEFAULT = `https://travelba.fr${RATEHAWK_3DS_RETURN_PATH}`;

const PAN_RUN = /\d(?:[ \t-]?\d){12,18}/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AgencyCard = {
  number: string;
  month: string;
  year: string;
  holder: string;
  cvc: string;
};

export type PreparedCard = {
  number: string;
  month: string;
  year: string;
  holder: string;
  cvc: string;
  firstName: string;
  lastName: string;
};

export type ThreeDsChallenge = {
  action_url: string;
  method: "get" | "post";
  data: Record<string, string>;
};

export function rh3dsCookieOptions(maxAge = 15 * 60) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

/** URL enregistrée chez RateHawk. Une variable d’environnement peut la remplacer ; sinon l’origine https, sinon travelba.fr. */
export function ratehawkThreeDsReturnUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = (env.RATEHAWK_3DS_RETURN_URL || "").trim();
  const fromExplicit = httpsOrigin(explicit);
  if (fromExplicit && explicit.startsWith(fromExplicit)) {
    const path = explicit.slice(fromExplicit.length) || RATEHAWK_3DS_RETURN_PATH;
    return `${fromExplicit}${path.startsWith("/") ? path : `/${path}`}`.replace(/\/$/, "");
  }
  const origin = httpsOrigin((env.NEXT_PUBLIC_SITE_URL || "").trim());
  if (origin) return `${origin}${RATEHAWK_3DS_RETURN_PATH}`;
  return RATEHAWK_3DS_RETURN_DEFAULT;
}

function httpsOrigin(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** `item_id` du formulaire de réservation : 1 à 20 caractères, jamais un numéro de carte. */
export function cardItemId(value: unknown): string | null {
  const text =
    typeof value === "number" && Number.isInteger(value) && value >= 0
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (text.length < 1 || text.length > 20) return null;
  if (/\s/.test(text)) return null;
  if (/^\d{12,19}$/.test(text)) return null;
  return text;
}

export function isUuid(value: string) {
  return UUID.test(value);
}

export function readPaymentMode(value: unknown): "deposit" | "now" {
  return value === "now" || value === "carte" ? "now" : "deposit";
}

export function readAgencyCard(value: unknown): AgencyCard | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const pick = (key: string) => (typeof row[key] === "string" ? row[key] : "");
  return {
    number: pick("numero") || pick("number"),
    month: pick("mois") || pick("month"),
    year: pick("annee") || pick("year"),
    holder: pick("titulaire") || pick("holder"),
    cvc: pick("cvc"),
  };
}

const CARD_INCOMPLETE = "Les informations de carte sont incomplètes.";

/** Valide sans renvoyer le numéro dans le message. */
export function prepareCard(
  card: AgencyCard | null | undefined,
  guest?: { first_name?: string; last_name?: string } | null
): { ok: true; card: PreparedCard } | { ok: false; error: string } {
  const number = (card?.number || "").replace(/\s+/g, "");
  if (!/^\d{12,19}$/.test(number)) return { ok: false, error: CARD_INCOMPLETE };
  const monthNumber = Number((card?.month || "").trim());
  if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12) return { ok: false, error: CARD_INCOMPLETE };
  const yearRaw = (card?.year || "").trim();
  if (!/^\d{2}$/.test(yearRaw) && !/^\d{4}$/.test(yearRaw)) return { ok: false, error: CARD_INCOMPLETE };
  const year = yearRaw.slice(-2);
  const cvc = (card?.cvc || "").trim();
  if (!/^\d{3,4}$/.test(cvc)) return { ok: false, error: CARD_INCOMPLETE };
  const holder = (card?.holder || "").trim().replace(/\s+/g, " ");
  if (holder.length < 2 || holder.length > 50 || PAN_RUN.test(holder)) return { ok: false, error: CARD_INCOMPLETE };
  const firstName = (guest?.first_name || "").trim();
  const lastName = (guest?.last_name || "").trim();
  if (firstName.length < 2 || lastName.length < 2) return { ok: false, error: CARD_INCOMPLETE };
  return {
    ok: true,
    card: {
      number,
      month: String(monthNumber).padStart(2, "0"),
      year,
      holder,
      cvc,
      firstName,
      lastName,
    },
  };
}

/** Retire un numéro ou un cryptogramme d’un texte. Le message rendu au navigateur reste générique. */
export function scrubCardText(value: string, secrets: string[] = []): string {
  let next = value;
  for (const secret of secrets) {
    const compact = secret.replace(/\s+/g, "");
    if (compact.length < 3) continue;
    if (secret) next = next.split(secret).join("");
    if (compact !== secret) next = next.split(compact).join("");
  }
  return next.replace(new RegExp(PAN_RUN.source, "g"), "");
}

export function publicCardError(): string {
  return "La carte n’a pas été acceptée.";
}

const FIELD_KEY = /^[A-Za-z0-9_.-]{1,40}$/;
const SECRET_FIELD = /^(card_number|cvc|cvv|pan|credit_card|credit_card_data_core)$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Défi 3DS renvoyé par Check booking process. Une URL qui n’est pas https est ignorée. */
export function readThreeDs(payload: unknown): ThreeDsChallenge | null {
  const root = asRecord(payload);
  const nested = asRecord(root?.data);
  const raw = asRecord(root?.data_3ds) || asRecord(nested?.data_3ds);
  if (!raw) return null;
  const action = typeof raw.action_url === "string" ? raw.action_url.trim() : "";
  let url: URL;
  try {
    url = new URL(action);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const methodRaw = typeof raw.method === "string" ? raw.method.trim().toLowerCase() : "post";
  if (methodRaw !== "get" && methodRaw !== "post") return null;
  const fields = asRecord(raw.data) || {};
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!FIELD_KEY.test(key) || SECRET_FIELD.test(key)) continue;
    if (typeof value === "string") data[key] = value;
    else if (typeof value === "number" || typeof value === "boolean") data[key] = String(value);
  }
  return { action_url: url.toString(), method: methodRaw, data };
}

export function payotaLogRow(input: { httpStatus: number; objectId: string; error: string | null }) {
  return {
    endpoint: "payota.init_partners",
    http_status: input.httpStatus,
    partner_order_id: null as string | null,
    error: input.error,
    request: { object_id: input.objectId },
    response: { status: input.httpStatus },
  };
}

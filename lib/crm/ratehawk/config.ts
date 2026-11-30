export type RatehawkEnv = "sandbox" | "production";

export type PaymentTypeName = "deposit" | "hotel" | "now";

export type RatehawkConfig = {
  environment: RatehawkEnv;
  baseUrl: string;
  keyId: string;
  apiKey: string;
  proxy: string | null;
  paymentType: PaymentTypeName;
  priceIncreasePercent: number;
  marginPercent: number;
  searchTimeoutSeconds: number;
  prebookTimeoutMs: number;
  bookingCutoffSeconds: number;
  orderInfoDelaySeconds: number;
  currency: string;
  language: "en" | "fr";
  agencyEmail: string;
  agencyPhone: string;
  webhookToken: string;
};

const PRODUCTION_HOST = "api.ratehawk.com";
const SANDBOX_HOSTS = new Set(["api-sandbox.ratehawk.com", "api-sandbox.worldota.net"]);
const DEFAULT_HOST: Record<RatehawkEnv, string> = {
  sandbox: "api-sandbox.ratehawk.com",
  production: PRODUCTION_HOST,
};

function hostAllowed(mode: RatehawkEnv, hostname: string) {
  return mode === "sandbox" ? SANDBOX_HOSTS.has(hostname) : hostname === PRODUCTION_HOST;
}

export const PREBOOK_TIMEOUT_MS = 60_000;
/** Délai de recherche fixe. Pas de délai dynamique : attendu et maximum sont les mêmes. */
export const SEARCH_TIMEOUT_SECONDS = 30;
/** Statut de réservation : on continue jusqu’à 180 s. 120 s est l’attente prévue, pas un arrêt. */
export const BOOKING_EXPECTED_SECONDS = 120;
export const BOOKING_MAX_SECONDS = 180;

export class RatehawkConfigError extends Error {}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function loadRatehawkConfig(env: Record<string, string | undefined> = process.env): RatehawkConfig {
  const mode = (env.RATEHAWK_ENV || "sandbox").trim().toLowerCase();
  if (mode !== "sandbox" && mode !== "production") {
    throw new RatehawkConfigError("RATEHAWK_ENV vaut sandbox ou production.");
  }
  const baseUrl = (env.RATEHAWK_BASE_URL || `https://${DEFAULT_HOST[mode]}`).trim().replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new RatehawkConfigError("RATEHAWK_BASE_URL est illisible.");
  }
  if (url.protocol !== "https:" || !hostAllowed(mode, url.hostname) || (url.pathname !== "" && url.pathname !== "/")) {
    throw new RatehawkConfigError("RATEHAWK_BASE_URL ne correspond pas à RATEHAWK_ENV.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new RatehawkConfigError("RATEHAWK_BASE_URL ne porte ni secret ni requête.");
  }

  const payment = (env.RATEHAWK_PAYMENT_TYPE || "deposit").trim().toLowerCase();
  if (payment !== "deposit" && payment !== "hotel" && payment !== "now") {
    throw new RatehawkConfigError("RATEHAWK_PAYMENT_TYPE vaut deposit, hotel ou now.");
  }

  const proxyRaw = (env.RATEHAWK_HTTPS_PROXY || "").trim();
  let proxy: string | null = null;
  if (proxyRaw) {
    let proxyUrl: URL;
    try {
      proxyUrl = new URL(proxyRaw);
    } catch {
      throw new RatehawkConfigError("RATEHAWK_HTTPS_PROXY est illisible.");
    }
    if (proxyUrl.protocol !== "http:" && proxyUrl.protocol !== "https:") {
      throw new RatehawkConfigError("RATEHAWK_HTTPS_PROXY est un proxy http ou https.");
    }
    proxy = proxyUrl.toString();
  }

  const marginRaw = Number(env.RATEHAWK_MARGIN_PERCENT);
  const marginPercent = Number.isFinite(marginRaw) ? Math.min(100, Math.max(0, marginRaw)) : 0;
  const priceIncreasePercent = clampInt(env.RATEHAWK_PRICE_INCREASE_PERCENT, 10, 0, 100);

  return {
    environment: mode,
    baseUrl,
    keyId: (env.RATEHAWK_KEY_ID || "").trim(),
    apiKey: (env.RATEHAWK_API_KEY || "").trim(),
    proxy,
    paymentType: "deposit",
    priceIncreasePercent,
    marginPercent,
    searchTimeoutSeconds: SEARCH_TIMEOUT_SECONDS,
    prebookTimeoutMs: PREBOOK_TIMEOUT_MS,
    bookingCutoffSeconds: BOOKING_MAX_SECONDS,
    orderInfoDelaySeconds: clampInt(env.RATEHAWK_ORDER_INFO_DELAY_SECONDS, 60, 30, 3600),
    currency: (env.RATEHAWK_CURRENCY || "EUR").trim().toUpperCase() || "EUR",
    language: mode === "sandbox" ? "en" : "fr",
    agencyEmail: (env.RATEHAWK_AGENCY_EMAIL || "").trim(),
    agencyPhone: (env.RATEHAWK_AGENCY_PHONE || "").trim(),
    webhookToken: (env.RATEHAWK_WEBHOOK_TOKEN || "").trim(),
  };
}

/** Preview : recherche seulement. Aucune pré-réservation, création ni annulation. */
export function ratehawkBookingClosed(env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL_ENV === "preview") return true;
  const flag = (env.RATEHAWK_BOOKING || "").trim().toLowerCase();
  return flag === "0" || flag === "off" || flag === "false";
}

export function assertRatehawkBookingOpen(env: Record<string, string | undefined> = process.env) {
  if (ratehawkBookingClosed(env)) {
    throw new RatehawkConfigError("La réservation Ratehawk est fermée ici. La recherche reste ouverte.");
  }
}
export function certificationEnvironmentAllowed(environment: string | null | undefined) {
  return environment === "sandbox";
}

export function ratehawkConfigured(config = safeConfig()): boolean {
  return Boolean(config?.keyId && config?.apiKey);
}

/** Recherche dans la barre Hôtels. Coupé tant que RATEHAWK_SEARCH_ENABLED n’est pas 1. */
export function ratehawkSearchEnabled(env: Record<string, string | undefined> = process.env) {
  const flag = (env.RATEHAWK_SEARCH_ENABLED || "").trim().toLowerCase();
  if (flag !== "1" && flag !== "true" && flag !== "on") return false;
  try {
    const config = loadRatehawkConfig(env);
    return Boolean(config.keyId && config.apiKey);
  } catch {
    return false;
  }
}

export function safeConfig(): RatehawkConfig | null {
  try {
    return loadRatehawkConfig();
  } catch {
    return null;
  }
}

export function requireConfig(): RatehawkConfig {
  const config = loadRatehawkConfig();
  if (!config.keyId || !config.apiKey) {
    throw new RatehawkConfigError("Ratehawk n’est pas configuré : RATEHAWK_KEY_ID et RATEHAWK_API_KEY.");
  }
  return config;
}

export function requireBookingConfig(env: Record<string, string | undefined> = process.env): RatehawkConfig {
  assertRatehawkBookingOpen(env);
  const config = requireConfig();
  if (!config.agencyEmail.includes("@")) {
    throw new RatehawkConfigError("RATEHAWK_AGENCY_EMAIL est l’adresse fixe de l’agence pour user.email.");
  }
  return config;
}

import { randomUUID } from "node:crypto";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { sandboxSuffixOf, type SandboxOrderSuffix } from "./catalog";
import { loadRatehawkConfig, requireConfig, type RatehawkConfig } from "./config";
import { clipJson, redact } from "./redact";
import { capSerpHotels, serpHotelCap, serpHotelCount, serpReviver } from "./serp-slim";

export type EtgCall = {
  httpStatus: number;
  status: string | null;
  error: string | null;
  /** Champ ETG (`debug.validation_error`), sans le reste de `debug`. Absent sur un double de test. */
  detail?: string | null;
  data: unknown;
  durationMs: number;
  /** Hôtels lus sur une recherche région ou geo, avant la coupe mémoire. */
  serpTotal?: number;
};

const DETAIL_MAX = 240;

/** Isole `validation_error`. Le reste de `debug` (clé, IP réelle, requête) ne sort pas. */
export function etgValidationDetail(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object") return null;
  const debug = (parsed as { debug?: unknown }).debug;
  if (!debug || typeof debug !== "object") return null;
  const validation = (debug as { validation_error?: unknown }).validation_error;
  if (typeof validation === "string") return clipDetail(validation);
  if (Array.isArray(validation)) {
    const fields = validation.filter((item): item is string => typeof item === "string").slice(0, 8);
    return fields.length ? clipDetail(fields.join(", ")) : null;
  }
  if (validation && typeof validation === "object") {
    const fields = Object.keys(validation as Record<string, unknown>).slice(0, 8);
    return fields.length ? clipDetail(fields.join(", ")) : null;
  }
  return null;
}

function clipDetail(value: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX)}…` : text;
}

const agents = new Map<string, ProxyAgent>();

function dispatcher(proxy: string | null) {
  if (!proxy) return undefined;
  let agent = agents.get(proxy);
  if (!agent) {
    agent = new ProxyAgent(proxy);
    agents.set(proxy, agent);
  }
  return agent;
}

export function newPartnerOrderId(scenario?: SandboxOrderSuffix | null, previous?: string | null) {
  const suffix = scenario || sandboxSuffixOf(previous);
  const id = randomUUID();
  return suffix ? `${id}_${suffix}` : id;
}

type LogRow = {
  endpoint: string;
  httpStatus: number;
  durationMs: number;
  request: unknown;
  response: unknown;
  error: string | null;
  partnerOrderId?: string | null;
};

async function writeLog(config: RatehawkConfig, row: LogRow) {
  const secrets = [config.apiKey, config.keyId].filter(Boolean);
  const payload = {
    environment: config.environment,
    endpoint: row.endpoint,
    http_status: row.httpStatus,
    duration_ms: row.durationMs,
    partner_order_id: row.partnerOrderId || null,
    error: row.error,
    request: clipJson(redact(row.request, secrets)),
    response: clipJson(redact(row.response, secrets)),
  };
  try {
    const { ratehawkDb } = await import("./store");
    const supabase = ratehawkDb();
    await supabase.from("crm_ratehawk_logs").insert(payload);
  } catch {
    // Le journal ne doit pas masquer la réponse métier. Rien de secret n’est écrit ici.
  }
}

export async function etgPost(
  path: string,
  body: unknown,
  timeoutMs: number,
  partnerOrderId?: string | null,
  config = requireConfig()
): Promise<EtgCall> {
  return etgRequest("POST", path, body, timeoutMs, partnerOrderId, config);
}

/** GET sans corps, pour les appels documentés en GET (filter_values, hotel/static). */
export async function etgGet(path: string, timeoutMs: number, config = requireConfig()): Promise<EtgCall> {
  return etgRequest("GET", path, null, timeoutMs, null, config);
}

async function etgRequest(
  method: "GET" | "POST",
  path: string,
  body: unknown,
  timeoutMs: number,
  partnerOrderId: string | null | undefined,
  config: RatehawkConfig
): Promise<EtgCall> {
  const endpoint = path.startsWith("/") ? path : `/${path}`;
  const url = `${config.baseUrl}${endpoint}`;
  const started = Date.now();
  const headers: Record<string, string> = {
    authorization: `Basic ${Buffer.from(`${config.keyId}:${config.apiKey}`).toString("base64")}`,
    accept: "application/json",
    "cache-control": "no-store",
  };
  if (method === "POST") headers["content-type"] = "application/json";
  let httpStatus = 0;
  let parsed: unknown = null;
  let error: string | null = null;
  try {
    const response = await undiciFetch(url, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      dispatcher: dispatcher(config.proxy),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    httpStatus = response.status;
    if (response.status >= 300 && response.status < 400) {
      error = "redirect_refused";
    } else {
      const text = await response.text();
      if (text) {
        try {
          // Région / geo : le corps complet (Paris) fait tomber l’instance. On allège à la lecture.
          const serp = endpoint.includes("/search/serp/");
          parsed = (serp ? JSON.parse(text, serpReviver) : JSON.parse(text)) as unknown;
        } catch {
          error = "decoding_json";
          parsed = { raw: text.slice(0, 500) };
        }
      }
    }
  } catch (caught) {
    error = caught instanceof Error && caught.name === "TimeoutError" ? "timeout" : "timeout";
    httpStatus = 0;
  }
  const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  const status = typeof record?.status === "string" ? record.status : null;
  const apiError = typeof record?.error === "string" ? record.error : error;
  const serp = endpoint.includes("/search/serp/");
  let serpTotal: number | undefined;
  if (serp && record && "data" in record) {
    const capped = capSerpHotels(record.data, serpHotelCap(endpoint));
    record.data = capped.data;
    serpTotal = capped.total;
  }
  const call: EtgCall = {
    httpStatus,
    status,
    error: apiError,
    detail: etgValidationDetail(parsed),
    data: record?.data ?? null,
    durationMs: Date.now() - started,
    serpTotal,
  };
  const logged = serp
    ? { serp: true, hotels: serpHotelCount(call.data), total: serpTotal ?? null, status }
    : (parsed ?? { error: apiError });
  await writeLog(config, {
    endpoint,
    httpStatus,
    durationMs: call.durationMs,
    request: method === "POST" ? body : { method },
    response: logged,
    error: apiError,
    partnerOrderId,
  });
  return call;
}

export async function etgDownload(url: string, config = requireConfig()) {
  const response = await undiciFetch(url, {
    method: "GET",
    dispatcher: dispatcher(config.proxy),
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`dump_http_${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function etgReady() {
  try {
    const config = loadRatehawkConfig();
    return Boolean(config.keyId && config.apiKey);
  } catch {
    return false;
  }
}

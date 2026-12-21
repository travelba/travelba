import { ProxyAgent, fetch as undiciFetch } from "undici";
import type { RatehawkConfig } from "./config";
import { cardItemId, isUuid, payotaLogRow, publicCardError, type PreparedCard } from "./three-ds";

export const PAYOTA_INIT_URL = "https://api.payota.net/api/public/v1/manage/init_partners";

const agents = new Map<string, ProxyAgent>();

function dispatcher(proxy: string | null | undefined) {
  if (!proxy) return undefined;
  let agent = agents.get(proxy);
  if (!agent) {
    agent = new ProxyAgent(proxy);
    agents.set(proxy, agent);
  }
  return agent;
}

export type PayotaFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    redirect: "manual";
    signal: AbortSignal;
    dispatcher?: ProxyAgent;
  }
) => Promise<{ status: number; text: () => Promise<string> }>;

export type PayotaInitInput = {
  config: Pick<RatehawkConfig, "keyId" | "apiKey" | "proxy">;
  objectId: string;
  initUuid: string;
  payUuid: string;
  card: PreparedCard;
  fetchImpl?: PayotaFetch;
  note?: (row: ReturnType<typeof payotaLogRow>) => void;
};

/** Jeton Payota. Le corps part une fois et n’est ni journalisé, ni renvoyé. */
export async function initPartnerCard(input: PayotaInitInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const objectId = cardItemId(input.objectId);
  if (!objectId || !isUuid(input.initUuid) || !isUuid(input.payUuid)) {
    return { ok: false, error: "La carte n’a pas été acceptée." };
  }
  const body = {
    object_id: objectId,
    pay_uuid: input.payUuid,
    init_uuid: input.initUuid,
    user_first_name: input.card.firstName,
    user_last_name: input.card.lastName,
    cvc: input.card.cvc,
    is_cvc_required: true,
    credit_card_data_core: {
      year: input.card.year,
      month: input.card.month,
      card_number: input.card.number,
      card_holder: input.card.holder,
    },
  };
  const headers = {
    authorization: `Basic ${Buffer.from(`${input.config.keyId}:${input.config.apiKey}`).toString("base64")}`,
    accept: "application/json",
    "content-type": "application/json",
    "cache-control": "no-store",
  };
  let httpStatus = 0;
  let error: string | null = "La carte n’a pas été acceptée.";
  let ok = false;
  try {
    const fetchImpl = input.fetchImpl ?? (undiciFetch as unknown as PayotaFetch);
    const response = await fetchImpl(PAYOTA_INIT_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      dispatcher: dispatcher(input.config.proxy),
    });
    httpStatus = response.status;
    if (response.status >= 300 && response.status < 400) {
      error = "La carte n’a pas été acceptée.";
    } else {
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
      const status = typeof record?.status === "string" ? record.status : null;
      const apiError = typeof record?.error === "string" ? record.error : "";
      if (response.status >= 200 && response.status < 300 && !apiError && status !== "error") {
        ok = true;
        error = null;
      } else {
        error = publicCardError();
      }
    }
  } catch {
    httpStatus = 0;
    error = "La carte n’a pas été acceptée.";
  }
  const row = payotaLogRow({ httpStatus, objectId, error });
  input.note?.(row);
  if (!input.note) await writePayotaLog(row);
  return ok ? { ok: true } : { ok: false, error: error || "La carte n’a pas été acceptée." };
}

async function writePayotaLog(row: ReturnType<typeof payotaLogRow>) {
  try {
    const { ratehawkDb } = await import("./store");
    await ratehawkDb()
      .from("crm_ratehawk_logs")
      .insert({
        environment: null,
        endpoint: row.endpoint,
        http_status: row.http_status,
        partner_order_id: null,
        error: row.error,
        request: row.request,
        response: row.response,
      });
  } catch {
    // Le journal ne bloque pas le paiement. Le corps de la carte n’y entre pas.
  }
}

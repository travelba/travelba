import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { isApnsDeviceToken } from "@/lib/crm/apns-token";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { cleanAppVersion } from "@/lib/crm/push-payload";
import { createServiceClient } from "@/lib/supabase/admin";
import { isNativeAppUserAgent } from "@/lib/crm/native-portal";

export const runtime = "nodejs";


const DIAG_STEPS = new Set([
  "start",
  "not-ios",
  "permission",
  "registered",
  "token-missing",
  "published",
  "publish-failed",
  "token-event",
  "registration-error",
  "error",
]);
const DIAG_PERMISSIONS = new Set(["granted", "denied", "prompt", "prompt-with-rationale", "not-ios", "error"]);

function diagPick(value: unknown, allowed: Set<string>) {
  return typeof value === "string" && allowed.has(value) ? value : undefined;
}

function diagFlag(value: unknown) {
  return typeof value === "boolean" ? value : undefined;
}

function diagNum(value: unknown, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : undefined;
}

/** Journal de diagnostic : uniquement des métadonnées non sensibles, jamais de jeton ni d’e-mail. */
async function logPushDiag(request: Request, body: Record<string, unknown> | null) {
  const auth = await requireCustomer();
  console.info(
    "[push-diag]",
    JSON.stringify({
      signedIn: !(auth instanceof NextResponse),
      nativeUa: isNativeAppUserAgent(request.headers.get("user-agent")),
      step: diagPick(body?.step, DIAG_STEPS) ?? "unknown",
      permission: diagPick(body?.permission, DIAG_PERMISSIONS),
      hasToken: diagFlag(body?.hasToken),
      status: diagNum(body?.status, 599),
      force: diagFlag(body?.force),
      waitedMs: diagNum(body?.waitedMs, 60000),
      registrationFailed: diagFlag(body?.registrationFailed),
    })
  );
  return NextResponse.json({ ok: true });
}

function schemaMissing(code: string | undefined) {
  return code === "42P01" || code === "PGRST205";
}

/** Enregistre le jeton APNs de l’appareil du titulaire connecté. */
export async function POST(request: Request) {
  const diagBody = (await request.clone().json().catch(() => null)) as Record<string, unknown> | null;
  if (diagBody?.diag === true) return logPushDiag(request, diagBody);
  const auth = await requireCustomer();
  const nativeUa = isNativeAppUserAgent(request.headers.get("user-agent"));
  if (auth instanceof NextResponse) {
    console.info("[devices]", JSON.stringify({ method: "POST", result: "unauthenticated", status: auth.status, nativeUa }));
    return auth;
  }
  const body = (await request.json().catch(() => null)) as { token?: unknown; platform?: unknown; appVersion?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token.replace(/\s+/g, "") : "";
  if (body?.platform !== "ios" || !isApnsDeviceToken(token)) {
    console.info("[devices]", JSON.stringify({ method: "POST", result: "invalid", platformIos: body?.platform === "ios", tokenShape: isApnsDeviceToken(token), nativeUa }));
    return jsonError("Jeton d’appareil invalide.");
  }
  const admin = createServiceClient();
  const row: Record<string, string> = {
    customer_id: auth.customer.id,
    auth_user_id: auth.user.id,
    platform: "ios",
    token,
    updated_at: new Date().toISOString(),
  };
  const appVersion = cleanAppVersion(body?.appVersion);
  let { error } = await admin
    .from("crm_espace_devices")
    .upsert(appVersion ? { ...row, app_version: appVersion } : row, { onConflict: "token" });
  if (error && appVersion && missingDbColumn(error, "app_version")) {
    ({ error } = await admin.from("crm_espace_devices").upsert(row, { onConflict: "token" }));
  }
  if (error) {
    if (schemaMissing(error.code)) return jsonError("Les notifications de l’application ne sont pas encore ouvertes.", 503);
    console.error("[devices]", error.code ?? "?");
    console.info("[devices]", JSON.stringify({ method: "POST", result: "db-error", code: error.code ?? "?", nativeUa }));
    return jsonError("L’appareil n’a pas pu être enregistré.");
  }
  console.info("[devices]", JSON.stringify({ method: "POST", result: "saved", appVersion: appVersion || null, nativeUa }));
  return NextResponse.json({ ok: true });
}

/** Retire cet appareil, ou tous les appareils du titulaire. */
export async function DELETE(request: Request) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as { token?: unknown; all?: unknown } | null;
  const admin = createServiceClient();
  if (body?.all === true) {
    const { error } = await admin.from("crm_espace_devices").delete().eq("customer_id", auth.customer.id);
    if (error && !schemaMissing(error.code)) {
      console.error("[devices]", error.code ?? "?");
      return jsonError("L’appareil n’a pas pu être retiré.");
    }
    return NextResponse.json({ ok: true });
  }
  const token = typeof body?.token === "string" ? body.token.replace(/\s+/g, "") : "";
  if (!isApnsDeviceToken(token)) return jsonError("Jeton d’appareil invalide.");
  const { error } = await admin
    .from("crm_espace_devices")
    .delete()
    .eq("customer_id", auth.customer.id)
    .eq("token", token);
  if (error && !schemaMissing(error.code)) {
    console.error("[devices]", error.code ?? "?");
    return jsonError("L’appareil n’a pas pu être retiré.");
  }
  return NextResponse.json({ ok: true });
}

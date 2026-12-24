import { isApnsDeviceToken } from "./apns-token";

export type PushPublishResult = { ok: boolean; status: number };

/** Étapes non sensibles envoyées au serveur pour comprendre un iPhone qui ne s’enregistre pas. */
export type PushDiagStep =
  | "start"
  | "not-ios"
  | "permission"
  | "registered"
  | "token-missing"
  | "published"
  | "publish-failed"
  | "token-event"
  | "registration-error"
  | "error";

export type PushDiag = {
  step: PushDiagStep;
  permission?: string;
  hasToken?: boolean;
  status?: number;
  force?: boolean;
  waitedMs?: number;
};

export type PushRegistrarDeps = {
  ensurePermissionAndRegister: () => Promise<string>;
  loadToken: () => Promise<string>;
  persistToken: (token: string) => Promise<void>;
  clearSessionToken: () => void;
  postDevice: (token: string) => Promise<PushPublishResult>;
  deleteDevice: (payload: { all: true } | { token: string }) => Promise<void>;
  enableDefaultPreferences: () => Promise<void>;
  onPublishFailed?: (status: number) => void;
  /** Attend le jeton que l’événement « registration » vient d’écrire. */
  waitForToken?: (timeoutMs: number) => Promise<string>;
  diagnose?: (diag: PushDiag) => void;
};

export const TOKEN_WAIT_MS = 4000;

/**
 * Coordonne l’enregistrement du jeton APNs côté client.
 * - Efface le marqueur de publication à la déconnexion pour garantir le réenvoi à la reconnexion.
 * - Ne verrouille jamais les essais suivants après un échec réseau ou un 401.
 * - Permet un réenregistrement forcé au retour au premier plan (appStateChange / visibilitychange).
 * - Après register(), attend le jeton si l’événement « registration » n’est pas encore arrivé
 *   (jeton absent du stockage après une déconnexion ou une nouvelle installation).
 */
export function createPushRegistrar(deps: PushRegistrarDeps) {
  let publishedToken: string | null = null;
  let inFlight: Promise<boolean> | null = null;

  const diag = (entry: PushDiag) => {
    try {
      deps.diagnose?.(entry);
    } catch {
      /* le diagnostic ne bloque jamais l’enregistrement */
    }
  };

  function clean(raw: string) {
    return (raw || "").replace(/\s+/g, "");
  }

  async function publish(raw: string, options?: { force?: boolean }): Promise<boolean> {
    const token = clean(raw);
    if (!isApnsDeviceToken(token)) return false;
    if (!options?.force && publishedToken === token) return true;
    let result: PushPublishResult;
    try {
      result = await deps.postDevice(token);
    } catch {
      result = { ok: false, status: 0 };
    }
    if (!result.ok) {
      publishedToken = null;
      deps.onPublishFailed?.(result.status);
      diag({ step: "publish-failed", status: result.status, hasToken: true });
      return false;
    }
    publishedToken = token;
    diag({ step: "published", status: result.status, hasToken: true });
    await deps.enableDefaultPreferences().catch(() => {});
    return true;
  }

  async function register(options?: { force?: boolean }): Promise<boolean> {
    const force = Boolean(options?.force);
    if (inFlight && !force) return inFlight;
    const run = (async () => {
      const perm = await deps.ensurePermissionAndRegister().catch(() => "error");
      diag({ step: "permission", permission: String(perm), force });
      if (perm !== "granted") return false;
      let token = clean(await deps.loadToken().catch(() => ""));
      if (!isApnsDeviceToken(token) && deps.waitForToken) {
        const started = Date.now();
        token = clean(await deps.waitForToken(TOKEN_WAIT_MS).catch(() => ""));
        diag({ step: "registered", hasToken: isApnsDeviceToken(token), waitedMs: Date.now() - started, force });
      }
      if (!isApnsDeviceToken(token)) {
        diag({ step: "token-missing", permission: String(perm), hasToken: false, force });
        return false;
      }
      return publish(token, { force });
    })();
    inFlight = run;
    try {
      return await run;
    } finally {
      if (inFlight === run) inFlight = null;
    }
  }

  async function onTokenReceived(raw: string): Promise<boolean> {
    const token = clean(raw);
    if (!isApnsDeviceToken(token)) return false;
    await deps.persistToken(token).catch(() => {});
    diag({ step: "token-event", hasToken: true });
    return publish(token, { force: true });
  }

  async function unregister(all = false): Promise<void> {
    publishedToken = null;
    const token = clean(await deps.loadToken().catch(() => ""));
    if (all || token) {
      await deps.deleteDevice(all ? { all: true } : { token }).catch(() => {});
    }
    deps.clearSessionToken();
  }

  function isPublished() {
    return publishedToken !== null;
  }

  return { publish, register, onTokenReceived, unregister, isPublished };
}

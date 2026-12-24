import { isApnsDeviceToken } from "./apns-token";

export type PushPublishResult = { ok: boolean; status: number };

export type PushRegistrarDeps = {
  ensurePermissionAndRegister: () => Promise<string>;
  loadToken: () => Promise<string>;
  persistToken: (token: string) => Promise<void>;
  clearSessionToken: () => void;
  postDevice: (token: string) => Promise<PushPublishResult>;
  deleteDevice: (payload: { all: true } | { token: string }) => Promise<void>;
  enableDefaultPreferences: () => Promise<void>;
  onPublishFailed?: (status: number) => void;
};

/**
 * Coordonne l’enregistrement du jeton APNs côté client.
 * - Efface le marqueur de publication à la déconnexion pour garantir le réenvoi à la reconnexion.
 * - Ne verrouille jamais les essais suivants après un échec réseau ou un 401.
 * - Permet un réenregistrement forcé au retour au premier plan (appStateChange / visibilitychange).
 */
export function createPushRegistrar(deps: PushRegistrarDeps) {
  let publishedToken: string | null = null;
  let inFlight: Promise<boolean> | null = null;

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
      return false;
    }
    publishedToken = token;
    await deps.enableDefaultPreferences().catch(() => {});
    return true;
  }

  async function register(options?: { force?: boolean }): Promise<boolean> {
    const force = Boolean(options?.force);
    if (inFlight && !force) return inFlight;
    const run = (async () => {
      const perm = await deps.ensurePermissionAndRegister().catch(() => "error");
      if (perm !== "granted") return false;
      const token = clean(await deps.loadToken().catch(() => ""));
      if (!token) return false;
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

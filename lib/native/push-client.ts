import { isApnsDeviceToken } from "@/lib/crm/apns-token";
import { pushDefaultsPatch, shouldRequestIosPush } from "@/lib/crm/push-permission";
import { pushActionTarget } from "@/lib/crm/push-actions";
import { createPushRegistrar, settleWithin } from "@/lib/crm/push-registration";
import { isIosNativeApp } from "@/lib/native/detect";
import type { PushDiag } from "@/lib/crm/push-registration";

const TOKEN_KEY = "tba.apns.token";
const DEFAULTS_KEY = "tba.push.defaults";

export function nativeDeviceToken() {
  return readWeb(TOKEN_KEY);
}

/** Au-delà, un appel au plugin Preferences est considéré comme bloqué : on garde le stockage web. */
export const NATIVE_STORAGE_TIMEOUT_MS = 700;
/** Version du binaire : facultative, ne doit jamais retarder l’envoi du jeton. */
const APP_VERSION_TIMEOUT_MS = 1500;

type PreferencesStore = {
  get: (options: { key: string }) => Promise<{ value: string | null }>;
  set: (options: { key: string; value: string }) => Promise<void>;
  remove: (options: { key: string }) => Promise<void>;
};

function readWeb(key: string) {
  try {
    const session = sessionStorage.getItem(key);
    if (session) return session;
  } catch {
    /* session privée */
  }
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeWeb(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* session privée */
  }
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* stockage indisponible */
  }
}

function rememberedToken() {
  return readWeb(TOKEN_KEY);
}

function rememberToken(token: string) {
  writeWeb(TOKEN_KEY, token);
}

async function preferences(): Promise<PreferencesStore> {
  const { Preferences } = await import("@capacitor/preferences");
  return Preferences;
}

/**
 * Appel Preferences borné dans le temps. Le chargement du module comme l’appel natif
 * peuvent ne jamais rendre la main : passé le délai, on rend `fallback`.
 */
function withPreferences<T>(run: (store: PreferencesStore) => Promise<T>, fallback: T): Promise<T> {
  const call = (async () => {
    const store = await preferences();
    return run(store);
  })();
  return settleWithin(call, NATIVE_STORAGE_TIMEOUT_MS, fallback);
}

async function persistToken(token: string) {
  rememberToken(token);
  if (token) await withPreferences((store) => store.set({ key: TOKEN_KEY, value: token }).catch(() => {}), undefined);
  else await withPreferences((store) => store.remove({ key: TOKEN_KEY }).catch(() => {}), undefined);
}

async function loadToken() {
  const current = rememberedToken();
  if (isApnsDeviceToken(current)) return current;
  const saved = await withPreferences<{ value: string | null }>(
    (store) => store.get({ key: TOKEN_KEY }).catch(() => ({ value: null })),
    { value: null }
  );
  const token = (saved.value || "").replace(/\s+/g, "");
  if (!isApnsDeviceToken(token)) return "";
  rememberToken(token);
  return token;
}

/** Une fois, après l’accord iOS et la connexion. Les choix suivants du profil restent. */
async function enableDefaultPreferences() {
  if (readWeb(DEFAULTS_KEY) === "1") return;
  const done = await withPreferences<{ value: string | null }>(
    (store) => store.get({ key: DEFAULTS_KEY }).catch(() => ({ value: null })),
    { value: null }
  );
  if (done.value === "1") {
    writeWeb(DEFAULTS_KEY, "1");
    return;
  }
  const response = await fetch("/api/client/notifications", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(pushDefaultsPatch()),
  }).catch(() => null);
  if (response?.ok) {
    writeWeb(DEFAULTS_KEY, "1");
    void withPreferences((store) => store.set({ key: DEFAULTS_KEY, value: "1" }).catch(() => {}), undefined);
  }
}

let listenersPromise: Promise<void> | null = null;
let lastEventToken = "";
let registrationFailed = false;
const tokenWaiters = new Set<(token: string) => void>();

function noteEventToken(token: string) {
  lastEventToken = token;
  for (const waiter of [...tokenWaiters]) waiter(token);
}

/** Jeton déjà reçu pendant cette page, sinon celui gardé sur l’appareil. */
async function currentToken() {
  if (isApnsDeviceToken(lastEventToken)) return lastEventToken;
  return loadToken();
}

/**
 * register() rend la main avant que iOS ne rende le jeton. Sans jeton gardé
 * (déconnexion, nouvelle installation), on attend l’événement « registration ».
 */
function waitForToken(timeoutMs: number) {
  return currentToken().then((known) => {
    if (isApnsDeviceToken(known) || registrationFailed) return known;
    return new Promise<string>((resolve) => {
      const done = (token: string) => {
        clearTimeout(timer);
        tokenWaiters.delete(done);
        resolve(token);
      };
      const timer = setTimeout(() => {
        tokenWaiters.delete(done);
        void currentToken().then(resolve);
      }, timeoutMs);
      tokenWaiters.add(done);
    });
  });
}

/** Diagnostic sans jeton, sans e-mail : seulement l’étape, la permission et le statut HTTP. */
function sendDiag(diag: PushDiag) {
  if (typeof window === "undefined") return;
  const body = JSON.stringify({
    diag: true,
    step: diag.step,
    permission: diag.permission,
    hasToken: diag.hasToken,
    status: diag.status,
    force: diag.force,
    waitedMs: diag.waitedMs,
    registrationFailed,
  });
  try {
    void fetch("/api/client/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* rien */
  }
}

function attachListeners() {
  if (listenersPromise) return listenersPromise;
  listenersPromise = (async () => {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    await PushNotifications.removeAllListeners();
    await PushNotifications.addListener("registration", (token) => {
      const value = token.value.replace(/\s+/g, "");
      if (!isApnsDeviceToken(value)) return;
      registrationFailed = false;
      noteEventToken(value);
      void import("@/lib/native/widgets").then((mod) => mod.flushLiveActivityTokens());
      void registrar.onTokenReceived(value);
    });
    await PushNotifications.addListener("registrationError", () => {
      registrationFailed = true;
      sendDiag({ step: "registration-error", hasToken: false });
    });
    await PushNotifications.addListener("pushNotificationReceived", () => {
      void import("@/lib/native/widgets").then((mod) => mod.refreshNativeWidgets({ force: true }));
    });
    await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const url = pushActionTarget(action.actionId, action.notification?.data);
      if (url) location.assign(url);
      void import("@/lib/native/widgets").then((mod) => mod.refreshNativeWidgets({ force: true }));
    });
  })().catch((error) => {
    listenersPromise = null;
    throw error;
  });
  return listenersPromise;
}

/**
 * Demande native iOS (alerte, son, badge), dès le premier écran.
 * iOS ne la montre qu’une fois. Le jeton est gardé sur l’appareil jusqu’à la connexion.
 */
export async function askIosNotificationPermission() {
  if (!isIosNativeApp()) return "not-ios" as const;
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await attachListeners();
  const current = await PushNotifications.checkPermissions();
  const perm = shouldRequestIosPush(current.receive) ? await PushNotifications.requestPermissions() : current;
  if (perm.receive !== "granted") return perm.receive;
  await PushNotifications.register();
  await PushNotifications.removeAllDeliveredNotifications().catch(() => {});
  return "granted" as const;
}

const registrar = createPushRegistrar({
  ensurePermissionAndRegister: askIosNotificationPermission,
  loadToken: currentToken,
  persistToken,
  waitForToken,
  diagnose: sendDiag,
  clearSessionToken: () => rememberToken(""),
  postDevice: async (token) => {
    const { nativeAppVersion } = await import("@/lib/native/portal");
    const appVersion = await settleWithin(
      nativeAppVersion().catch(() => ""),
      APP_VERSION_TIMEOUT_MS,
      ""
    );
    const response = await fetch("/api/client/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ token, platform: "ios", appVersion: appVersion || undefined }),
    }).catch(() => null);
    if (!response) return { ok: false, status: 0 };
    return { ok: response.ok, status: response.status };
  },
  deleteDevice: async (payload) => {
    await fetch("/api/client/devices", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    }).catch(() => {});
  },
  enableDefaultPreferences,
  onPublishFailed: (status) => {
    console.warn("[push] device registration failed", status || "network");
  },
});

/** Après la connexion ou au retour au premier plan : envoie le jeton et réessaie si un essai précédent a échoué. */
export async function registerNativePush(options?: { force?: boolean }) {
  if (!isIosNativeApp()) return false;
  return registrar.register(options);
}

export async function iosPushDenied() {
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const current = await PushNotifications.checkPermissions();
    return current.receive === "denied";
  } catch {
    return false;
  }
}

export async function openIosNotificationSettings() {
  const { registerPlugin } = await import("@capacitor/core");
  const Portal = registerPlugin<{ openSettings: () => Promise<{ ok?: boolean }> }>("Portal");
  await Portal.openSettings();
}

/** Retire cet appareil, ou tous les appareils si la déconnexion est globale. */
export async function unregisterNativePush(all = false) {
  await registrar.unregister(all);
}

import { isIosNativeApp } from "@/lib/native/detect";

export type HapticKind = "light" | "medium" | "selection" | "success" | "warning" | "error";

export type ScannedPage = { base64: string; mime: "image/jpeg" };

/** Méthodes ajoutées en 1.6. Un binaire plus ancien les refuse : chaque appel est protégé. */
type PortalNative = {
  haptic: (options: { kind: HapticKind }) => Promise<{ ok: boolean }>;
  setBadge: (options: { count: number }) => Promise<{ ok: boolean }>;
  scanDocument: () => Promise<{ pages?: ScannedPage[]; cancelled?: boolean; unavailable?: boolean }>;
  consumeLaunchPath: () => Promise<{ path?: string }>;
  capabilities: () => Promise<{ version?: string; features?: string[] }>;
};

let cached: Promise<PortalNative> | null = null;
let features: Promise<Set<string>> | null = null;
let version = "";

export function portalPlugin() {
  if (!cached) {
    cached = import("@capacitor/core").then(({ registerPlugin }) => registerPlugin<PortalNative>("Portal"));
  }
  return cached;
}

/** Fonctions natives présentes dans ce binaire (1.6 et plus). Vide sur le site ou un binaire plus ancien. */
export function nativeFeatures() {
  if (!features) {
    features = (async () => {
      if (!isIosNativeApp()) return new Set<string>();
      try {
        const plugin = await portalPlugin();
        const result = await plugin.capabilities();
        version = typeof result.version === "string" ? result.version : "";
        return new Set((result.features || []).filter((item) => typeof item === "string"));
      } catch {
        return new Set<string>();
      }
    })();
  }
  return features;
}

export async function hasNativeFeature(name: string) {
  return (await nativeFeatures()).has(name);
}

/** Version marketing du binaire (1.6 et plus), vide sinon. */
export async function nativeAppVersion() {
  await nativeFeatures();
  return version;
}

"use client";

import { useSyncExternalStore } from "react";
import { isIosNativeApp } from "@/lib/native/detect";

function subscribe() {
  return () => {};
}

/**
 * Vrai dans l’application iOS TBA, faux sur le site et pendant le rendu serveur.
 * Apple Pay et Apple Wallet restent sur le site (Safari) : la webview de
 * l’application ne les ouvre pas, et le binaire ne contient ni PassKit ni la
 * capacité Apple Pay.
 */
export function useIosNativeApp() {
  return useSyncExternalStore(subscribe, isIosNativeApp, () => false);
}

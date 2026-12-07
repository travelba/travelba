/**
 * Fichiers à ne pas embarquer dans la fonction Vercel `/api/mcp` (limite 250 Mo non compressés).
 * Le trace de Next suit les `process.cwd()` et ramasse des dossiers inutiles à l’exécution.
 * Garder `mobile/store-assets/icons/**` : lu par lib/crm/wallet-images.ts.
 */
export const MCP_TRACE_EXCLUDES: Record<string, string[]> = {
  "/api/mcp": [
    "./docs/**",
    "./mobile/ios/**",
    "./mobile/store-assets/screenshots/**",
    // Vercel tourne sous glibc : seule la variante -gnu de @napi-rs/canvas est chargée.
    "./node_modules/@napi-rs/canvas-linux-x64-musl/**",
  ],
};

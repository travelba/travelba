import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { CHROMIUM_TRACE_INCLUDES } from "./lib/crm/chromium-pack";
import { securityHeaders, staticCacheHeaders } from "./lib/crm/security-headers";

const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  // Le dev server n’accepte le websocket HMR que depuis localhost. 127.0.0.1 est l’origine du navigateur local.
  allowedDevOrigins: ["127.0.0.1"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "**.supabase.co",
        pathname: "/storage/v1/object/public/hotel-photos/**",
        search: "",
      },
    ],
  },
  serverExternalPackages: ["sharp", "unpdf", "@napi-rs/canvas", "puppeteer-core", "@sparticuz/chromium", "ogg-opus-decoder"],
  outputFileTracingIncludes: CHROMIUM_TRACE_INCLUDES,
  // En-têtes de sécurité (B-31) : lib/crm/security-headers.ts (SAMEORIGIN, les aperçus PDF sont des iframes same-origin).
  async headers() {
    return [...securityHeaders(), ...staticCacheHeaders()];
  },
  async redirects() {
    const legacy = [
      { source: "/admin/comptabilite", destination: "/admin/argent?onglet=a-pointer" },
      { source: "/admin/emails", destination: "/admin/boite?onglet=fournisseurs" },
      { source: "/admin/formalites", destination: "/admin/reservations?vue=formalites" },
      { source: "/admin/hotels-demandes", destination: "/admin/boite?onglet=hotels&vue=demandes" },
      { source: "/admin/outils", destination: "/admin/reglages" },
      { source: "/admin/outils/:path*", destination: "/admin/reglages/:path*" },
      { source: "/admin/pliant", destination: "/admin/argent?onglet=a-pointer&vue=pliant" },
      { source: "/admin/restaurants/aujourdhui", destination: "/admin/restaurants" },
      { source: "/admin/revolut", destination: "/admin/argent?onglet=a-encaisser" },
      { source: "/admin/services", destination: "/admin/reservations?vue=services" },
      { source: "/admin/stripe", destination: "/admin/argent?onglet=a-encaisser" },
      { source: "/admin/transactions", destination: "/admin/argent?onglet=grand-livre" },
      { source: "/admin/whatsapp", destination: "/admin/boite?onglet=whatsapp" },
      { source: "/admin/concierge/qualite", destination: "/admin/whatsapp/qualite" },
      { source: "/admin/concierge/simulation", destination: "/admin/whatsapp/qualite/simulation" },
      { source: "/admin/reglages/billeterie", destination: "/admin/reglages/billetterie" },
      { source: "/admin/hotels/rapprochements", destination: "/admin/reglages/liens-hotels?onglet=fiches" },
    ];
    return [
      {
        source: "/",
        has: [{ type: "host", value: "www.travelba.fr" }],
        destination: "https://travelba.fr/",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.travelba.fr" }],
        destination: "https://travelba.fr/:path*",
        permanent: true,
      },
      ...legacy.map((entry) => ({ ...entry, permanent: false })),
    ];
  },
};

export default withNextIntl(nextConfig);

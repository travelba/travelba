import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { CHROMIUM_TRACE_INCLUDES } from "./lib/crm/chromium-pack";
import { MCP_TRACE_EXCLUDES } from "./lib/crm/trace-excludes";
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
  // Next 16.5 grossit /api/mcp au-delà de 250 Mo : on retire ce que la fonction ne lit jamais.
  outputFileTracingExcludes: MCP_TRACE_EXCLUDES,
  // En-têtes de sécurité (B-31) : lib/crm/security-headers.ts (SAMEORIGIN, les aperçus PDF sont des iframes same-origin).
  async headers() {
    return [...securityHeaders(), ...staticCacheHeaders()];
  },
  async redirects() {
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
    ];
  },
};

export default withNextIntl(nextConfig);

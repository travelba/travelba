import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Space_Grotesk, Inter, Nunito_Sans, Plus_Jakarta_Sans } from "next/font/google";
import { NativeApp } from "@/components/native/NativeApp";
import { brandShareImages, siteConfig } from "@/lib/site";
import "./globals.css";

/** Dublin, à côté de Supabase en Irlande (eu-west-1). Sans ça, le segment vaut `auto` et suit l’appelant. */
export const preferredRegion = "dub1";

// Connexion et CRM peignent Plus Jakarta. Space Grotesk ne sert que la vitrine : pas de preload,
// sinon la carte de /connexion se décale quand la police utile arrive trop tard.
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
  adjustFontFallback: true,
  preload: false,
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  adjustFontFallback: true,
  preload: true,
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta",
  display: "swap",
  adjustFontFallback: true,
  preload: true,
});

const nunito = Nunito_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-nunito",
  display: "swap",
  preload: false,
});

/** Serif de l’invitation seulement. Pas de preload : le CRM reste en Plus Jakarta. */
const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-cormorant",
  display: "swap",
  adjustFontFallback: true,
  preload: false,
});

/* Barre système marine sur le chrome client, et les env(safe-area-inset-*) deviennent réels. */
export const viewport: Viewport = {
  themeColor: "#0B192C",
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: siteConfig.name,
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    siteName: siteConfig.name,
    images: brandShareImages(siteConfig.name),
  },
  twitter: {
    card: "summary_large_image",
    images: brandShareImages(siteConfig.name).map((image) => image.url),
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16.png", type: "image/png", sizes: "16x16" },
      { url: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { url: "/favicon-48.png", type: "image/png", sizes: "48x48" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon.png", type: "image/png", sizes: "512x512" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
      { url: "/favicon.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="fr"
      className={`${spaceGrotesk.variable} ${inter.variable} ${plusJakarta.variable} ${nunito.variable} ${cormorant.variable}`}
    >
      <body className="bg-background text-foreground antialiased">
        <NativeApp />
        {children}
      </body>
    </html>
  );
}

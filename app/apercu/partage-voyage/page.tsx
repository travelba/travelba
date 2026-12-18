import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "Menu du dossier",
  robots: { index: false, follow: false },
};

const item = "admin-tap block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-[var(--admin-navy)]";

/**
 * Le menu « … » du dossier, mêmes classes que BookingEditor.
 * Fermé en production par le proxy de /apercu. Sert à la capture.
 */
export default function PartageVoyageMenuPreview() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <div className="admin-af min-h-screen bg-[#faf9f6] text-[#0B192C]">
      <header className="border-b border-[#e8e4dc] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-bold">Marrakech</p>
            <p className="text-xs text-[#5c584f]">TB-EXEMPLE · Visible</p>
          </div>
          <div className="relative" data-dossier-menu>
            <button
              type="button"
              aria-expanded="true"
              aria-label="Autres actions du dossier"
              className="admin-tap inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-white text-sm font-bold text-[var(--admin-navy)]"
            >
              …
            </button>
            <div className="absolute right-0 z-30 mt-2">
              <div className="w-64 rounded-2xl border border-[var(--border)] bg-white p-1.5 shadow-lg">
                <button type="button" className={item}>
                  Cartes d’embarquement
                </button>
                <button type="button" className={item}>
                  Impersonner l’espace client (compte complet)
                </button>
                <button type="button" className={item}>
                  Lien interne équipe
                </button>
                <button type="button" className={item}>
                  Partager le carnet au client
                </button>
                <a className={item} href="#voyage">
                  Aperçu public du carnet
                </a>
                <button type="button" className={item}>
                  Couverture
                </button>
                <div className="mt-1 border-t border-[var(--border)] pt-1">
                  <button type="button" className={item}>
                    Cacher au client
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>
    </div>
  );
}

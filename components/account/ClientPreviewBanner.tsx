import Link from "next/link";

/** Bandeau d’aperçu. La session reste celle de l’agence. */
export function ClientPreviewBanner({ name, backHref }: { name: string; backHref: string }) {
  return (
    <div role="status" className="bg-[var(--admin-navy)] px-4 py-2.5 text-white">
      <div className="mx-auto flex max-w-[480px] flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Aperçu en tant que {name} — lecture seule</p>
        <Link
          href={backHref}
          className="inline-flex rounded-full bg-white px-3 py-1 text-xs font-semibold text-[var(--admin-navy)]"
        >
          Retour à la fiche
        </Link>
      </div>
    </div>
  );
}

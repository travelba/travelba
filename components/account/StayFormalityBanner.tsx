import type { FormalityBannerRow } from "@/lib/crm/formality-banner";

export function StayFormalityBanner({ rows }: { rows: FormalityBannerRow[] }) {
  if (!rows.length) return null;
  return (
    <section className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-3">
      <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">Formalités</p>
      <ul className="mt-2 space-y-1.5">
        {rows.map((row) => (
          <li key={row.travelerId} className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-[var(--admin-navy)]">
            <span>{row.name}</span>
            {row.href ? (
              <a href={row.href} className="text-xs font-semibold underline-offset-2 hover:underline">
                {row.label}
              </a>
            ) : (
              <span className="text-xs text-muted">{row.label}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

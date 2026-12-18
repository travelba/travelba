import { formatMoney } from "@/lib/crm/money";

const LINK =
  "admin-tap inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--admin-navy)]";

/** Bandeau de l’onglet Argent : chiffres, puis ancres des blocs. */
export function ArgentSynopsis({
  sale,
  cost,
  margin,
  currency,
  invoice,
  pliantCount,
}: {
  sale: number | null;
  cost: number | null;
  margin: number | null;
  currency: string;
  invoice: string | null;
  pliantCount: number;
}) {
  const money = (value: number | null) => (value == null ? "—" : formatMoney(value, currency));
  const marginTone = margin == null ? "text-[var(--admin-navy)]" : margin < 0 ? "text-[var(--admin-red)]" : "text-[var(--admin-navy)]";
  const figures = [
    ["Vente", money(sale)],
    ["Coûts", money(cost)],
    ["Marge", money(margin)],
    ["Facture MB3M", invoice || "Aucune"],
    ["Carte Pliant", pliantCount === 0 ? "Aucune" : pliantCount > 1 ? `${pliantCount} cartes` : "1 carte"],
  ] as const;
  const links = [
    ["#argent-qui-regle", "Qui règle"],
    ["#argent-depenses", "Dépenses"],
    ["#booking-remises", "Remise"],
    ["#argent-facture", "Facture MB3M"],
    ["#argent-compte", "Compte client"],
    ["#argent-pliant", "Carte Pliant"],
  ] as const;
  return (
    <section className="order-0 admin-af-card space-y-4 rounded-3xl p-5" aria-label="Synthèse argent">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {figures.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9e7e51]">{label}</p>
            <p className={`mt-1 break-words font-display text-lg font-bold ${label === "Marge" ? marginTone : "text-[var(--admin-navy)]"}`}>
              {value}
            </p>
          </div>
        ))}
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Aller à une section">
        {links.map(([href, label]) => (
          <a key={href} href={href} className={LINK}>
            {label}
          </a>
        ))}
      </nav>
    </section>
  );
}

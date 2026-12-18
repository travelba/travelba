"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { visibleReglagesSections, type ReglagesLink } from "@/lib/crm/admin-nav";
import type { Permission } from "@/lib/crm/agency-access";

export type ReglagesTab = { href: string; label: string; newTab?: boolean; exact?: boolean };

/** Onglets de Réglages, dans l’ordre des trois groupes. Facture et Dépenses types y sont. */
export function reglagesTabs(input: {
  admin: boolean;
  showExample: boolean;
  allows?: Partial<Record<Permission, boolean>> | null;
  unifiedHotelSearch?: boolean;
}): ReglagesTab[] {
  const links: ReglagesTab[] = [];
  if (input.admin) links.push({ href: "/admin/reglages", label: "Mise en service", exact: true });
  for (const section of visibleReglagesSections(input)) {
    for (const item of section.items) {
      if (!item.tab) continue;
      links.push({ href: item.href, label: item.label, exact: item.exact });
    }
  }
  if (input.showExample) links.push({ href: "/exemple", label: "Aperçu espace client", newTab: true });
  return links;
}

export function ReglagesTabs({
  admin = false,
  showExample = false,
  allows = null,
  unifiedHotelSearch = false,
}: {
  admin?: boolean;
  showExample?: boolean;
  allows?: Partial<Record<Permission, boolean>> | null;
  unifiedHotelSearch?: boolean;
}) {
  const pathname = usePathname();
  return (
    <nav className="mt-6 flex gap-6 overflow-x-auto border-b border-[var(--border)]" aria-label="Onglets Réglages">
      {reglagesTabs({ admin, showExample, allows, unifiedHotelSearch }).map((tab) => {
        const active = tabActive(tab, pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            target={tab.newTab ? "_blank" : undefined}
            rel={tab.newTab ? "noreferrer" : undefined}
            aria-current={active ? "page" : undefined}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 pb-2 text-sm transition ${
              active
                ? "border-[var(--admin-gold)] font-bold text-[var(--admin-navy)]"
                : "border-transparent font-medium text-muted hover:text-[var(--admin-navy)]"
            }`}
          >
            {tab.label}
            {tab.newTab ? " ↗" : ""}
          </Link>
        );
      })}
    </nav>
  );
}

function tabActive(tab: Pick<ReglagesLink, "href" | "exact"> & { newTab?: boolean }, pathname: string) {
  if (tab.newTab) return false;
  return tab.exact ? pathname === tab.href : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
}

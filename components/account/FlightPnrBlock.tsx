"use client";

import { CopyValue } from "@/components/crm/CopyValue";
import type { FlightPnrRow } from "@/lib/crm/flight-pnr";

/** PNR en tête de la carte vol. Le bouton ne déplie pas la carte. */
export function FlightPnrBlock({ rows }: { rows: FlightPnrRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="mb-2 space-y-1.5">
      {rows.map((row) => (
        <div key={`${row.code}-${row.label || ""}`} className="flex items-center justify-between gap-2">
          <p className="min-w-0 leading-tight">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">PNR</span>
            <span
              data-pnr={row.code}
              className="ml-2 text-[15px] font-bold text-[var(--admin-navy)]"
              style={{
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                letterSpacing: "0.18em",
              }}
            >
              {row.code}
            </span>
            {row.label ? <span className="mt-0.5 block truncate text-xs font-medium text-muted">{row.label}</span> : null}
          </p>
          <CopyValue value={row.code} holdCard compact ariaLabel={`Copier le PNR ${row.code}`} />
        </div>
      ))}
    </div>
  );
}

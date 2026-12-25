"use client";

import { Icon } from "@/components/crm/icons";
import { hotelQuoteSelectionLabel } from "@/lib/crm/hotel-providers/quote-formatter";

export function QuoteSelectionBar({
  count,
  copied,
  onCopy,
  onClear,
  onAdd,
}: {
  count: number;
  copied: boolean;
  onCopy: () => void;
  onClear: () => void;
  onAdd: () => void;
}) {
  if (count < 1) return null;
  return (
    <div
      data-hotel-quote-bar="1"
      className="fixed z-30 left-3 right-3 bottom-[calc(9.75rem+env(safe-area-inset-bottom))] lg:left-[calc(18rem+1.25rem)] lg:right-28 lg:bottom-6"
    >
      <div className="flex flex-col gap-2 rounded-2xl border border-[var(--admin-gold)]/50 bg-white p-3 shadow-lg sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-semibold text-[var(--admin-navy)]">{hotelQuoteSelectionLabel(count)}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--admin-navy)] px-3 text-xs font-semibold text-white"
            onClick={onCopy}
          >
            <Icon name="content_copy" className="h-4 w-4 text-[var(--admin-gold)]" strokeWidth={1.75} />
            {copied ? "Copié !" : "Copier pour devis / WhatsApp"}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
            onClick={onAdd}
          >
            Ajouter au dossier client
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold text-[var(--admin-navy)] underline underline-offset-2"
            onClick={onClear}
          >
            Vider la sélection
          </button>
        </div>
      </div>
    </div>
  );
}

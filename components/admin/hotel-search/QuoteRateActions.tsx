"use client";

export function QuoteRateActions({
  selected,
  disabled,
  onToggle,
  onAdd,
}: {
  selected: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onAdd: () => void;
}) {
  return (
    <div className="mt-2 flex w-full flex-col gap-2 sm:items-end">
      <label className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--admin-navy)]">
        <input type="checkbox" checked={selected} disabled={disabled && !selected} onChange={onToggle} />
        Sélectionner
      </label>
      <button
        type="button"
        className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)] md:w-auto"
        onClick={onAdd}
      >
        Ajouter au dossier client
      </button>
    </div>
  );
}

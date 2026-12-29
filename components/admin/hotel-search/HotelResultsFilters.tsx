"use client";

import { useState } from "react";
import { Field, fieldControlClass } from "@/components/crm/fields";
import {
  DEFAULT_DESK_FILTERS,
  deskAdvancedFilterCount,
  deskFilterCountLabel,
  deskFiltersAreDefault,
  deskProviderFilterOptions,
  type DeskFilters,
  type DeskProviderFilter,
  type DeskSort,
  type DeskStarFilter,
} from "@/lib/crm/hotel-providers/desk-filters";

function chipClass(active: boolean) {
  return `inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold ${
    active ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"
  }`;
}

export function HotelResultsFilters({
  filters,
  shown,
  total,
  expediaEnabled = false,
  onChange,
}: {
  filters: DeskFilters;
  shown: number;
  total: number;
  expediaEnabled?: boolean;
  onChange: (next: DeskFilters) => void;
}) {
  const providerOptions = deskProviderFilterOptions(expediaEnabled);
  const providerValue =
    filters.provider === "expedia" && !expediaEnabled ? "all" : filters.provider;
  const advancedCount = deskAdvancedFilterCount(filters);
  const [advancedOpen, setAdvancedOpen] = useState(advancedCount > 0);

  function patch(partial: Partial<DeskFilters>) {
    onChange({ ...filters, ...partial });
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-white p-3 sm:p-4" data-hotel-results-filters="1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm font-semibold text-[var(--admin-navy)]">{deskFilterCountLabel(shown, total)}</p>
        {deskFiltersAreDefault(filters) ? null : (
          <button
            type="button"
            className="rounded-full border border-[var(--admin-navy)] bg-white px-3 py-1.5 text-sm font-semibold text-[var(--admin-navy)]"
            onClick={() => onChange({ ...DEFAULT_DESK_FILTERS })}
          >
            Réinitialiser les filtres
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtres rapides">
        <button
          type="button"
          aria-pressed={filters.provider === "compared"}
          className={chipClass(filters.provider === "compared")}
          onClick={() => patch({ provider: filters.provider === "compared" ? "all" : "compared" })}
        >
          Multi-fournisseurs uniquement
        </button>
        <button
          type="button"
          aria-pressed={filters.stars === "5"}
          className={chipClass(filters.stars === "5")}
          onClick={() => patch({ stars: filters.stars === "5" ? "all" : "5" })}
        >
          5★ uniquement
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(10rem,0.8fr)]">
        <Field label="Nom de l’hôtel">
          <input
            className={fieldControlClass}
            value={filters.name}
            onChange={(event) => patch({ name: event.target.value })}
            autoComplete="off"
            placeholder="Filtrer les résultats"
          />
        </Field>
        <Field label="Tri">
          <select
            className={fieldControlClass}
            value={filters.sort}
            onChange={(event) => patch({ sort: event.target.value as DeskSort })}
          >
            <option value="price_asc">Prix croissant</option>
            <option value="commission_desc">Commission décroissante</option>
            <option value="price_desc">Prix décroissant</option>
            <option value="stars_desc">Étoiles décroissantes</option>
            <option value="rates_desc">Nombre de tarifs / fournisseurs</option>
          </select>
        </Field>
      </div>
      <details
        className="rounded-xl border border-[var(--border)] px-3 py-2"
        open={advancedOpen}
        onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
      >
        <summary className="cursor-pointer text-sm font-semibold text-[var(--admin-navy)]">
          Filtres avancés
          {advancedCount ? ` · ${advancedCount}` : ""}
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Étoiles">
            <select
              className={fieldControlClass}
              value={filters.stars}
              onChange={(event) => patch({ stars: event.target.value as DeskStarFilter })}
            >
              <option value="all">4★ & 5★</option>
              <option value="5">5★</option>
              <option value="4">4★</option>
            </select>
          </Field>
          <Field label="Fournisseur">
            <select
              className={fieldControlClass}
              value={providerValue}
              onChange={(event) => patch({ provider: event.target.value as DeskProviderFilter })}
            >
              {providerOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Prix min. (€)">
            <input
              className={fieldControlClass}
              inputMode="decimal"
              value={filters.priceMin}
              onChange={(event) => patch({ priceMin: event.target.value })}
              placeholder="0"
            />
          </Field>
          <Field label="Prix max. (€)">
            <input
              className={fieldControlClass}
              inputMode="decimal"
              value={filters.priceMax}
              onChange={(event) => patch({ priceMax: event.target.value })}
              placeholder="Sans plafond"
            />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-sm text-[var(--admin-navy)]">
          <label className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--admin-navy)] px-3">
            <input
              type="checkbox"
              checked={filters.refundableOnly}
              onChange={(event) => patch({ refundableOnly: event.target.checked })}
            />
            Annulation gratuite uniquement
          </label>
          <label className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--admin-navy)] px-3">
            <input
              type="checkbox"
              checked={filters.breakfastOnly}
              onChange={(event) => patch({ breakfastOnly: event.target.checked })}
            />
            Petit-déjeuner inclus
          </label>
        </div>
      </details>
    </div>
  );
}

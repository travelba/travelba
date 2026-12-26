"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/crm/icons";
import {
  detectDeskQuery,
  suggestionQueryValue,
  type DeskQueryIntent,
  type DeskSuggestion,
} from "@/lib/crm/hotel-providers/desk-suggest";

const KIND_LABEL: Record<DeskSuggestion["kind"], string> = {
  hotel: "Hôtel",
  city: "Ville",
  country: "Pays",
};

const KIND_ICON: Record<DeskSuggestion["kind"], string> = {
  hotel: "hotel",
  city: "pin",
  country: "public",
};

export function UnifiedHotelOmnibox({
  value,
  intent,
  onChange,
  onIntent,
  onPicked,
  compact = false,
}: {
  value: string;
  intent: DeskQueryIntent | null;
  onChange: (value: string) => void;
  onIntent: (intent: DeskQueryIntent | null) => void;
  onPicked?: () => void;
  compact?: boolean;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [hits, setHits] = useState<DeskSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const cache = useRef(new Map<string, DeskSuggestion[]>());

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
      abort.current?.abort();
    };
  }, []);

  function schedule(query: string) {
    if (timer.current) window.clearTimeout(timer.current);
    abort.current?.abort();
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      setLoading(false);
      setOpen(false);
      return;
    }
    const cached = cache.current.get(q.toLowerCase());
    if (cached) {
      setHits(cached);
      setEmpty(!cached.length);
      setActive(0);
      setOpen(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = window.setTimeout(() => {
      const controller = new AbortController();
      abort.current = controller;
      void fetch(`/api/admin/hotels/recherche/suggest?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { suggestions: [] }))
        .then((json: { suggestions?: DeskSuggestion[] }) => {
          if (controller.signal.aborted) return;
          const next = Array.isArray(json.suggestions) ? json.suggestions : [];
          cache.current.set(q.toLowerCase(), next);
          setHits(next);
          setEmpty(!next.length);
          setActive(0);
          setOpen(true);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setHits([]);
          setEmpty(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 150);
  }

  function pick(row: DeskSuggestion) {
    const next = suggestionQueryValue(row);
    onChange(next);
    onIntent(detectDeskQuery(next, row, hits));
    setHits([]);
    setOpen(false);
    onPicked?.();
  }

  return (
    <div ref={root} className="relative min-w-0 flex-1">
      <label className="sr-only" htmlFor={`${listId}-input`}>
        Ville, nom d’hôtel ou pays
      </label>
      <div
        className={
          compact
            ? "flex min-h-14 items-center gap-3 rounded-xl bg-white px-4 shadow-[0_1px_2px_rgba(26,26,26,0.04)] focus-within:shadow-[inset_0_0_0_1px_var(--admin-navy)]"
            : "flex min-h-12 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-3 focus-within:border-[var(--admin-navy)]"
        }
      >
        <Icon name="search" className={`shrink-0 text-[var(--admin-gold-dark)] ${compact ? "h-4 w-4" : "h-5 w-5"}`} />
        <input
          id={`${listId}-input`}
          className={`w-full bg-transparent text-base text-[var(--admin-navy)] outline-none placeholder:text-muted ${compact ? "min-h-14 font-semibold" : "min-h-12"}`}
          value={value}
          placeholder="Ville, nom d’hôtel ou pays…"
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          onChange={(event) => {
            const next = event.target.value;
            onChange(next);
            onIntent(null);
            schedule(next);
          }}
          onFocus={() => {
            if (hits.length) setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setActive((current) => (hits.length ? (current + 1) % hits.length : 0));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current) => (hits.length ? (current - 1 + hits.length) % hits.length : 0));
            } else if (event.key === "Enter" && open && hits[active]) {
              event.preventDefault();
              pick(hits[active]);
            } else if (event.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {loading ? <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--admin-gold)]" aria-hidden /> : null}
        {value ? (
          <button
            type="button"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--admin-navy)]"
            aria-label="Effacer la recherche"
            onClick={() => {
              onChange("");
              onIntent(null);
              setHits([]);
              setOpen(false);
            }}
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {intent ? (
        <p className="mt-1 text-xs text-muted">
          {intent.kind === "hotel" ? "Hôtel" : intent.kind === "country" ? "Pays" : "Ville"}
          {intent.kind === "hotel" && intent.city ? ` · ${intent.city}` : ""}
        </p>
      ) : null}
      {open && (hits.length || empty) ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-2 max-h-80 w-full overflow-auto rounded-2xl border border-[var(--border)] bg-white py-1 shadow-lg"
        >
          {!hits.length ? (
            <li className="px-3 py-3 text-sm text-muted">Aucune destination trouvée.</li>
          ) : (
            (["city", "country", "hotel"] as const).map((kind) => {
              const rows = hits.filter((hit) => hit.kind === kind);
              if (!rows.length) return null;
              return (
                <li key={kind}>
                  <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {kind === "city" ? "Villes" : kind === "country" ? "Pays" : "Hôtels"}
                  </p>
                  <ul>
                    {rows.map((hit) => {
                      const index = hits.indexOf(hit);
                      return (
                        <li key={`${hit.kind}-${hit.label}-${hit.city || hit.countryCode || index}`} role="option" aria-selected={index === active}>
                          <button
                            type="button"
                            className={`flex min-h-[44px] w-full items-center gap-3 px-3 py-2 text-left ${
                              index === active ? "bg-[var(--admin-peach)]" : "bg-white"
                            }`}
                            onMouseEnter={() => setActive(index)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => pick(hit)}
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--admin-navy)] text-[var(--admin-gold)]">
                              <Icon name={KIND_ICON[hit.kind]} className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-[var(--admin-navy)]">{hit.label}</span>
                              <span className="block truncate text-xs text-muted">
                                {hit.kind === "hotel"
                                  ? hit.subtitle || [hit.city, hit.countryCode].filter(Boolean).join(", ")
                                  : hit.kind === "city"
                                    ? hit.subtitle
                                    : hit.subtitle || KIND_LABEL.country}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}

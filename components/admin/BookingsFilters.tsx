"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BOOKING_SORTS,
  bookingSortParam,
  CARNET_VISIBILITY_FILTERS,
  CARNET_VISIBILITY_LABELS,
  DEFAULT_BOOKING_SORT,
  LIST_SEARCH_DEBOUNCE_MS,
  listHref,
  TRIP_STATUS_FILTERS,
  TRIP_STATUS_LABELS,
  type BookingSort,
  type CarnetVisibilityFilter,
  type TripStatusFilter,
} from "@/lib/crm/admin-list";
import { smartSearchMatch } from "@/lib/crm/smart-search";

const DEFAULT_CHARGE_OPTIONS = [
  { value: "", label: "En charge : Tous" },
  { value: "moi", label: "En charge : Moi" },
  { value: "personne", label: "En charge : Personne" },
];

const APPLY_MS = LIST_SEARCH_DEBOUNCE_MS;

/** La saisie filtre tout de suite, puis l’URL aligne la liste serveur. */
export function BookingsFilters({
  q,
  etat,
  visibilite = null,
  tri,
  vue = null,
  qui = null,
  chargeOptions = DEFAULT_CHARGE_OPTIONS,
  revision,
}: {
  q: string;
  /** Statut du voyage. Les anciens `preparation` / `montre` arrivent déjà traduits en visibilité. */
  etat: TripStatusFilter | null;
  visibilite?: CarnetVisibilityFilter | null;
  tri: BookingSort;
  /** Garde la liste quand l’agence l’a ouverte elle-même. */
  vue?: "liste" | null;
  /** `moi`, `personne`, ou l’identifiant du collègue en charge. */
  qui?: string | null;
  /** Options du sélecteur En charge, y compris Tous / Moi / Personne. */
  chargeOptions?: { value: string; label: string }[];
  /** Change quand la liste serveur est remplacée, pour réappliquer le filtre local. */
  revision: string;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [value, setValue] = useState(q);
  const [state, setState] = useState(etat || "");
  const [visibility, setVisibility] = useState(visibilite || "");
  const [sort, setSort] = useState<BookingSort>(tri);
  const [who, setWho] = useState(qui || "");
  const filtersKey = `${etat || ""}|${visibilite || ""}|${tri}|${qui || ""}`;
  const [seenFilters, setSeenFilters] = useState(filtersKey);
  if (filtersKey !== seenFilters) {
    setSeenFilters(filtersKey);
    setState(etat || "");
    setVisibility(visibilite || "");
    setSort(tri);
    setWho(qui || "");
  }
  const filtering = Boolean(q || etat || visibilite || tri !== DEFAULT_BOOKING_SORT || qui);
  const listed = chargeOptions.length ? chargeOptions : DEFAULT_CHARGE_OPTIONS;
  const options =
    qui && !listed.some((option) => option.value === qui)
      ? [...listed, { value: qui, label: "En charge : collègue" }]
      : listed;

  useEffect(() => {
    const list = document.getElementById("dossiers-liste");
    if (!list) return;
    const items = [...list.querySelectorAll<HTMLElement>("[data-search]")];
    const empty = list.querySelector<HTMLElement>("[data-search-empty]");
    void revision;
    if (!items.length) {
      if (empty) empty.hidden = true;
      return;
    }
    let visible = 0;
    for (const item of items) {
      const match = smartSearchMatch(value, item.dataset.search || "");
      item.hidden = !match;
      if (match) visible += 1;
    }
    if (empty) empty.hidden = !value.trim() || visible > 0;
  }, [value, q, revision]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  function apply(
    form: HTMLFormElement,
    patch: { q?: string; etat?: string; visibilite?: string; tri?: string; qui?: string } = {}
  ) {
    const data = new FormData(form);
    const query = (patch.q ?? String(data.get("q") || "")).trim();
    const stateValue = patch.etat ?? String(data.get("etat") || "");
    const visibilityValue = patch.visibilite ?? String(data.get("visibilite") || "");
    const sortValue = patch.tri ?? String(data.get("tri") || "");
    const whoValue = patch.qui ?? String(data.get("qui") || "");
    const href = listHref("/admin/reservations", {
      q: query || null,
      etat: stateValue || null,
      visibilite: visibilityValue || null,
      tri: bookingSortParam((sortValue || DEFAULT_BOOKING_SORT) as BookingSort),
      vue: vue === "liste" ? "liste" : null,
      qui: whoValue || null,
    });
    router.replace(href, { scroll: false });
  }

  function applyNow(
    form: HTMLFormElement,
    patch: { q?: string; etat?: string; visibilite?: string; tri?: string; qui?: string } = {}
  ) {
    if (timer.current) clearTimeout(timer.current);
    apply(form, patch);
  }

  return (
    <form
      ref={formRef}
      method="get"
      action="/admin/reservations"
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap"
      role="search"
      onSubmit={() => {
        if (timer.current) clearTimeout(timer.current);
      }}
    >
      <input
        ref={inputRef}
        type="search"
        name="q"
        value={value}
        placeholder="Référence, prénom, voyageur, destination…"
        aria-label="Rechercher un dossier"
        autoComplete="off"
        className="admin-af-input w-full text-sm sm:flex-1"
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          const form = event.currentTarget.form;
          if (!form) return;
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => apply(form, { q: next }), APPLY_MS);
        }}
      />
      <select
        name="etat"
        value={state}
        aria-label="Statut du voyage"
        className="admin-af-input text-sm sm:w-40"
        onChange={(event) => {
          const next = event.target.value;
          setState(next);
          const form = event.currentTarget.form;
          if (form) applyNow(form, { etat: next });
        }}
      >
        <option value="">Tous</option>
        {TRIP_STATUS_FILTERS.map((stateId) => (
          <option key={stateId} value={stateId}>
            {TRIP_STATUS_LABELS[stateId]}
          </option>
        ))}
      </select>
      <select
        name="visibilite"
        value={visibility}
        aria-label="Visibilité du carnet"
        className="admin-af-input text-sm sm:w-44"
        onChange={(event) => {
          const next = event.target.value;
          setVisibility(next);
          const form = event.currentTarget.form;
          if (form) applyNow(form, { visibilite: next });
        }}
      >
        <option value="">Tous</option>
        {CARNET_VISIBILITY_FILTERS.map((id) => (
          <option key={id} value={id}>
            {CARNET_VISIBILITY_LABELS[id]}
          </option>
        ))}
      </select>
      <select
        name="tri"
        value={sort}
        aria-label="Tri"
        className="admin-af-input text-sm sm:w-72"
        onChange={(event) => {
          const next = event.target.value as BookingSort;
          setSort(next);
          const form = event.currentTarget.form;
          if (form) applyNow(form, { tri: next });
        }}
      >
        {(Object.keys(BOOKING_SORTS) as BookingSort[]).map((sortId) => (
          <option key={sortId} value={sortId}>
            {BOOKING_SORTS[sortId].label}
          </option>
        ))}
      </select>
      <select
        name="qui"
        value={who}
        aria-label="En charge"
        className="admin-af-input text-sm sm:w-56"
        onChange={(event) => {
          const next = event.target.value;
          setWho(next);
          const form = event.currentTarget.form;
          if (form) applyNow(form, { qui: next });
        }}
      >
        {options.map((option) => (
          <option key={option.value || "tous"} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {vue === "liste" ? (
        <a
          href={listHref("/api/admin/reservations/export", {
            q: value.trim() || null,
            etat: state || null,
            visibilite: visibility || null,
            tri: bookingSortParam(sort),
            qui: who || null,
          })}
          className="admin-tap inline-flex items-center rounded-lg border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
        >
          Exporter CSV
        </a>
      ) : null}
      {filtering ? (
        <Link
          href={listHref("/admin/reservations", { vue: vue === "liste" ? "liste" : null })}
          onClick={() => setValue("")}
          className="admin-tap inline-flex items-center rounded-lg border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
        >
          Effacer
        </Link>
      ) : null}
    </form>
  );
}

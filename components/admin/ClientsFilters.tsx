"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CLIENT_SORTS,
  clientSortParam,
  DEFAULT_CLIENT_SORT,
  LIST_SEARCH_DEBOUNCE_MS,
  listHref,
  parseClientSort,
  type ClientFilter,
  type ClientSort,
} from "@/lib/crm/admin-list";
import { smartSearchMatch } from "@/lib/crm/smart-search";

const APPLY_MS = LIST_SEARCH_DEBOUNCE_MS;

/** La saisie filtre tout de suite, puis l’URL aligne la liste serveur. */
export function ClientsFilters({
  q,
  filtre,
  tri = DEFAULT_CLIENT_SORT,
  revision,
}: {
  q: string;
  filtre: ClientFilter | null;
  tri?: ClientSort;
  /** Change quand la liste serveur est remplacée, pour réappliquer le filtre local. */
  revision: string;
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [value, setValue] = useState(q);
  const [filter, setFilter] = useState(filtre || "");
  const [sort, setSort] = useState<ClientSort>(tri);
  const filtersKey = `${filtre || ""}|${tri}`;
  const [seenFilters, setSeenFilters] = useState(filtersKey);
  if (filtersKey !== seenFilters) {
    setSeenFilters(filtersKey);
    setFilter(filtre || "");
    setSort(tri);
  }
  const filtering = Boolean(q || filtre || tri !== DEFAULT_CLIENT_SORT);

  useEffect(() => {
    const list = document.getElementById("clients-liste");
    if (!list) return;
    const items = [...list.querySelectorAll<HTMLElement>("[data-search]")];
    const empties = [...list.querySelectorAll<HTMLElement>("[data-search-empty]")];
    void revision;
    // La liste serveur (téléphone, e-mail) prime dès que l’URL a rattrapé la saisie.
    const ahead = value.trim() !== q.trim();
    if (!items.length || !ahead) {
      for (const item of items) item.hidden = false;
      for (const empty of empties) empty.hidden = true;
      return;
    }
    let visible = 0;
    for (const item of items) {
      const match = smartSearchMatch(value, item.dataset.search || "");
      item.hidden = !match;
      if (match) visible += 1;
    }
    const showEmpty = Boolean(value.trim()) && visible === 0;
    for (const empty of empties) empty.hidden = !showEmpty;
  }, [value, q, revision]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  function apply(form: HTMLFormElement, patch: { q?: string; filtre?: string; tri?: string } = {}) {
    const data = new FormData(form);
    const query = (patch.q ?? String(data.get("q") || "")).trim();
    const filterValue = patch.filtre ?? String(data.get("filtre") || "");
    const sortValue = parseClientSort(patch.tri ?? String(data.get("tri") || ""));
    const href = listHref("/admin/clients", {
      q: query || null,
      filtre: filterValue || null,
      tri: clientSortParam(sortValue),
    });
    router.replace(href, { scroll: false });
  }

  function applyNow(form: HTMLFormElement, patch: { q?: string; filtre?: string; tri?: string } = {}) {
    if (timer.current) clearTimeout(timer.current);
    apply(form, patch);
  }

  return (
    <form
      method="get"
      action="/admin/clients"
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap"
      role="search"
      onSubmit={() => {
        if (timer.current) clearTimeout(timer.current);
      }}
    >
      <input
        type="search"
        name="q"
        value={value}
        placeholder="Prénom, nom, société, e-mail, téléphone…"
        aria-label="Rechercher un client"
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
        name="filtre"
        value={filter}
        aria-label="Filtrer les clients"
        className="admin-af-input text-sm sm:w-48"
        onChange={(event) => {
          const next = event.target.value;
          setFilter(next);
          const form = event.currentTarget.form;
          if (form) applyNow(form, { filtre: next });
        }}
      >
        <option value="">Tous</option>
        <option value="veille">En veille</option>
        <option value="echeance">Pièces à échéance</option>
        <option value="debiteur">Solde débiteur</option>
        <option value="whatsapp">WhatsApp actif</option>
        <option value="sans_dossier">Sans dossier</option>
      </select>
      {filter === "echeance" ? <input type="hidden" name="tri" value={sort} /> : (
      <select
        name="tri"
        value={sort}
        aria-label="Trier les clients"
        className="admin-af-input text-sm sm:w-56"
        onChange={(event) => {
          const next = event.target.value;
          setSort(parseClientSort(next));
          const form = event.currentTarget.form;
          if (form) applyNow(form, { tri: next });
        }}
      >
        {(Object.keys(CLIENT_SORTS) as ClientSort[]).map((id) => (
          <option key={id} value={id}>
            {CLIENT_SORTS[id]}
          </option>
        ))}
      </select>
      )}
      <a
        href={listHref("/api/admin/clients/export", {
          q: value.trim() || null,
          filtre: filter || null,
          tri: clientSortParam(sort),
        })}
        className="admin-tap inline-flex items-center rounded-lg border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
      >
        Exporter CSV
      </a>
      {filtering ? (
        <Link
          href="/admin/clients"
          onClick={() => {
            if (timer.current) clearTimeout(timer.current);
            setValue("");
          }}
          className="admin-tap inline-flex items-center rounded-lg border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
        >
          Effacer
        </Link>
      ) : null}
    </form>
  );
}

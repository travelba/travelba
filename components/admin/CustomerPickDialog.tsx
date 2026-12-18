"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/crm/icons";
import { useIsClient } from "@/lib/crm/use-is-client";
import {
  customerPickDetail,
  customerPickLabel,
  filterCustomersForPick,
  type PickableCustomer,
} from "@/lib/crm/customer-search";
import { companyMatchesQuery, type CreditCompanyOption } from "@/lib/crm/shared-company-credit";

export function CustomerPickDialog({
  open,
  customers,
  suggestedIds = [],
  selectedId = "",
  title = "Choisir un client",
  onSelect,
  onCreate,
  createLabel = "Nouveau client",
  companies = [],
  suggestedCompanyIds = [],
  pendingCompany = null,
  onSelectCompany,
  onClose,
  onQueryChange,
  loading = false,
}: {
  open: boolean;
  customers: PickableCustomer[];
  suggestedIds?: string[];
  selectedId?: string;
  title?: string;
  onSelect: (customer: PickableCustomer) => void;
  companies?: CreditCompanyOption[];
  suggestedCompanyIds?: string[];
  pendingCompany?: { legalName: string; detail: string } | null;
  onSelectCompany?: (company: CreditCompanyOption) => void;
  /** Fiche sans invitation. Reçoit le texte déjà saisi. */
  onCreate?: (query: string) => void;
  createLabel?: string;
  onClose: () => void;
  /** Recherche côté serveur. Absent : le filtre reste sur la liste déjà chargée. */
  onQueryChange?: (query: string) => void;
  /** Vrai pendant le premier chargement : on n’affiche pas « aucun client ». */
  loading?: boolean;
}) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const [query, setQuery] = useState("");
  const mounted = useIsClient();
  // Chaque ouverture repart d’une recherche vide (au rendu, pas dans un effet).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery("");
  }

  useEffect(() => {
    if (!open || !onQueryChange) return;
    const handle = window.setTimeout(() => onQueryChange(query), query.trim() ? 250 : 0);
    return () => window.clearTimeout(handle);
  }, [open, query, onQueryChange]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const { suggested, rest } = useMemo(
    () => filterCustomersForPick(customers, query, suggestedIds),
    [customers, query, suggestedIds]
  );
  const companyHits = useMemo(
    () => companies.filter((company) => companyMatchesQuery(company.search, query)),
    [companies, query]
  );
  const suggestedCompanies = suggestedCompanyIds.flatMap((id) => {
    const hit = companyHits.find((company) => company.id === id);
    return hit ? [hit] : [];
  });
  const otherCompanies = companyHits.filter((company) => !suggestedCompanies.some((item) => item.id === company.id));
  const firstCompany = suggestedCompanies[0] || otherCompanies[0] || null;
  const first = firstCompany || suggested[0] || rest[0] || null;

  if (!open || !mounted) return null;

  function pick(customer: PickableCustomer) {
    onSelect(customer);
    onCloseRef.current();
  }

  function pickCompany(company: CreditCompanyOption) {
    onSelectCompany?.(company);
    onCloseRef.current();
  }

  return createPortal(
    <div
      className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#e8e4dc] bg-white text-[#1a1c1a] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#e8e4dc] bg-[#faf9f6] px-5 py-4">
          <div>
            <p id={titleId} className="font-display text-lg font-bold text-[#0b192c]">
              {title}
            </p>
            <p className="mt-0.5 text-sm text-[#44474c]">
              Tapez un nom, une société, un e-mail ou un téléphone.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="admin-tap inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#0b192c] hover:bg-[#f3f1ea]"
            aria-label="Fermer"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <div className="border-b border-[#e8e4dc] bg-white px-5 py-4">
          <label className="sr-only" htmlFor={`${titleId}-q`}>
            Rechercher un client
          </label>
          <div className="relative">
            <Icon
              name="search"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#44474c]"
            />
            <input
              id={`${titleId}-q`}
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !first) return;
                event.preventDefault();
                if ("legalName" in first) pickCompany(first);
                else pick(first);
              }}
              placeholder="Rechercher un client…"
              className="admin-af-input w-full text-sm text-[#0b192c] placeholder:text-[#5c6370]"
              style={{ paddingLeft: "2.75rem", backgroundColor: "#f3f1ea", color: "#0b192c" }}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-white px-2 py-2">
          {pendingCompany ? (
            <div className="mx-3 mb-2 rounded-2xl border border-[#c5a880] bg-[#f8f4ed] px-3 py-3" role="status">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Compte société à créer</p>
              <p className="mt-1 text-sm text-[#0b192c]">{pendingCompany.detail}</p>
            </div>
          ) : null}
          {loading && !customers.length && !companies.length ? (
            <p className="px-3 py-8 text-center text-sm text-[#44474c]">Chargement des clients…</p>
          ) : !customers.length && !companies.length ? (
            <p className="px-3 py-8 text-center text-sm text-[#44474c]">Aucun client dans le CRM.</p>
          ) : !suggested.length && !rest.length && !companyHits.length && !pendingCompany ? (
            <p className="px-3 py-8 text-center text-sm text-[#44474c]">Aucun client pour cette recherche.</p>
          ) : (
            <>
              {suggestedCompanies.length ? (
                <Section heading="Propositions">
                  {suggestedCompanies.map((company) => (
                    <CompanyRow
                      key={company.id}
                      company={company}
                      selected={company.id === selectedId}
                      onPick={pickCompany}
                    />
                  ))}
                </Section>
              ) : null}
              {suggested.length ? (
                <Section heading={suggestedCompanies.length ? undefined : "Propositions"}>
                  {suggested.map((c) => (
                    <CustomerRow
                      key={c.id}
                      customer={c}
                      selected={c.id === selectedId}
                      proposed
                      onPick={pick}
                    />
                  ))}
                </Section>
              ) : null}
              {otherCompanies.length ? (
                <Section heading="Sociétés">
                  {otherCompanies.map((company) => (
                    <CompanyRow
                      key={company.id}
                      company={company}
                      selected={company.id === selectedId}
                      onPick={pickCompany}
                    />
                  ))}
                </Section>
              ) : null}
              {rest.length ? (
                <Section heading={suggested.length || suggestedCompanies.length ? "Tous les clients" : undefined}>
                  {rest.map((c) => (
                    <CustomerRow
                      key={c.id}
                      customer={c}
                      selected={c.id === selectedId}
                      onPick={pick}
                    />
                  ))}
                </Section>
              ) : null}
            </>
          )}
        </div>
        {onCreate ? (
          <div className="border-t border-[#e8e4dc] bg-[#faf9f6] px-5 py-3">
            <button
              type="button"
              onClick={() => onCreate(query)}
              className="rounded-md border border-[var(--admin-navy)] px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]"
            >
              {createLabel}
            </button>
            <p className="mt-1 text-xs text-[#44474c]">Sans invitation. L’adresse peut être ajoutée plus tard.</p>
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}

function Section({
  heading,
  children,
}: {
  heading?: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-2">
      {heading ? (
        <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">
          {heading}
        </p>
      ) : null}
      <ul>{children}</ul>
    </div>
  );
}

function CompanyRow({
  company,
  selected,
  onPick,
}: {
  company: CreditCompanyOption;
  selected: boolean;
  onPick: (company: CreditCompanyOption) => void;
}) {
  const words = company.legalName.split(/\s+/).filter(Boolean);
  const initials = (
    words.length > 1 ? words.slice(0, 2).map((part) => part[0]).join("") : company.legalName.replace(/[^A-Za-z]/g, "").slice(0, 2)
  ).toUpperCase();
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(company)}
        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
          selected ? "bg-[#f3f1ea] ring-1 ring-[#c5a880]" : "hover:bg-[#f3f1ea]"
        }`}
      >
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0b192c] text-[11px] font-bold tracking-wide text-[#faf9f6]">
          {initials || "S"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold leading-tight text-[#0b192c]">{company.label}</span>
            <span className="rounded-full bg-[#0b192c] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#faf9f6]">
              Société
            </span>
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-[#44474c]">Compte société partagé</span>
        </span>
      </button>
    </li>
  );
}

function CustomerRow({
  customer,
  selected,
  proposed = false,
  onPick,
}: {
  customer: PickableCustomer;
  selected: boolean;
  proposed?: boolean;
  onPick: (customer: PickableCustomer) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(customer)}
        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
          selected ? "bg-[#f3f1ea] ring-1 ring-[#c5a880]" : "hover:bg-[#f3f1ea]"
        }`}
      >
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0b192c] text-[12px] font-bold tracking-wide text-[#faf9f6]">
          {[customer.first_name?.[0], customer.last_name?.[0]].filter(Boolean).join("").toUpperCase() ||
            "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[15px] font-semibold leading-tight text-[#0b192c]">
              {customerPickLabel(customer)}
            </span>
            {proposed ? (
              <span className="rounded-full bg-[#f5ece0] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0b192c]">
                Proposition
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-[#44474c]">
            {customerPickDetail(customer)}
          </span>
        </span>
      </button>
    </li>
  );
}

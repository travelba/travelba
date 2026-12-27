"use client";

import { useEffect, useMemo, useState } from "react";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { useRouter } from "next/navigation";
import { ATTACH_SEARCH_DEBOUNCE_MS, ATTACH_SEARCH_MIN_CHARS, attachTargetCaption } from "@/lib/crm/attach-search";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { readAdminJson } from "@/lib/crm/admin-json";
import { costConfidenceLabel, costSuggestionSummary, dossierMatchLabel, isSureSuggestion, type OutgoingLine } from "@/lib/crm/trip-costs";

export type TargetOption = {
  id: string;
  reference: string;
  title: string;
  destination?: string;
  client?: string;
  company?: string;
  dates?: string;
  items: { id: string; label: string; kind: string | null; amount: number | null }[];
};

/** Deux lignes : référence et lieu, puis dates, client et société. */
export function AttachTargetList({
  options,
  bookingId,
  pending,
  query,
  onPick,
}: {
  options: TargetOption[];
  bookingId: string;
  pending: boolean;
  query: string;
  onPick: (id: string) => void;
}) {
  const typed = query.trim();
  return (
    <div className="space-y-1">
      {pending ? <p className="text-xs text-muted">Recherche…</p> : null}
      {typed.length === 1 ? <p className="text-xs text-muted">Encore une lettre, ou une référence.</p> : null}
      {typed.length >= ATTACH_SEARCH_MIN_CHARS && !pending && !options.length ? (
        <p className="text-xs text-muted">
          Aucun voyage pour « {typed} ». Référence, prénom, nom, société ou voyageur.
        </p>
      ) : null}
      <ul className="max-h-60 space-y-1 overflow-y-auto" aria-label="Voyages">
        {options.map((row) => {
          const caption = attachTargetCaption(row);
          const selected = bookingId === row.id;
          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onPick(row.id)}
                aria-pressed={selected}
                className={`admin-tap min-h-11 w-full rounded-xl px-3 py-2 text-left ${
                  selected ? "bg-[#C5A880]/20 font-semibold text-[var(--admin-navy)]" : "text-[var(--admin-navy)]"
                }`}
              >
                <span className="block text-sm leading-snug">{caption.headline}</span>
                {caption.detail ? <span className="mt-0.5 block text-xs font-normal leading-5 text-muted">{caption.detail}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const STAY = "__stay__";
const NEW = "__new__";

function money(amount: number, currency: string) {
  try {
    return formatMoney(amount, currency);
  } catch {
    return formatMoney(amount, "EUR");
  }
}

/** Montant signé de la sortie, et sa devise d’origine quand elle diffère. */
export function OutgoingAmount({ line }: { line: OutgoingLine }) {
  const eur = line.eurAmount != null ? money(line.eurAmount, "EUR") : null;
  const origin = line.currency !== "EUR" ? money(line.refund ? -line.amount : line.amount, line.currency) : null;
  return (
    <span className="shrink-0 whitespace-nowrap text-right">
      <span className="block font-semibold tabular-nums text-[var(--admin-navy)]">{eur || origin || "—"}</span>
      {eur && origin ? <span className="block text-xs tabular-nums text-muted">{origin}</span> : null}
    </span>
  );
}

/**
 * Rattache une sortie à une ligne d’un voyage. Le voyage se cherche ; la ligne se choisit.
 * Rien ne part sans le clic Rattacher.
 */
export function OutgoingAttach({
  line,
  fixedBooking = null,
  compact = false,
  allowOutside = false,
}: {
  line: OutgoingLine;
  /** Sur le dossier : le voyage est connu. */
  fixedBooking?: TargetOption | null;
  compact?: boolean;
  /** Sur le dossier, « Hors voyage » reste possible : la sortie n’est pas un coût de ce séjour. */
  allowOutside?: boolean;
}) {
  const router = useRouter();
  const top = line.suggestions[0] || null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<TargetOption[]>(fixedBooking ? [fixedBooking] : []);
  const [loadedFor, setLoadedFor] = useState<string | null>(fixedBooking ? "" : null);
  const [bookingId, setBookingId] = useState<string>(fixedBooking?.id || top?.bookingId || "");
  // Pliant comme Revolut : coût sur la carte proposée, sinon le séjour. L’extra est un choix explicite.
  const fallbackChoice = STAY;
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [pickedItem, setItemChoice] = useState<string>(top?.itemId || fallbackChoice);
  const [saleAmount, setSaleAmount] = useState<string>(line.eurAmount != null ? String(Math.abs(line.eurAmount)) : "");
  const [eurAmount, setEurAmount] = useState<string>("");
  const needsEur = line.eurAmount == null;

  useEffect(() => {
    if (fixedBooking || !open) return;
    const trimmed = query.trim();
    if (trimmed.length === 1) return;
    const controller = new AbortController();
    const url =
      trimmed.length >= ATTACH_SEARCH_MIN_CHARS
        ? `/api/admin/comptabilite/cibles?q=${encodeURIComponent(trimmed)}`
        : bookingId
          ? `/api/admin/comptabilite/cibles?booking=${encodeURIComponent(bookingId)}`
          : "/api/admin/comptabilite/cibles";
    const timer = setTimeout(() => {
      fetch(url, { signal: controller.signal })
        .then((res) => readAdminJson<{ bookings?: TargetOption[] }>(res, "La recherche de dossier n’a pas abouti."))
        .then((read) => {
          if (controller.signal.aborted || !read.ok) return;
          const next = read.data.bookings || [];
          setOptions((prev) => {
            if (!bookingId || next.some((row) => row.id === bookingId)) return next;
            const kept = prev.find((row) => row.id === bookingId);
            return kept ? [kept, ...next] : next;
          });
          setLoadedFor(trimmed);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setOptions([]);
          setLoadedFor(trimmed);
        });
    }, trimmed ? ATTACH_SEARCH_DEBOUNCE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, fixedBooking, bookingId]);

  const trimmedQuery = query.trim();
  const resultsReady = loadedFor === trimmedQuery && trimmedQuery.length !== 1;
  const shownOptions = useMemo(() => (resultsReady ? options : []), [resultsReady, options]);
  const pending = trimmedQuery.length !== 1 && !resultsReady;
  const booking = useMemo(
    () => shownOptions.find((row) => row.id === bookingId) || options.find((row) => row.id === bookingId) || null,
    [shownOptions, options, bookingId]
  );
  /** Ligne retenue : le choix de l’agent s’il existe sur ce voyage, sinon la proposition du voyage, sinon le séjour. */
  const itemChoice = useMemo(() => {
    if (!booking || pickedItem === STAY || pickedItem === NEW) return pickedItem;
    if (booking.items.some((item) => item.id === pickedItem)) return pickedItem;
    const hit = line.suggestions.find((row) => row.bookingId === booking.id);
    return hit?.itemId && booking.items.some((item) => item.id === hit.itemId) ? hit.itemId : fallbackChoice;
  }, [booking, pickedItem, line.suggestions, fallbackChoice]);

  async function post(body: Record<string, unknown>, failure: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/comptabilite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: line.source, id: line.id, ...body }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(json?.error || failure);
        return false;
      }
      setOpen(false);
      router.refresh();
      return true;
    } catch {
      setError("Connexion interrompue. Réessayez.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function quickAttach() {
    if (!top || needsEur) {
      setOpen(true);
      return;
    }
    const body: Record<string, unknown> = { action: "attach", booking_id: top.bookingId };
    if (top.itemId) body.item_id = top.itemId;
    else body.stay = true;
    void post(body, "Rattachement impossible. Réessayez.");
  }

  function attach() {
    if (!bookingId) {
      setError("Choisissez le voyage.");
      return;
    }
    const body: Record<string, unknown> = { action: "attach", booking_id: bookingId };
    if (itemChoice === NEW) {
      body.new_expense = { title: line.party, amount: Number(saleAmount.replace(",", ".")) };
      body.extra = true;
      if (confirmDuplicate) body.confirm_duplicate = true;
    } else if (itemChoice !== STAY) body.item_id = itemChoice;
    else body.stay = true;
    if (needsEur) body.eur_amount = Number(eurAmount.replace(",", "."));
    void post(body, "Rattachement impossible. Réessayez.").then((ok) => {
      if (!ok && itemChoice === NEW) setConfirmDuplicate(true);
    });
  }

  const sure = lineIsSure(line, fixedBooking?.id || null);
  const proposalWord = sure ? "Quasi certain" : "Proposition";
  const proposalPlace = top ? dossierMatchLabel(top) : "";
  const proposalItem = top?.itemLabel && top.itemLabel.trim() !== top.title.trim() ? top.itemLabel : null;
  const showProposal = Boolean(top) || !fixedBooking || sure;

  return (
    <div className={compact ? "space-y-3" : "space-y-3 sm:max-w-md"}>
      {showProposal ? (
        <div className="min-w-0">
          {top || sure ? (
            <p className={`text-[11px] font-semibold uppercase tracking-wide ${sure ? "text-[var(--admin-navy)]" : "text-[#9e7e51]"}`}>
              {proposalWord}
            </p>
          ) : null}
          {top && !fixedBooking ? <p className="text-sm font-semibold leading-snug text-[var(--admin-navy)]">{proposalPlace}</p> : null}
          {top && fixedBooking && proposalItem ? <p className="text-sm font-semibold leading-snug text-[var(--admin-navy)]">{proposalItem}</p> : null}
          {top && !fixedBooking && proposalItem ? <p className="text-xs leading-5 text-muted">{proposalItem}</p> : null}
          {top ? (
            <p className="text-xs leading-5 text-muted">
              {proposalPlace}. Confiance {costConfidenceLabel(top.confidence).toLowerCase()}. {costSuggestionSummary(top)}
            </p>
          ) : null}
          {top?.passengers?.length ? <p className="text-xs leading-5 text-[var(--admin-navy)]">Voyageurs : {top.passengers.join(", ")}</p> : null}
          {!top && sure ? <p className="text-sm font-semibold text-[var(--admin-navy)]">Carte générée dans ce dossier</p> : null}
          {!top && !sure && line.agencyCard ? <p className="text-xs text-muted">Carte d’agence : sans doute hors voyage.</p> : null}
          {!top && !sure && !line.agencyCard && !fixedBooking ? <p className="text-xs text-muted">Aucune proposition</p> : null}
        </div>
      ) : null}
      {open ? (
        <div className="space-y-2 rounded-2xl border border-border bg-white p-3">
          {!fixedBooking ? (
            <>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Référence, client, société, voyageur…"
                className="w-full rounded-xl border border-border px-3 py-2 text-sm"
                aria-label="Chercher le voyage"
              />
              <AttachTargetList
                options={shownOptions}
                bookingId={bookingId}
                pending={pending}
                query={query}
                onPick={setBookingId}
              />
            </>
          ) : null}
          <select
            value={itemChoice}
            onChange={(event) => setItemChoice(event.target.value)}
            className="w-full rounded-xl border border-border px-3 py-2 text-sm"
            aria-label="Ligne du voyage"
            disabled={!booking}
          >
            {(booking?.items || []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
                {item.amount != null ? ` · ${money(item.amount, "EUR")}` : ""}
              </option>
            ))}
            <option value={STAY}>Coût séjour</option>
            <option value={NEW}>{line.source === "pliant" ? "Extra à facturer" : "Nouvelle dépense"}</option>
          </select>
          {itemChoice === NEW ? (
            <label className="block text-xs text-muted">
              Prix vendu au client (€){line.source === "pliant" ? " · extra à valider ensuite dans Dépenses" : ""}
              <input
                value={saleAmount}
                onChange={(event) => setSaleAmount(event.target.value)}
                inputMode="decimal"
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm text-[var(--admin-navy)]"
              />
            </label>
          ) : null}
          {confirmDuplicate && itemChoice === NEW ? (
            <p className="text-xs leading-5 text-[var(--admin-navy)]">
              Une carte de ce dossier a un montant proche ou le même fournisseur. Cliquez encore Rattacher pour confirmer l’extra.
            </p>
          ) : null}
          {needsEur ? (
            <label className="block text-xs text-muted">
              Coût en euros de cette sortie ({money(line.amount, line.currency)})
              <input
                value={eurAmount}
                onChange={(event) => setEurAmount(event.target.value)}
                inputMode="decimal"
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm text-[var(--admin-navy)]"
              />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={attach} className="admin-af-btn rounded-full px-3 py-1 text-sm">
              {busy ? "En cours…" : "Rattacher"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted"
            >
              Annuler
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={top && !needsEur ? quickAttach : () => setOpen(true)}
            className="admin-af-btn max-w-full whitespace-normal rounded-full px-3 py-1 text-left text-sm"
          >
            {top ? `Rattacher à ${proposalPlace}` : "Rattacher"}
          </button>
          {top ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(true)}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted"
            >
              Autre dossier
            </button>
          ) : null}
          {!fixedBooking || allowOutside ? (
            <ConfirmAction
              size="sm"
              label="Hors voyage"
              confirmLabel="Classer hors voyage"
              question="Classer cette sortie hors voyage ? Elle n’entre dans aucun coût ni aucune marge. Remettre dans la file reste possible."
              disabled={busy}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted"
              onConfirm={async () =>
                (await post({ action: "outside" }, "Impossible de classer cette sortie.")) ? null : "Impossible de classer cette sortie."
              }
            />
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-xs text-[var(--admin-red)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Rattachement quasi certain : la référence du dossier dans la désignation, ou la carte Pliant
 * générée depuis le dossier. Sur un dossier, la proposition qui compte est celle de ce dossier.
 */
export function lineIsSure(line: OutgoingLine, fixedBookingId: string | null) {
  if (line.coveredNote) return false;
  if (fixedBookingId) {
    const hit = line.suggestions.find((row) => row.bookingId === fixedBookingId) || null;
    if (hit) return isSureSuggestion(hit);
    // Dépense d’une carte du dossier, hors file proposée : la carte dit le dossier.
    return !!line.cardInfo && !line.suggestions.length;
  }
  return isSureSuggestion(line.suggestions[0]);
}

/** « Carte générée dans TB-2026-0040 · Cyril Zeitoun · plafond 4 500 € · du 10 au 20 oct. 2026 · Clôturée ». */
export function cardInfoLabel(line: OutgoingLine) {
  const info = line.cardInfo;
  if (!info) return null;
  const parts: string[] = [];
  parts.push(info.bookingReference ? `Carte générée dans ${info.bookingReference}` : "Carte générée dans ce dossier");
  if (info.bookingTitle) parts.push(info.bookingTitle);
  if (info.holder) parts.push(info.holder);
  if (info.limit != null) parts.push(`plafond ${money(info.limit, info.currency)}`);
  if (info.validFrom && info.validTo) parts.push(`du ${formatDateFr(info.validFrom)} au ${formatDateFr(info.validTo)}`);
  else if (info.validTo) parts.push(`jusqu’au ${formatDateFr(info.validTo)}`);
  if (info.countries.length) parts.push(info.countries.join(", "));
  if (info.status === "closed") parts.push("Clôturée");
  return parts.join(" · ");
}

/** Ligne d’une sortie : bénéficiaire, date, carte, montant, puis le rattachement. */
export function OutgoingRow({
  line,
  fixedBooking = null,
  allowOutside = false,
}: {
  line: OutgoingLine;
  fixedBooking?: TargetOption | null;
  allowOutside?: boolean;
}) {
  const sure = lineIsSure(line, fixedBooking?.id || null);
  const cardLabel = cardInfoLabel(line);
  return (
    <li
      className={
        sure
          ? "my-2 rounded-2xl border border-[#C5A880] bg-[#C5A880]/10 px-4 py-4"
          : "border-b border-[var(--border)] py-4 last:border-b-0"
      }
      data-sure={sure ? "true" : undefined}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium leading-snug text-[var(--admin-navy)]">{line.party}</p>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            {line.source === "pliant" && line.occurredOn ? `Autorisée le ${formatDateFr(line.occurredOn)}` : line.occurredOn ? formatDateFr(line.occurredOn) : "—"}
            {line.bookedOn && line.bookedOn !== line.occurredOn ? ` · débitée le ${formatDateFr(line.bookedOn)}` : ""}
            {" · "}
            {line.source === "pliant" ? "Pliant" : "Revolut"} · {line.kind}
            {line.last4 ? ` · ···· ${line.last4}` : ""}
            {line.card ? ` · ${line.card}` : ""}
            {line.text ? ` · ${line.text}` : ""}
          </p>
          {line.coveredNote ? <p className="mt-1 text-xs leading-5 text-[var(--admin-navy)]">{line.coveredNote}</p> : null}
          {cardLabel ? <p className="mt-1 text-xs leading-5 text-[var(--admin-navy)]">{cardLabel}</p> : null}
        </div>
        <OutgoingAmount line={line} />
      </div>
      <div className="mt-3">
        <OutgoingAttach line={line} fixedBooking={fixedBooking} compact allowOutside={allowOutside} />
      </div>
    </li>
  );
}

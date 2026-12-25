"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookingPickDialog, type RevolutBookingChoice } from "@/components/admin/BookingPickDialog";
import { BusyBar } from "@/components/crm/BusyBar";
import { Icon } from "@/components/crm/icons";
import {
  customerPickLabel,
  type PickableCustomer,
} from "@/lib/crm/customer-search";
import { hotelQuoteClientPrice, type HotelQuoteOption } from "@/lib/crm/hotel-providers/quote-formatter";
import { useIsClient } from "@/lib/crm/use-is-client";

export function AddHotelToDossierModal({
  open,
  options,
  onClose,
}: {
  open: boolean;
  options: HotelQuoteOption[];
  onClose: () => void;
}) {
  const titleId = useId();
  const mounted = useIsClient();
  const onCloseRef = useRef(onClose);
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<PickableCustomer[]>([]);
  const [customer, setCustomer] = useState<PickableCustomer | null>(null);
  const [booking, setBooking] = useState<RevolutBookingChoice | null>(null);
  const [pickBooking, setPickBooking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [done, setDone] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setCustomers([]);
      setCustomer(null);
      setBooking(null);
      setPickBooking(false);
      setNote("");
      setDone("");
    }
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      setLoading(true);
      fetch(`/api/admin/clients?pick=1&q=${encodeURIComponent(q)}`)
        .then(async (response) => {
          const json = (await response.json().catch(() => ({}))) as { customers?: PickableCustomer[] };
          if (!cancelled) setCustomers(Array.isArray(json.customers) ? json.customers : []);
        })
        .catch(() => {
          if (!cancelled) setCustomers([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [open, query]);

  async function attach() {
    if (!booking || !options.length) return;
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/recherche/dossier", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dossier_id: booking.id,
          confirmer: true,
          options,
        }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string; reference?: string } | null;
      if (!response.ok) {
        setNote(json?.error || "Le tarif n’a pas pu être posé sur le dossier.");
        return;
      }
      setDone(`Proposition ajoutée au dossier ${json?.reference || booking.reference}. La carte reste cachée. Aucune réservation n’a été faite.`);
    } catch {
      setNote("Le tarif n’a pas pu être posé sur le dossier.");
    } finally {
      setBusy(false);
    }
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center" onClick={onClose}>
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
              Ajouter au dossier client
            </p>
            <p className="mt-0.5 text-sm text-[#44474c]">Proposition non confirmée. Aucune réservation, aucun paiement.</p>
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
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <ul className="space-y-2">
            {options.map((option) => (
              <li key={option.key} className="rounded-2xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--admin-navy)]">
                <p className="font-semibold">{option.hotel.name}</p>
                <p className="text-muted">
                  {option.rate.roomName} · {hotelQuoteClientPrice(option.rate)}
                </p>
              </li>
            ))}
          </ul>
          <label className="block text-sm font-semibold text-[var(--admin-navy)]">
            Client
            <input
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[#f3f1ea] px-3 py-2 text-sm font-medium"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom du client"
              autoComplete="off"
            />
          </label>
          {loading ? <p className="text-sm text-muted">Recherche des clients…</p> : null}
          {query.trim().length >= 2 && customers.length ? (
            <ul className="space-y-1">
              {customers.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className={`flex w-full rounded-2xl px-3 py-2 text-left text-sm font-semibold ${
                      customer?.id === row.id ? "bg-[#f3f1ea] ring-1 ring-[#c5a880]" : "hover:bg-[#f3f1ea]"
                    }`}
                    onClick={() => {
                      setCustomer(row);
                      setBooking(null);
                    }}
                  >
                    {customerPickLabel(row)}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {customer ? (
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
              onClick={() => setPickBooking(true)}
            >
              {booking ? booking.label : "Choisir le dossier"}
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
              onClick={() => setPickBooking(true)}
            >
              Chercher un dossier
            </button>
          )}
          <BookingPickDialog
            open={pickBooking}
            customerId={customer?.id || ""}
            selectedId={booking?.id || ""}
            onSelect={(row) => {
              setBooking(row);
              setPickBooking(false);
            }}
            onClose={() => setPickBooking(false)}
          />
          {note ? <p className="text-sm text-[var(--admin-navy)]">{note}</p> : null}
          {done ? <p className="text-sm text-[var(--admin-navy)]">{done}</p> : null}
          {busy ? <BusyBar active label="Ajout au dossier…" /> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-[#e8e4dc] px-5 py-3">
          <button type="button" className="rounded-full px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]" onClick={onClose}>
            Fermer
          </button>
          <button
            type="button"
            disabled={busy || !booking || !options.length || Boolean(done)}
            className="rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            onClick={() => void attach()}
          >
            Ajouter la proposition
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

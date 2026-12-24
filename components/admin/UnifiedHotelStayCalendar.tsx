"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/crm/icons";

const WEEKDAYS = ["Lu", "Ma", "Me", "Je", "Ve", "Sa", "Di"];

export function compactStayDates(checkIn: string, checkOut: string) {
  if (!checkIn || !checkOut) return "Dates";
  const day = (iso: string) => String(Number(iso.slice(8, 10)));
  const month = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { month: "short", timeZone: "UTC" }).replace(".", "");
  if (checkIn.slice(0, 7) === checkOut.slice(0, 7)) return `${day(checkIn)}–${day(checkOut)} ${month(checkOut)}`;
  return `${day(checkIn)} ${month(checkIn)} – ${day(checkOut)} ${month(checkOut)}`;
}

export function confirmStayLine(checkIn: string, checkOut: string) {
  const label = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  if (!checkIn) return "Choisissez l’arrivée";
  if (!checkOut) return label(checkIn);
  return `${label(checkIn)} – ${label(checkOut)}`;
}

export function nightsBetween(checkIn: string, checkOut: string) {
  const start = Date.parse(`${checkIn}T12:00:00Z`);
  const end = Date.parse(`${checkOut}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function monthCells(year: number, monthIndex: number) {
  const firstDow = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const pad = (firstDow + 6) % 7;
  const count = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < pad; i += 1) cells.push(null);
  for (let day = 1; day <= count; day += 1) {
    cells.push(`${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7) cells.push(null);
  return cells;
}

function monthTitle(year: number, monthIndex: number) {
  const label = new Date(Date.UTC(year, monthIndex, 1)).toLocaleDateString("fr-FR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return label.charAt(0).toLocaleUpperCase("fr") + label.slice(1);
}

function monthsFrom(iso: string, count = 8) {
  const [year, month] = iso.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 + index, 1));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
  });
}

function StayMonth({
  year,
  month,
  today,
  checkIn,
  checkOut,
  onPick,
}: {
  year: number;
  month: number;
  today: string;
  checkIn: string;
  checkOut: string;
  onPick: (iso: string) => void;
}) {
  return (
    <div className="mt-4 first:mt-0">
      <p className="px-2 pb-2 text-center text-base font-semibold text-[var(--admin-navy)]">{monthTitle(year, month)}</p>
      <div className="grid grid-cols-7">
        {monthCells(year, month).map((iso, index) => {
          if (!iso) return <span key={`empty-${year}-${month}-${index}`} />;
          const endpoint = iso === checkIn || iso === checkOut;
          const inside = Boolean(checkIn && checkOut && iso > checkIn && iso < checkOut);
          const past = iso < today;
          return (
            <button
              key={iso}
              type="button"
              data-date={iso}
              disabled={past}
              onClick={() => onPick(iso)}
              className={`grid h-11 place-items-center text-[0.95rem] ${inside ? "bg-[#f4efe6]" : ""} ${
                past ? "text-[#9a948c]" : "text-[var(--admin-navy)]"
              }`}
            >
              <span
                className={
                  endpoint
                    ? "grid h-10 w-10 place-items-center rounded-full bg-[var(--admin-navy)] font-semibold text-[#f7f4ee]"
                    : undefined
                }
              >
                {Number(iso.slice(-2))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function UnifiedHotelStayCalendar({
  open,
  today,
  checkIn,
  checkOut,
  note,
  onPick,
  onConfirm,
  onClose,
}: {
  open: boolean;
  today: string;
  checkIn: string;
  checkOut: string;
  note: string;
  onPick: (iso: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const nightCount = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const nightLabel = nightCount > 0 ? `${nightCount} nuit${nightCount > 1 ? "s" : ""}` : "";

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    panel.current?.querySelector<HTMLElement>("[data-date]")?.scrollIntoView({ block: "nearest" });
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-x-0 top-14 z-[35] flex items-end justify-center bg-[#0B192C]/40 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:inset-0 lg:items-center lg:p-6"
      data-admin-hotel-dates-sheet="1"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-[0_-16px_40px_rgba(11,25,44,0.18)] lg:max-h-[min(86dvh,42rem)] lg:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between px-4 py-3">
          <p id={titleId} className="font-display text-lg font-bold text-[var(--admin-navy)]">
            Dates du séjour
          </p>
          <button type="button" aria-label="Fermer" onClick={onClose} className="grid h-11 w-11 place-items-center text-[var(--admin-navy)]">
            <Icon name="close" className="h-5 w-5" />
          </button>
        </header>
        <div className="grid grid-cols-7 px-2 text-center text-[11px] font-semibold text-muted">
          {WEEKDAYS.map((day, index) => (
            <span key={`${day}-${index}`}>{day}</span>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
          {monthsFrom(today).map((month) => (
            <StayMonth
              key={`${month.year}-${month.month}`}
              year={month.year}
              month={month.month}
              today={today}
              checkIn={checkIn}
              checkOut={checkOut}
              onPick={onPick}
            />
          ))}
        </div>
        <footer className="shrink-0 border-t border-[var(--border)] bg-white px-5 py-3 pr-20 text-center lg:pr-5">
          <p className="text-sm text-[var(--admin-navy)]">{confirmStayLine(checkIn, checkOut)}</p>
          <p className="mt-0.5 text-base font-semibold text-[var(--admin-navy)]">{nightLabel || "Choisissez les dates"}</p>
          {note ? <p className="mt-1 text-sm text-[var(--admin-gold-dark)]">{note}</p> : null}
          <button
            type="button"
            className="mt-3 flex h-12 w-full items-center justify-center rounded-xl bg-[var(--admin-navy)] font-semibold text-white"
            onClick={onConfirm}
          >
            Confirmer les dates
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

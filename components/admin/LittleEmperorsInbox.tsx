"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookingPickDialog, type RevolutBookingChoice } from "@/components/admin/BookingPickDialog";
import { CustomerPickDialog } from "@/components/admin/CustomerPickDialog";
import { BusyBar } from "@/components/crm/BusyBar";
import { LeCancelNotice } from "@/components/admin/LittleEmperorsCancel";
import { MoveToDossier } from "@/components/admin/MoveToDossier";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { adminAction } from "@/lib/crm/admin-action";
import type { PickableCustomer } from "@/lib/crm/customer-search";
import { sortByLeMadeAt } from "@/lib/crm/le-made-at";
import { formatDateFr } from "@/lib/crm/money";
import { mylerRefreshNotice, mylerSheet, partnerVisibleProbeError } from "@/lib/crm/myler-sheet";
import type { CrmLeBooking } from "@/lib/crm/types";

function isCancelledState(state: string | null) {
  const value = (state || "").trim().toLowerCase();
  return value === "cancelled" || value === "canceled";
}

function isBlockedState(state: string | null) {
  const value = (state || "").trim().toLowerCase();
  return isCancelledState(state) || value === "failed" || value === "failure" || value === "booking_failed";
}

function formatWhen(value: string | null | undefined, partner: boolean) {
  if (!partner) return formatDateFr(value);
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: value.length === 10 ? undefined : "Europe/Paris",
  });
}

function formatBookedOn(value: string | null | undefined, partner: boolean) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatWhen(value, partner);
  return date.toLocaleDateString(partner ? "en-GB" : "fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Paris",
  });
}

function websiteHref(value: string | null) {
  if (!value) return null;
  return /^https?:\/\//i.test(value) ? value : null;
}

export function LittleEmperorsInbox({
  rows,
  customers,
  storageReady,
  configured,
  productionBlocked,
  webhookConfigured,
  agency,
  probe,
  compact = false,
}: {
  rows: (CrmLeBooking & { booked_on?: string | null })[];
  customers: PickableCustomer[];
  storageReady: boolean;
  configured: boolean;
  productionBlocked: boolean;
  webhookConfigured: boolean;
  agency: boolean;
  probe: { last_status: number | null; last_error: string | null; last_ok_at: string | null };
  /** Dans la Boîte de réception : l’état et Actualiser seulement, sans la notice. */
  compact?: boolean;
}) {
  const router = useRouter();
  const copy = mylerSheet(!agency);
  const live = configured && !productionBlocked;
  const keyLine = live ? copy.keyOn : productionBlocked ? copy.keyPending : copy.keyOff;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [panel, setPanel] = useState<{ intent: "create" | "attach"; ids: string[]; force: boolean } | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [newClient, setNewClient] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [voyageurs, setVoyageurs] = useState("");
  const [bookCustomer, setBookCustomer] = useState<string | null>(null);
  const [newestFirst, setNewestFirst] = useState(true);
  const ordered = useMemo(
    () => sortByLeMadeAt(rows, newestFirst),
    [rows, newestFirst]
  );

  async function post(body: Record<string, unknown>) {
    setError(null);
    const response = await fetch("/api/admin/little-emperors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(json.error || mylerSheet(!agency).failed);
      return null;
    }
    return json;
  }

  async function sync() {
    setBusy("sync");
    setNotice(null);
    const json = await post({ action: "sync" });
    setBusy(null);
    if (json?.ok) setNotice(mylerRefreshNotice(Number(json.fetched) || 0, !agency));
    router.refresh();
  }

  /** Confirmé sur la ligne : renvoie l’erreur pour l’afficher sous le bouton. */
  async function cancel(id: string) {
    const result = await adminAction("/api/admin/little-emperors", { method: "POST", body: { action: "cancel", id } });
    if (!result.ok) return result.error || "Annulation impossible.";
    router.refresh();
    return undefined;
  }

  function idsFor(rowId: string) {
    if (selected.includes(rowId) && selected.length > 1) return selected;
    return [rowId];
  }

  function openImport(rowId: string, intent: "create" | "attach", force = false) {
    setError(null);
    setNewClient(false);
    setFirstName("");
    setLastName("");
    setPanel({ intent, ids: idsFor(rowId), force });
  }

  async function runImport(customerId: string, dossierId?: string) {
    if (!panel) return;
    setBusy(panel.ids[0] || "import");
    const json = await post({
      action: "import",
      ids: panel.ids,
      customer_id: customerId,
      ...(dossierId ? { dossier_id: dossierId } : {}),
      ...(voyageurs.trim() ? { voyageurs: voyageurs.trim() } : {}),
      ...(panel.force ? { forcer: true } : {}),
    });
    setBusy(null);
    if (json?.bookingId) {
      setPanel(null);
      setSelected([]);
      router.push(`/admin/reservations/${json.bookingId}`);
    }
  }

  async function chooseCustomer(customer: PickableCustomer) {
    setPickOpen(false);
    if (!panel) return;
    if (panel.intent === "attach") {
      setBookCustomer(customer.id);
      return;
    }
    await runImport(customer.id);
  }

  async function createCustomer(event: FormEvent) {
    event.preventDefault();
    if (!panel) return;
    setBusy("client");
    setError(null);
    const response = await fetch("/api/admin/clients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ first_name: firstName.trim(), last_name: lastName.trim() }),
    });
    const json = await response.json().catch(() => ({}));
    setBusy(null);
    if (!response.ok || !json.customer?.id) {
      setError(json.error || "Création impossible. Réessayez.");
      return;
    }
    setNewClient(false);
    if (panel.intent === "attach") {
      setBookCustomer(json.customer.id);
      return;
    }
    await runImport(json.customer.id);
  }

  function chooseBooking(booking: RevolutBookingChoice) {
    const customerId = bookCustomer;
    setBookCustomer(null);
    if (!customerId) return;
    void runImport(customerId, booking.id);
  }

  return (
    <div className="space-y-4">
      {busy ? <BusyBar label="Little Emperors" /> : null}
      <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
        {compact ? null : (
          <>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">{copy.title}</p>
            <h2 className="mt-1 font-display text-lg font-bold text-[var(--admin-navy)]">{copy.host}</h2>
            <p className="mt-3 text-sm font-semibold text-[var(--admin-navy)]">{keyLine}</p>
            <p className="mt-2 text-sm text-[var(--admin-navy)]">{copy.keyNote}</p>
            <p className="mt-3 rounded-xl bg-[#f8f4ee] px-3 py-2 text-sm text-[var(--admin-navy)]">{copy.sso}</p>
          </>
        )}
        {agency ? null : (
        <dl className="mt-4 space-y-3 text-sm">
          <div>
            <dt className="font-medium text-[var(--admin-navy)]">{copy.authLabel}</dt>
            <dd className="text-muted">{copy.auth}</dd>
          </div>
          <div>
            <dt className="font-medium text-[var(--admin-navy)]">{copy.routesLabel}</dt>
            <dd>
              <ul className="mt-1 space-y-1 font-mono text-xs text-[var(--admin-navy)]">
                {copy.routes.map((route) => (
                  <li key={route}>{route}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="font-medium text-[var(--admin-navy)]">{copy.syncLabel}</dt>
            <dd className="text-muted">{copy.sync}</dd>
          </div>
          <div>
            <dt className="font-medium text-[var(--admin-navy)]">{copy.webhookLabel}</dt>
            <dd className="break-all text-[var(--admin-navy)]">{copy.webhook}</dd>
            <dd className="text-muted">
              {copy.headerLabel} {copy.webhookHeader}
            </dd>
            <dd className="text-[var(--admin-navy)]">{webhookConfigured ? copy.webhookOn : copy.webhookOff}</dd>
          </div>
        </dl>
        )}
        {notice ? (
          <p className="mt-3 rounded-xl bg-[#f8f4ee] px-3 py-2 text-sm text-[var(--admin-navy)]">{notice}</p>
        ) : !live ? (
          <p className="mt-3 text-sm text-muted">{copy.blocked}</p>
        ) : probe.last_error ? (
          <p className="mt-3 rounded-xl bg-[#f8f4ee] px-3 py-2 text-sm text-[var(--admin-navy)]">
            {agency ? probe.last_error : partnerVisibleProbeError(probe.last_error)}
          </p>
        ) : probe.last_ok_at ? (
          <p className="mt-3 text-sm text-[var(--admin-navy)]">
            {mylerRefreshNotice(rows.length, !agency)} {copy.lastRead} · {formatWhen(probe.last_ok_at, !agency)}.
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted">{copy.idle}</p>
        )}
        <div className="mt-3">
          <button
            type="button"
            onClick={sync}
            disabled={Boolean(busy) || !live}
            className="admin-af-btn-accent rounded-md px-3 py-2 text-sm disabled:opacity-50"
          >
            {copy.refresh}
          </button>
        </div>
      </section>

      {error ? <p className="rounded-xl bg-[#f8f4ee] px-3 py-2 text-sm">{error}</p> : null}
      {!storageReady ? <p className="text-sm text-muted">{copy.storage}</p> : null}
      {storageReady && rows.length === 0 ? (
        <p className="text-sm text-muted">
          {live && probe.last_ok_at && !probe.last_error ? copy.emptyOk : copy.emptyIdle}
        </p>
      ) : null}

      {rows.length > 1 ? (
        <button
          type="button"
          onClick={() => setNewestFirst((value) => !value)}
          aria-pressed={newestFirst}
          className="min-h-11 rounded-md border border-[#e5e3dc] bg-white px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]"
        >
          {newestFirst ? copy.sortNewest : copy.sortOldest}
        </button>
      ) : null}

      <ul className="space-y-3">
        {ordered.map((row) => {
          const href = websiteHref(row.website);
          const cancelled = isCancelledState(row.state);
          return (
            <li key={row.id} className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[var(--admin-navy)]">{row.hotel_name || copy.hotelUnknown}</p>
                  <p className="text-sm text-muted">
                    {(row.state || "").trim().toLowerCase() === "booked"
                      ? copy.stateBooked
                      : isCancelledState(row.state)
                        ? copy.stateCancelled
                        : isBlockedState(row.state)
                          ? "Échec"
                          : row.state || copy.stateMissing}
                  </p>
                  <p className="text-sm text-[var(--admin-navy)]">
                    {copy.bookedOn} · {formatBookedOn(row.booked_on, !agency)}
                  </p>
                </div>
                {row.confirmation_number ? (
                  <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9e7e51]">{row.confirmation_number}</p>
                ) : null}
              </div>
              <dl className="mt-3 grid gap-1 text-sm">
                {row.address ? (
                  <div>
                    <dt className="inline font-medium">{copy.address} · </dt>
                    <dd className="inline">{row.address}</dd>
                  </div>
                ) : null}
                {row.city ? (
                  <div>
                    <dt className="inline font-medium">{copy.city} · </dt>
                    <dd className="inline">{row.city}</dd>
                  </div>
                ) : null}
                {row.website ? (
                  <div>
                    <dt className="inline font-medium">{copy.site} · </dt>
                    <dd className="inline">
                      {href ? (
                        <a href={href} className="underline" target="_blank" rel="noreferrer">
                          {row.website}
                        </a>
                      ) : (
                        row.website
                      )}
                    </dd>
                  </div>
                ) : null}
                {row.check_in || row.check_out ? (
                  <div>
                    <dt className="inline font-medium">{copy.stay} · </dt>
                    <dd className="inline">
                      {formatWhen(row.check_in, !agency)} — {formatWhen(row.check_out, !agency)}
                    </dd>
                  </div>
                ) : null}
                {row.guest_names?.length ? (
                  <div>
                    <dt className="inline font-medium">{copy.guests} · </dt>
                    <dd className="inline">{row.guest_names.join(", ")}</dd>
                  </div>
                ) : null}
                {row.total_cost ? (
                  <div>
                    <dt className="inline font-medium">{copy.total} · </dt>
                    <dd className="inline">
                      {row.total_cost}
                      {row.currency ? ` ${row.currency}` : ""}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {row.cancellation_policies?.length ? (
                <div className="mt-3 text-sm text-muted">
                  {row.cancellation_policies.map((policy) => (
                    <p key={policy}>{policy}</p>
                  ))}
                  {row.cancellation_deadline ? (
                    <p>
                      {copy.deadline} · {row.cancellation_deadline}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {row.last_error ? <p className="mt-2 text-sm text-[#8a5a2a]">{row.last_error}</p> : null}
              {agency ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!row.crm_booking_id && !isBlockedState(row.state) ? (
                  <label className="inline-flex items-center gap-2 text-sm text-[var(--admin-navy)]">
                    <input
                      type="checkbox"
                      checked={selected.includes(row.id)}
                      onChange={() =>
                        setSelected((current) =>
                          current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]
                        )
                      }
                    />
                    Regrouper
                  </label>
                ) : null}
                {row.crm_booking_id ? (
                  <>
                    <Link
                      href={`/admin/reservations/${row.crm_booking_id}`}
                      className="rounded-md border border-[#e5e3dc] px-3 py-2 text-sm font-semibold"
                    >
                      Ouvrir le dossier
                    </Link>
                    {row.confirmation_number ? (
                      <MoveToDossier
                        bookingId={row.crm_booking_id}
                        kind="reservation"
                        reference={row.confirmation_number}
                        titre={row.hotel_name || row.confirmation_number}
                        buttonClassName="rounded-full border border-[var(--admin-navy)] px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]"
                      />
                    ) : null}
                  </>
                ) : !isBlockedState(row.state) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openImport(row.id, "create")}
                      className="rounded-md border border-[var(--admin-navy)] px-3 py-2 text-sm font-semibold"
                    >
                      Créer le dossier
                      {selected.includes(row.id) && selected.length > 1 ? ` (${selected.length})` : ""}
                    </button>
                    <button
                      type="button"
                      onClick={() => openImport(row.id, "attach")}
                      className="rounded-md border border-[#e5e3dc] px-3 py-2 text-sm font-semibold"
                    >
                      Rattacher à un dossier
                      {selected.includes(row.id) && selected.length > 1 ? ` (${selected.length})` : ""}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => openImport(row.id, "create", true)}
                    className="rounded-md border border-[#e5e3dc] px-3 py-2 text-sm font-semibold"
                  >
                    Importer quand même
                  </button>
                )}
                {!cancelled && row.is_cancellable === true ? (
                  <ConfirmAction
                    label="Annuler chez Little Emperors"
                    confirmLabel="Confirmer l’annulation"
                    busyLabel="Annulation Little Emperors…"
                    question={`La réservation ${row.hotel_name || "de cet hôtel"} est annulée chez Little Emperors. La politique d’annulation s’applique.`}
                    disabled={Boolean(busy)}
                    onConfirm={() => cancel(row.id)}
                  />
                ) : null}
              </div>
              ) : null}
              {!cancelled && row.is_cancellable !== true ? (
                agency ? (
                  <LeCancelNotice
                    isCancellable={row.is_cancellable}
                    deadline={row.cancellation_deadline}
                    policies={row.cancellation_policies || []}
                    bookedAt={row.booked_on}
                    hotelName={row.hotel_name}
                  />
                ) : row.is_cancellable === false ? (
                  <p className="mt-2 text-sm text-muted">{copy.lateCancel}</p>
                ) : null
              ) : null}
            </li>
          );
        })}
      </ul>

      {agency && panel ? (
        <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <p className="font-semibold text-[var(--admin-navy)]">
            {panel.intent === "attach" ? "Rattacher à un dossier" : "Créer le dossier"}
            {panel.ids.length > 1 ? ` · ${panel.ids.length} réservations` : ""}
          </p>
          <p className="mt-1 text-sm text-muted">
            {panel.force
              ? "Cette réservation est annulée ou en échec. L’import reste caché au client."
              : "Le client ne reçoit aucun message. Une réservation déjà réservée ouvre un dossier confirmé, caché."}
          </p>
          <label className="mt-3 flex flex-col gap-1 text-xs font-semibold text-muted">
            Voyageurs à ajouter (facultatif)
            <input
              value={voyageurs}
              onChange={(event) => setVoyageurs(event.target.value)}
              placeholder="Prénom Nom, Prénom Nom"
              className="rounded-xl border border-border bg-white px-3 py-2.5 text-sm font-normal text-[var(--admin-navy)]"
            />
          </label>
          {newClient ? (
            <form onSubmit={createCustomer} className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Prénom(s)
                <input
                  required
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  className="rounded-xl border border-border bg-white px-3 py-2.5 text-sm font-normal text-[var(--admin-navy)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Nom
                <input
                  required
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  className="rounded-xl border border-border bg-white px-3 py-2.5 text-sm font-normal text-[var(--admin-navy)]"
                />
              </label>
              <p className="text-xs text-muted sm:col-span-2">Sans e-mail. Aucune invitation. L’adresse peut être ajoutée plus tard.</p>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <button type="submit" disabled={Boolean(busy)} className="admin-af-btn rounded-md px-3 py-2 text-sm">
                  Créer la fiche
                </button>
                <button type="button" onClick={() => setNewClient(false)} className="rounded-md border border-[#e5e3dc] px-3 py-2 text-sm">
                  Annuler
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPickOpen(true)}
                className="rounded-md border border-[var(--admin-navy)] px-3 py-2 text-sm font-semibold"
              >
                Choisir un client
              </button>
              <button
                type="button"
                onClick={() => setNewClient(true)}
                className="rounded-md border border-[#e5e3dc] px-3 py-2 text-sm font-semibold"
              >
                Nouveau client
              </button>
              <button type="button" onClick={() => setPanel(null)} className="rounded-md px-3 py-2 text-sm text-muted">
                Fermer
              </button>
            </div>
          )}
        </section>
      ) : null}

      {agency ? (
      <CustomerPickDialog
        open={pickOpen}
        customers={customers}
        title="Client du dossier"
        onClose={() => setPickOpen(false)}
        onSelect={chooseCustomer}
        onCreate={() => {
          setPickOpen(false);
          setNewClient(true);
        }}
      />
      ) : null}
      {agency && bookCustomer ? (
        <BookingPickDialog
          open
          customerId={bookCustomer}
          onClose={() => setBookCustomer(null)}
          onSelect={chooseBooking}
        />
      ) : null}
    </div>
  );
}

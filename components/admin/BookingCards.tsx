"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { StayCard } from "@/components/crm/StayCard";
import { stayCardFace } from "@/lib/crm/hotel-arrival";
import { shownPersonName } from "@/lib/crm/identity";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { bookingCardMosaic, type PliantCardRecap } from "@/lib/crm/pliant-booking";
import type { CrmBookingCard } from "@/lib/crm/types";

function cardTransactionLine(card: CrmBookingCard) {
  const bits: string[] = [];
  const count = card.max_transaction_count;
  if (typeof count === "number" && count > 0 && count < 999_999_999) {
    bits.push(count === 1 ? "1 transaction" : `${count.toLocaleString("fr-FR")} transactions`);
  }
  if (typeof card.transaction_limit_cents === "number" && card.transaction_limit_cents > 0) {
    bits.push(`${formatMoney(card.transaction_limit_cents / 100, card.currency || "EUR")} par transaction`);
  }
  return bits.length ? ` · ${bits.join(" · ")}` : "";
}

const fieldClass =
  "w-full rounded-xl border border-[#d9d1c3] bg-[#faf9f6] px-3 py-2.5 text-sm text-[#0B192C] outline-none transition placeholder:text-[#3d4654] focus:border-[#0B192C] focus:bg-white";

export function BookingCards({
  bookingId,
  cards,
  recap = [],
  firstName,
  lastName,
  items = [],
}: {
  bookingId: string;
  cards: CrmBookingCard[];
  recap?: PliantCardRecap[];
  firstName: string;
  lastName: string;
  items?: { id: string; title: string; kind: string }[];
}) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [transactionAmount, setTransactionAmount] = useState("");
  const [produit, setProduit] = useState<"n3d" | "3ds" | "cc">("n3d");
  const [designation, setDesignation] = useState("");
  const [first, setFirst] = useState(firstName);
  const [last, setLast] = useState(lastName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [usageKind, setUsageKind] = useState<"prestation" | "extra">("prestation");
  const [bookingItemId, setBookingItemId] = useState("");

  async function act(cardRowId: string, action: "lock" | "unlock" | "terminate", failure: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/cards`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, itemId: cardRowId }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(json?.error || failure);
        return;
      }
      router.refresh();
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/cards`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "issue",
          amount,
          firstName: first,
          lastName: last,
          designation,
          transactionAmount,
          troisDs: produit === "3ds",
          produit: produit === "cc" ? "commercial_choice" : "travel_3",
          usageKind,
          bookingItemId: usageKind === "prestation" && bookingItemId ? bookingItemId : null,
        }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string; cardConfig?: string; avertissement?: string | null } | null;
      if (!res.ok) {
        setError(json?.error || "La carte n’a pas pu être créée.");
        return;
      }
      const product = json?.cardConfig ? `Carte créée · ${json.cardConfig}` : "Carte créée.";
      setNotice([product, json?.avertissement || ""].filter(Boolean).join(" "));
      setAmount("");
      setTransactionAmount("");
      setDesignation("");
      router.refresh();
    } catch {
      setError("La carte n’a pas pu être créée.");
    } finally {
      setBusy(false);
    }
  }

  const tiles = bookingCardMosaic(cards, recap);
  const issuedById = new Map(cards.map((card) => [card.id, card]));
  const spentByPliant = new Map(recap.map((card) => [card.pliantCardId, card]));

  return (
    <div className="space-y-6">
      <section className="admin-af-card space-y-4 rounded-3xl p-5">
        <div>
          <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Générer une carte</h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--admin-navy)]/70">
            Autant de cartes que le dossier en a besoin. Le produit par défaut est Visa Travel 3 %, sans 3DS : hôtels,
            GDS et la plupart des commerçants voyage. Le 3DS frictionless ne sert que si le commerçant l’exige, par
            exemple Ryanair. Commercial Choice (Visa Commercial Choice Travel) ne part que si on le choisit ici : cette
            carte n’utilise pas le 3DS. Le plafond, le montant de l’achat, le nom de la carte et le titulaire sont ceux
            saisis ici. La carte accepte tous les commerçants, toutes les catégories, toutes les devises et tous les
            pays, jusqu’au plafond en euros. Le produit utilisé s’affiche après la création. La carte est émise sur le
            compte Pliant de l’agence.
          </p>
        </div>
        <form className="space-y-3" onSubmit={submit}>
          <label className="block text-sm text-[var(--admin-navy)]">
            Produit
            <select
              className={`${fieldClass} mt-1`}
              value={produit}
              disabled={busy}
              aria-label="Produit"
              onChange={(event) =>
                setProduit(event.target.value === "3ds" ? "3ds" : event.target.value === "cc" ? "cc" : "n3d")
              }
            >
              <option value="n3d">Visa Travel 3 % sans 3DS (défaut)</option>
              <option value="3ds">Visa Travel 3 % — 3DS frictionless, si le commerçant l’exige (ex. Ryanair)</option>
              <option value="cc">Commercial Choice</option>
            </select>
          </label>
          <label className="block text-sm text-[var(--admin-navy)]">
            Usage
            <select
              className={`${fieldClass} mt-1`}
              value={usageKind}
              disabled={busy}
              aria-label="Usage de la carte"
              onChange={(event) => setUsageKind(event.target.value === "extra" ? "extra" : "prestation")}
            >
              <option value="prestation">Prestation — le débit est un coût, sans vente</option>
              <option value="extra">Extra — le débit crée une dépense à valider</option>
            </select>
          </label>
          {usageKind === "prestation" && items.length ? (
            <label className="block text-sm text-[var(--admin-navy)]">
              Carte du séjour
              <select
                className={`${fieldClass} mt-1`}
                value={bookingItemId}
                disabled={busy}
                aria-label="Carte prestation"
                onChange={(event) => setBookingItemId(event.target.value)}
              >
                <option value="">Montant du séjour</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="block text-sm text-[var(--admin-navy)]">
            Nom de la carte
            <input
              className={`${fieldClass} mt-1`}
              value={designation}
              disabled={busy}
              required
              maxLength={40}
              aria-label="Nom de la carte"
              onChange={(event) => setDesignation(event.target.value)}
            />
            <span className="mt-1 block text-xs text-[var(--admin-navy)]/60">
              Affiché sur la carte et dans Pliant. 40 caractères.
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-[var(--admin-navy)]">
              Plafond (€)
              <input
                className={`${fieldClass} mt-1`}
                inputMode="decimal"
                value={amount}
                disabled={busy}
                required
                aria-label="Plafond en euros"
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="block text-sm text-[var(--admin-navy)]">
              Montant de l’achat (€)
              <input
                className={`${fieldClass} mt-1`}
                inputMode="decimal"
                value={transactionAmount}
                disabled={busy}
                required
                aria-label="Montant de l’achat"
                onChange={(event) => setTransactionAmount(event.target.value)}
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-[var(--admin-navy)]">
              Nom
              <input
                className={`${fieldClass} mt-1`}
                value={last}
                disabled={busy}
                required
                aria-label="Nom sur la carte"
                onChange={(event) => setLast(event.target.value)}
              />
            </label>
            <label className="block text-sm text-[var(--admin-navy)]">
              Prénom
              <input
                className={`${fieldClass} mt-1`}
                value={first}
                disabled={busy}
                required
                aria-label="Prénom sur la carte"
                onChange={(event) => setFirst(event.target.value)}
              />
            </label>
          </div>
          <button
            type="submit"
            className="rounded-full bg-[#0B192C] px-4 py-2 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
            disabled={busy}
          >
            {busy ? "Génération…" : "Générer la carte"}
          </button>
          {notice ? <p className="text-sm text-[var(--admin-navy)]">{notice}</p> : null}
        </form>
      </section>
      {tiles.length ? (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] items-start gap-4">
            {tiles.map((slot) => {
              if (slot.source === "issued") {
                const card = issuedById.get(slot.id);
                if (!card) return null;
                const spent = spentByPliant.get(card.pliant_card_id);
                return (
                  <li key={card.id} className="admin-af-card min-w-0 space-y-3 rounded-3xl p-5">
                    <div>
                      <p className="font-display text-lg font-extrabold tracking-tight text-[var(--admin-navy)]">{card.label}</p>
                      <p className="text-sm text-[var(--admin-navy)]/70">
                        {formatMoney(card.limit_cents / 100, card.currency || "EUR")}
                        {cardTransactionLine(card)}
                        {" · "}du {formatDateFr(card.valid_from)} au {formatDateFr(card.valid_to)}
                        {spent ? ` · Dépensé ${formatMoney(spent.spentCents / 100, spent.currency)}` : ""}
                        {card.status === "locked" ? " · bloquée" : ""}
                      </p>
                    </div>
                    <StayCard
                      personal
                      title={card.label}
                      face={stayCardFace({
                        itemId: card.id,
                        hotel: "",
                        holder: shownPersonName(card),
                        last4: card.last4,
                        closed: false,
                      })}
                      revealUrl={`/api/admin/bookings/${bookingId}/cards`}
                      locked={card.status === "locked"}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-full border border-[#0B192C] px-4 py-2 text-sm font-semibold text-[#0B192C] disabled:opacity-60"
                        onClick={() =>
                          void act(
                            card.id,
                            card.status === "locked" ? "unlock" : "lock",
                            card.status === "locked" ? "Pliant n’a pas débloqué la carte." : "Pliant n’a pas bloqué la carte."
                          )
                        }
                      >
                        {card.status === "locked" ? "Débloquer la carte" : "Bloquer la carte"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-full border border-[#8a3b2b] px-4 py-2 text-sm font-semibold text-[#8a3b2b] disabled:opacity-60"
                        onClick={() => {
                          if (!window.confirm("Supprimer cette carte ? Elle ne pourra plus payer.")) return;
                          void act(card.id, "terminate", "Pliant n’a pas supprimé la carte.");
                        }}
                      >
                        Supprimer la carte
                      </button>
                    </div>
                  </li>
                );
              }
              const card = spentByPliant.get(slot.pliantCardId);
              if (!card) return null;
              return (
                <li key={card.pliantCardId} className="admin-af-card min-w-0 space-y-3 rounded-3xl p-5">
                  <div>
                    <p className="font-display text-lg font-extrabold tracking-tight text-[var(--admin-navy)]">{card.label}</p>
                    <p className="text-sm text-[var(--admin-navy)]/70">
                      {card.ceilingCents != null
                        ? `Plafond ${formatMoney(card.ceilingCents / 100, card.currency)} · `
                        : null}
                      Dépensé {formatMoney(card.spentCents / 100, card.currency)}
                    </p>
                  </div>
                  <StayCard
                    personal
                    title={card.label}
                    pliantCardId={card.pliantCardId}
                    face={stayCardFace({
                      itemId: card.pliantCardId,
                      hotel: "",
                      holder: shownPersonName({ first_name: firstName, last_name: lastName }),
                      last4: card.last4,
                      closed: false,
                    })}
                    revealUrl={`/api/admin/bookings/${bookingId}/cards`}
                  />
                </li>
              );
            })}
          </ul>
          {recap.length ? (
            <p className="text-sm text-[var(--admin-navy)]/70">Le détail des débits est plus haut, dans Argent.</p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-[var(--admin-navy)]/70">Aucune carte sur ce dossier.</p>
      )}
      {error ? <p className="text-sm text-[#8a3b2b]">{error}</p> : null}
    </div>
  );
}

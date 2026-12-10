"use client";

import { useState, type FormEvent } from "react";
import { ProviderRates } from "@/components/hotel/ProviderRates";
import { HotelBenefits } from "@/components/crm/HotelBenefits";
import { addIsoDays, parisTodayIso } from "@/lib/crm/dates";
import type { ClientCompareRate } from "@/lib/crm/hotel-search";
import { ExpediaFacts } from "@/components/hotel/ExpediaFacts";
import { stayFacts } from "@/lib/crm/expedia/facts";
import { EXPEDIA_AGENT_TERMS_URL } from "@/lib/crm/expedia/legal";
import { formatMoney } from "@/lib/crm/money";

type DeskRate = ClientCompareRate & { provider?: string; bookable?: boolean; hold?: string };

type DeskHotel = {
  hotelKey: string;
  name: string;
  city: string;
  photo: string | null;
  stars: number | null;
  sellCents: number;
  currency: string;
  benefits: string[];
  compares: DeskRate[];
};

type Review = { leName: string; expediaName: string; city: string; confidence: number };

type Source = { provider: string; ok: boolean; message?: string };

export function HotelCompareDesk({ expediaEnabled }: { expediaEnabled: boolean }) {
  const today = parisTodayIso();
  const [destination, setDestination] = useState("");
  const [checkIn, setCheckIn] = useState(() => addIsoDays(today, 21));
  const [checkOut, setCheckOut] = useState(() => addIsoDays(today, 24));
  const [adults, setAdults] = useState(2);
  const [roomsCount, setRoomsCount] = useState(1);
  const [childAge, setChildAge] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [hotels, setHotels] = useState<DeskHotel[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [hold, setHold] = useState<DeskRate | null>(null);
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [emailVoyageur, setEmailVoyageur] = useState("");
  const [telephone, setTelephone] = useState("");
  const [pays, setPays] = useState("FR");
  const [codePostal, setCodePostal] = useState("92300");
  const [agentTerms, setAgentTerms] = useState(false);
  const [packageAck, setPackageAck] = useState(false);
  const [booking, setBooking] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    itineraryId: string;
    hotel: string;
    total: string;
    currency: string;
    cancellation: string;
    email: string;
    emailSent: boolean;
    annuler: string | null;
  } | null>(null);

  async function onSearch(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNote("");
    setHotels([]);
    setReviews([]);
    try {
      const response = await fetch("/api/admin/hotels/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          destination,
          city: destination,
          checkIn,
          checkOut,
          rooms: Array.from({ length: Math.min(4, Math.max(1, roomsCount)) }, () => ({
            adults,
            children: childAge === "" ? [] : [{ age: Number(childAge) }],
          })),
          screen: window.matchMedia("(max-width: 767px)").matches ? "mobile" : "desktop",
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        hotels?: DeskHotel[];
        reviews?: Review[];
        sources?: Source[];
      } | null;
      if (!response.ok) {
        setNote(payload?.error || "La recherche n’a pas abouti.");
        return;
      }
      setHotels(payload?.hotels || []);
      setReviews(payload?.reviews || []);
      setSources(payload?.sources || []);
      if (!(payload?.hotels || []).length) setNote("Aucun hôtel pour ces dates.");
    } catch {
      setNote("La recherche n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  }

  async function reserve(event: FormEvent) {
    event.preventDefault();
    if (!hold?.hold) return;
    setBooking(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/expedia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "reserver",
          hold: hold.hold,
          prenom,
          nom,
          email: emailVoyageur,
          telephone,
          pays,
          codePostal,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        itineraryId?: string;
        hotel?: string;
        total?: string;
        currency?: string;
        cancellation?: string;
        email?: string;
        emailSent?: boolean;
        annuler?: string | null;
      } | null;
      if (!response.ok || !payload?.itineraryId) {
        setNote(payload?.error || "La réservation n’a pas abouti.");
        return;
      }
      setConfirmation({
        itineraryId: payload.itineraryId,
        hotel: payload.hotel || hold.label,
        total: payload.total || "",
        currency: payload.currency || "EUR",
        cancellation: payload.cancellation || hold.cancellation,
        email: payload.email || "",
        emailSent: Boolean(payload.emailSent),
        annuler: payload.annuler || null,
      });
      setHold(null);
    } catch {
      setNote("La réservation n’a pas abouti.");
    } finally {
      setBooking(false);
    }
  }

  async function cancelStay() {
    if (!confirmation?.annuler) return;
    setBooking(true);
    try {
      const response = await fetch("/api/admin/hotels/expedia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "annuler", hold: confirmation.annuler }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setNote(payload?.error || "L’annulation n’a pas abouti.");
        return;
      }
      setConfirmation({ ...confirmation, annuler: null, cancellation: "Annulée." });
    } finally {
      setBooking(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSearch} className="grid gap-3 rounded-2xl border border-[#e5e3dc] bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Destination</span>
          <input
            value={destination}
            onChange={(event) => setDestination(event.target.value)}
            required
            minLength={2}
            className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3 text-[#0B192C]"
            placeholder="Paris"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Arrivée</span>
          <input type="date" value={checkIn} onChange={(event) => setCheckIn(event.target.value)} required className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Départ</span>
          <input type="date" value={checkOut} onChange={(event) => setCheckOut(event.target.value)} required className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Adultes</span>
          <input
            type="number"
            min={1}
            max={6}
            value={adults}
            onChange={(event) => setAdults(Number(event.target.value))}
            className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Chambres</span>
          <input type="number" min={1} max={4} value={roomsCount} onChange={(event) => setRoomsCount(Number(event.target.value))} className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-rooms="1" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Âge enfant</span>
          <input value={childAge} onChange={(event) => setChildAge(event.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="vide si aucun" className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-child="1" />
        </label>
        <div className="sm:col-span-2 lg:col-span-5">
          <button
            type="submit"
            disabled={busy}
            className="h-11 rounded-full bg-[#0B192C] px-5 text-sm font-semibold text-[#C5A880] disabled:opacity-60"
          >
            {busy ? "Recherche…" : "Rechercher"}
          </button>
          {expediaEnabled ? (
            <>
          <p className="mt-2 text-sm text-[#5c5348]">
            Une barre pour Little Emperors, RateHawk et Expedia. Le total affiché est celui du fournisseur. Un tarif package est un seul prix : l’hôtel n’y est pas détaillé.
          </p>
          <label className="mt-3 flex items-start gap-2 text-sm text-[#0B192C]">
            <input type="checkbox" name="package-transport" checked={packageAck} onChange={(event) => setPackageAck(event.target.checked)} className="mt-1" data-expedia-package-ack="1" />
            <span>
              Tarif package : je confirme qu’un transport approuvé est vendu avec l’hôtel.
            </span>
          </label>
          <p className="mt-2 text-xs text-[#5c5348]">
            Carte du voyageur (B2C) : authentification 3DS / DSP2 avant le débit. Les instructions d’arrivée figurent sur la carte et sur la confirmation, avec l’identifiant de dossier et reservations@travelba.fr.
          </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-[#5c5348]">Une barre pour Little Emperors et RateHawk. Le total affiché est celui du fournisseur.</p>
          )}
        </div>
      </form>
      {note ? <p className="text-sm text-[#0B192C]">{note}</p> : null}
      {sources.length ? (
        <ul className="flex flex-wrap gap-2 text-xs text-[#5c5348]">
          {sources.map((source) => (
            <li key={source.provider} className="rounded-full bg-[#f4efe6] px-3 py-1">
              {source.provider === "expedia" ? "Expedia" : source.provider === "ratehawk" ? "RateHawk" : "Little Emperors"}
              {source.ok ? "" : source.message ? ` · ${source.message}` : " · indisponible"}
            </li>
          ))}
        </ul>
      ) : null}
      {reviews.length ? (
        <section className="rounded-2xl border border-[#e7c98a] bg-[#fbf6ee] p-4">
          <h2 className="text-sm font-semibold text-[#0B192C]">Correspondances à vérifier</h2>
          <ul className="mt-2 space-y-1 text-sm text-[#3d3428]">
            {reviews.map((review) => (
              <li key={`${review.leName}-${review.expediaName}`}>
                {review.leName} et {review.expediaName}
                {review.city ? ` · ${review.city}` : ""} · score {review.confidence}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {hold?.hold ? (
        <form onSubmit={reserve} className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <h2 className="text-sm font-semibold text-[#0B192C]">Réserver chez Expedia — {hold.label}</h2>
          <p className="mt-1 text-sm text-[#5c5348]">
            Carte de test, test.ean.com. La confirmation part à l’adresse du voyageur.{" "}
            <a className="underline" href={EXPEDIA_AGENT_TERMS_URL} target="_blank" rel="noreferrer">
              Conditions Expedia
            </a>
            .
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Prénom
              <input value={prenom} onChange={(event) => setPrenom(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
            </label>
            <label className="text-sm">
              Nom
              <input value={nom} onChange={(event) => setNom(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
            </label>
            <label className="text-sm sm:col-span-2">
              E-mail du voyageur
              <input type="email" value={emailVoyageur} onChange={(event) => setEmailVoyageur(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
            </label>
          </div>
          <ExpediaFacts
            audience="agent"
            facts={stayFacts({
              total: (hold.sellCents / 100).toFixed(2),
              currency: hold.currency,
              baseCents: hold.baseCents,
              taxesCents: hold.taxesCents,
              salesTaxCents: hold.salesTaxCents,
              dueCents: hold.dueAtPropertyCents,
              bed: hold.bed,
              checkIn: hold.checkIn,
              packaged: hold.packaged,
              merchant: hold.merchant,
              cancellation: hold.cancellation,
            })}
          />
          <label className="mt-3 flex items-start gap-2 text-sm text-[#0B192C]">
            <input type="checkbox" checked={agentTerms} onChange={(event) => setAgentTerms(event.target.checked)} className="mt-1" data-expedia-agent-terms="1" required />
            <span>
              J’accepte les{" "}
              <a className="underline" href={EXPEDIA_AGENT_TERMS_URL} target="_blank" rel="noreferrer">
                conditions agents Expedia
              </a>
              .
            </span>
          </label>
          {hold.packaged ? (
            <label className="mt-2 flex items-start gap-2 text-sm text-[#0B192C]">
              <input type="checkbox" checked={packageAck} onChange={(event) => setPackageAck(event.target.checked)} required className="mt-1" />
              <span>Tarif package : un transport approuvé est vendu avec l’hôtel.</span>
            </label>
          ) : null}
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              Téléphone
              <input value={telephone} onChange={(event) => setTelephone(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-phone="1" />
            </label>
            <label className="text-sm">
              Pays
              <input value={pays} onChange={(event) => setPays(event.target.value.toUpperCase().slice(0, 2))} required maxLength={2} className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-country="1" />
            </label>
            <label className="text-sm">
              Code postal
              <input value={codePostal} onChange={(event) => setCodePostal(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-postal="1" />
            </label>
          </div>
          <button type="submit" disabled={booking || !agentTerms || (Boolean(hold.packaged) && !packageAck)} className="mt-3 h-11 rounded-full bg-[#0B192C] px-5 text-sm font-semibold text-[#C5A880] disabled:opacity-60">
            {booking ? "Réservation…" : "Confirmer la réservation"}
          </button>
        </form>
      ) : null}
      {confirmation ? (
        <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4" data-expedia-voucher="1">
          <h2 className="text-sm font-semibold text-[#0B192C]">Confirmation</h2>
          <p className="mt-2 text-sm text-[#0B192C]">{confirmation.hotel}</p>
          <p className="text-sm text-[#0B192C]">Itinerary ID {confirmation.itineraryId}</p>
          <p className="text-sm text-[#0B192C]">{confirmation.total} {confirmation.currency}</p>
          <p className="mt-1 text-sm text-[#3d3428]">{confirmation.cancellation}</p>
          <p className="mt-1 text-sm text-[#0B192C]">Pour annuler, utilisez le bouton ou écrivez à reservations@travelba.fr.</p>
          {hold ? (
            <div className="mt-2">
              <ExpediaFacts
                audience="agent"
                facts={stayFacts({
                  total: confirmation.total,
                  currency: confirmation.currency,
                  baseCents: hold.baseCents,
                  taxesCents: hold.taxesCents,
                  salesTaxCents: hold.salesTaxCents,
                  dueCents: hold.dueAtPropertyCents,
                  bed: hold.bed,
                  checkIn: hold.checkIn,
                  packaged: hold.packaged,
                  merchant: hold.merchant,
                  cancellation: confirmation.cancellation,
                })}
              />
            </div>
          ) : null}
          <p className="mt-1 text-sm text-[#5c5348]">
            {confirmation.emailSent
              ? `E-mail envoyé à ${confirmation.email}.`
              : "L’e-mail n’est pas parti. Sur ce Preview, il part quand RESEND_PREVIEW_API_KEY est posée."}
          </p>
          {confirmation.annuler ? (
            <button type="button" onClick={() => void cancelStay()} disabled={booking} className="mt-3 h-10 rounded-full border border-[#0B192C] px-4 text-sm font-semibold text-[#0B192C]">
              Annuler
            </button>
          ) : null}
        </section>
      ) : null}
      <ul className="space-y-4">
        {hotels.map((hotel) => (
          <li key={hotel.hotelKey} className="overflow-hidden rounded-2xl border border-[#e5e3dc] bg-white">
            <div className="flex gap-3 p-4">
              {hotel.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- photo fournisseur https, hors next/image
                <img src={hotel.photo} alt="" referrerPolicy="no-referrer" className="h-20 w-24 shrink-0 rounded-xl object-cover" />
              ) : (
                <div className="h-20 w-24 shrink-0 rounded-xl bg-[#0B192C]" />
              )}
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-[#0B192C]">{hotel.name}</h2>
                <p className="text-sm text-[#5c5348]">
                  {hotel.city}
                  {hotel.stars ? ` · ${hotel.stars} étoiles` : ""}
                </p>
                {hotel.compares.length < 2 ? (
                  <p className="mt-1 text-sm font-medium text-[#0B192C]">{formatMoney(hotel.sellCents / 100, hotel.currency)} TTC</p>
                ) : null}
              </div>
            </div>
            <ProviderRates
              audience="agent"
              rates={hotel.compares}
              onBook={(rate) => {
                setConfirmation(null);
                setHold(rate as DeskRate);
              }}
            />
            {hotel.benefits.length ? (
              <div className="px-4 pb-4">
                <HotelBenefits lines={hotel.benefits} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

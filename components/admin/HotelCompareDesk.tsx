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
import { PHOTOGRAPHED_CITIES } from "@/lib/crm/cover-coords";
import { useRouter } from "next/navigation";

type DeskBed = { label: string; hold?: string };
type DeskRate = ClientCompareRate & { provider?: string; bookable?: boolean; hold?: string; beds?: DeskBed[] };

type RoomDraft = { adults: number; children: string[] };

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
  const [purpose, setPurpose] = useState<"loisirs" | "affaires">("loisirs");
  const [payment, setPayment] = useState<"hotel" | "prepaye">("hotel");
  const [includePackage, setIncludePackage] = useState(false);
  const [rooms, setRooms] = useState<RoomDraft[]>([{ adults: 2, children: [] }]);
  const [dossier, setDossier] = useState("");
  const router = useRouter();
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
          rooms: rooms.map((room) => ({
            adults: room.adults,
            children: room.children.filter((age) => age !== "").map((age) => ({ age: Number(age) })),
          })),
          purpose,
          payment,
          includePackage,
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
          conditionsAgents: true,
          dossier,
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
      const confirmation = {
        itineraryId: payload.itineraryId,
        hotel: payload.hotel || hold.label,
        total: payload.total || "",
        currency: payload.currency || "EUR",
        cancellation: payload.cancellation || hold.cancellation,
        email: payload.email || "",
        emailSent: Boolean(payload.emailSent),
        annuler: payload.annuler || null,
        dossier,
        facts: stayFacts({
          total: payload.total || (hold.sellCents / 100).toFixed(2),
          currency: payload.currency || hold.currency,
          baseCents: hold.baseCents,
          taxesCents: hold.taxesCents,
          salesTaxCents: hold.salesTaxCents,
          dueCents: hold.dueAtPropertyCents,
          dueLabel: hold.dueAtPropertyLabel,
          payNowCents: hold.payNowCents,
          payLaterCents: hold.payLaterCents,
          bed: hold.bed,
          checkIn: hold.checkIn,
          packaged: hold.packaged,
          merchant: hold.merchant,
          cancellation: payload.cancellation || hold.cancellation,
        }),
      };
      sessionStorage.setItem("tba-expedia-confirmation", JSON.stringify(confirmation));
      setConfirmation(confirmation);
      setHold(null);
      router.push(`/admin/hotels/confirmation?id=${encodeURIComponent(payload.itineraryId)}`);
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
            list="villes-agence"
          />
          <datalist id="villes-agence">
            {PHOTOGRAPHED_CITIES.map((city) => (
              <option key={city.key} value={city.key.charAt(0).toUpperCase() + city.key.slice(1)} />
            ))}
          </datalist>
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
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Motif</span>
          <select value={purpose} onChange={(event) => setPurpose(event.target.value === "affaires" ? "affaires" : "loisirs")} className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-purpose="1">
            <option value="loisirs">Loisirs</option>
            <option value="affaires">Affaires</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Paiement</span>
          <select value={payment} onChange={(event) => setPayment(event.target.value === "prepaye" ? "prepaye" : "hotel")} className="h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-payment="1">
            <option value="hotel">Paiement à l’hôtel</option>
            <option value="prepaye">Prépayé</option>
          </select>
        </label>
        <div className="sm:col-span-2 lg:col-span-5 space-y-3">
          {rooms.map((room, index) => (
            <div key={index} className="grid gap-3 sm:grid-cols-3" data-expedia-room={index + 1}>
              <p className="sm:col-span-3 text-xs font-semibold uppercase tracking-[0.08em] text-[#8c7352]">Chambre {index + 1}</p>
              <label className="block text-sm">
                Adultes
                <input type="number" min={1} max={8} value={room.adults} onChange={(event) => setRooms((current) => current.map((item, at) => at === index ? { ...item, adults: Number(event.target.value) } : item))} className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
              </label>
              <label className="block text-sm sm:col-span-2">
                Âges des enfants
                <span className="mt-1 flex flex-wrap gap-2">
                  {room.children.map((age, childIndex) => (
                    <input key={childIndex} value={age} inputMode="numeric" aria-label={`Âge enfant ${childIndex + 1}`} onChange={(event) => setRooms((current) => current.map((item, at) => at === index ? { ...item, children: item.children.map((value, slot) => slot === childIndex ? event.target.value.replace(/\D/g, "").slice(0, 2) : value) } : item))} className="h-11 w-20 rounded-xl border border-[#e5e3dc] px-3" data-expedia-child="1" />
                  ))}
                  <button type="button" className="h-11 rounded-full border border-[#e5e3dc] px-3 text-sm" onClick={() => setRooms((current) => current.map((item, at) => at === index && item.children.length < 6 ? { ...item, children: [...item.children, ""] } : item))}>Ajouter un enfant</button>
                </span>
              </label>
            </div>
          ))}
          <button type="button" className="text-sm font-semibold text-[#0B192C] underline" data-expedia-rooms="1" onClick={() => setRooms((current) => current.length < 8 ? [...current, { adults: 2, children: [] }] : current)}>Ajouter une chambre</button>
        </div>
        <div className="sm:col-span-2 lg:col-span-5">
          <button
            type="submit"
            disabled={busy}
            className="h-11 rounded-full bg-[#0B192C] px-5 text-sm font-semibold text-[#C5A880] disabled:opacity-60"
          >
            {busy ? "Recherche…" : "Rechercher"}
          </button>
          <p className="mt-2 text-sm text-[#5c5348]" data-expedia-nights="1">
            {(() => {
              const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
              return Number.isFinite(nights) && nights > 0 ? `${nights} nuit${nights > 1 ? "s" : ""}. ` : "";
            })()}
            Le total affiché est celui du fournisseur, taxes comprises. Les frais à régler sur place sont à part.
          </p>
          {expediaEnabled ? (
            <label className="mt-3 flex items-start gap-2 text-sm text-[#0B192C]">
              <input type="checkbox" checked={includePackage} onChange={(event) => setIncludePackage(event.target.checked)} className="mt-1" data-expedia-include-package="1" />
              <span>Inclure les tarifs package. L’acceptation du transport se fait au moment de réserver.</span>
            </label>
          ) : null}
          <details className="mt-3 text-xs text-[#5c5348]">
            <summary>Détail technique</summary>
            Affaires et paiement à l’hôtel : 616818. Loisirs et paiement à l’hôtel : 616819. Prépayé ou package : 616820. Les profils du site et de l’application ne sont pas proposés ici.
          </details>
        </div>
      </form>
      {note ? <p className="text-sm text-[#0B192C]">{note}</p> : null}
      {sources.length ? (
        <ul className="flex flex-wrap gap-2 text-xs text-[#5c5348]">
          {sources.map((source) => (
            <li key={source.provider} className="rounded-full bg-[#f4efe6] px-3 py-1">
              {source.provider === "expedia" ? "Partenaire" : source.provider === "ratehawk" ? "RateHawk" : "Little Emperors"}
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
          <h2 className="text-sm font-semibold text-[#0B192C]">Réserver — {hold.label}</h2>
          <p className="mt-1 text-sm text-[#5c5348]">
            Essai sur l’environnement de test. La confirmation part à l’adresse du voyageur.{" "}
            <a className="underline" href={EXPEDIA_AGENT_TERMS_URL} target="_blank" rel="noreferrer">
              Conditions agents
            </a>
            .
          </p>
          {hold.beds && hold.beds.length > 1 ? (
            <fieldset className="mt-3 space-y-2" data-expedia-beds="1">
              <legend className="text-sm font-semibold text-[#0B192C]">Type de lit</legend>
              <p className="text-xs text-[#5c5348]">Chaque choix interroge le fournisseur. C’est une demande, soumise à disponibilité.</p>
              {hold.beds.map((bed) => (
                <label key={bed.label} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="lit" className="mt-1" checked={hold.bed === bed.label} onChange={() => bed.hold && setHold({ ...hold, hold: bed.hold, bed: bed.label })} />
                  <span>{bed.label}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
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
              dueLabel: hold.dueAtPropertyLabel,
              payNowCents: hold.payNowCents,
              payLaterCents: hold.payLaterCents,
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
                conditions agents
              </a>
              .
            </span>
          </label>
          {hold.packaged ? (
            <label className="mt-2 flex items-start gap-2 text-sm text-[#0B192C]">
              <input type="checkbox" checked={packageAck} onChange={(event) => setPackageAck(event.target.checked)} required className="mt-1" data-expedia-package-ack="1" />
              <span>Tarif package : un transport approuvé est vendu avec l’hôtel, sur le dossier du client.</span>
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
            <label className="text-sm sm:col-span-2">
              Dossier du client
              <input value={dossier} onChange={(event) => setDossier(event.target.value.toUpperCase())} placeholder="TB-2026-0001" className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-dossier="1" />
              <span className="mt-1 block text-xs text-[#5c5348]">Le vol, le train ou le transfert de ce dossier s’ajoute au total de l’hôtel.</span>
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
          <p className="text-sm text-[#0B192C]">Dossier fournisseur {confirmation.itineraryId}</p>
          <p className="text-sm text-[#0B192C]">{formatMoney(Number(confirmation.total) || 0, confirmation.currency || "EUR")}</p>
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

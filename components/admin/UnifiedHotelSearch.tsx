"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookingPickDialog } from "@/components/admin/BookingPickDialog";
import { ExpediaRatePanel } from "@/components/admin/ExpediaRatePanel";
import { LittleEmperorsBookingPanel } from "@/components/admin/LittleEmperorsBookingPanel";
import { UnifiedHotelFilters } from "@/components/admin/UnifiedHotelFilters";
import { UnifiedHotelMap } from "@/components/admin/UnifiedHotelMap";
import { UnifiedHotelOmnibox } from "@/components/admin/UnifiedHotelOmnibox";
import { BusyBar } from "@/components/crm/BusyBar";
import { DateFrInput, Field, fieldControlClass } from "@/components/crm/fields";
import { Icon } from "@/components/crm/icons";
import { StatusChip } from "@/components/crm/ui";
import { parisTodayIso } from "@/lib/crm/dates";
import { detectDeskQuery, type DeskQueryIntent } from "@/lib/crm/hotel-providers/desk-suggest";
import type { ExpediaDeskView } from "@/lib/crm/expedia/desk";
import { RH_3DS_STORAGE, type ThreeDsChallenge } from "@/lib/crm/ratehawk/three-ds";
import {
  applyDeskFilters,
  DEFAULT_DESK_FILTERS,
  deskFiltersAreDefault,
  deskStarsLabel,
  rateHasBreakfast,
  type DeskFilters,
  type DeskSort,
} from "@/lib/crm/hotel-providers/desk-filters";
import {
  commissionText,
  formatComparedNet,
  formatDeskCancellationLabel,
  formatDeskHotelAddress,
  providerLabel,
  providerStatusLabel,
  searchRequestFromForm,
  type SearchRoomDraft,
} from "@/lib/crm/hotel-providers/desk-view";
import {
  hotelRoomsCacheKey,
  mergeFullHotelRates,
  needsFullHotelRooms,
  ratehawkIdsForRooms,
  type RoomsStayKey,
} from "@/lib/crm/hotel-providers/unified-rooms-view";

type RateRow = {
  source: string;
  providerHotelId: string;
  roomName: string;
  board: { code?: string; label: string };
  cancellation: { text: string; refundable: boolean; freeUntil: string | null };
  netCents: number;
  currency: string;
  eurCents?: number | null;
  commission: { amountCents: number | null; percent: number | null } | null;
  commissionLabel: string | null;
  roomImages?: string[];
  roomDescription?: string | null;
  roomAmenities?: string[];
  perks?: string[];
  expedia?: ExpediaDeskView | null;
  jeton?: string | null;
  reservable?: boolean;
  reservationMotif?: string | null;
  linkStatus?: "confirmed" | "proposed" | null;
  aVerifier?: boolean;
};

type HotelRow = {
  canonical: {
    id: string;
    name: string;
    city: string;
    address?: string | null;
    countryCode?: string | null;
    stars?: number | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  names?: string[];
  providers: string[];
  rates: RateRow[];
  lien: string;
  aVerifier?: boolean;
  providerIds?: { ratehawk?: string[]; little_emperors?: string[]; expedia?: string[] };
  ratehawkRoomsComplete?: boolean;
  littleEmperorsRoomsComplete?: boolean;
  imageUrl?: string | null;
  images?: string[];
  description?: string | null;
};

type RoomsLoad = {
  status: "idle" | "loading" | "ready" | "error";
  error?: string;
};

type ProviderRow = { provider: string; status: string; message: string | null; rateCount: number; durationMs?: number };

type SearchResponse = {
  hotels?: HotelRow[];
  providers?: ProviderRow[];
  consignation?: string | null;
  catalogue?: { ok: boolean; message?: string };
  devisesSeparees?: boolean;
  coords?: { lat: number; lng: number } | null;
  coordsSource?: string;
  error?: string;
};

function plusDays(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function emptyRoom(): SearchRoomDraft {
  return { adults: 2, ages: [] };
}

function hotelPlace(hotel: HotelRow) {
  return formatDeskHotelAddress({
    address: hotel.canonical.address,
    city: hotel.canonical.city,
    countryCode: hotel.canonical.countryCode,
  });
}

function nightsBetween(checkIn: string, checkOut: string) {
  const start = Date.parse(`${checkIn}T12:00:00Z`);
  const end = Date.parse(`${checkOut}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function staySummary(input: { count: number; place: string; checkIn: string; checkOut: string; adults: number }) {
  const nights = nightsBetween(input.checkIn, input.checkOut);
  const hotels = `${input.count} hôtel${input.count > 1 ? "s" : ""}`;
  const where = input.place ? ` à ${input.place}` : "";
  const nightLabel = nights ? ` · ${nights} nuit${nights > 1 ? "s" : ""}` : "";
  const guests = ` · ${input.adults} adulte${input.adults > 1 ? "s" : ""}`;
  return `${hotels}${where}${nightLabel}${guests}`;
}

function durationLabel(ms: number | undefined) {
  if (ms == null || ms < 0) return "";
  const text = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(ms / 1000);
  return ` · ${text} s`;
}

function RatehawkReserve({ rate }: { rate: RateRow }) {
  const [open, setOpen] = useState(false);
  const [dossier, setDossier] = useState("");
  const [dossierLabel, setDossierLabel] = useState("");
  const [pickDossier, setPickDossier] = useState(false);
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [telephone, setTelephone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState("");
  const [increased, setIncreased] = useState(false);
  const [priceNote, setPriceNote] = useState("");
  const [order, setOrder] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [paiement, setPaiement] = useState<"depot" | "carte">("depot");
  const [numero, setNumero] = useState("");
  const [mois, setMois] = useState("");
  const [annee, setAnnee] = useState("");
  const [titulaire, setTitulaire] = useState("");
  const [cvc, setCvc] = useState("");
  const [threeDs, setThreeDs] = useState<ThreeDsChallenge | null>(null);
  const bankRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!threeDs || !bankRef.current) return;
    if (!threeDs.action_url.startsWith("https://")) return;
    bankRef.current.submit();
  }, [threeDs]);

  if (rate.source !== "ratehawk") return null;
  if (!rate.reservable || !rate.jeton) {
    if (!rate.reservationMotif) return null;
    return (
      <button type="button" disabled className="rounded-full border border-[var(--border)] px-3 py-1 text-xs text-muted" title={rate.reservationMotif}>
        Réserver
      </button>
    );
  }

  async function prepare() {
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/recherche/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jeton: rate.jeton }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string; jeton?: string; prix?: { increased?: boolean; after?: number } } | null;
      if (!response.ok || !json?.jeton) {
        setNote(json?.error || "La pré-réservation a échoué.");
        return;
      }
      setQuote(json.jeton);
      setIncreased(Boolean(json.prix?.increased));
      setPriceNote(json.prix?.increased ? `Le prix est passé à ${json.prix.after} €. Confirmez-le pour réserver.` : "Le prix est inchangé.");
    } catch {
      setNote("La pré-réservation a échoué.");
    } finally {
      setBusy(false);
    }
  }

  function clearCard() {
    setNumero("");
    setMois("");
    setAnnee("");
    setTitulaire("");
    setCvc("");
  }

  async function book() {
    setBusy(true);
    setNote("");
    setBookingId("");
    const payload: Record<string, unknown> = { jeton: quote, dossier, prenom, nom, telephone, prixAccepte: increased };
    if (paiement === "carte") {
      payload.paiement = "now";
      payload.carte = { numero, mois, annee, titulaire, cvc };
      clearCard();
    }
    try {
      const response = await fetch("/api/admin/hotels/recherche/book", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await response.json().catch(() => null)) as {
        error?: string;
        partner_order_id?: string;
        status?: string;
        bookingId?: string;
        booking_id?: string;
        three_ds?: ThreeDsChallenge | null;
      } | null;
      if (json?.three_ds?.action_url && json.partner_order_id) {
        window.sessionStorage.setItem(RH_3DS_STORAGE, json.partner_order_id);
        setOrder(json.partner_order_id);
        setNote("Redirection vers la banque pour confirmer le paiement.");
        setThreeDs(json.three_ds);
        return;
      }
      if (!json?.partner_order_id) {
        setNote(json?.error || "La réservation a échoué.");
        return;
      }
      setOrder(json.partner_order_id);
      setBookingId(json.bookingId || json.booking_id || "");
      if (json.status === "price_increase") {
        setNote(paiement === "carte" ? `${json.error || "Le prix a augmenté."} Saisissez à nouveau la carte pour confirmer.` : json.error || "Le prix a augmenté.");
        return;
      }
      setNote(json.status === "success" ? "Réservation confirmée. Le prix de vente reste à saisir dans le dossier." : "Réservation lancée. Le prix de vente reste à saisir dans le dossier.");
    } catch {
      setNote("La réservation a échoué.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white" onClick={() => setOpen((value) => !value)}>
        Réserver
      </button>
      {open ? (
        <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3">
          <p className="text-xs text-muted">
            {paiement === "carte"
              ? "Paiement par carte. Le numéro n’est pas enregistré. La banque peut demander une confirmation."
              : "Paiement sur le dépôt RateHawk. Le prix de vente se saisit dans le dossier."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              aria-pressed={paiement === "depot"}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${paiement === "depot" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => {
                setPaiement("depot");
                clearCard();
              }}
            >
              Dépôt
            </button>
            <button
              type="button"
              aria-pressed={paiement === "carte"}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${paiement === "carte" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => setPaiement("carte")}
            >
              Carte
            </button>
          </div>
          {dossier ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2">
              <span className="min-w-0 truncate text-sm font-semibold text-[var(--admin-navy)]">{dossierLabel || dossier}</span>
              <button
                type="button"
                className="shrink-0 text-xs font-semibold underline"
                onClick={() => {
                  setDossier("");
                  setDossierLabel("");
                }}
              >
                Retirer
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="admin-tap inline-flex min-h-10 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
              onClick={() => setPickDossier(true)}
            >
              Choisir le dossier
            </button>
          )}
          <BookingPickDialog
            open={pickDossier}
            onClose={() => setPickDossier(false)}
            onSelect={(booking) => {
              setDossier(booking.reference);
              setDossierLabel(booking.label);
              setPickDossier(false);
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <input className={fieldControlClass} placeholder="Prénom" value={prenom} onChange={(event) => setPrenom(event.target.value)} />
            <input className={fieldControlClass} placeholder="Nom" value={nom} onChange={(event) => setNom(event.target.value)} />
          </div>
          <input className={fieldControlClass} placeholder="Téléphone" value={telephone} onChange={(event) => setTelephone(event.target.value)} />
          {paiement === "carte" ? (
            <div className="space-y-2">
              <Field label="Numéro de carte" hint="Le numéro n’est pas enregistré.">
                <input
                  className={fieldControlClass}
                  inputMode="numeric"
                  autoComplete="cc-number"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={numero}
                  onChange={(event) => setNumero(event.target.value)}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Mois">
                  <input className={fieldControlClass} inputMode="numeric" autoComplete="cc-exp-month" value={mois} onChange={(event) => setMois(event.target.value)} />
                </Field>
                <Field label="Année">
                  <input className={fieldControlClass} inputMode="numeric" autoComplete="cc-exp-year" value={annee} onChange={(event) => setAnnee(event.target.value)} />
                </Field>
              </div>
              <Field label="Titulaire">
                <input className={fieldControlClass} autoComplete="cc-name" value={titulaire} onChange={(event) => setTitulaire(event.target.value)} />
              </Field>
              <Field label="Cryptogramme">
                <input
                  className={fieldControlClass}
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  value={cvc}
                  onChange={(event) => setCvc(event.target.value)}
                />
              </Field>
            </div>
          ) : null}
          {quote ? <p className="text-sm text-[var(--admin-navy)]">{priceNote}</p> : null}
          {order ? (
            <div className="rounded-xl border border-[var(--admin-gold)]/50 bg-[#f6f1e8] px-3 py-2 text-sm text-[var(--admin-navy)]" role="status">
              <p>Commande {order}</p>
              {note ? <p className="mt-1">{note}</p> : null}
              {bookingId ? (
                <Link href={`/admin/reservations/${bookingId}`} className="mt-2 inline-flex font-semibold underline underline-offset-2">
                  Ouvrir le dossier →
                </Link>
              ) : null}
            </div>
          ) : note ? (
            <p className="text-sm text-[var(--admin-navy)]">{note}</p>
          ) : null}
          <div className="flex gap-2">
            <button type="button" disabled={busy} className="rounded-full border border-[var(--admin-navy)] px-3 py-1 text-xs font-semibold" onClick={() => void prepare()}>
              Pré-réserver
            </button>
            <button type="button" disabled={busy || !quote} className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void book()}>
              Confirmer
            </button>
          </div>
          {busy ? <BusyBar active label="Réservation…" /> : null}
          {threeDs ? (
            <form ref={bankRef} action={threeDs.action_url} method={threeDs.method}>
              {Object.entries(threeDs.data).map(([key, value]) => (
                <input key={key} type="hidden" name={key} value={value} />
              ))}
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const STATUS_TONE = {
  ok: "green",
  desactive: "navy",
  erreur: "red",
  delai: "amber",
} as const;

export function UnifiedHotelSearch() {
  const today = parisTodayIso();
  const [query, setQuery] = useState("");
  const [intent, setIntent] = useState<DeskQueryIntent | null>(null);
  const [checkIn, setCheckIn] = useState(plusDays(today, 21));
  const [checkOut, setCheckOut] = useState(plusDays(today, 23));
  const [rooms, setRooms] = useState<SearchRoomDraft[]>([emptyRoom()]);
  const [purpose, setPurpose] = useState<"leisure" | "business">("leisure");
  const [payment, setPayment] = useState<"hotel" | "prepaid">("hotel");
  const [includePackage, setIncludePackage] = useState(false);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [lastStay, setLastStay] = useState<RoomsStayKey | null>(null);

  function patchRoom(index: number, next: SearchRoomDraft) {
    setRooms((current) => current.map((room, i) => (i === index ? next : room)));
  }

  async function search() {
    const resolved = intent || detectDeskQuery(query);
    const parsed = searchRequestFromForm({
      destination: resolved.destination,
      hotel: resolved.hotel,
      checkIn,
      checkOut,
      rooms,
      lat,
      lng,
      countryCode: resolved.countryCode,
      purpose,
      payment,
      includePackage,
    });
    if (!parsed.ok) {
      setNote(parsed.message);
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/recherche", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.body),
      });
      const json = (await response.json().catch(() => null)) as SearchResponse | null;
      if (!response.ok) {
        setResult(null);
        setNote(json?.error || "La recherche n’a pas abouti.");
        return;
      }
      setResult(json);
      setLastStay({
        checkIn,
        checkOut,
        rooms: rooms.map((room) => ({ adults: room.adults, children: room.ages.map((age) => ({ age })) })),
        currency: "EUR",
      });
    } catch {
      setNote("La recherche n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  }

  const hotels = result?.hotels || [];

  return (
    <div className="mt-6 space-y-6">
      <form
        className="space-y-4 rounded-2xl border border-[var(--border)] bg-white p-3 shadow-sm sm:p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
          <UnifiedHotelOmnibox value={query} intent={intent} onChange={setQuery} onIntent={setIntent} />
          <div className="grid grid-cols-2 gap-2 lg:w-[22rem]">
            <Field label="Arrivée">
              <DateFrInput value={checkIn} onChange={setCheckIn} min={today} />
            </Field>
            <Field label="Départ">
              <DateFrInput value={checkOut} onChange={setCheckOut} min={checkIn || today} />
            </Field>
          </div>
          <details className="rounded-xl border border-[var(--border)] px-3 py-2 lg:w-56">
            <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-semibold text-[var(--admin-navy)]">
              Voyageurs & chambres
            </summary>
            <div className="mt-2 space-y-3 pb-2">
              <Field label="Chambres" hint="De 1 à 8. Les adultes et les enfants se règlent pour chaque chambre.">
                <select
                  className={fieldControlClass}
                  aria-label="Nombre de chambres"
                  value={rooms.length}
                  onChange={(event) => {
                    const count = Number(event.target.value);
                    setRooms((current) => {
                      if (count === current.length) return current;
                      if (count < current.length) return current.slice(0, count);
                      return [...current, ...Array.from({ length: count - current.length }, emptyRoom)];
                    });
                  }}
                >
                  {Array.from({ length: 8 }, (_, index) => index + 1).map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </Field>
              {rooms.map((room, index) => (
                <div key={index} className="rounded-xl border border-[var(--border)] p-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <p className="mr-auto text-sm font-semibold text-[var(--admin-navy)]">Chambre {index + 1}</p>
                    <Field label="Adultes par chambre" className="w-36">
                      <input
                        className={fieldControlClass}
                        type="number"
                        min={1}
                        max={8}
                        value={room.adults}
                        onChange={(event) => patchRoom(index, { ...room, adults: Number(event.target.value) })}
                      />
                    </Field>
                    {rooms.length > 1 ? (
                      <button
                        type="button"
                        className="mb-1 text-sm font-semibold text-[var(--admin-navy)]"
                        onClick={() => setRooms((current) => current.filter((_, i) => i !== index))}
                      >
                        Retirer
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    {room.ages.map((age, ageIndex) => (
                      <Field key={ageIndex} label={`Enfant ${ageIndex + 1}`} className="w-24">
                        <input
                          className={fieldControlClass}
                          type="number"
                          min={0}
                          max={17}
                          aria-label={`Âge de l’enfant ${ageIndex + 1}, chambre ${index + 1}`}
                          value={age}
                          onChange={(event) => {
                            const ages = room.ages.slice();
                            ages[ageIndex] = Number(event.target.value);
                            patchRoom(index, { ...room, ages });
                          }}
                        />
                      </Field>
                    ))}
                    {room.ages.length < 6 ? (
                      <button
                        type="button"
                        className="mb-1 rounded-full border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]"
                        onClick={() => patchRoom(index, { ...room, ages: [...room.ages, 8] })}
                      >
                        Ajouter un enfant
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
              {rooms.length < 8 ? (
                <button
                  type="button"
                  className="text-sm font-semibold text-[var(--admin-navy)]"
                  onClick={() => setRooms((current) => [...current, emptyRoom()])}
                >
                  Ajouter une chambre
                </button>
              ) : null}
            </div>
          </details>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-12 items-center justify-center rounded-full bg-[var(--admin-navy)] px-6 text-sm font-semibold text-white disabled:opacity-50 lg:self-stretch"
          >
            Rechercher
          </button>
        </div>

        <details className="rounded-xl border border-[var(--border)] px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--admin-navy)]">Options agence</summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-end gap-4">
              <Field label="Motif du voyage">
                <select className={fieldControlClass} value={purpose} onChange={(event) => setPurpose(event.target.value === "business" ? "business" : "leisure")}>
                  <option value="leisure">Loisirs</option>
                  <option value="business">Affaires</option>
                </select>
              </Field>
              <Field label="Paiement">
                <select className={fieldControlClass} value={payment} onChange={(event) => setPayment(event.target.value === "prepaid" ? "prepaid" : "hotel")}>
                  <option value="hotel">Paiement à l’hôtel</option>
                  <option value="prepaid">Prépayé / package</option>
                </select>
              </Field>
            </div>
            <label className="flex items-start gap-2 text-sm text-[var(--admin-navy)]">
              <input
                type="checkbox"
                checked={payment === "prepaid" || includePackage}
                disabled={payment === "prepaid"}
                onChange={(event) => setIncludePackage(event.target.checked)}
              />
              <span>Inclure les tarifs package. L’engagement se coche à l’étape de réservation.</span>
            </label>
            <p className="text-xs text-muted">Réservation agence : Affaires, Loisirs ou Prépayé. Les profils carte client ne sont pas proposés.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Latitude" hint="Facultatif. Vide : une ville connue du catalogue photo sert à Expedia.">
                <input className={fieldControlClass} inputMode="decimal" value={lat} onChange={(event) => setLat(event.target.value)} />
              </Field>
              <Field label="Longitude">
                <input className={fieldControlClass} inputMode="decimal" value={lng} onChange={(event) => setLng(event.target.value)} />
              </Field>
            </div>
          </div>
        </details>
        {busy ? <BusyBar label="Recherche chez les fournisseurs" /> : null}
        {note ? <p className="text-sm text-[var(--admin-navy)]">{note}</p> : null}
      </form>

      {result ? (
        <SearchResults
          key={lastStay ? hotelRoomsCacheKey({ canonical: { id: "sejour" }, providers: [], rates: [] }, lastStay) : "sejour"}
          result={result}
          hotels={hotels}
          stay={lastStay}
          place={(intent || detectDeskQuery(query)).destination || query}
          adults={rooms.reduce((sum, room) => sum + room.adults, 0)}
          onHotels={(update) =>
            setResult((current) => (current ? { ...current, hotels: update(current.hotels || []) } : current))
          }
        />
      ) : null}
    </div>
  );
}

function HotelDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280;
  const shown = !long || open ? text : `${text.slice(0, 280).trim()}…`;
  return (
    <div className="mt-3 text-sm text-[var(--admin-navy)]">
      <p>{shown}</p>
      {long ? (
        <button type="button" className="mt-1 text-sm font-semibold underline underline-offset-2" onClick={() => setOpen((value) => !value)}>
          {open ? "Réduire" : "Lire la suite"}
        </button>
      ) : null}
    </div>
  );
}

function RoomPhotos({ images, name }: { images: string[]; name: string }) {
  const [active, setActive] = useState(0);
  if (!images.length) return null;
  const current = images[Math.min(active, images.length - 1)] || images[0];
  return (
    <div className="space-y-2">
      <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[var(--admin-navy)] sm:h-24 sm:w-36">
        {/* eslint-disable-next-line @next/next/no-img-element -- photo fournisseur https, hors next/image */}
        <img src={current} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
      </div>
      {images.length > 1 ? (
        <div className="flex gap-1 overflow-x-auto">
          {images.slice(0, 6).map((url, index) => (
            <button
              key={`${name}-${url}`}
              type="button"
              aria-label={`Photo ${index + 1} de ${name}`}
              className={`relative h-10 w-14 shrink-0 overflow-hidden rounded-md ${index === active ? "ring-2 ring-[var(--admin-gold)]" : ""}`}
              onClick={() => setActive(index)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- photo fournisseur https, hors next/image */}
              <img src={url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RateBooking({
  rate,
  hotel,
  stay,
  index,
}: {
  rate: RateRow;
  hotel: HotelRow;
  stay: RoomsStayKey | null;
  index: number;
}) {
  if (rate.source === "expedia" && rate.expedia) {
    return (
      <ExpediaRatePanel
        desk={rate.expedia}
        hotel={hotel.canonical.name}
        checkIn={stay?.checkIn || ""}
        checkOut={stay?.checkOut || ""}
        rateKey={`${rate.providerHotelId}-${index}`}
      />
    );
  }
  if (rate.source === "little_emperors") return <LittleEmperorsBookingPanel rate={rate} />;
  return <RatehawkReserve rate={rate} />;
}

function RoomRateDetails({ rate }: { rate: RateRow }) {
  const amenities = rate.roomAmenities || [];
  const perks = rate.perks || [];
  return (
    <div className="space-y-1 text-sm text-muted">
      {rate.roomDescription ? <p>{rate.roomDescription}</p> : null}
      {amenities.length ? <p>{amenities.join(" · ")}</p> : null}
      {perks.length ? <p className="text-[var(--admin-navy)]">{perks.join(" · ")}</p> : null}
    </div>
  );
}

function SearchResults({
  result,
  hotels,
  stay,
  place,
  adults,
  onHotels,
}: {
  result: SearchResponse;
  hotels: HotelRow[];
  stay: RoomsStayKey | null;
  place: string;
  adults: number;
  onHotels: (update: (hotels: HotelRow[]) => HotelRow[]) => void;
}) {
  const cache = useRef(new Map<string, RateRow[]>());
  const inflight = useRef(new Map<string, Promise<void>>());
  const [loads, setLoads] = useState<Record<string, RoomsLoad>>({});
  const [filters, setFilters] = useState<DeskFilters>({ ...DEFAULT_DESK_FILTERS });
  const [view, setView] = useState<"liste" | "carte">("liste");
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [openHotelId, setOpenHotelId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!openHotelId || view !== "liste") return;
    const node = document.getElementById(`desk-hotel-${openHotelId}`)?.querySelector("details");
    if (node instanceof HTMLDetailsElement) node.open = true;
  }, [openHotelId, view]);

  async function loadHotelRooms(hotel: HotelRow, retry = false) {
    if (!stay) return;
    const needsContent = !hotel.description || hotel.rates.every((rate) => !(rate.roomImages || []).length);
    if (!needsFullHotelRooms(hotel) && !needsContent && !retry) return;
    const key = hotelRoomsCacheKey(hotel, stay);
    const cached = cache.current.get(key);
    if (cached && !retry) {
      onHotels((current) =>
        current.map((row) =>
          row.canonical.id === hotel.canonical.id
            ? { ...row, rates: cached, ratehawkRoomsComplete: true, littleEmperorsRoomsComplete: true }
            : row
        )
      );
      setLoads((current) => ({ ...current, [hotel.canonical.id]: { status: "ready" } }));
      return;
    }
    const pending = inflight.current.get(key);
    if (pending && !retry) {
      await pending;
      return;
    }
    const task = (async () => {
      setLoads((current) => ({ ...current, [hotel.canonical.id]: { status: "loading" } }));
      try {
        const response = await fetch("/api/admin/hotels/recherche/rooms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            providerIds: hotel.providerIds,
            ratehawkHids: ratehawkIdsForRooms(hotel),
            checkIn: stay.checkIn,
            checkOut: stay.checkOut,
            rooms: stay.rooms,
            currency: stay.currency || "EUR",
          }),
        });
        const json = (await response.json().catch(() => null)) as
          | { rates?: RateRow[]; failedHids?: string[]; leFailed?: boolean; error?: string; description?: string | null }
          | null;
        if (!response.ok || !json?.rates) {
          setLoads((current) => ({
            ...current,
            [hotel.canonical.id]: { status: "error", error: json?.error || "Les chambres de cet hôtel n’ont pas pu être lues." },
          }));
          return;
        }
        const rhComplete = !(json.failedHids || []).length;
        const leComplete = !json.leFailed;
        const complete = rhComplete && leComplete;
        onHotels((current) => {
          const latest = current.find((row) => row.canonical.id === hotel.canonical.id) || hotel;
          const merged = mergeFullHotelRates(latest.rates, json.rates || [], {
            failedHids: json.failedHids || [],
            leFailed: Boolean(json.leFailed),
          });
          if (complete) cache.current.set(key, merged);
          return current.map((row) =>
            row.canonical.id === hotel.canonical.id
              ? {
                  ...row,
                  rates: merged,
                  description: json.description || row.description || null,
                  ratehawkRoomsComplete: rhComplete,
                  littleEmperorsRoomsComplete: leComplete,
                }
              : row
          );
        });
        setLoads((current) => ({
          ...current,
          [hotel.canonical.id]: json.error ? { status: "error", error: json.error } : { status: "ready" },
        }));
      } catch {
        setLoads((current) => ({
          ...current,
          [hotel.canonical.id]: { status: "error", error: "Les chambres de cet hôtel n’ont pas pu être lues." },
        }));
      } finally {
        inflight.current.delete(key);
      }
    })();
    inflight.current.set(key, task);
    await task;
  }
  const coords =
    result.coordsSource === "catalogue" && result.coords
      ? `Coordonnées du catalogue photo : ${result.coords.lat.toFixed(5)}, ${result.coords.lng.toFixed(5)}.`
      : result.coordsSource === "absentes"
        ? "Aucune coordonnée. Expedia a besoin d’un point ou d’une ville du catalogue photo."
        : null;
  const filtered = applyDeskFilters(hotels, filters);
  const mapHotels = filtered
    .filter((hotel) => hotel.canonical.latitude != null && hotel.canonical.longitude != null)
    .map((hotel) => ({
      id: hotel.canonical.id,
      name: hotel.canonical.name,
      lat: hotel.canonical.latitude as number,
      lng: hotel.canonical.longitude as number,
      priceLabel: hotel.bestRate ? formatComparedNet(hotel.bestRate) : "—",
    }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(result.providers || []).map((row) => (
          <StatusChip key={row.provider} tone={STATUS_TONE[row.status as keyof typeof STATUS_TONE] || "navy"}>
            {providerLabel(row.provider)} · {providerStatusLabel(row.status)}
            {row.rateCount ? ` · ${row.rateCount}` : ""}
            {durationLabel(row.durationMs)}
          </StatusChip>
        ))}
      </div>
      {(result.providers || []).some((row) => row.message) ? (
        <ul className="space-y-1 text-sm text-[var(--admin-navy)]">
          {(result.providers || [])
            .filter((row) => row.message)
            .map((row) => (
              <li key={row.provider}>
                {providerLabel(row.provider)} : {row.message}
              </li>
            ))}
        </ul>
      ) : null}
      {result.catalogue && !result.catalogue.ok ? <p className="text-sm text-[var(--admin-navy)]">{result.catalogue.message}</p> : null}
      {result.devisesSeparees ? (
        <p className="text-sm text-[var(--admin-navy)]">Certaines devises n’ont pas de cours. Elles ne sont pas mélangées aux euros.</p>
      ) : null}
      {result.consignation ? <p className="text-sm text-[var(--admin-navy)]">{result.consignation}</p> : null}
      {coords ? <p className="text-sm text-muted">{coords}</p> : null}
      {!hotels.length ? <p className="text-sm text-muted">Aucun hôtel pour ces dates.</p> : null}
      {hotels.length ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">
            {staySummary({
              count: filtered.length,
              place,
              checkIn: stay?.checkIn || "",
              checkOut: stay?.checkOut || "",
              adults,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="desk-sort">
              Tri
            </label>
            <select
              id="desk-sort"
              className="min-h-11 rounded-full border border-[var(--border)] bg-white px-3 text-sm text-[var(--admin-navy)]"
              value={filters.sort}
              onChange={(event) => setFilters({ ...filters, sort: event.target.value as DeskSort })}
            >
              <option value="price_asc">Prix croissant</option>
              <option value="price_desc">Prix décroissant</option>
              <option value="stars_desc">Étoiles décroissantes</option>
              <option value="rates_desc">Nombre de tarifs / fournisseurs</option>
            </select>
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)] lg:hidden"
              onClick={() => setFiltersOpen((value) => !value)}
            >
              Filtres
              {deskFiltersAreDefault(filters) ? "" : " · actifs"}
            </button>
            <button
              type="button"
              aria-pressed={view === "liste"}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${view === "liste" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => setView("liste")}
            >
              Liste
            </button>
            <button
              type="button"
              aria-pressed={view === "carte"}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${view === "carte" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => setView("carte")}
            >
              Carte
            </button>
          </div>
        </div>
      ) : null}
      {hotels.length ? (
        <div className={filtersOpen ? "block" : "hidden lg:block"}>
          <UnifiedHotelFilters filters={filters} shown={filtered.length} total={hotels.length} onChange={setFilters} />
        </div>
      ) : null}
      {view === "carte" && hotels.length ? (
        <UnifiedHotelMap
          hotels={mapHotels}
          selectedId={selectedMapId}
          onSelect={(id) => setSelectedMapId(id || null)}
          onOpen={(id) => {
            setOpenHotelId(id);
            setView("liste");
            const hotel = hotels.find((row) => row.canonical.id === id);
            if (hotel) void loadHotelRooms(hotel);
            window.requestAnimationFrame(() => {
              document.getElementById(`desk-hotel-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          }}
        />
      ) : null}
      {view === "liste" && hotels.length && !filtered.length ? (
        <p className="text-sm text-muted">Aucun hôtel ne correspond à ces filtres.</p>
      ) : null}
      {view === "liste" ? (
      <ul className="space-y-3">
        {filtered.map((hotel) => {
          const best = hotel.bestRate;
          const address = hotelPlace(hotel);
          const shownRates = hotel.visibleRates;
          const stars = deskStarsLabel(hotel.canonical.stars);
          const refundable = hotel.rates.some((rate) => rate.cancellation.refundable);
          const breakfast = hotel.rates.some((rate) => rateHasBreakfast(rate));
          return (
            <li
              key={hotel.canonical.id}
              id={`desk-hotel-${hotel.canonical.id}`}
              className="overflow-hidden rounded-2xl border border-[var(--border)] bg-white shadow-sm"
            >
              <div className="flex flex-col sm:flex-row">
                <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-[var(--admin-navy)] sm:aspect-auto sm:h-auto sm:w-56">
                  {hotel.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- photo fournisseur https, hors next/image
                    <img
                      src={hotel.imageUrl}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover sm:rounded-none"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-full min-h-40 items-center justify-center text-[#C5A880]">
                      <Icon name="hotel" className="h-8 w-8" />
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">{hotel.canonical.name}</h2>
                    {stars ? <p className="text-sm tracking-wide text-[var(--admin-gold)]">{stars}</p> : null}
                    {address ? <p className="truncate text-sm text-muted">{address}</p> : null}
                    {hotel.description ? <HotelDescription text={hotel.description} /> : null}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {hotel.providers.map((provider) => (
                        <StatusChip key={provider} tone="navy">
                          {providerLabel(provider)}
                        </StatusChip>
                      ))}
                      {refundable ? <StatusChip tone="green">Annulation gratuite</StatusChip> : null}
                      {breakfast ? <StatusChip tone="navy">Petit-déjeuner dispo</StatusChip> : null}
                    </div>
                  </div>
                  {best ? (
                    <div className="shrink-0 sm:text-right">
                      <p className="text-xs uppercase tracking-wide text-muted">À partir de</p>
                      <p className="font-display text-xl font-bold text-[var(--admin-navy)]">{formatComparedNet(best)}</p>
                      <p className="text-xs text-muted">net fournisseur</p>
                    </div>
                  ) : null}
                </div>
              </div>
              <details
                className="border-t border-[var(--border)] px-4 py-3"
                onToggle={(event) => {
                  if (!event.currentTarget.open || !stay) return;
                  void loadHotelRooms(hotel);
                }}
              >
                <summary className="cursor-pointer text-sm font-semibold text-[var(--admin-navy)]">
                  Voir les chambres · {shownRates.length} tarif{shownRates.length > 1 ? "s" : ""}
                </summary>
                {loads[hotel.canonical.id]?.status === "loading" ? (
                  <p className="mt-2 text-sm text-muted">Chargement de toutes les chambres…</p>
                ) : null}
                {loads[hotel.canonical.id]?.status === "error" ? (
                  <p className="mt-2 text-sm text-[var(--admin-navy)]">
                    {loads[hotel.canonical.id]?.error || "Les chambres de cet hôtel n’ont pas pu être lues."}{" "}
                    <button
                      type="button"
                      className="font-semibold underline underline-offset-2"
                      onClick={() => void loadHotelRooms(hotel, true)}
                    >
                      Réessayer
                    </button>
                  </p>
                ) : null}
                <ul className="mt-3 space-y-3 md:hidden">
                  {shownRates.map((rate, index) => (
                    <li key={`${rate.source}-${rate.providerHotelId}-${index}`} className="rounded-2xl border border-[var(--border)] p-3">
                      <div className="flex gap-3">
                        <RoomPhotos images={rate.roomImages || []} name={rate.roomName} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[var(--admin-navy)]">{rate.roomName}</p>
                              <StatusChip tone="navy">{providerLabel(rate.source)}</StatusChip>
                            </div>
                            <div className="text-right">
                              <p className="font-display text-lg font-bold text-[var(--admin-navy)]">{formatComparedNet(rate)}</p>
                              <p className="text-xs text-muted">net fournisseur</p>
                              <p className="text-xs text-muted">{commissionText(rate)}</p>
                            </div>
                          </div>
                          <p className="mt-2 text-sm text-[var(--admin-navy)]">{rate.board.label}</p>
                          <p className="text-sm text-muted">{formatDeskCancellationLabel(rate.cancellation.text, rate.cancellation)}</p>
                        </div>
                      </div>
                      <div className="mt-2">
                        <RoomRateDetails rate={rate} />
                      </div>
                      <div className="mt-3">
                        <RateBooking rate={rate} hotel={hotel} stay={stay} index={index} />
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-muted">
                      <tr>
                        <th className="py-2 pr-3 font-semibold">Source</th>
                        <th className="py-2 pr-3 font-semibold">Chambre</th>
                        <th className="py-2 pr-3 font-semibold">Pension</th>
                        <th className="py-2 pr-3 font-semibold">Annulation</th>
                        <th className="py-2 pr-3 font-semibold">Prix net</th>
                        <th className="py-2 pr-3 font-semibold">Commission</th>
                        <th className="py-2 font-semibold">Réserver</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownRates.map((rate, index) => (
                        <tr key={`${rate.source}-${rate.providerHotelId}-${index}`} className="border-t border-[var(--border)] align-top">
                          <td className="py-2 pr-3">{providerLabel(rate.source)}</td>
                          <td className="py-2 pr-3">
                            <div className="flex gap-3">
                              <RoomPhotos images={rate.roomImages || []} name={rate.roomName} />
                              <div>
                                <p>
                                  {rate.roomName}
                                  {rate.expedia?.packageRate ? <span className="ml-2 text-xs font-bold uppercase tracking-wide">package</span> : null}
                                </p>
                                <RoomRateDetails rate={rate} />
                              </div>
                            </div>
                          </td>
                          <td className="py-2 pr-3">{rate.board.label}</td>
                          <td className="py-2 pr-3">{formatDeskCancellationLabel(rate.cancellation.text, rate.cancellation)}</td>
                          <td className="py-2 pr-3 tabular-nums">{formatComparedNet(rate)}</td>
                          <td className="py-2 pr-3">{commissionText(rate)}</td>
                          <td className="py-2">
                            <RateBooking rate={rate} hotel={hotel} stay={stay} index={index} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      ) : null}
    </div>
  );
}

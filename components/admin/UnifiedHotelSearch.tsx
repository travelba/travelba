"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookingPickDialog } from "@/components/admin/BookingPickDialog";
import { AddHotelToDossierModal } from "@/components/admin/hotel-search/AddHotelToDossierModal";
import { QuoteRateActions } from "@/components/admin/hotel-search/QuoteRateActions";
import { QuoteSelectionBar } from "@/components/admin/hotel-search/QuoteSelectionBar";
import { ExpediaRatePanel } from "@/components/admin/ExpediaRatePanel";
import { LittleEmperorsBookingPanel } from "@/components/admin/LittleEmperorsBookingPanel";
import { HotelResultsFilters } from "@/components/admin/hotel-search/HotelResultsFilters";
import { HotelResultsMap } from "@/components/admin/hotel-search/HotelResultsMap";
import { UnifiedHotelOmnibox } from "@/components/admin/UnifiedHotelOmnibox";
import {
  DeskCheapestBadge,
  DeskRateCancelLine,
  DeskRateCriteriaPills,
  DeskRatePerkPills,
  DeskRatePriceBlock,
  DeskRateTaxLine,
  DeskStartingPrice,
} from "@/components/admin/UnifiedHotelRateCompare";
import { partySummary, UnifiedHotelPartyPicker } from "@/components/admin/UnifiedHotelPartyPicker";
import {
  compactStayDates,
  nightsBetween as stayNights,
  UnifiedHotelStayCalendar,
} from "@/components/admin/UnifiedHotelStayCalendar";
import { BusyBar } from "@/components/crm/BusyBar";
import { Field, fieldControlClass } from "@/components/crm/fields";
import { Icon } from "@/components/crm/icons";
import { StatusChip } from "@/components/crm/ui";
import { parisTodayIso } from "@/lib/crm/dates";
import { cleanDeskVisibleCopy, deskOccupancyLabel, deskStayGuestLabel } from "@/lib/crm/hotel-providers/desk-copy";
import { detectDeskQuery, type DeskQueryIntent } from "@/lib/crm/hotel-providers/desk-suggest";
import type { ExpediaDeskView } from "@/lib/crm/expedia/desk";
import { RH_3DS_STORAGE, type ThreeDsChallenge } from "@/lib/crm/ratehawk/three-ds";
import {
  applyDeskFilters,
  DEFAULT_DESK_FILTERS,
  deskFiltersAreDefault,
  deskStarBadge,
  rateHasBreakfast,
  type DeskFilters,
} from "@/lib/crm/hotel-providers/desk-filters";
import { hotelResultsMapRows } from "@/lib/crm/hotel-providers/desk-map-rows";
import {
  formatComparedNet,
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
import {
  filterRatesByCriteria,
  groupEquivalentRooms,
  groupedRoomProviderLabel,
  rateBoardKind,
  rateBoardLabel,
  rateCancellationKind,
  rateCancellationLabel,
  supplierRoomLabelDiffers,
  type RateCriteriaFilter,
} from "@/lib/crm/hotel-providers/room-grouping";
import {
  comparableGroupHeading,
  comparableOffersLabel,
  groupComparableRates,
  hiddenRatesToggleLabel,
  isCheapestVisibleRate,
  roomRateCounters,
  type ComparableRateGroup,
} from "@/lib/crm/hotel-providers/rate-dedupe";
import {
  formatHotelQuoteWhatsApp,
  hotelQuoteOptionFromDesk,
  MAX_HOTEL_QUOTE_OPTIONS,
  toggleHotelQuoteSelection,
  type HotelQuoteOption,
} from "@/lib/crm/hotel-providers/quote-formatter";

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
  rgExt?: Record<string, number> | null;
  perks?: string[];
  taxesIncludedCents?: number | null;
  taxesExcludedCents?: number | null;
  dueAtPropertyCents?: number | null;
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
  unresolved?: boolean;
  message?: string;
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
  return stayNights(checkIn, checkOut);
}

const HOTEL_RESULTS_PAGE = 20;

function staySummary(input: {
  count: number;
  place: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
}) {
  const nights = nightsBetween(input.checkIn, input.checkOut);
  const hotels = `${input.count} hôtel${input.count > 1 ? "s" : ""}`;
  const where = input.place ? ` à ${input.place}` : "";
  const nightLabel = nights ? ` · ${nights} nuit${nights > 1 ? "s" : ""}` : "";
  const guests = ` · ${deskStayGuestLabel(input.adults, input.children)}`;
  return `${hotels}${where}${nightLabel}${guests}`;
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
    return (
      <p className="flex min-h-[44px] w-full items-center justify-center text-sm text-[var(--admin-navy)]/75 md:min-h-0 md:w-auto md:justify-end md:text-xs md:text-muted">
        Bientôt réservable
      </p>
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
    <div className="w-full space-y-2 md:w-auto">
      <button
        type="button"
        className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-3 py-2.5 text-sm font-semibold text-white md:min-h-0 md:w-auto md:py-1 md:text-xs"
        onClick={() => setOpen((value) => !value)}
      >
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

export function UnifiedHotelSearch({ expediaEnabled = false }: { expediaEnabled?: boolean }) {
  const today = parisTodayIso();
  const [query, setQuery] = useState("");
  const [intent, setIntent] = useState<DeskQueryIntent | null>(null);
  const [checkIn, setCheckIn] = useState(plusDays(today, 21));
  const [checkOut, setCheckOut] = useState(plusDays(today, 23));
  const [rooms, setRooms] = useState<SearchRoomDraft[]>([emptyRoom()]);
  const [purpose, setPurpose] = useState<"leisure" | "business">("leisure");
  const [payment, setPayment] = useState<"hotel" | "prepaid">("hotel");
  const [includePackage, setIncludePackage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [searchSeconds, setSearchSeconds] = useState(0);
  const [note, setNote] = useState("");
  const [dateNote, setDateNote] = useState("");
  const [datesOpen, setDatesOpen] = useState(false);
  const [partyOpen, setPartyOpen] = useState(false);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [lastStay, setLastStay] = useState<RoomsStayKey | null>(null);
  const party = partySummary(rooms);
  const childrenCount = rooms.reduce((sum, room) => sum + room.ages.length, 0);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const handle = window.setInterval(() => {
      setSearchSeconds(Math.max(1, Math.round((Date.now() - started) / 1000)));
    }, 1000);
    return () => window.clearInterval(handle);
  }, [busy]);
  const nightCount = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const nightLabel = nightCount > 0 ? `${nightCount} nuit${nightCount > 1 ? "s" : ""}` : "";
  const barDates = compactStayDates(checkIn, checkOut);

  function pickDay(iso: string) {
    if (iso < today) return;
    setDateNote("");
    if (!checkIn || checkOut) {
      setCheckIn(iso);
      setCheckOut("");
      return;
    }
    if (iso <= checkIn) {
      setCheckIn(iso);
      setCheckOut("");
      return;
    }
    if (nightsBetween(checkIn, iso) > 30) {
      setDateNote("La recherche couvre trente nuits au plus.");
      return;
    }
    setCheckOut(iso);
  }

  async function search() {
    const resolved = intent || detectDeskQuery(query);
    const parsed = searchRequestFromForm({
      destination: resolved.destination,
      hotel: resolved.hotel,
      checkIn,
      checkOut,
      rooms,
      lat: "",
      lng: "",
      countryCode: resolved.countryCode,
      purpose,
      payment,
      includePackage,
    });
    if (!parsed.ok) {
      setNote(parsed.message);
      if (!checkIn || !checkOut) setDatesOpen(true);
      return;
    }
    setBusy(true);
    setSearchSeconds(0);
    setNote("");
    setResult(null);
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
      if (json?.unresolved) {
        setResult(json);
        setNote("");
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
    <div className="mt-6 min-w-0 max-w-full space-y-6 overflow-x-clip">
      <form
        className="admin-hotel-search min-w-0 space-y-3 rounded-2xl border border-[var(--border)] bg-[#f4efe6] p-3 shadow-sm sm:p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(11rem,1.4fr)_minmax(8.5rem,0.85fr)_minmax(8.5rem,0.9fr)_auto] lg:items-stretch">
          <UnifiedHotelOmnibox
            value={query}
            intent={intent}
            compact
            onChange={setQuery}
            onIntent={setIntent}
            onPicked={() => {
              setDateNote("");
              setDatesOpen(false);
            }}
          />
          <button
            type="button"
            data-admin-hotel-dates="1"
            onClick={() => {
              setDateNote("");
              setDatesOpen(true);
            }}
            className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl bg-white px-4 text-left text-[15px] font-semibold text-[var(--admin-navy)] shadow-[0_1px_2px_rgba(26,26,26,0.04)]"
            aria-label={checkIn && checkOut ? `Dates, ${barDates}` : "Dates"}
          >
            <Icon name="event" className="h-4 w-4 shrink-0 text-[var(--admin-gold-dark)]" strokeWidth={1.5} />
            <span className="truncate lg:hidden">{checkIn && checkOut ? `${barDates}${nightLabel ? ` (${nightLabel})` : ""}` : "Dates"}</span>
            <span className="hidden truncate lg:inline">{checkIn && checkOut ? barDates : "Dates"}</span>
          </button>
          <button
            type="button"
            data-admin-hotel-party="1"
            onClick={() => setPartyOpen(true)}
            className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl bg-white px-4 text-left text-[15px] font-semibold text-[var(--admin-navy)] shadow-[0_1px_2px_rgba(26,26,26,0.04)]"
            aria-label={`Voyageurs & chambres, ${party.guestLine}, ${party.roomLabel}. Nombre de chambres. Adultes par chambre.`}
          >
            <Icon name="person" className="h-4 w-4 shrink-0 text-[var(--admin-gold-dark)]" strokeWidth={1.5} />
            <span className="min-w-0 flex-1 truncate lg:hidden">{party.guestLine}</span>
            <span className="hidden min-w-0 flex-1 text-left leading-tight lg:block">
              <span className="block truncate">{deskOccupancyLabel(party.adults, party.children, rooms.length).replace(` · ${party.roomLabel}`, "")}</span>
              <span className="block truncate text-[11px] font-medium text-[var(--admin-gold-dark)]">{party.roomLabel}</span>
            </span>
            <Icon name="bed" className="h-4 w-4 shrink-0 text-[var(--admin-gold-dark)] lg:hidden" strokeWidth={1.5} />
            <span className="shrink-0 lg:hidden">{party.roomLabel}</span>
          </button>
          <button
            type="submit"
            disabled={busy}
            data-admin-hotel-search-cta="1"
            className="inline-flex h-14 w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--admin-navy)] px-6 text-sm font-semibold text-white disabled:opacity-50 lg:w-auto"
          >
            <Icon name="search" className="h-4 w-4 text-[var(--admin-gold)]" strokeWidth={1.75} />
            Rechercher
          </button>
        </div>
        <UnifiedHotelStayCalendar
          open={datesOpen}
          today={today}
          checkIn={checkIn}
          checkOut={checkOut}
          note={dateNote}
          onPick={pickDay}
          onClose={() => setDatesOpen(false)}
          onConfirm={() => {
            if (!checkIn || !checkOut) {
              setDateNote("Indiquez les dates du séjour.");
              return;
            }
            setDateNote("");
            setDatesOpen(false);
          }}
        />
        <UnifiedHotelPartyPicker open={partyOpen} rooms={rooms} onChange={setRooms} onClose={() => setPartyOpen(false)} />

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
          </div>
        </details>
        {busy ? (
          <div className="space-y-1">
            <BusyBar label="Recherche chez les fournisseurs" />
            <p className="text-sm text-[var(--admin-navy)]">
              Recherche en cours{searchSeconds ? ` · ${searchSeconds} s` : ""}. Cela peut prendre une trentaine de secondes.
            </p>
          </div>
        ) : null}
        {note ? <p className="text-sm text-[var(--admin-navy)]">{note}</p> : null}
      </form>

      {busy ? <HotelSearchSkeletons /> : null}

      {result && !busy ? (
        <SearchResults
          key={lastStay ? hotelRoomsCacheKey({ canonical: { id: "sejour" }, providers: [], rates: [] }, lastStay) : "sejour"}
          result={result}
          hotels={hotels}
          stay={lastStay}
          place={(intent || detectDeskQuery(query)).destination || query}
          hotelName={(intent || detectDeskQuery(query)).hotel}
          adults={rooms.reduce((sum, room) => sum + room.adults, 0)}
          childCount={childrenCount}
          expediaEnabled={expediaEnabled}
          onHotels={(update) =>
            setResult((current) => (current ? { ...current, hotels: update(current.hotels || []) } : current))
          }
        />
      ) : null}
    </div>
  );
}

function HotelSearchSkeletons() {
  return (
    <ul className="space-y-3" aria-hidden>
      {Array.from({ length: 4 }, (_, index) => (
        <li key={index} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-white">
          <div className="flex flex-col sm:flex-row">
            <div className="h-40 w-full animate-pulse bg-[var(--admin-navy)]/15 sm:h-36 sm:w-56" />
            <div className="flex-1 space-y-3 p-4">
              <div className="h-5 w-2/3 animate-pulse rounded bg-[var(--admin-navy)]/10" />
              <div className="h-4 w-1/3 animate-pulse rounded bg-[var(--admin-navy)]/10" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--admin-navy)]/10" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function HotelPhotoCarousel({ images, name }: { images: string[]; name: string }) {
  const [active, setActive] = useState(0);
  if (!images.length) {
    return (
      <div className="flex h-full min-h-40 items-center justify-center text-[#C5A880]">
        <Icon name="hotel" className="h-8 w-8" />
      </div>
    );
  }
  const current = images[Math.min(active, images.length - 1)] || images[0];
  return (
    <div className="relative h-full min-h-40">
      {/* eslint-disable-next-line @next/next/no-img-element -- photo fournisseur https, hors next/image */}
      <img src={current} alt={`Photo de ${name}`} loading="lazy" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
      {images.length > 1 ? (
        <>
          <button
            type="button"
            aria-label="Photo précédente"
            className="absolute left-2 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[var(--admin-navy)]"
            onClick={() => setActive((value) => (value - 1 + images.length) % images.length)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Photo suivante"
            className="absolute right-2 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[var(--admin-navy)]"
            onClick={() => setActive((value) => (value + 1) % images.length)}
          >
            ›
          </button>
        </>
      ) : null}
    </div>
  );
}

function groupRatesByRoom(rates: RateRow[]) {
  return groupEquivalentRooms(rates);
}

const ROOM_CRITERIA_FILTERS: Array<{ id: RateCriteriaFilter; label: string }> = [
  { id: "all", label: "Tous" },
  { id: "refundable", label: "Annulable" },
  { id: "breakfast", label: "Petit-déjeuner inclus" },
];

function RoomCriteriaFilters({
  value,
  onChange,
}: {
  value: RateCriteriaFilter;
  onChange: (next: RateCriteriaFilter) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer les tarifs">
      {ROOM_CRITERIA_FILTERS.map((filter) => (
        <button
          key={filter.id}
          type="button"
          aria-pressed={value === filter.id}
          className={`inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold ${
            value === filter.id
              ? "bg-[var(--admin-navy)] text-white"
              : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"
          }`}
          onClick={() => onChange(filter.id)}
        >
          {filter.label}
        </button>
      ))}
    </div>
  );
}

function HotelRoomGroups({
  rates,
  hotel,
  stay,
  nights,
  criteria,
  onCriteria,
  selectedKeys,
  selectionFull,
  onToggleQuote,
  onAddQuote,
}: {
  rates: RateRow[];
  hotel: HotelRow;
  stay: RoomsStayKey | null;
  nights: number;
  criteria: RateCriteriaFilter;
  onCriteria: (next: RateCriteriaFilter) => void;
  selectedKeys: Set<string>;
  selectionFull: boolean;
  onToggleQuote: (option: HotelQuoteOption) => void;
  onAddQuote: (option: HotelQuoteOption) => void;
}) {
  const visibleRooms = filterRatesByCriteria(rates, criteria);
  const groups = groupRatesByRoom(visibleRooms);
  return (
    <div className="mt-3 space-y-4">
      <RoomCriteriaFilters value={criteria} onChange={onCriteria} />
      {!groups.length ? <p className="text-sm text-muted">Aucun tarif pour ce filtre.</p> : null}
      {groups.map((group) => {
        const providerCount = groupedRoomProviderLabel(group.providers.length);
        return (
          <section key={group.key} className="overflow-x-hidden rounded-2xl border border-[var(--border)] p-3">
            <div className="flex flex-col gap-3 sm:flex-row">
              <RoomPhotos images={group.images} name={group.name} />
              <div className="min-w-0 flex-1">
                {providerCount ? (
                  <p className="text-sm font-semibold text-[var(--admin-navy)]">
                    {providerCount} · dès {formatComparedNet(group.best)}
                  </p>
                ) : null}
                <h3 className="font-semibold text-[var(--admin-navy)]">{group.name}</h3>
                <RoomRateDetails
                  description={group.description}
                  amenities={group.amenities}
                  capacity={group.capacity}
                />
              </div>
            </div>
            <RoomComparableRates
              groupName={group.name}
              rates={group.rates}
              hotel={hotel}
              stay={stay}
              nights={nights}
              selectedKeys={selectedKeys}
              selectionFull={selectionFull}
              onToggleQuote={onToggleQuote}
              onAddQuote={onAddQuote}
            />
          </section>
        );
      })}
    </div>
  );
}

function hotelComparableSummary(rates: RateRow[]) {
  const rooms = groupEquivalentRooms(rates);
  const counters = rooms.reduce(
    (total, room) => {
      const next = roomRateCounters(groupComparableRates(room.rates));
      return {
        comparable: total.comparable + next.comparable,
        hidden: total.hidden + next.hidden,
        total: total.total + next.total,
      };
    },
    { comparable: 0, hidden: 0, total: 0 }
  );
  return comparableOffersLabel(counters);
}

function RoomComparableRates({
  groupName,
  rates,
  hotel,
  stay,
  nights,
  selectedKeys,
  selectionFull,
  onToggleQuote,
  onAddQuote,
}: {
  groupName: string;
  rates: RateRow[];
  hotel: HotelRow;
  stay: RoomsStayKey | null;
  nights: number;
  selectedKeys: Set<string>;
  selectionFull: boolean;
  onToggleQuote: (option: HotelQuoteOption) => void;
  onAddQuote: (option: HotelQuoteOption) => void;
}) {
  const groups = groupComparableRates(rates);
  const counters = roomRateCounters(groups);
  const roomBest = groups[0]?.best;
  const [openHidden, setOpenHidden] = useState<Record<string, boolean>>({});
  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-[var(--admin-navy)]" data-desk-rate-counters="1">
        {comparableOffersLabel(counters)}
      </p>
      {groups.map((comparableGroup) => (
        <ComparableRateCategory
          key={comparableGroup.key}
          groupName={groupName}
          group={comparableGroup}
          roomBest={roomBest}
          hotel={hotel}
          stay={stay}
          nights={nights}
          selectedKeys={selectedKeys}
          selectionFull={selectionFull}
          hiddenOpen={Boolean(openHidden[comparableGroup.key])}
          onToggleHidden={() =>
            setOpenHidden((current) => ({ ...current, [comparableGroup.key]: !current[comparableGroup.key] }))
          }
          onToggleQuote={onToggleQuote}
          onAddQuote={onAddQuote}
        />
      ))}
    </div>
  );
}

function ComparableRateCategory({
  groupName,
  group,
  roomBest,
  hotel,
  stay,
  nights,
  selectedKeys,
  selectionFull,
  hiddenOpen,
  onToggleHidden,
  onToggleQuote,
  onAddQuote,
}: {
  groupName: string;
  group: ComparableRateGroup<RateRow>;
  roomBest?: RateRow;
  hotel: HotelRow;
  stay: RoomsStayKey | null;
  nights: number;
  selectedKeys: Set<string>;
  selectionFull: boolean;
  hiddenOpen: boolean;
  onToggleHidden: () => void;
  onToggleQuote: (option: HotelQuoteOption) => void;
  onAddQuote: (option: HotelQuoteOption) => void;
}) {
  const hiddenEntries = Object.entries(group.hiddenByProvider);
  return (
    <div className="space-y-2">
      <p className="break-words text-sm font-semibold text-[var(--admin-navy)]">
        {comparableGroupHeading(group, formatComparedNet(group.best))}
      </p>
      <ul className="space-y-2">
        {group.visible.map((rate, index) => (
          <ComparableRateCard
            key={`${rate.source}-${rate.providerHotelId}-${rate.roomName}-${rate.netCents}-v-${index}`}
            rate={rate}
            groupName={groupName}
            cheapest={group.best}
            roomBest={roomBest}
            nights={nights}
            hotel={hotel}
            stay={stay}
            bookingIndex={`${group.key}-v-${index}`}
            selectedKeys={selectedKeys}
            selectionFull={selectionFull}
            onToggleQuote={onToggleQuote}
            onAddQuote={onAddQuote}
            showDelta={!isCheapestVisibleRate(group.visible, rate) && group.visible.length >= 2}
          />
        ))}
      </ul>
      {group.hidden.length ? (
        <div className="space-y-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--admin-navy)] underline underline-offset-2"
            aria-expanded={hiddenOpen}
            onClick={onToggleHidden}
          >
            {hiddenOpen
              ? "Replier les tarifs redondants"
              : hiddenEntries.length === 1
                ? hiddenRatesToggleLabel(hiddenEntries[0]![1], hiddenEntries[0]![0])
                : hiddenRatesToggleLabel(group.hidden.length)}
          </button>
          {hiddenOpen ? (
            <ul className="space-y-2">
              {group.hidden.map((rate, index) => (
                <ComparableRateCard
                  key={`${rate.source}-${rate.providerHotelId}-${rate.roomName}-${rate.netCents}-h-${index}`}
                  rate={rate}
                  groupName={groupName}
                  cheapest={group.best}
                  roomBest={roomBest}
                  nights={nights}
                  hotel={hotel}
                  stay={stay}
                  bookingIndex={`${group.key}-h-${index}`}
                  selectedKeys={selectedKeys}
                  selectionFull={selectionFull}
                  onToggleQuote={onToggleQuote}
                  onAddQuote={onAddQuote}
                  showDelta
                  folded
                />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ComparableRateCard({
  rate,
  groupName,
  cheapest,
  roomBest,
  nights,
  hotel,
  stay,
  bookingIndex,
  selectedKeys,
  selectionFull,
  onToggleQuote,
  onAddQuote,
  showDelta,
  folded = false,
}: {
  rate: RateRow;
  groupName: string;
  cheapest: RateRow;
  roomBest?: RateRow;
  nights: number;
  hotel: HotelRow;
  stay: RoomsStayKey | null;
  bookingIndex: string;
  selectedKeys: Set<string>;
  selectionFull: boolean;
  onToggleQuote: (option: HotelQuoteOption) => void;
  onAddQuote: (option: HotelQuoteOption) => void;
  showDelta: boolean;
  folded?: boolean;
}) {
  const quote =
    stay &&
    hotelQuoteOptionFromDesk({
      hotelId: hotel.canonical.id,
      hotel: {
        name: hotel.canonical.name,
        city: hotel.canonical.city,
        stars: hotel.canonical.stars,
        providers: hotel.providers,
      },
      rate,
      stay,
    });
  const cheapestInRoom = Boolean(roomBest && roomBest === rate);
  return (
    <li
      className={`flex min-w-0 flex-col gap-3 rounded-xl p-3 sm:flex-row sm:items-start sm:justify-between ${
        folded ? "border border-dashed border-[var(--border)] bg-white" : "bg-[var(--admin-peach)]/40"
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">{providerLabel(rate.source)}</p>
          {cheapestInRoom ? <DeskCheapestBadge /> : null}
        </div>
        {supplierRoomLabelDiffers(groupName, rate.roomName) ? (
          <p className="break-words text-xs text-muted">{rate.roomName}</p>
        ) : null}
        <DeskRateCriteriaPills
          boardLabel={rateBoardLabel(rateBoardKind(rate))}
          cancellationLabel={rateCancellationLabel(rateCancellationKind(rate))}
        />
        <DeskRatePerkPills perks={rate.perks} />
        <DeskRateCancelLine rate={rate} />
        <DeskRateTaxLine rate={rate} />
      </div>
      <div className="w-full min-w-0 sm:w-auto sm:max-w-xs sm:text-right">
        <DeskRatePriceBlock rate={rate} cheapest={cheapest} nights={nights} showDelta={showDelta} />
        <div className="mt-3 w-full md:mt-2 md:w-auto">
          <RateBooking rate={rate} hotel={hotel} stay={stay} index={bookingIndex} />
        </div>
        {quote ? (
          <QuoteRateActions
            selected={selectedKeys.has(quote.key)}
            disabled={selectionFull}
            onToggle={() => onToggleQuote(quote)}
            onAdd={() => onAddQuote(quote)}
          />
        ) : null}
      </div>
    </li>
  );
}

function roomsAwaitFullLoad(hotel: HotelRow, load: RoomsLoad | undefined, stay: RoomsStayKey | null) {
  if (!stay) return false;
  if (load?.status === "ready" || load?.status === "error") return false;
  const needsContent = !hotel.description || hotel.rates.every((rate) => !(rate.roomImages || []).length);
  return needsFullHotelRooms(hotel) || needsContent;
}

function RoomGroupsSkeleton() {
  return (
    <div className="mt-3 space-y-3" aria-hidden>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="rounded-2xl border border-[var(--border)] p-3">
          <div className="h-5 w-1/2 animate-pulse rounded bg-[var(--admin-navy)]/10" />
          <div className="mt-3 h-16 animate-pulse rounded-xl bg-[var(--admin-peach)]/50" />
        </div>
      ))}
    </div>
  );
}

function HotelDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const cleaned = cleanDeskVisibleCopy(text) || text;
  const long = cleaned.length > 280;
  const shown = !long || open ? cleaned : `${cleaned.slice(0, 280).trim()}…`;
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
        <img src={current} alt={`Photo de ${name}`} loading="lazy" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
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
              <img src={url} alt={`Photo ${index + 1} de ${name}`} loading="lazy" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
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
  index: string | number;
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

function RoomRateDetails({
  description,
  amenities,
  capacity,
}: {
  description?: string | null;
  amenities: string[];
  capacity?: number | null;
}) {
  return (
    <div className="space-y-1 text-sm text-muted">
      {capacity ? <p>{capacity} personne{capacity > 1 ? "s" : ""}</p> : null}
      {description ? <p>{description}</p> : null}
      {amenities.length ? <p>{amenities.join(" · ")}</p> : null}
    </div>
  );
}

function SearchResults({
  result,
  hotels,
  stay,
  place,
  hotelName,
  adults,
  childCount,
  expediaEnabled = false,
  onHotels,
}: {
  result: SearchResponse;
  hotels: HotelRow[];
  stay: RoomsStayKey | null;
  place: string;
  hotelName: string;
  adults: number;
  childCount: number;
  expediaEnabled?: boolean;
  onHotels: (update: (hotels: HotelRow[]) => HotelRow[]) => void;
}) {
  const cache = useRef(new Map<string, RateRow[]>());
  const inflight = useRef(new Map<string, Promise<void>>());
  const [loads, setLoads] = useState<Record<string, RoomsLoad>>({});
  const [filters, setFilters] = useState<DeskFilters>({ ...DEFAULT_DESK_FILTERS, name: hotelName || "" });
  const [view, setView] = useState<"liste" | "carte">("liste");
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [openHotelId, setOpenHotelId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshed, setRefreshed] = useState<Record<string, boolean>>({});
  const [roomCriteria, setRoomCriteria] = useState<Record<string, RateCriteriaFilter>>({});
  const [selectedQuotes, setSelectedQuotes] = useState<HotelQuoteOption[]>([]);
  const [quoteCopied, setQuoteCopied] = useState(false);
  const [dossierQuotes, setDossierQuotes] = useState<HotelQuoteOption[] | null>(null);
  const [visibleCount, setVisibleCount] = useState(HOTEL_RESULTS_PAGE);
  const selectedKeys = new Set(selectedQuotes.map((row) => row.key));
  const nights = stay ? nightsBetween(stay.checkIn, stay.checkOut) : 0;

  function toggleQuote(option: HotelQuoteOption) {
    setQuoteCopied(false);
    setSelectedQuotes((current) => toggleHotelQuoteSelection(current, option));
  }

  function addQuote(option: HotelQuoteOption) {
    setDossierQuotes([option]);
  }

  async function copyQuotes() {
    const text = formatHotelQuoteWhatsApp(selectedQuotes);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setQuoteCopied(true);
    } catch {
      setQuoteCopied(false);
    }
  }

  useEffect(() => {
    if (!openHotelId) return;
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
                  description: row.description?.trim() ? row.description : json.description || null,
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
        if (!json.error) setRefreshed((current) => ({ ...current, [hotel.canonical.id]: true }));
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
  const activeFilters =
    !expediaEnabled && filters.provider === "expedia" ? { ...filters, provider: "all" as const } : filters;
  const filtered = applyDeskFilters(hotels, activeFilters);
  const shownHotels = filtered.slice(0, visibleCount);
  const remainingHotels = Math.max(0, filtered.length - shownHotels.length);
  const mapHotels = hotelResultsMapRows(filtered, (hotel) => (hotel.bestRate ? formatComparedNet(hotel.bestRate) : "—"));

  function revealHotel(id: string, openRooms = false) {
    setSelectedMapId(id);
    if (openRooms) setOpenHotelId(id);
    const index = filtered.findIndex((row) => row.canonical.id === id);
    if (index >= 0) setVisibleCount((count) => Math.max(count, index + 1));
    if (window.matchMedia("(max-width: 1023px)").matches) setView("liste");
    const hotel = hotels.find((row) => row.canonical.id === id);
    if (hotel && openRooms) void loadHotelRooms(hotel);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const node = document.getElementById(`desk-hotel-${id}`);
        node?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(result.providers || [])
          .filter((row) => !(row.provider === "expedia" && row.status === "desactive"))
          .map((row) => (
          <StatusChip key={row.provider} tone={STATUS_TONE[row.status as keyof typeof STATUS_TONE] || "navy"}>
            {providerLabel(row.provider)} · {providerStatusLabel(row.status)}
            {row.rateCount ? ` · ${row.rateCount}` : ""}
          </StatusChip>
        ))}
      </div>
      {(result.providers || []).some((row) => row.message) ? (
        <ul className="space-y-1 text-sm text-[var(--admin-navy)]">
          {(result.providers || [])
            .filter((row) => row.message && !(row.provider === "expedia" && row.status === "desactive"))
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
      {!hotels.length ? <p className="text-sm text-muted">{result.unresolved ? "Aucune destination trouvée." : "Aucun hôtel pour ces dates."}</p> : null}
      {hotels.length ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">
            {staySummary({
              count: filtered.length,
              place,
              checkIn: stay?.checkIn || "",
              checkOut: stay?.checkOut || "",
              adults,
              children: childCount,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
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
              className={`rounded-full px-3 py-1 text-xs font-semibold lg:hidden ${view === "liste" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => setView("liste")}
            >
              Liste
            </button>
            <button
              type="button"
              aria-pressed={view === "carte"}
              className={`rounded-full px-3 py-1 text-xs font-semibold lg:hidden ${view === "carte" ? "bg-[var(--admin-navy)] text-white" : "border border-[var(--admin-navy)] text-[var(--admin-navy)]"}`}
              onClick={() => setView("carte")}
            >
              Carte
            </button>
          </div>
        </div>
      ) : null}
      {hotels.length ? (
        <div className={filtersOpen ? "block" : "hidden lg:block"}>
          <HotelResultsFilters
            filters={filters}
            shown={filtered.length}
            total={hotels.length}
            expediaEnabled={expediaEnabled}
            onChange={(next) => {
              setFilters(next);
              setVisibleCount(HOTEL_RESULTS_PAGE);
            }}
          />
        </div>
      ) : null}
      {hotels.length && !filtered.length ? (
        <p className="text-sm text-muted">Aucun hôtel ne correspond à ces filtres.</p>
      ) : null}
      <QuoteSelectionBar
        count={selectedQuotes.length}
        copied={quoteCopied}
        onCopy={() => void copyQuotes()}
        onClear={() => {
          setSelectedQuotes([]);
          setQuoteCopied(false);
        }}
        onAdd={() => setDossierQuotes(selectedQuotes)}
      />
      <AddHotelToDossierModal open={Boolean(dossierQuotes?.length)} options={dossierQuotes || []} onClose={() => setDossierQuotes(null)} />
      {hotels.length && filtered.length ? (
        <div className={`lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)] lg:items-start lg:gap-4 ${selectedQuotes.length ? "pb-[calc(12rem+env(safe-area-inset-bottom))] lg:pb-28" : ""}`}>
          <div className={view === "carte" ? "hidden lg:block" : ""}>
      <ul className="space-y-3">
        {shownHotels.map((hotel) => {
          const best = hotel.bestRate;
          const address = hotelPlace(hotel);
          const shownRates = hotel.visibleRates;
          const stars = deskStarBadge(hotel.canonical.stars, hotel.providers);
          const refundable = hotel.rates.some((rate) => rate.cancellation.refundable);
          const breakfast = hotel.rates.some((rate) => rateHasBreakfast(rate));
          return (
            <li
              key={hotel.canonical.id}
              id={`desk-hotel-${hotel.canonical.id}`}
              className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${
                selectedMapId === hotel.canonical.id
                  ? "border-[var(--admin-gold)] ring-2 ring-[var(--admin-gold)]"
                  : "border-[var(--border)]"
              }`}
            >
              <div className="flex flex-col sm:flex-row">
                <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-[var(--admin-navy)] sm:aspect-auto sm:min-h-40 sm:w-56">
                  <HotelPhotoCarousel images={hotel.images?.length ? hotel.images : hotel.imageUrl ? [hotel.imageUrl] : []} name={hotel.canonical.name} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">{hotel.canonical.name}</h2>
                    {stars?.kind === "stars" ? <p className="text-sm tracking-wide text-[var(--admin-gold)]">{stars.label}</p> : null}
                    {stars?.kind === "luxury" ? (
                      <p className="mt-1 inline-flex rounded-full border border-[var(--admin-gold)]/50 bg-[#f6f1e8] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-navy)]">
                        {stars.label}
                      </p>
                    ) : null}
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
                  {best ? <DeskStartingPrice rate={best} nights={nights} refreshed={refreshed[hotel.canonical.id]} /> : null}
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
                  Voir les chambres · {hotelComparableSummary(shownRates)}
                </summary>
                {roomsAwaitFullLoad(hotel, loads[hotel.canonical.id], stay) || loads[hotel.canonical.id]?.status === "loading" ? (
                  <>
                    <p className="mt-2 text-sm text-muted">Chargement de toutes les chambres…</p>
                    <RoomGroupsSkeleton />
                  </>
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
                {roomsAwaitFullLoad(hotel, loads[hotel.canonical.id], stay) || loads[hotel.canonical.id]?.status === "loading" ? null : (
                  <HotelRoomGroups
                    rates={shownRates}
                    hotel={hotel}
                    stay={stay}
                    nights={nights}
                    criteria={roomCriteria[hotel.canonical.id] || "all"}
                    onCriteria={(next) => setRoomCriteria((current) => ({ ...current, [hotel.canonical.id]: next }))}
                    selectedKeys={selectedKeys}
                    selectionFull={selectedQuotes.length >= MAX_HOTEL_QUOTE_OPTIONS}
                    onToggleQuote={toggleQuote}
                    onAddQuote={addQuote}
                  />
                )}
              </details>
            </li>
          );
        })}
      </ul>
      {remainingHotels ? (
        <button
          type="button"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-[var(--admin-navy)] px-4 text-sm font-semibold text-[var(--admin-navy)]"
          onClick={() => setVisibleCount((count) => count + HOTEL_RESULTS_PAGE)}
        >
          Afficher plus · {shownHotels.length} sur {filtered.length}
        </button>
      ) : null}
          </div>
          <div className={`lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto ${view === "liste" ? "hidden lg:block" : ""}`}>
            <HotelResultsMap
              hotels={mapHotels}
              selectedId={selectedMapId}
              onSelect={(id) => {
                if (!id) {
                  setSelectedMapId(null);
                  return;
                }
                revealHotel(id);
              }}
              onOpen={(id) => revealHotel(id, true)}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

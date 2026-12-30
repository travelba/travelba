import { BookingHero } from "@/components/crm/BookingHero";
import { ReservationFiles } from "@/components/crm/ReservationFiles";
import { BrandMark } from "@/components/crm/ui";
import { CarnetItinerary } from "@/components/account/CarnetItinerary";
import { stayHeroPlace } from "@/lib/crm/carnet";
import { applyClientStayFace, clientStayFace } from "@/lib/crm/client-stay-face";
import { bookingTotalFromItems } from "@/lib/crm/bookings";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { attachmentPreviews } from "@/lib/crm/preview-files";
import { siteConfig } from "@/lib/site";
import type { PhoneCalendarLinks } from "@/lib/crm/calendar-ics";
import { shownClientNote, type PublicBooking } from "@/lib/crm/public-booking";
import type { CrmBookingDocument, CrmBookingItem } from "@/lib/crm/types";

/** Page du voyage : itinéraire et documents. Pas de compte, pas de facturation. Reçoit la projection publique, jamais la ligne brute. */
export function PublicTripView({
  booking,
  items,
  docs,
  partage = null,
  calendarBase,
  phones = null,
  notice = null,
  cardFootnotes = null,
  showSalePrices = false,
  moneySummary = null,
}: {
  booking: PublicBooking;
  items: CrmBookingItem[];
  docs: CrmBookingDocument[];
  partage?: string | null;
  calendarBase?: string | null;
  phones?: PhoneCalendarLinks | null;
  /** Bandeau discret. Le lien public n’en a pas. */
  notice?: string | null;
  /** Ligne sous une carte. Le lien public n’en a pas. */
  cardFootnotes?: Record<string, string> | null;
  /** Le lien public retire les prix. Le lien interne les garde. */
  showSalePrices?: boolean;
  /** Récapitulatif interne. Absent du lien public. */
  moneySummary?: { sale: string; cost?: string; margin?: string; marginPercent?: string } | null;
}) {
  const face = clientStayFace({
    title: booking.title,
    destination: booking.destination,
    startDate: booking.start_date,
    endDate: booking.end_date,
    items,
  });
  const shownBooking = applyClientStayFace(booking, face);
  const shown = showSalePrices ? items : items.map((item) => ({ ...item, amount: null }));
  const saleTotal = showSalePrices
    ? formatMoney(bookingTotalFromItems(shown), booking.currency || "EUR")
    : "";
  const headline = face.title || "Séjour";
  const clientNote = shownClientNote(booking.notes_client);
  const placeLine = stayHeroPlace(headline, face.destination, shown);
  const attachments = attachmentPreviews(docs, shown, booking.reference).map((file) => ({
    ...file,
    partage,
  }));
  const agenda = calendarBase === undefined ? (partage ? `/v/${partage}/agenda.ics` : null) : calendarBase;

  return (
    <main className="mx-auto min-h-screen w-full max-w-[480px] bg-[#f4f1ea] px-4 py-6 text-[#0B192C]">
      {notice ? <p className="mb-3 text-center text-[11px] font-semibold text-[#9e7e51]">{notice}</p> : null}
      <header className="mb-4">
        <BrandMark href={siteConfig.url} compact />
      </header>

      <BookingHero
        booking={shownBooking}
        places={face.places}
        items={shown}
        partage={partage}
        priority
        className="rounded-2xl shadow-[0_16px_36px_rgba(11,31,58,0.25)]"
      >
        <div className="absolute inset-0 flex flex-col justify-between p-4">
          <div className="flex justify-end">
            <span className="rounded-full bg-black/35 px-3 py-1 text-[11px] font-bold backdrop-blur">
              {booking.reference}
            </span>
          </div>
          <div>
            <h1 className="font-display text-[1.7rem] font-extrabold leading-tight">{headline}</h1>
            {placeLine ? <p className="text-sm text-white/75">{placeLine}</p> : null}
            <p className="text-sm text-white/75">
              {formatDateFr(shownBooking.start_date)} — {formatDateFr(shownBooking.end_date)}
            </p>
          </div>
        </div>
      </BookingHero>

      {clientNote ? (
        <p className="aura-card mt-5 whitespace-pre-line rounded-[1.25rem] bg-white p-4 text-sm leading-relaxed">
          {clientNote}
        </p>
      ) : null}

      <div className="mt-5">
        <CarnetItinerary
          booking={shownBooking}
          items={shown}
          docs={docs}
          partage={partage}
          calendarBase={agenda}
          phones={phones}
          cardFootnotes={cardFootnotes}
          documentsHref={docs.length ? "#vos-documents" : null}
        />
      </div>

      {showSalePrices ? (
        <p className="mt-5 flex items-center justify-between rounded-2xl bg-[#0B192C] px-4 py-3 text-sm text-[#F3EDE2]">
          <span className="font-semibold">Total du voyage</span>
          <span className="font-semibold tabular-nums">{moneySummary?.sale || saleTotal}</span>
        </p>
      ) : null}
      {moneySummary?.cost ? (
        <section className="mt-3 rounded-2xl border border-[#e8e4dc] bg-white px-4 py-3 text-sm text-[#5c584f]">
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#9e7e51]">Récapitulatif</p>
          <p className="mt-2 flex justify-between">
            <span>Vente</span>
            <span className="font-semibold tabular-nums text-[#0B192C]">{moneySummary.sale}</span>
          </p>
          <p className="mt-1 flex justify-between">
            <span>Coût</span>
            <span className="font-semibold tabular-nums text-[#0B192C]">{moneySummary.cost}</span>
          </p>
          <p className="mt-1 flex justify-between">
            <span>Marge</span>
            <span className="font-semibold tabular-nums text-[#0B192C]">
              {moneySummary.margin}
              {moneySummary.marginPercent ? ` · ${moneySummary.marginPercent}` : ""}
            </span>
          </p>
        </section>
      ) : null}

      <div className="mt-5">
        <ReservationFiles
          attachments={attachments}
          showPassports={false}
          attachmentsLabel="Documents du voyage"
          emptyLabel="Aucun document sur ce voyage."
          sectionId="vos-documents"
        />
      </div>

      <p className="mt-6 text-center text-xs text-muted">
        Page du voyage, sans connexion. Préparée par Travel Business Agency.
      </p>
    </main>
  );
}

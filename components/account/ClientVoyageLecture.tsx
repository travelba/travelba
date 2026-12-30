import { CarnetItinerary } from "@/components/account/CarnetItinerary";
import { ClientTripBody } from "@/components/account/ClientTripBody";
import { StayExpenses } from "@/components/account/StayExpenses";
import { AccountBrand } from "@/components/account/AccountBrand";
import { BookingHero } from "@/components/crm/BookingHero";
import { ReservationFiles } from "@/components/crm/ReservationFiles";
import { unlinkedDocuments } from "@/lib/crm/carnet";
import { formatDateFr } from "@/lib/crm/money";
import { attachmentPreviews } from "@/lib/crm/preview-files";
import { shownClientNote } from "@/lib/crm/public-booking";
import type { PhoneCalendarLinks } from "@/lib/crm/calendar-ics";
import type { VoyageLecture } from "@/lib/crm/voyage-share";
import { siteConfig } from "@/lib/site";

/**
 * Le séjour, avec le même corps que l’espace client.
 * Pas de paiement, pas de compte, pas d’autre dossier.
 */
export function ClientVoyageLecture({
  lecture,
  token,
  phones = null,
}: {
  lecture: VoyageLecture;
  token: string;
  phones?: PhoneCalendarLinks | null;
}) {
  const { booking } = lecture;
  const note = shownClientNote(booking.notes_client);
  const loose = unlinkedDocuments(lecture.docs, lecture.items);
  const files = attachmentPreviews(loose, lecture.items, booking.reference).map((file) => ({
    ...file,
    partage: token,
  }));
  const agenda = `/voyage/${token}/agenda.ics`;

  return (
    <main className="account-app admin-af min-h-screen">
      <header className="border-b border-[#e5e3dc] bg-[rgba(250,249,246,0.94)]">
        <div className="mx-auto flex h-16 max-w-[480px] items-center px-4 sm:px-5">
          <AccountBrand href={siteConfig.url} compact />
        </div>
      </header>
      <div className="mx-auto w-full max-w-[480px] px-4 py-5 sm:px-5">
        <ClientTripBody
          intro={
            <>
              <BookingHero
                booking={booking}
                places={lecture.places}
                items={lecture.items}
                partage={token}
                priority
                className="rounded-2xl shadow-[0_16px_36px_rgba(11,31,58,0.25)]"
              >
                <div className="absolute inset-0 flex flex-col justify-between p-4">
                  <div className="flex justify-end">
                    <span className="rounded-full bg-black/35 px-3 py-1 text-[11px] font-bold text-white backdrop-blur">
                      {booking.reference}
                    </span>
                  </div>
                  <div>
                    <h1 className="font-display text-[1.7rem] font-extrabold leading-tight text-white">{lecture.headline}</h1>
                    {lecture.placeLine ? <p className="text-sm text-white/75">{lecture.placeLine}</p> : null}
                    <p className="text-sm text-white/75">
                      {formatDateFr(booking.start_date)} — {formatDateFr(booking.end_date)}
                    </p>
                  </div>
                </div>
              </BookingHero>
              {note ? (
                <p className="aura-card whitespace-pre-line rounded-[1.25rem] bg-white p-4 text-sm leading-relaxed text-[var(--admin-navy)]">
                  {note}
                </p>
              ) : null}
            </>
          }
          itinerary={
            <CarnetItinerary
              booking={booking}
              items={lecture.items}
              docs={lecture.docs}
              pricesVisible={lecture.pricesVisible}
              cardPrices={lecture.cardPrices}
              partage={token}
              calendarBase={agenda}
              phones={phones}
              documentsHref={lecture.docs.length ? "#vos-documents" : null}
            />
          }
          amount={
            lecture.priceLabel ? (
              <section className="aura-card space-y-2 rounded-[1.35rem] bg-white p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">Montant du séjour</p>
                <p className="font-display text-2xl font-extrabold text-[var(--admin-navy)]">{lecture.priceLabel}</p>
                {lecture.insuranceLines.map((line) => (
                  <p key={line.id} className="text-sm text-muted">
                    {line.label}
                    {line.price ? ` · ${line.price}` : ""}
                  </p>
                ))}
              </section>
            ) : null
          }
          expenses={lecture.expenseLines.length ? <StayExpenses lines={lecture.expenseLines} /> : null}
          tail={
            <ReservationFiles
              showPassports={false}
              attachments={files}
              attachmentsLabel="Documents du voyage"
              emptyLabel="Aucun document sur ce voyage."
              sectionId="vos-documents"
            />
          }
        />
        <p className="mt-6 text-center text-xs text-muted">Lecture seule. Préparée par Travel Business Agency.</p>
      </div>
    </main>
  );
}

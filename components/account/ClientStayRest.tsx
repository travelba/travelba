import { Suspense } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BoardingPassActions } from "@/components/account/BoardingPassActions";
import { StayBoardingAttachments } from "@/components/account/StayBoardingAttachments";
import { loadClientCheckinStatus } from "@/lib/crm/client-boarding-pass-load";
import { cookies } from "next/headers";
import { ExtrasPanel } from "@/components/crm/ExtrasPanel";
import { VisaSection } from "@/components/crm/VisaSection";
import { findVisaExtra, visaProposed, type ServiceRefusal } from "@/lib/crm/extras";
import { settledFormalityCountries } from "@/lib/crm/visa-cover";
import { frenchPassportTrip } from "@/lib/crm/visa-trip";
import { visaRequestShown, type ClientVisaStep } from "@/lib/crm/visa-flow";
import { loadVisaTravelerRows } from "@/lib/crm/visa-traveler-write";
import { pliantConfigured } from "@/lib/crm/pliant";
import { agencyFeeForBooking } from "@/lib/crm/agency-fee-rate";
import { todayIsoDate } from "@/lib/crm/money";
import { insuranceLineLabel, itemPriceLabel, unlinkedDocuments, whatsappModifyHref } from "@/lib/crm/carnet";
import { isBoardingPassDocument } from "@/lib/crm/online-checkin";
import { CarnetItinerary } from "@/components/account/CarnetItinerary";
import { EncoursPayment } from "@/components/account/EncoursPayment";
import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { SepaInFlight } from "@/components/account/SepaInFlight";
import { googlePhoneMap } from "@/lib/crm/calendar-ics";
import { ClientTripBody } from "@/components/account/ClientTripBody";
import { StayFormalityBanner } from "@/components/account/StayFormalityBanner";
import { StayPracticalInfo } from "@/components/account/StayPracticalInfo";
import { buildFormalityBanner } from "@/lib/crm/formality-banner";
import { shownPracticalInfo } from "@/lib/crm/practical-info";
import { missingPassportCount } from "@/lib/crm/trip-documents";
import { siteConfig } from "@/lib/site";
import { ReservationFiles } from "@/components/crm/ReservationFiles";
import { attachmentPreviews, authorizationAttachmentPreviews, passportPreviewsForStay } from "@/lib/crm/preview-files";
import { loadHotelContacts } from "@/lib/crm/hotel-contact-load";
import { withoutHotelRosterItems } from "@/lib/crm/hotel-contact";
import { loadSepaScheduleViews } from "@/lib/crm/sepa-schedule";
import { createServiceClient } from "@/lib/supabase/admin";
import { TripSharePanel } from "@/components/account/TripSharePanel";
import { TripPassportGroup } from "@/components/crm/TripPassportGroup";
import { passportVaultRows } from "@/lib/crm/passport-vault";
import { companionsForShare, tripShareUrl } from "@/lib/crm/trip-share";
import { ensureTripShareCode } from "@/lib/crm/trip-share-load";
import { agencyFeeExtraAmounts, bookingTotalFromItems } from "@/lib/crm/bookings";
import { readForfaitAmount, readStayPriceMode } from "@/lib/crm/card-price";
import { readCommercialDiscount } from "@/lib/crm/commercial-discount";
import { loadDiscountLines } from "@/lib/crm/booking-discounts-db";
import { clientStayExpenseLines, clientStayPriceLabel } from "@/lib/crm/ledger-display";
import { chargeableTicketingFee, ticketingTicketCount } from "@/lib/crm/ticketing-fee";
import { loadClientLedger } from "@/lib/crm/client-ledger-load";
import { ibanLast4 } from "@/lib/crm/billing";
import { stripePublishableKey } from "@/lib/crm/stripe-publishable";
import { StayExpenses } from "@/components/account/StayExpenses";
import {
  isActiveItem,
  visibleServiceCopy,
  type CrmBooking,
  type CrmBookingDocument,
  type CrmBookingItem,
  type CrmBookingTraveler,
  type CrmCompanion,
  type CrmCustomer,
  type CrmTravelDocument,
  customerFullName,
} from "@/lib/crm/types";
import { expenseSoldToClient } from "@/lib/crm/pliant-expense";
import { bookingPayerLabel, type FundingCompany } from "@/lib/crm/funding-wallet";
import { toPublicBooking } from "@/lib/crm/public-booking";
import { clientHotelCancelOffers, type LeCancelRow } from "@/lib/crm/le-free-cancel";
import { DESK_COOKIE, deskBypass } from "@/lib/crm/desk-mode";
import { loadClientRestaurantEvenings } from "@/lib/crm/client-tables";
import { VosTables } from "@/components/account/VosTables";
import { stripClientMoneyItem, withoutClientInvoices } from "@/lib/crm/client-price-privacy";
import { walletSigningReady } from "@/lib/crm/wallet-sign";

type VisaRow = {
  id?: string;
  country: string;
  step?: ClientVisaStep;
  status?: string;
  accepted_at?: string | null;
  traveler_ids?: string[] | null;
};

function stayGuestLabel(travelers: CrmBookingTraveler[], customer: CrmCustomer) {
  const people = travelers
    .map((row) => [row.first_name, row.last_name].filter(Boolean).join(" ").trim())
    .filter(Boolean);
  if (people.length) return people.slice(0, 4).join(", ");
  const name = customerFullName(customer);
  return name === "Client" ? null : name;
}

async function loadLeCancelRows(bookingId: string): Promise<LeCancelRow[]> {
  try {
    const admin = createServiceClient();
    const { data, error } = await admin
      .from("crm_le_bookings")
      .select(
        "id, le_booking_id, confirmation_number, hotel_id, hotel_name, check_in, check_out, state, is_cancellable, cancellation_deadline, cancellation_policies, status"
      )
      .eq("crm_booking_id", bookingId);
    if (error || !data) return [];
    return (data as LeCancelRow[]).map((row) => ({
      ...row,
      le_booking_id: Number(row.le_booking_id),
      cancellation_policies: Array.isArray(row.cancellation_policies) ? row.cancellation_policies : [],
    }));
  } catch {
    return [];
  }
}

/**
 * Hôtel, grand livre et formalités : sous l’en-tête, sans le retenir.
 * Les contacts d’hôtel ne sortent pas sur l’itinéraire.
 */
export async function ClientStayRest({
  supabase,
  customer,
  booking,
  allItems,
  rawItems,
  travelers,
  docs,
  identityDocs,
  companions,
  refusals,
  visaRows,
  hidePrices = false,
}: {
  supabase: SupabaseClient;
  customer: CrmCustomer;
  booking: CrmBooking;
  allItems: CrmBookingItem[];
  rawItems: CrmBookingItem[];
  travelers: CrmBookingTraveler[];
  docs: CrmBookingDocument[];
  identityDocs: CrmTravelDocument[];
  companions: CrmCompanion[];
  refusals: ServiceRefusal[];
  visaRows: VisaRow[];
  /** Le client ne reçoit aucun montant. L’itinéraire et les pièces de voyage restent. */
  hidePrices?: boolean;
}) {
  const b = hidePrices ? { ...booking, prices_visible: false } : booking;
  const pub = toPublicBooking(b);
  const party = travelers;
  const visibleDocs = hidePrices ? withoutClientInvoices(docs) : docs;
  const identity = identityDocs;

  const [catalogItems, ledger, settled, expenseChoices, payerCompanies, shareUrl, leRows, tableEvenings, checkinByItem] = await Promise.all([
    loadHotelContacts(b.id, rawItems),
    hidePrices ? Promise.resolve(null) : loadClientLedger(supabase, customer, "client"),
    settledCountries(b, party, identity, customer),
    loadExpenseChoices(b.id, rawItems),
    loadPayerCompanies(supabase, b),
    loadShareUrl(b.id),
    b.customer_id === customer.id ? loadLeCancelRows(b.id) : Promise.resolve([] as LeCancelRow[]),
    b.customer_id === customer.id ? loadClientRestaurantEvenings(b.id) : Promise.resolve([]),
    loadClientCheckinStatus(b.id),
  ]);
  const schedules = hidePrices ? [] : await loadSepaScheduleViews(createServiceClient(), { customerId: customer.id });

  const visibleItems = (hidePrices ? withoutHotelRosterItems(catalogItems).map((item) => stripClientMoneyItem(item)) : withoutHotelRosterItems(catalogItems));
  const travelerStatuses = await loadVisaTravelerRows(supabase, b.id);
  const formalityRows = buildFormalityBanner({
    travelers: party.map((row) => ({
      id: row.id,
      name: [row.first_name, row.last_name].filter(Boolean).join(" ") || "Voyageur",
    })),
    statuses: travelerStatuses,
    documents: identity
      .filter((doc) => doc.doc_type === "eta" || doc.doc_type === "visa")
      .map((doc) => ({
        traveler_id: doc.traveler_id,
        href: doc.storage_path ? `/api/files?path=${encodeURIComponent(doc.storage_path)}` : null,
      })),
  });
  const jar = await cookies();
  const desk = Boolean(customer.auth_user_id && deskBypass(jar.get(DESK_COOKIE)?.value, customer.auth_user_id));
  const hotelCancels =
    b.customer_id === customer.id && !desk ? clientHotelCancelOffers(visibleItems, leRows, new Date()) : [];
  const insurances = visibleItems.filter((item) => item.kind === "insurance");
  const holder = {
    first_name: customer.first_name,
    last_name: customer.last_name,
    usage_name: customer.usage_name,
    birth_date: customer.birth_date,
  };
  const missingCount = missingPassportCount(party, identity, {
    holder,
    companions,
    returnOn: b.end_date || b.start_date,
  });
  const missingPassports = missingCount > 0;
  const modifyHref = whatsappModifyHref(siteConfig.whatsappNumber, b.reference, b.destination, {
    title: b.title,
    homeCity: customer.city,
    items: visibleItems,
  });
  const shareCompanions = companionsForShare(party, companions);
  const formalities = frenchPassportTrip(visibleItems, party.length);
  const feeExtras = agencyFeeExtraAmounts(allItems);
  const ticketCount = ticketingTicketCount({
    hasFlight: allItems.some((item) => item.kind === "flight"),
    travelerCount: party.length,
  });
  const ticketingFee = chargeableTicketingFee({
    items: allItems,
    status: b.status,
    travelerCount: party.length,
    feeMode: b.fee_mode,
  });
  const agencyFee = await agencyFeeForBooking(supabase, b);
  const stayMode = readStayPriceMode(b);
  const stayTotal = bookingTotalFromItems(allItems, { stayMode, forfaitAmount: readForfaitAmount(b) });
  const storedDiscounts = await loadDiscountLines([b.id]).catch(() => null);
  const discountLines = storedDiscounts ? storedDiscounts.get(b.id) || [] : null;
  const discount = readCommercialDiscount(b);
  const discountInput = discountLines ? { discounts: discountLines } : { discount };
  const expenseLines = hidePrices
    ? []
    : clientStayExpenseLines({
    expenses: expenseChoices,
    agencyCommission: b.agency_commission === true,
    agencyFeeRate: agencyFee.rate,
    stayTotal,
    currency: b.currency,
    pricesVisible: b.prices_visible !== false,
    extras: feeExtras,
    ticketingFee,
    ticketCount,
    ...discountInput,
  });
  const payerLabel = hidePrices ? null : bookingPayerLabel(b, payerCompanies);
  const encoursPay =
    hidePrices || !ledger || ledger.member || (ledger.owed.total <= 0 && !ledger.pockets?.some((pocket) => pocket.due >= 0.5)) ? null : (
      <section id="reglement" className="rounded-xl border border-[#e9e8e5]/60 bg-white p-4 shadow-sm">
        <SepaEcheancier schedules={schedules} />
        <SepaInFlight holds={ledger.sepaHolds || []} failures={ledger.sepaFailures || []} />
        <EncoursPayment
          company={ledger.owed.company}
          personal={ledger.owed.personal}
          pooled={ledger.owed.pooled}
          total={ledger.owed.total}
          currency={ledger.currency}
          soleCompanyName={ledger.soleCompanyName}
          stripeKey={stripePublishableKey()}
          pockets={ledger.pockets}
          ibanLast4={ibanLast4(customer.iban)}
          billingHref="/mon-compte/profil/facturation"
          holds={ledger.sepaHolds}
        />
      </section>
    );
  const passportRows = passportVaultRows(party, identity, todayIsoDate(), holder, b, companions);
  const looseDocs = unlinkedDocuments(hidePrices ? withoutClientInvoices(visibleDocs) : visibleDocs, visibleItems).filter(
    (doc) => !isBoardingPassDocument(doc)
  );
  const authorizationFiles = authorizationAttachmentPreviews(identity, party, b.id, b.reference);

  return (
    <ClientTripBody
      intro={
        <>
          {tableEvenings.length ? <VosTables reference={b.reference} evenings={tableEvenings} /> : null}
          <StayFormalityBanner rows={formalityRows} />
          <StayPracticalInfo text={shownPracticalInfo(b.practical_info)} />
          {encoursPay}
        </>
      }
      itinerary={
        <CarnetItinerary
          booking={pub}
          items={visibleItems}
          docs={visibleDocs}
          pricesVisible={!hidePrices && b.prices_visible !== false}
          cardPrices={stayMode !== "forfait"}
          calendarBase={`/mon-compte/reservations/${b.reference}/agenda.ics`}
          phones={googlePhoneMap(b, visibleItems)}
          walletReady={walletSigningReady()}
          guestLabel={stayGuestLabel(party, customer)}
          messagesHref={`/mon-compte/messages?sejour=${encodeURIComponent(b.reference)}`}
          services={{
            variant: "client",
            travelers: party,
            holder: customer,
            companions,
            whatsappHref: modifyHref,
          }}
          refusals={refusals}
          hotelCancels={hotelCancels}
          checkinByItem={checkinByItem}
          renderPasses={(itemIds, showBadge) => (
            <BoardingPassActions
              variant="flight"
              reference={b.reference}
              itemIds={itemIds}
              badge={showBadge}
            />
          )}
        />
      }
      services={
        <ExtrasPanel
          variant="client"
          booking={pub}
          items={visibleItems}
          travelers={party}
          holder={hidePrices ? { ...customer, iban: null, spending_allowance: null, stripe_customer_id: null } : customer}
          companions={companions}
          whatsappHref={modifyHref}
          formalities={hidePrices ? { ...formalities, amount: 0 } : formalities}
          refusals={refusals}
        />
      }
      visaRequest={
        visaRequestShown(b, visaRows) ? (
          <VisaSection
            variant="client"
            bookingId={b.id}
            reference={b.reference}
            trip={formalities}
            requests={visaRows}
            travelers={party}
            documents={identity}
            visaBooked={Boolean(findVisaExtra(visibleItems))}
            pliantReady={pliantConfigured()}
            showReceived={false}
            proposed={visaProposed(b)}
            settled={settled}
            returnOn={b.end_date}
            travelerStatuses={travelerStatuses}
          />
        ) : null
      }
      receivedVisas={null}
      passports={
        <TripPassportGroup
          rows={passportRows}
          hrefFor={() => "/mon-compte/profil/documents"}
          passports={passportPreviewsForStay(party, identity, customer, b.reference)}
          missingHref="/mon-compte/profil/documents"
          missingCount={missingPassports ? missingCount : 0}
        />
      }
      share={
        shareUrl ? (
          <TripSharePanel
            bookingId={b.id}
            shareUrl={shareUrl}
            companions={shareCompanions}
            canSend={Boolean(customer.phone)}
          />
        ) : null
      }
      amount={
        hidePrices ? null : (
        <section className="aura-card space-y-2 rounded-[1.35rem] bg-white p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
            Montant du séjour
          </p>
          {payerLabel ? (
            <p className="text-sm font-semibold text-[var(--admin-navy)]">Réglé par {payerLabel}</p>
          ) : null}
          <p className="font-display text-2xl font-extrabold text-[var(--admin-navy)]">
            {clientStayPriceLabel({
              stayTotal,
              currency: b.currency,
              pricesVisible: !hidePrices && b.prices_visible !== false,
              agencyCommission: b.agency_commission === true,
              agencyFeeRate: agencyFee.rate,
              expenses: expenseChoices,
              extras: feeExtras,
              ticketingFee,
              ...discountInput,
            })}
          </p>
          {insurances.map((item) => {
            const price = b.prices_visible !== false ? itemPriceLabel(item, b.currency, null, true) : null;
            return (
              <p key={item.id} className="text-sm text-muted">
                {insuranceLineLabel(item.title)}
                {price ? ` · ${price}` : ""}
              </p>
            );
          })}
        </section>
        )
      }
      expenses={expenseLines.length ? <StayExpenses lines={expenseLines} /> : null}
      tail={
        <>
          <ReservationFiles
            showPassports={false}
            attachments={[...attachmentPreviews(looseDocs, visibleItems, b.reference), ...authorizationFiles]}
            leading={
              <Suspense fallback={<div className="h-16 animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />}>
                <StayBoardingAttachments
                  bookingId={b.id}
                  reference={b.reference}
                  showEmpty={!looseDocs.length && !authorizationFiles.length}
                  visiblePasses={visibleDocs.filter((doc) => isBoardingPassDocument(doc))}
                />
              </Suspense>
            }
          />
          {customer.phone ? (
            <a
              href={modifyHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-12 w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-5 text-sm font-semibold text-white"
            >
              Modifier ce voyage
            </a>
          ) : null}
        </>
      }
    />
  );
}

export function StayRestSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      <div className="h-28 animate-pulse rounded-2xl bg-[#0B192C]/10" />
      <div className="h-44 animate-pulse rounded-2xl bg-[#0B192C]/10" />
      <div className="h-24 animate-pulse rounded-2xl bg-[#0B192C]/10" />
    </div>
  );
}

async function settledCountries(
  booking: CrmBooking,
  travelers: CrmBookingTraveler[],
  documents: CrmTravelDocument[],
  customer: CrmCustomer
) {
  try {
    return await settledFormalityCountries(createServiceClient(), {
      bookingId: booking.id,
      returnOn: booking.end_date,
      travelers,
      documents,
      holder: {
        first_name: customer.first_name,
        last_name: customer.last_name,
        usage_name: customer.usage_name,
      },
    });
  } catch {
    return [];
  }
}

async function loadExpenseChoices(bookingId: string, fallback: CrmBookingItem[]) {
  try {
    const admin = createServiceClient();
    const { data: itemRows } = await admin
      .from("crm_booking_items")
      .select("id, title, kind, amount, billing_company_id, sort_order, lifecycle, details, supplier, include_in_ledger")
      .eq("booking_id", bookingId)
      .order("sort_order");
    const rows = (itemRows || []) as {
      id: string;
      title: string;
      kind: string;
      amount: number | null;
      billing_company_id: string | null;
      lifecycle?: string | null;
      details?: Record<string, unknown> | null;
      supplier?: string | null;
      include_in_ledger?: boolean | null;
    }[];
    return rows
      .filter((item) => item.kind === "expense" && isActiveItem(item) && expenseSoldToClient(item, rows))
      .map((item) => ({
        id: item.id,
        title: visibleServiceCopy(item.title),
        amount: item.amount == null ? null : Number(item.amount),
        billing_company_id: item.billing_company_id || null,
      }));
  } catch {
    return fallback
      .filter((item) => isActiveItem(item) && expenseSoldToClient(item, fallback))
      .map((item) => ({
        id: item.id,
        title: visibleServiceCopy(item.title),
        amount: item.amount == null ? null : Number(item.amount),
        billing_company_id: item.billing_company_id || null,
      }));
  }
}

async function loadPayerCompanies(supabase: SupabaseClient, booking: CrmBooking) {
  const { data } = await supabase
    .from("crm_billing_companies")
    .select("id, company_name, funding, sort_order")
    .eq("customer_id", booking.billing_customer_id || booking.customer_id)
    .order("sort_order");
  return (data || []) as FundingCompany[];
}

async function loadShareUrl(bookingId: string) {
  try {
    const shareAdmin = createServiceClient();
    const shareCode = await ensureTripShareCode(shareAdmin, bookingId);
    return shareCode ? tripShareUrl(siteConfig.url, shareCode) : null;
  } catch {
    return null;
  }
}

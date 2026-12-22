import type { ReactNode } from "react";
import Link from "next/link";
import type {
  CrmBookingDocument,
  CrmBookingItem,
  CrmBookingTraveler,
  CrmCompanion,
  CrmCustomer,
} from "@/lib/crm/types";
import type { PublicBooking } from "@/lib/crm/public-booking";
import { BOOKING_ITEM_LABELS, isActiveItem, visibleServiceCopy, type BookingItemKind } from "@/lib/crm/types";
import { Icon } from "@/components/crm/icons";
import { BrandMark } from "@/components/crm/BrandMark";
import { AddToAppleWallet } from "@/components/account/AddToAppleWallet";
import { FilePreviewTile } from "@/components/crm/FilePreview";
import { walletPassHref } from "@/lib/crm/wallet-pass";
import { HotelContactButton } from "@/components/crm/HotelContact";
import { HotelReservationCard } from "@/components/crm/HotelReservationCard";
import { HotelStayFacts } from "@/components/crm/HotelStayFacts";
import { hotelPhotos, hotelRoomLine } from "@/lib/crm/hotel-gallery";
import { resolveHotelBreakfastStatus } from "@/lib/crm/hotel-breakfast";
import { withoutHotelRoster } from "@/lib/crm/hotel-contact";
import { transferOpenedLine } from "@/lib/crm/transfer-contact";
import {
  BOARDING_PASSES_READY_LABEL,
  boardingPassesReadyStatus,
  flightGate,
  flightTerminal,
  flightWatchBadge,
} from "@/lib/crm/flight-watch";
import { ticketTravelerFaces } from "@/lib/crm/document-passengers";
import { FlightBaggageBlock } from "@/components/crm/FlightBaggageBlock";
import { TravelerChips } from "@/components/crm/TravelerChips";
import {
  documentsForItems,
  dayHeading,
  detailList,
  detailStr,
  flightCardSubtitle,
  flightCardTitle,
  flightCities,
  flightIata,
  groupByDay,
  carClosedFace,
  carDetailPlace,
  hotelCityLine,
  hotelDisplayName,
  hotelNightFace,
  hotelStayLabel,
  itemClock,
  itemFirstDayKey,
  vehicleDisplayName,
  itemPriceLabel,
  undatedTimeline,
} from "@/lib/crm/carnet";
import { flightLegLine, roundTripPriceLabel } from "@/lib/crm/flight-roundtrip";
import { journeyDurationLine } from "@/lib/crm/journey-duration";
import { legScheduleLine } from "@/lib/crm/leg-schedule";
import { statedTicketCount } from "@/lib/crm/item-match";
import { flightPnrRows, pnrRowsCoverReference } from "@/lib/crm/flight-pnr";
import { completeFlightRoutes } from "@/lib/crm/flight-route";
import {
  accueilVipDayTitle,
  accueilVipLegOnDay,
  accueilVipPartyLine,
} from "@/lib/crm/accueil-vip";
import { ClientInfo } from "@/components/crm/ClientInfo";
import { flightCountsInStay } from "@/lib/crm/bookings";
import { ServiceOfferCard } from "@/components/crm/ServiceOfferCard";
import { itemCalendarHref, type PhoneCalendarLink, type PhoneCalendarLinks } from "@/lib/crm/calendar-open";
import { AddToPhoneCalendar } from "@/components/account/AddToPhoneCalendar";
import { FlightPnrBlock } from "@/components/account/FlightPnrBlock";
import { BoardingPassActions } from "@/components/account/BoardingPassActions";
import { cardsForFlight, type ClientBoardingCard } from "@/lib/crm/client-boarding-pass";
import { HotelFreeCancel } from "@/components/account/HotelFreeCancel";
import { CopyValue } from "@/components/crm/CopyValue";
import {
  carClientFacts,
  hotelConfirmationRef,
  hotelReservationLine,
  mapsSearchHref,
  transferClientFacts,
} from "@/lib/crm/card-fields";
import { fileInlineHref } from "@/lib/crm/file-href";
import { isTicketDocument } from "@/lib/crm/ticket-document-visibility";
import type { ClientHotelCancelOffer } from "@/lib/crm/le-cancel-copy";
import {
  bookingHasFlight,
  composeItineraryDay,
  extraAgencyStatus,
  extraAmount,
  extraFlightAt,
  extraHeadsFromBooking,
  extraNoticeOk,
  extraProposed,
  findExtra,
  formatCustomerAddress,
  isServiceRefused,
  itineraryOffers,
  offerKey,
  type ServiceOffer,
  type ServiceRefusal,
} from "@/lib/crm/extras";

function ticketLinkLabel(doc: CrmBookingDocument, travelers: { name: string }[]) {
  const file = `${doc.file_name || ""} ${doc.kind || ""}`.toLowerCase();
  for (const person of travelers) {
    const token = person.name.split(/\s+/).find((part) => part.length > 2);
    if (token && file.includes(token.toLowerCase())) return `Billet · ${person.name}`;
  }
  return travelers.length === 1 ? `Billet · ${travelers[0].name}` : "Billet";
}

function placeLine(terminal: string, gate: string) {
  const terminalText = terminal.trim();
  const gateText = gate.trim();
  const terminalLabel = terminalText ? (/^terminal\b/i.test(terminalText) ? terminalText : `Terminal ${terminalText}`) : "";
  const gateLabel = gateText ? (/^(porte|gate)\b/i.test(gateText) ? gateText : `Porte ${gateText}`) : "";
  return [terminalLabel, gateLabel].filter(Boolean).join(" · ");
}

function AgendaLink({
  href,
  phone = null,
  children,
}: {
  href: string;
  phone?: PhoneCalendarLink | null;
  children: string;
}) {
  return (
    <AddToPhoneCalendar
      href={href}
      googleHref={phone?.google}
      className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
    >
      <Icon name="event" className="h-4 w-4" />
      {children}
    </AddToPhoneCalendar>
  );
}

function CardBody({
  item,
  currency,
  docs,
  compactHotel = false,
  calendarHref = null,
  calendarPhone = null,
  day = null,
  partage = null,
  pricesVisible = true,
  showPrice = true,
  reference = null,
  cancelOffer = null,
  returnLeg = null,
  returnCalendarHref = null,
  stayItems = null,
  checkinStatus = null,
  returnCheckinStatus = null,
  boarding = null,
  walletReady = false,
  guestLabel = null,
  footnote = null,
}: {
  item: CrmBookingItem;
  currency: string;
  docs: CrmBookingDocument[];
  compactHotel?: boolean;
  calendarHref?: string | null;
  calendarPhone?: PhoneCalendarLink | null;
  day?: string | null;
  partage?: string | null;
  pricesVisible?: boolean;
  showPrice?: boolean;
  reference?: string | null;
  cancelOffer?: ClientHotelCancelOffer | null;
  returnLeg?: CrmBookingItem | null;
  returnCalendarHref?: string | null;
  stayItems?: CrmBookingItem[] | null;
  checkinStatus?: string | null;
  returnCheckinStatus?: string | null;
  boarding?: ReactNode;
  walletReady?: boolean;
  guestLabel?: string | null;
  /** Ligne discrète sous la carte. Absente du carnet client. */
  footnote?: string | null;
}) {
  const firstDay = itemFirstDayKey(item);
  const showFootnote = Boolean(footnote) && (!day || !firstDay || firstDay === day);
  const footnoteLine = showFootnote ? (
    <p className="whitespace-pre-line px-3.5 pb-3 text-[11px] leading-snug text-muted">{footnote}</p>
  ) : null;
  const price = returnLeg && stayItems
    ? roundTripPriceLabel(item, returnLeg, stayItems, currency, pricesVisible)
    : showPrice
      ? itemPriceLabel(item, currency, day, pricesVisible)
      : null;
  const included = detailList(item, "included");
  const iata = flightIata(item);
  const cities = flightCities(item);
  const flightTitle = item.kind === "flight" || item.kind === "rail" ? flightCardTitle(item) : "";
  const flightSchedule =
    item.kind === "flight" || item.kind === "rail" ? legScheduleLine(item) : "";
  const flightSubtitle =
    flightSchedule || (item.kind === "flight" || item.kind === "rail" ? flightCardSubtitle(item) : "");
  const returnSchedule = returnLeg ? legScheduleLine(returnLeg) : "";
  const tickets = statedTicketCount(item) ?? 0;
  const vipLeg = item.kind === "accueil_vip" ? accueilVipLegOnDay(item, day) : null;
  const vipTitle = item.kind === "accueil_vip" ? accueilVipDayTitle(item, day || "") : "";
  const vipClock = vipLeg ? itemClock(vipLeg.at) : "";
  const vipPlace = vipLeg ? [vipLeg.airport_city, vipLeg.airport_iata].filter(Boolean).join(" ") : "";
  const clientInfo = item.kind === "accueil_vip" ? detailStr(item, "client_info") : "";
  const hotline = item.kind === "accueil_vip" ? detailStr(item, "phone") : "";
  const providerMail = item.kind === "accueil_vip" ? detailStr(item, "email") : "";
  const party = item.kind === "accueil_vip" ? accueilVipPartyLine(item.details) : "";
  const clock = item.kind === "accueil_vip" ? vipClock : itemClock(item.start_at);
  const endClock = item.kind === "accueil_vip" ? "" : itemClock(item.end_at);
  const occupancy = detailStr(item, "occupancy");
  const special = detailStr(item, "special_requests");
  const carFacts = item.kind === "car" ? carClientFacts(item) : null;
  const transferFacts =
    (item.kind === "transfer" || item.kind === "chauffeur") && item.visible_to_client !== false
      ? transferClientFacts(item)
      : null;
  const pickupNote = transferFacts?.pickupNote || detailStr(item, "pickup_note");
  const transferOpened = item.kind === "transfer" ? transferOpenedLine(item) : "";
  const hotelReservation = item.kind === "hotel" ? hotelReservationLine(item) : "";
  const hotelRef = item.kind === "hotel" ? hotelConfirmationRef(item) : "";
  const cardDocs = documentsForItems(returnLeg ? [item, returnLeg] : [item], docs, stayItems || undefined);
  const ticketDocs = cardDocs.filter((doc) =>
    isTicketDocument({ kind: doc.kind, fileName: doc.file_name, itemKind: item.kind })
  );
  const voucherDocs =
    item.kind === "hotel"
      ? cardDocs.filter((doc) => !isTicketDocument({ kind: doc.kind, fileName: doc.file_name, itemKind: item.kind }))
      : [];
  const railBaggage = item.kind === "rail" ? detailStr(item, "baggage") : "";
  const seat = detailStr(item, "seat");
  const terminal = item.kind === "flight" ? flightTerminal(item) : detailStr(item, "terminal");
  const gate = item.kind === "flight" ? flightGate(item) : "";
  const watchLine = item.kind === "flight" ? flightWatchBadge(item, new Date(), checkinStatus) : "";
  const returnWatch =
    returnLeg && item.kind === "flight" ? flightWatchBadge(returnLeg, new Date(), returnCheckinStatus) : "";
  const returnWhere = returnLeg
    ? placeLine(returnSchedule ? "" : flightTerminal(returnLeg), flightGate(returnLeg))
    : "";
  const cabin = detailStr(item, "cabin");
  const airline = detailStr(item, "airline") || item.supplier || "";
  const city = detailStr(item, "city");
  const hotelName = item.kind === "hotel" ? hotelDisplayName(item) : "";
  const ticketTravelers =
    item.kind === "flight" || item.kind === "rail" ? ticketTravelerFaces(item.details) : [];
  const pnrRows = item.kind === "flight" ? flightPnrRows(item) : [];
  const durationLine =
    item.kind === "flight" || item.kind === "rail" || item.kind === "transfer"
      ? journeyDurationLine(item, stayItems)
      : null;
  const returnDuration = returnLeg ? journeyDurationLine(returnLeg, stayItems) : null;
  const hotelCity = item.kind === "hotel" ? hotelCityLine(item) : "";
  const photos = item.kind === "hotel" ? hotelPhotos(item) : [];
  const checkInDay = (item.start_at || "").slice(0, 10);
  const showGallery = photos.length > 0 && (!day || day === checkInDay);
  const roomLine = item.kind === "hotel" ? hotelRoomLine(item, photos) : "";
  const roomShown =
    roomLine && roomLine.localeCompare(hotelName, "fr", { sensitivity: "accent" }) !== 0 ? roomLine : "";
  const night = item.kind === "hotel" ? hotelNightFace(item, day) : null;
  const breakfast = item.kind === "hotel" ? resolveHotelBreakfastStatus(item) : null;
  const hotelLabel = visibleServiceCopy(BOOKING_ITEM_LABELS.hotel);
  const hotelKicker =
    night?.first && night.total
      ? `${hotelLabel} · ${night.total} nuit${night.total > 1 ? "s" : ""}`
      : night && !night.first
        ? hotelLabel
        : [hotelLabel, hotelCity].filter(Boolean).join(" · ");
  const hotelTitle =
    night && !night.first && night.total ? `${hotelName} · nuit ${night.index} sur ${night.total}` : hotelName;
  const hotelNote =
    item.kind !== "hotel"
      ? ""
      : night && !night.first
        ? [hotelCity, breakfast?.label || ""].filter(Boolean).join(" · ")
        : [night?.first && !night.total ? "" : hotelCity, breakfast?.face || ""].filter(Boolean).join(" · ");
  const laterPhoto = item.kind === "hotel" && night && !night.first ? photos[0] : undefined;
  const carFace = item.kind === "car" ? carClosedFace(item, day) : null;

  const panel = (
    <div className="space-y-2 border-t border-[#e5e3dc] px-3.5 py-3 text-sm text-[var(--admin-navy)]">
      {item.kind === "flight" || item.kind === "rail" ? (
        <>
          {returnLeg ? <p className="text-xs font-semibold uppercase tracking-wide text-muted">Aller</p> : null}
          {airline ? <p>{airline}</p> : null}
          {detailStr(item, "flight_number") ? <p>{detailStr(item, "flight_number")}</p> : null}
          {cities ? <p>{cities}</p> : null}
          {iata ? <p>{iata}</p> : null}
          {cabin ? <p>Classe {cabin}</p> : null}
          {item.kind === "flight" ? (
            <FlightBaggageBlock details={item.details} returnDetails={returnLeg?.details || null} />
          ) : null}
          {railBaggage ? <p>Bagages {railBaggage}</p> : null}
          {seat ? <p>Siège {seat}</p> : null}
          {gate ? <p>Porte {gate}</p> : null}
          {terminal ? <p>Terminal {terminal}</p> : null}
              {returnLeg ? (
                <>
                  <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Retour</p>
                  <p>{flightLegLine(returnLeg)}</p>
                  {returnSchedule || flightCardSubtitle(returnLeg) ? (
                    <p>{returnSchedule || flightCardSubtitle(returnLeg)}</p>
                  ) : null}
                </>
              ) : null}
        </>
      ) : null}
      {item.kind === "hotel" ? (
        <>
          {hotelReservation ? (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>{hotelReservation}</span>
              {hotelRef ? <CopyValue value={hotelRef} label="Copier" compact ariaLabel={`Copier la référence ${hotelRef}`} /> : null}
            </p>
          ) : null}
          <HotelStayFacts item={item} />
          {voucherDocs[0] ? (
            <a
              href={fileInlineHref(voucherDocs[0].storage_path, voucherDocs[0].file_name, partage ? { partage } : undefined)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Voir le voucher
            </a>
          ) : null}
          {occupancy ? <p>{occupancy}</p> : null}
          {special ? <p>Demandes : {special}</p> : null}
        </>
      ) : null}
      {item.kind === "chauffeur" || item.kind === "greeter" ? (
        <>
          {detailStr(item, "pickup") ? <p>{detailStr(item, "pickup")}</p> : null}
          {item.kind === "greeter" ? (
            <p className="text-muted">
              Accueil à la sortie chauffeur, enregistrement, sûreté, porte ou salon.
            </p>
          ) : (
            <p className="text-muted">Trajet domicile ↔ aéroport, mis en place par l’agence.</p>
          )}
        </>
      ) : null}
      {item.kind === "transfer" ? (
        <>
          <p>
            {[transferFacts?.pickup, transferFacts?.dropoff].filter(Boolean).join(" → ")}
          </p>
          {transferFacts?.meetingPoint ? <p>Rendez-vous : {transferFacts.meetingPoint}</p> : null}
          {transferFacts?.sign ? <p>Pancarte : {transferFacts.sign}</p> : null}
          {transferFacts?.flight ? <p>Vol suivi : {transferFacts.flight}</p> : null}
          {transferFacts?.vehicle ? <p>{transferFacts.vehicle}</p> : null}
          {transferFacts?.driver ? <p>Chauffeur : {transferFacts.driver}</p> : null}
          {transferFacts?.holder ? <p>Réservation au nom de {transferFacts.holder}</p> : null}
          {transferOpened ? <p>{transferOpened}</p> : null}
          {pickupNote ? <p>{pickupNote}</p> : null}
          {transferFacts?.note && transferFacts.note !== pickupNote ? <p>{transferFacts.note}</p> : null}
          {transferFacts?.phone ? (
            <a
              href={`tel:${transferFacts.phone.replace(/\s/g, "")}`}
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Appeler le chauffeur
            </a>
          ) : null}
          {transferFacts?.followHref ? (
            <a
              href={transferFacts.followHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Suivre le chauffeur
            </a>
          ) : null}
          {transferFacts?.pickup ? (
            <a
              href={mapsSearchHref(transferFacts.pickup)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Itinéraire
            </a>
          ) : null}
        </>
      ) : null}
      {item.kind === "car" && carFacts ? (
        <>
          <p>
            {[vehicleDisplayName(item), carFacts.renter, carFacts.driver, carDetailPlace(item)].filter(Boolean).join(" · ")}
          </p>
          {carFacts.pickup ? (
            <p>
              Prise en charge : {carFacts.pickup}
              {itemClock(item.start_at) ? ` · ${itemClock(item.start_at)}` : ""}
            </p>
          ) : null}
          {carFacts.pickupNote ? <p>{carFacts.pickupNote}</p> : null}
          {carFacts.dropoff ? (
            <p>
              Restitution : {carFacts.dropoff}
              {itemClock(item.end_at) ? ` · ${itemClock(item.end_at)}` : ""}
            </p>
          ) : null}
          {carFacts.dropoffNote ? <p>{carFacts.dropoffNote}</p> : null}
          {carFacts.driver ? <p>Conducteur : {carFacts.driver}</p> : null}
          {carFacts.notes ? <p>{carFacts.notes}</p> : null}
          {carFacts.pickup ? (
            <a
              href={mapsSearchHref(carFacts.pickup)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
            >
              Itinéraire
            </a>
          ) : null}
        </>
      ) : null}
      {item.kind === "activity" || item.kind === "cruise" ? (
        <>
          <p>
            {[detailStr(item, "meeting_point") || city, detailStr(item, "duration")].filter(Boolean).join(" · ")}
          </p>
          {included.length ? (
            <ul className="list-disc pl-4 text-muted">
              {included.map((row) => (
                <li key={row}>{row}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {item.kind !== "hotel" && item.confirmation_ref && !pnrRowsCoverReference(item, pnrRows) ? (
        <p className="text-xs text-muted">Réf. {item.confirmation_ref}</p>
      ) : null}
      {cancelOffer && reference && item.kind === "hotel" ? (
        <HotelFreeCancel
          reference={reference}
          free={cancelOffer.mode === "free"}
          itemId={cancelOffer.itemId}
          hotelName={cancelOffer.mode === "free" ? cancelOffer.hotelName : ""}
          stayLabel={cancelOffer.mode === "free" ? cancelOffer.stayLabel : ""}
          untilLabel={cancelOffer.mode === "free" ? cancelOffer.untilLabel : ""}
          tone={cancelOffer.mode === "advisor" ? cancelOffer.tone : undefined}
        />
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        {documentsForItems(returnLeg ? [item, returnLeg] : [item], docs, stayItems || undefined).map((doc) => (
          <FilePreviewTile
            key={doc.id}
            file={{
              id: doc.id,
              path: doc.storage_path,
              fileName: doc.file_name || "document",
              mimeType: doc.mime_type,
              label: doc.id === item.source_document_id ? "Confirmation" : doc.file_name || "Pièce jointe",
              shareText: "Bonjour, je vous transmets une pièce de la réservation.",
              partage,
            }}
          />
        ))}
        {calendarHref ? (
          <AgendaLink href={calendarHref} phone={calendarPhone}>
            {returnLeg ? "Ajouter l’aller à l’agenda" : "Ajouter à l’agenda"}
          </AgendaLink>
        ) : null}
        {returnLeg && returnCalendarHref ? (
          <AgendaLink href={returnCalendarHref} phone={null}>
            Ajouter le retour à l’agenda
          </AgendaLink>
        ) : null}
        {walletReady && reference && (item.kind !== "hotel" || !night || night.first) ? (
          <WalletMark reference={reference} item={item} docs={docs} guest={guestLabel || null} />
        ) : null}
      </div>
    </div>
  );

  if (showGallery) {
    return (
      <div>
      <HotelReservationCard
        photos={photos}
        title={hotelName || item.title}
        kicker={hotelKicker}
        room={roomShown}
        note={hotelNote}
        reservation={night && !night.first ? "" : hotelReservation}
        price={price}
        item={withoutHotelRoster(item)}
      >
        {panel}
      </HotelReservationCard>
      {footnoteLine}
    </div>
    );
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-[#e5e3dc] bg-white">
    <details className="group min-w-0">
      <summary className={`flex min-w-0 cursor-pointer list-none items-start gap-3 overflow-hidden px-3.5 [&::-webkit-details-marker]:hidden ${carFace?.quiet ? "py-2" : "py-3"}`}>
        {carFace?.quiet ? null : laterPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- vignette de la nuit, la galerie reste le jour d’arrivée
          <img
            src={laterPhoto.thumb || laterPhoto.url}
            alt=""
            className="h-10 w-10 shrink-0 rounded-lg object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <BrandMark item={item} className="h-10 w-10" />
        )}
        <div className="min-w-0 flex-1 overflow-hidden">
          {pnrRows.length ? <FlightPnrBlock rows={pnrRows} /> : null}
          <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--aura-blue)]">
            {carFace
              ? carFace.kicker
              : item.kind === "hotel"
                ? hotelKicker
                : visibleServiceCopy(BOOKING_ITEM_LABELS[item.kind as BookingItemKind] || item.kind)}
            {!carFace && item.kind !== "hotel" && item.kind !== "flight" && item.kind !== "rail" && clock ? ` · ${clock}` : ""}
            {!carFace && endClock && item.kind !== "hotel" && item.kind !== "flight" && item.kind !== "rail" ? ` → ${endClock}` : ""}
            {returnLeg ? " · aller-retour" : ""}
            {item.kind === "flight" && tickets > 1 ? ` · ${tickets} billets` : ""}
            {watchLine && watchLine !== BOARDING_PASSES_READY_LABEL ? ` · ${watchLine}` : ""}
          </p>
          <p className={`break-words leading-snug text-[var(--admin-navy)] ${carFace?.quiet ? "text-xs font-medium" : "text-sm font-semibold"}`}>
            {carFace
              ? carFace.title
              : item.kind === "hotel"
                ? hotelTitle
                : item.kind === "flight" || item.kind === "rail"
                  ? flightTitle
                  : item.kind === "accueil_vip"
                    ? vipTitle
                    : visibleServiceCopy(item.title)}
          </p>
          {item.kind === "flight" || item.kind === "rail" ? (
            <>
              {flightSubtitle ? (
                <p className="break-words text-xs leading-snug text-muted">{flightSubtitle}</p>
              ) : null}
              {returnLeg ? (
                <p className="break-words text-xs leading-snug text-muted">Retour · {flightLegLine(returnLeg)}</p>
              ) : null}
              {returnSchedule ? (
                <p className="break-words text-xs leading-snug text-muted">{returnSchedule}</p>
              ) : null}
              {ticketTravelers.length ? <TravelerChips people={ticketTravelers} /> : null}
              {item.kind === "flight" ? (
                <FlightBaggageBlock
                  compact
                  details={item.details}
                  returnDetails={returnLeg?.details || null}
                />
              ) : null}
              {item.kind === "flight" && (flightSchedule ? gate : terminal || gate) ? (
                <p className="break-words text-xs font-semibold leading-snug text-[var(--admin-navy)]">
                  {placeLine(flightSchedule ? "" : terminal, gate)}
                </p>
              ) : null}
              {returnLeg && (returnWhere || (returnWatch && returnWatch !== BOARDING_PASSES_READY_LABEL)) ? (
                <p className="break-words text-xs leading-snug text-muted">
                  {[returnWhere, returnWatch !== BOARDING_PASSES_READY_LABEL ? returnWatch : ""].filter(Boolean).join(" · ")}
                </p>
              ) : null}
              {durationLine ? <p className="break-words text-xs leading-snug text-muted">{durationLine}</p> : null}
              {returnDuration ? (
                <p className="break-words text-xs leading-snug text-muted">Retour · {returnDuration}</p>
              ) : null}
              {railBaggage ? (
                <p className="break-words text-xs leading-snug text-muted">Bagages {railBaggage}</p>
              ) : null}
            </>
          ) : item.kind === "hotel" ? (
            <>
              {hotelNote ? <p className="truncate text-xs text-muted">{hotelNote}</p> : null}
              {!hotelNote && hotelCity ? <p className="truncate text-xs text-muted">{hotelCity}</p> : null}
              {hotelReservation && (!night || night.first) ? (
                <p className="truncate text-[11px] text-muted">{hotelReservation}</p>
              ) : null}
              {compactHotel || night ? null : (
                <p className="truncate text-xs text-muted">{hotelStayLabel(item)}</p>
              )}
            </>
          ) : item.kind === "car" ? (
            <>
              {carFace?.subtitle ? <p className="truncate text-xs text-muted">{carFace.subtitle}</p> : null}
              {carFace?.role === "pickup" && carFacts?.pickupNote ? (
                <p className="truncate text-[11px] text-muted">{carFacts.pickupNote}</p>
              ) : null}
            </>
          ) : item.kind === "accueil_vip" ? (
            <p className="break-words text-xs text-muted">
              {[item.supplier, vipLeg?.flight_number, vipPlace, item.confirmation_ref].filter(Boolean).join(" · ")}
            </p>
          ) : item.kind === "transfer" ? (
            <>
              {item.confirmation_ref ? (
                <p className="truncate text-xs text-muted">{item.confirmation_ref}</p>
              ) : null}
              {durationLine ? <p className="break-words text-xs leading-snug text-muted">{durationLine}</p> : null}
            </>
          ) : (
            <p className="truncate text-xs text-muted">
              {[item.supplier, item.confirmation_ref].filter(Boolean).join(" · ")}
            </p>
          )}
          {price ? (
            <p className="mt-1 break-words text-sm font-bold text-[var(--admin-navy)] sm:hidden">
              {price}
            </p>
          ) : null}
        </div>
        {price ? (
          <p className="hidden max-w-[7.5rem] shrink-0 text-right text-sm font-bold leading-snug text-[var(--admin-navy)] sm:block">
            {price}
          </p>
        ) : null}
      </summary>
      {panel}
    </details>
    {footnoteLine}
    {ticketDocs.length ? (
      <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-[#e5e3dc] px-3.5 py-2">
        {ticketDocs.map((doc) => (
          <a
            key={doc.id}
            href={fileInlineHref(doc.storage_path, doc.file_name, partage ? { partage } : undefined)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
          >
            {ticketLinkLabel(doc, ticketTravelers)}
          </a>
        ))}
      </div>
    ) : null}
    {boarding}
    {item.kind === "accueil_vip" && (clientInfo || hotline || providerMail || party) ? (
      <div className="space-y-2 border-t border-[#e5e3dc] px-3.5 py-3">
        {party ? <p className="text-xs text-muted">{party}</p> : null}
        {hotline ? (
          <a href={`tel:${hotline.replace(/\s/g, "")}`} className="block text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
            Hotline {hotline}
          </a>
        ) : null}
        {providerMail ? (
          <a href={`mailto:${providerMail}`} className="block text-sm text-[var(--admin-navy)] underline-offset-2 hover:underline">
            {providerMail}
          </a>
        ) : null}
        <ClientInfo text={clientInfo} />
      </div>
    ) : null}
    {item.kind === "hotel" ? (
      <div className="px-3.5 pb-3">
        <HotelContactButton item={withoutHotelRoster(item)} roster={false} />
      </div>
    ) : null}
    </div>
  );
}

function WalletMark({
  reference,
  item,
  docs,
  guest,
}: {
  reference: string;
  item: CrmBookingItem;
  docs: CrmBookingDocument[];
  guest: string | null;
}) {
  const href = walletPassHref({ ready: true, reference, item, docs, guest });
  if (!href) return null;
  return <AddToAppleWallet href={href} />;
}

export function CarnetItinerary({
  booking,
  items,
  docs,
  calendarBase = null,
  phones = null,
  services = null,
  refusals = [],
  partage = null,
  pricesVisible = true,
  cardPrices = true,
  hotelCancels = [],
  checkinByItem = {},
  passes = [],
  renderPasses,
  walletReady = false,
  guestLabel = null,
  messagesHref = null,
  cardFootnotes = null,
  documentsHref = null,
}: {
  booking: PublicBooking;
  items: CrmBookingItem[];
  docs: CrmBookingDocument[];
  calendarBase?: string | null;
  /** Liens qui ouvrent l’agenda du téléphone. Le href https reste le repli bureau. */
  phones?: PhoneCalendarLinks | null;
  /** Lien public : les confirmations passent par /api/files, sans session. */
  partage?: string | null;
  /** Faux : chaque ligne qui aurait un montant affiche « Prix à la publication ». */
  pricesVisible?: boolean;
  /** Faux en prix forfait : aucune carte n’affiche de prix. */
  cardPrices?: boolean;
  /** Titulaire seulement. Absent de l’aperçu, du lien public et de l’exemple. */
  hotelCancels?: ClientHotelCancelOffer[];
  refusals?: ServiceRefusal[];
  /** Statut CRM d’enregistrement, par vol. */
  checkinByItem?: Record<string, string>;
  /** Cartes déjà lues (aperçu). L’espace client passe plutôt renderPasses, sans lire le PDF au chargement. */
  passes?: ClientBoardingCard[];
  renderPasses?: (itemIds: string[], showBadge: boolean) => ReactNode;
  /** Bouton Apple Wallet, seulement si le certificat est posé. */
  walletReady?: boolean;
  guestLabel?: string | null;
  /** Lien vers la messagerie, sur la page du séjour. */
  messagesHref?: string | null;
  /** Lignes internes, par carte. Le carnet client ne les passe pas. */
  cardFootnotes?: Record<string, string> | null;
  /** Ancre vers les documents visibles. Absente s’il n’y a aucune pièce. */
  documentsHref?: string | null;
  services?: {
    variant: "admin" | "client";
    travelers: CrmBookingTraveler[];
    holder: CrmCustomer;
    companions: CrmCompanion[];
    whatsappHref?: string;
  } | null;
}) {
  const liveItems = completeFlightRoutes(items).filter((item) => isActiveItem(item));
  const days = groupByDay(liveItems);
  const undated = undatedTimeline(liveItems);
  const now = new Date();
  const offers =
    services && bookingHasFlight(liveItems)
      ? itineraryOffers(liveItems).filter((offer) => {
          if (isServiceRefused(refusals, offer)) return false;
          const booked = findExtra(liveItems, offer.kind, offer.leg, offer.place, offer.moment);
          if (booked) return true;
          if (!extraProposed(booking, offer.kind)) return false;
          if (services.variant === "client" && !extraNoticeOk(extraFlightAt(liveItems, offer.leg, booking.start_date || booking.end_date), now)) {
            return false;
          }
          return true;
        })
      : [];
  const heads = services
    ? extraHeadsFromBooking({
        travelers: services.travelers,
        holder: services.holder,
        companions: services.companions,
        at: now,
      })
    : null;
  const homeAddress = services ? formatCustomerAddress(services.holder) : "";

  if (!days.length && !undated.length && !offers.length) return null;

  function itemHref(id: string) {
    if (!calendarBase) return null;
    return itemCalendarHref(calendarBase, id);
  }

  function offerCard(offer: ServiceOffer) {
    if (!services || !heads) return null;
    const existing = findExtra(items, offer.kind, offer.leg, offer.place, offer.moment) as CrmBookingItem | null;
    const at = extraFlightAt(items, offer.leg, booking.start_date || booking.end_date);
    const price =
      offer.kind === "chauffeur"
        ? Number(existing?.amount) || 0
        : extraAmount("greeter", heads.adults, heads.children);
    const detail =
      offer.kind === "greeter"
        ? `${heads.adults} adulte${heads.adults > 1 ? "s" : ""} · ${heads.children} enfant${heads.children > 1 ? "s" : ""}${
            heads.missingBirth ? ` · ${heads.missingBirth} sans date de naissance (compté adulte)` : ""
          }`
        : null;
    return (
      <ServiceOfferCard
        key={`${offerKey(offer)}-${offer.day}`}
        offer={offer}
        existing={existing}
        variant={services.variant}
        bookingId={booking.id}
        reference={booking.reference}
        price={pricesVisible ? price : 0}
        currency={booking.currency}
        pricesVisible={pricesVisible}
        locked={services.variant === "client" && !extraNoticeOk(at, now)}
        homeAddress={homeAddress}
        detail={detail}
      />
    );
  }

  const coveredExtraIds = new Set(
    offers.flatMap((offer) => {
      const row = findExtra(items, offer.kind, offer.leg, offer.place, offer.moment) as CrmBookingItem | null;
      return row?.id ? [row.id] : [];
    })
  );
  const bookedOffers = offers
    .filter((offer) => findExtra(items, offer.kind, offer.leg, offer.place, offer.moment))
    .sort((a, b) => {
      const rank = (offer: ServiceOffer) => {
        const row = findExtra(items, offer.kind, offer.leg, offer.place, offer.moment);
        return row && extraAgencyStatus(row) === "confirmed" ? 1 : 0;
      };
      return rank(a) - rank(b);
    });
  const openOffers = offers.filter(
    (offer) => !findExtra(items, offer.kind, offer.leg, offer.place, offer.moment)
  );
  const seenDays = new Set(days.map(([key]) => key));
  const offerDays = [...new Set(openOffers.map((offer) => offer.day).filter((day) => !seenDays.has(day)))];
  const timeline = [
    ...days.map(([day, rows]) => [day, composeItineraryDay(day, rows, openOffers)] as const),
    ...offerDays.map((day) => [day, composeItineraryDay(day, [], openOffers)] as const),
  ].sort(([a], [b]) => a.localeCompare(b));

  function boardingFor(item: CrmBookingItem, mate: CrmBookingItem | null) {
    if (item.kind !== "flight") return null;
    const ids = [item.id, mate?.id].filter((id): id is string => Boolean(id));
    const inline = cardsForFlight(passes, ids);
    const ready =
      inline.length > 0 ||
      boardingPassesReadyStatus(checkinByItem[item.id]) ||
      (mate ? boardingPassesReadyStatus(checkinByItem[mate.id]) : false);
    if (!ready) return null;
    const showBadge =
      flightWatchBadge(item, now, checkinByItem[item.id] || null) === BOARDING_PASSES_READY_LABEL ||
      (mate ? flightWatchBadge(mate, now, checkinByItem[mate.id] || null) === BOARDING_PASSES_READY_LABEL : false);
    return (
      <div className="border-t border-[#e5e3dc] px-3.5 py-3">
        {inline.length ? (
          <BoardingPassActions variant="flight" cards={inline} badge={showBadge} />
        ) : renderPasses ? (
          renderPasses(ids, showBadge)
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[var(--admin-navy)]">Itinéraire</h2>
          <div className="flex flex-wrap items-center gap-3">
            {messagesHref ? (
              <Link href={messagesHref} className="text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
                Écrire à l’agence
              </Link>
            ) : null}
            {documentsHref ? (
              <a
                href={documentsHref}
                className="text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
              >
                Vos documents
              </a>
            ) : null}
            {calendarBase ? (
              <AgendaLink href={calendarBase} phone={phones?.stay}>
                Ajouter tout le séjour
              </AgendaLink>
            ) : null}
          </div>
        </div>
        {bookedOffers.length ? (
          <div className="space-y-2">{bookedOffers.map((offer) => offerCard(offer))}</div>
        ) : null}
        {timeline.map(([day, rows]) => (
          <div key={day} className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
              {dayHeading(day)}
            </p>
            {rows.map((row) => {
              if (row.type !== "item") return offerCard(row.offer);
              if (coveredExtraIds.has(row.item.id)) return null;
              return (
                  <CardBody
                    key={`${row.item.id}-${day}`}
                    item={row.item}
                    currency={booking.currency}
                    docs={docs}
                    compactHotel={row.item.kind === "hotel"}
                    calendarHref={itemHref(row.item.id)}
                    calendarPhone={
                      row.item.kind === "accueil_vip"
                        ? phones?.items[`${row.item.id}:${day}`] || phones?.items[row.item.id]
                        : phones?.items[row.item.id]
                    }
                    day={day}
                    partage={partage}
                    pricesVisible={pricesVisible}
                    showPrice={cardPrices && flightCountsInStay(row.item, items)}
                    reference={booking.reference}
                    cancelOffer={hotelCancels.find((offer) => offer.itemId === row.item.id) || null}
                    stayItems={liveItems}
                    checkinStatus={checkinByItem[row.item.id] || null}
                    boarding={boardingFor(row.item, null)}
                    walletReady={walletReady}
                    guestLabel={guestLabel}
                    footnote={cardFootnotes?.[row.item.id] || null}
                  />
              );
            })}
          </div>
        ))}
        {undated.length ? (
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">
              Sans horaire
            </p>
            {undated.map((item) => (
              <CardBody
                key={item.id}
                item={item}
                currency={booking.currency}
                docs={docs}
                calendarHref={itemHref(item.id)}
                calendarPhone={phones?.items[item.id]}
                pricesVisible={pricesVisible}
                showPrice={cardPrices && flightCountsInStay(item, items)}
                partage={partage}
                reference={booking.reference}
                cancelOffer={hotelCancels.find((offer) => offer.itemId === item.id) || null}
                stayItems={liveItems}
                checkinStatus={checkinByItem[item.id] || null}
                boarding={boardingFor(item, null)}
                walletReady={walletReady}
                guestLabel={guestLabel}
                footnote={cardFootnotes?.[item.id] || null}
              />
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

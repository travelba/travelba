"use client";

import { FormEvent, PointerEvent, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Reorder, useDragControls } from "framer-motion";
import {
  countsAsCarnetCard,
  isActiveItem,
  isExtraItemKind,
  isLedgerExpenseKind,
  visibleServiceCopy,
  type CrmBookingItem,
} from "@/lib/crm/types";
import type { BookingExtract } from "@/lib/crm/ingest-types";
import { readDocumentAmount } from "@/lib/crm/booking-issues";
import { ticketTravelerFaces } from "@/lib/crm/document-passengers";
import {
  flightPassengerDetails,
  flightPartyShortfall,
  missingFlightTicketNames,
  UNREAD_PASSENGER_NAMES,
  type FlightPartySource,
} from "@/lib/crm/flight-party";
import type { TravelerNameContext } from "@/lib/crm/person-match";
import { TravelerChips } from "@/components/crm/TravelerChips";
import {
  cardHiddenFromClient,
  cardVisibilityUpdate,
  documentsForItems,
  flightCardSubtitle,
  flightCardTitle,
  hotelCityLine,
  hotelDisplayName,
  itemClock,
  itemPriceLabel,
  keptHiddenFromClient,
  kindIcon,
} from "@/lib/crm/carnet";
import { flightCountsInStay } from "@/lib/crm/bookings";
import { journeyDurationLine } from "@/lib/crm/journey-duration";
import { legScheduleLine } from "@/lib/crm/leg-schedule";
import { cardPriceError, readCardPriceMode, withCardPriceMode, type StayPriceMode } from "@/lib/crm/card-price";
import { visibleEmailDuplicates } from "@/lib/crm/le-mail-reconcile";
import { bookingStepAnchor } from "@/lib/crm/booking-tabs";
import { justificatifsRetiresAvec, mentionRetraitJustificatifs } from "@/lib/crm/stay-documents";
import { DRAFT_STEP_PREFIX, isDraftStepId, stepCommitPlan, type StepSnapshot } from "@/lib/crm/step-draft";
import { formatMoney } from "@/lib/crm/money";
import { shortStayDay, shortStayRange } from "@/lib/crm/staff-stay";
import { flightCheckinViews, isBoardingPassDocument, type StoredFlightCheckin } from "@/lib/crm/online-checkin";
import { cardHasOnlineCheckin, removalConfirm, type RemovalSignal } from "@/lib/crm/step-removal-confirm";
import { OnlineCheckinBadge } from "@/components/admin/OnlineCheckinMark";
import { hasReviewMark, withoutReviewMark, reviewDoubts, reviewHeadline } from "@/lib/crm/review-doubt";
import { BrandMark } from "@/components/crm/BrandMark";
import { brandMarkForItem } from "@/lib/crm/brand-marks";
import { Icon } from "@/components/crm/icons";
import { HiddenCardBadge } from "@/components/admin/HiddenCards";
import { STAY_CURRENCIES } from "@/lib/crm/stay-currency";
import { documentMoney, leStayAmount, printedStayAmount } from "@/lib/crm/hotel-arrival";
import { HotelChecklistGlance, HotelDesk } from "@/components/admin/HotelDesk";

/** Paiement hôtel déjà fait sur une carte Pliant. Sans quatre chiffres, on ne les invente pas. */
function refundPaidOf(arrival: CrmHotelArrival | undefined) {
  if (!arrival?.pliant_card_id) return null;
  const paid = arrival.status === "paid" || Boolean(arrival.paid_at);
  const cents = arrival.amount_cents || 0;
  if (!paid || cents <= 0) return null;
  const last4 = (arrival.card_last4 || "").replace(/\D/g, "");
  if (last4.length !== 4) return null;
  return { paidCents: cents, currency: arrival.currency || "EUR", cardLast4: last4, paidAt: arrival.paid_at };
}
import { ProposedDuplicates } from "@/components/admin/ProposedDuplicates";
import type { CrmBookingTraveler, CrmCompanion, CrmHotelArrival, CrmHotelMessage, CrmHotelRequest, CrmHotelThreadMessage, CrmTravelDocument } from "@/lib/crm/types";
import { MovePieceButton } from "@/components/admin/MovePieceButton";
import { FilePreviewGrid } from "@/components/crm/FilePreview";
import { attachmentPreviews } from "@/lib/crm/preview-files";
import { IngestItemCard } from "@/components/crm/IngestItemCard";
import { HotelDirectoryFiche } from "@/components/admin/HotelDirectoryFiche";
import { HotelGallery } from "@/components/crm/HotelGallery";
import { HotelStayFacts } from "@/components/crm/HotelStayFacts";
import { hotelPhotos } from "@/lib/crm/hotel-gallery";
import { AccueilVipForm } from "@/components/admin/AccueilVipForm";
import { ServiceInsert } from "@/components/admin/ServiceInsert";
import { StepAddDialog } from "@/components/admin/StepAddDialog";
import type { ExistingStep, StepNeighbor, StepSide } from "@/lib/crm/step-add";
import { isServiceRequest, serviceRequestStatusLabel } from "@/lib/crm/service-request";
import { trainAgentHint } from "@/lib/crm/train-progress";
import { TrainRequestTrack } from "@/components/admin/TrainRequestTrack";
import { composeAccueilVip, accueilVipQuietLine, readAccueilVipFields, type AccueilVipFlight } from "@/lib/crm/accueil-vip";
import { BusyBar } from "@/components/crm/BusyBar";
import { MoveToDossier } from "@/components/admin/MoveToDossier";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { adminAction } from "@/lib/crm/admin-action";
import { readLedgerWarning } from "@/lib/crm/ledger-warning";
import { LedgerWarningNotice } from "@/components/crm/LedgerWarningNotice";
import type { CrmBookingDocument } from "@/lib/crm/types";
import type { HouseholdMember } from "@/lib/crm/household";

type ItemDraft = Omit<BookingExtract["items"][number], "kind"> & {
  kind: BookingExtract["items"][number]["kind"] | "accueil_vip" | "other";
};

function emptyDraft(): ItemDraft {
  return {
    kind: "hotel",
    title: "",
    supplier: "",
    confirmation_ref: "",
    start_at: "",
    end_at: "",
    amount: null,
    include_in_ledger: false,
    details: { price_mode: "sans" },
  };
}

function savedFlights(rows: CrmBookingItem[]): AccueilVipFlight[] {
  return rows.filter(
    (item) => item.kind === "flight" && isActiveItem(item) && !item.id.startsWith(DRAFT_STEP_PREFIX)
  );
}

function prepareStepDraft(
  source: ItemDraft,
  rows: CrmBookingItem[],
  forfait = false
): { ok: true; draft: ItemDraft } | { ok: false; error: string } {
  if (source.kind !== "accueil_vip") {
    if (!source.title.trim()) return { ok: false, error: "Titre requis." };
    const mode = readCardPriceMode(source);
    if (!forfait && !isExtraItemKind(source.kind)) {
      const missing = cardPriceError(mode, source.amount);
      if (missing) return { ok: false, error: missing };
    }
    const stayCard = !isExtraItemKind(source.kind);
    return {
      ok: true,
      draft: {
        ...source,
        include_in_ledger: !stayCard ? Boolean(source.include_in_ledger) : forfait ? false : mode === "avec",
        details: stayCard
          ? (withCardPriceMode((source.details || {}) as Record<string, unknown>, mode) as ItemDraft["details"])
          : source.details,
      },
    };
  }
  const fields = readAccueilVipFields({
    supplier: source.supplier,
    confirmation_ref: source.confirmation_ref,
    amount: source.amount,
    details: (source.details || {}) as Record<string, unknown>,
  });
  const composed = composeAccueilVip(fields, savedFlights(rows));
  if (!composed.ok) return composed;
  return {
    ok: true,
    draft: {
      ...source,
      title: composed.card.title,
      supplier: composed.card.supplier || "",
      confirmation_ref: composed.card.confirmation_ref || "",
      start_at: composed.card.start_at || "",
      end_at: composed.card.end_at || "",
      amount: composed.card.amount,
      include_in_ledger: composed.card.amount == null ? false : Boolean(source.include_in_ledger),
      details: { ...(source.details || {}), ...composed.card.details },
    },
  };
}

function toDraft(item: CrmBookingItem): ItemDraft {
  return {
    kind: isLedgerExpenseKind(item.kind) ? "fee" : item.kind,
    title: item.title,
    supplier: item.supplier || "",
    confirmation_ref: item.confirmation_ref || "",
    start_at: item.start_at || "",
    end_at: item.end_at || "",
    amount: item.amount,
    include_in_ledger: Boolean(item.include_in_ledger),
    details: item.details || {},
  };
}

function missingTicketCopy(names: string[]) {
  if (!names.length) return "";
  if (names.length === 1 && names[0] === UNREAD_PASSENGER_NAMES) return UNREAD_PASSENGER_NAMES;
  return names
    .filter((name) => name !== UNREAD_PASSENGER_NAMES)
    .map((name) => `billet manquant pour ${name}`)
    .join(" · ");
}

function stayCards(list: CrmBookingItem[]) {
  return list.filter((item) => !isLedgerExpenseKind(item.kind));
}

function visibleStayCards(cards: CrmBookingItem[]) {
  return cards;
}

/** L’ordre glissé est gardé. Une carte absente de la liste reste à la fin. */
function stitchCardOrder(visible: CrmBookingItem[], rows: CrmBookingItem[]) {
  const placed = new Set(visible.map((item) => item.id));
  return [...visible, ...stayCards(rows).filter((item) => !placed.has(item.id))];
}

function toSnapshot(item: CrmBookingItem): StepSnapshot {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    supplier: item.supplier,
    confirmation_ref: item.confirmation_ref,
    start_at: item.start_at,
    end_at: item.end_at,
    amount: item.amount,
    include_in_ledger: Boolean(item.include_in_ledger),
    visible_to_client: Boolean(item.visible_to_client),
    details: item.details || {},
  };
}

function printedPrice(amount: number, currency: string) {
  const code = currency.trim().toUpperCase();
  if ((STAY_CURRENCIES as readonly string[]).includes(code)) return formatMoney(amount, code);
  return currency ? `${amount.toLocaleString("fr-FR")} ${currency}` : amount.toLocaleString("fr-FR");
}

function detailText(item: CrmBookingItem, key: string) {
  const value = item.details?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function anchorOf(item: CrmBookingItem): StepNeighbor {
  const details = item.details || {};
  const text = (key: string) => (typeof details[key] === "string" ? details[key] : "");
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    city: text("city") || text("hotel_name"),
    from: text("city_from"),
    to: text("city_to"),
    start_at: item.start_at,
    end_at: item.end_at,
  };
}

function stepTitle(item: CrmBookingItem) {
  if (isServiceRequest(item.details)) return item.details?.service_kind === "flight" ? "Demande d’avion" : "Demande de train";
  if (item.kind === "hotel") return hotelDisplayName(item);
  if (item.kind === "flight" || item.kind === "rail") return flightCardTitle(item);
  return visibleServiceCopy(item.title);
}

/** Ligne fermée : le trajet ou la ville, comme le carnet. Le détail est dans l’étape ouverte. */
function readingLine(item: CrmBookingItem) {
  if (isServiceRequest(item.details)) {
    const from = detailText(item, "city_from");
    const to = detailText(item, "city_to");
    return from && to ? `${from} → ${to}` : from || to;
  }
  if (item.kind === "flight" || item.kind === "rail") return legScheduleLine(item) || flightCardSubtitle(item);
  if (item.kind === "hotel") return hotelCityLine(item);
  if (item.kind === "accueil_vip") return accueilVipQuietLine(item);
  return itemClock(item.start_at);
}

function stepSubtitle(item: CrmBookingItem) {
  const parts: string[] = [];
  if (item.kind === "flight" || item.kind === "rail") {
    const number = detailText(item, "flight_number");
    const cabin = detailText(item, "cabin");
    const clock = itemClock(item.start_at);
    const end = itemClock(item.end_at);
    const tickets = Number(item.details?.ticket_count);
    if (number) parts.push(number);
    if (cabin) parts.push(cabin);
    if (clock) parts.push(end ? `${clock} → ${end}` : clock);
    if (item.kind === "flight" && Number.isFinite(tickets) && tickets > 1) {
      parts.push(`${Math.round(tickets)} billets`);
    }
  } else if (item.kind === "hotel") {
    const room = detailText(item, "room");
    if (room) parts.push(room);
  } else if (item.kind === "accueil_vip") {
    if (item.supplier) parts.push(item.supplier);
  } else if (item.supplier) {
    parts.push(item.supplier);
  }
  const ref = item.confirmation_ref || detailText(item, "pnr");
  if (ref) parts.push(`Réf. ${ref}`);
  return parts.filter(Boolean).join(" · ");
}

const flatBtn =
  "admin-tap inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--admin-navy)] disabled:opacity-40 lg:h-8";

function autonomousHotel(details: Record<string, unknown> | null | undefined) {
  if (!details) return false;
  if (details.autonomous === true) return true;
  return typeof details.direct_stay_id === "string" && details.direct_stay_id.length > 0;
}

function AskHotelLink({ bookingId, itemId }: { bookingId: string; itemId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!open) {
    return (
      <button type="button" className={flatBtn} onClick={() => setOpen(true)}>
        Demander le lien
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="admin-tap inline-flex h-11 items-center justify-center rounded-full bg-[#0B192C] px-3 text-xs font-semibold text-[#faf9f6] disabled:opacity-40 lg:h-8"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setNote(null);
          void fetch(`/api/admin/bookings/${bookingId}/hotel-arrival`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "demander", itemId }),
          })
            .then(async (res) => {
              const json = (await res.json().catch(() => null)) as {
                error?: string;
                envoi?: boolean;
                motif?: string | null;
              } | null;
              if (!res.ok) {
                setNote(json?.error || "La demande n’a pas pu partir.");
                return;
              }
              setNote(json?.envoi ? "Demande envoyée." : json?.motif || "Rien n’a été envoyé.");
              setOpen(false);
              router.refresh();
            })
            .catch(() => setNote("La demande n’a pas pu partir."))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Envoi…" : "Envoyer maintenant"}
      </button>
      <button type="button" className={flatBtn} disabled={busy} onClick={() => setOpen(false)}>
        Annuler
      </button>
      {note ? <span className="text-xs font-semibold text-[#0B192C]">{note}</span> : null}
    </span>
  );
}
const stepPill =
  "inline-flex rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--admin-navy)] ring-1 ring-[var(--border)]";

/**
 * Une étape déplaçable : seule la poignée (icône grip) démarre le glisser, le reste de la carte
 * laisse passer le défilement tactile et les clics (A-35). Monter et Descendre, dans l’étape ouverte, font la même chose au clavier.
 */
function ReorderStep({
  item,
  locked,
  onDragEnd,
  children,
}: {
  item: CrmBookingItem;
  locked: boolean;
  onDragEnd: () => void;
  children: (handle: { onPointerDown: (event: PointerEvent<HTMLElement>) => void }) => ReactNode;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDragEnd}
      whileDrag={{ zIndex: 30, background: "#ffffff" }}
      className="relative mt-2"
    >
      {children({
        onPointerDown: (event) => {
          if (locked) return;
          controls.start(event);
        },
      })}
    </Reorder.Item>
  );
}

export function BookingItemsPanel({
  bookingId,
  customerId = "",
  items,
  documents = [],
  household = [],
  currency = "EUR",
  clientSettlesStay = false,
  stayPriceMode = "cartes",
  forfaitAmount = null,
  onStayPrice,
  onBindDraftSave,
  hotelRequests = [],
  hotelSignatory = "",
  today = "",
  travelers = [],
  companions = [],
  identityDocs = [],
  holder = null,
  arrivals = [],
  leStays = [],
  attachedEmails = [],
  flightSources = null,
  hotelMessages = [],
  hotelThreadMessages = [],
  stayVisible = false,
  openHotelItemId = null,
  openRelanceId = null,
  openReplyId = null,
  reference = null,
  onLiveItems,
  onStepsPending,
  onStepError,
  onVerify,
  clearedReviewIds = [],
  highlightStepId = null,
  highlightToken = 0,
  onHighlightDone,
  checkins = [],
  tripStart = null,
  tripEnd = null,
  homeCity = "",
}: {
  bookingId: string;
  customerId?: string;
  items: CrmBookingItem[];
  /** Dates du dossier : une nouvelle carte hôtel les reprend. Sans dates : demain et après-demain. */
  tripStart?: string | null;
  tripEnd?: string | null;
  homeCity?: string;
  stayVisible?: boolean;
  hotelRequests?: CrmHotelRequest[];
  hotelSignatory?: string;
  today?: string;
  travelers?: CrmBookingTraveler[];
  companions?: Pick<CrmCompanion, "id" | "first_name" | "last_name" | "usage_name" | "birth_date">[];
  identityDocs?: CrmTravelDocument[];
  holder?: { first_name: string; last_name: string; usage_name?: string | null; birth_date?: string | null } | null;
  arrivals?: CrmHotelArrival[];
  leStays?: {
    hotel_name: string | null;
    check_in: string | null;
    total_cost: string | null;
    currency: string | null;
    confirmation_number?: string | null;
  }[];
  attachedEmails?: {
    id: string;
    subject: string | null;
    from_email: string | null;
    received_at: string | null;
    body_text?: string | null;
    extract?: unknown;
    warnings?: { file?: string | null; message?: string | null }[] | null;
  }[];
  /** Null : les billets du dossier n’ont pas pu être lus. On ne signale pas de billet manquant. */
  flightSources?: FlightPartySource[] | null;
  hotelMessages?: CrmHotelMessage[];
  hotelThreadMessages?: CrmHotelThreadMessage[];
  openHotelItemId?: string | null;
  openRelanceId?: string | null;
  openReplyId?: string | null;
  documents?: CrmBookingDocument[];
  household?: HouseholdMember[];
  currency?: string;
  clientSettlesStay?: boolean;
  stayPriceMode?: StayPriceMode;
  forfaitAmount?: number | null;
  onStayPrice?: (mode: StayPriceMode, amount: number | null) => void;
  onBindDraftSave?: (save: (() => Promise<boolean | "annule">) | null) => void;
  /** Référence du dossier, pour le même libellé que les pièces jointes. */
  reference?: string | null;
  /** Cartes en cours, prix compris, pour que le montant du séjour suive sans attendre l’enregistrement. */
  onLiveItems?: (items: CrmBookingItem[]) => void;
  /** Une étape retirée ou modifiée attend l’enregistrement du séjour. */
  onStepsPending?: (pending: boolean) => void;
  /** L’erreur d’enregistrement, pour l’afficher en haut du dossier. */
  onStepError?: (message: string | null) => void;
  /** Lève needs_review. L’appelant écrit le journal et renvoie les identifiants vérifiés. */
  onVerify?: (ids: string[]) => Promise<boolean>;
  /** Identifiants déjà vérifiés (bandeau), pour repeindre la carte sans attendre le rechargement. */
  clearedReviewIds?: readonly string[];
  /** Carte à surligner après le clic sur le compteur. */
  highlightStepId?: string | null;
  /** Change à chaque clic, pour rejouer la surbrillance sur la même carte. */
  highlightToken?: number;
  onHighlightDone?: () => void;
  checkins?: StoredFlightCheckin[];
}) {
  const router = useRouter();
  const removalTitleId = useId();
  const removalAnswer = useRef<((ok: boolean) => void) | null>(null);
  const [removalAsk, setRemovalAsk] = useState<ReturnType<typeof removalConfirm> | null>(null);
  const pendingRef = useRef(false);
  const baselineRef = useRef(stayCards(items));
  const [pending, setPending] = useState(false);
  const [rows, setRows] = useState(items);
  const [syncedItems, setSyncedItems] = useState(items);
  if (syncedItems !== items) {
    setSyncedItems(items);
    if (!pending) {
      setRows(items);
      setPending(false);
    }
  }
  useEffect(() => {
    if (pending) return;
    baselineRef.current = stayCards(rows);
  }, [pending, rows]);
  const onStepsPendingRef = useRef(onStepsPending);
  const onStepErrorRef = useRef(onStepError);
  useEffect(() => {
    onStepsPendingRef.current = onStepsPending;
    onStepErrorRef.current = onStepError;
  });
  useEffect(() => {
    onStepsPendingRef.current?.(pending);
  }, [pending]);
  const answerRemoval = useCallback((ok: boolean) => {
    setRemovalAsk(null);
    const resolve = removalAnswer.current;
    removalAnswer.current = null;
    resolve?.(ok);
  }, []);
  useEffect(() => {
    if (!removalAsk) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") answerRemoval(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [removalAsk, answerRemoval]);
  useEffect(() => {
    return () => {
      removalAnswer.current?.(false);
      removalAnswer.current = null;
    };
  }, []);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [composer, setComposer] = useState<null | { anchor: StepNeighbor | null; side: StepSide; replaceId: string | null }>(null);
  const [draft, setDraft] = useState<ItemDraft>(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [searchingHotel, setSearchingHotel] = useState(false);
  const [ficheRevision, setFicheRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rowsRef = useRef(rows);
  const cardRowsRef = useRef<CrmBookingItem[]>([]);
  const orderDirty = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Étape enregistrée mais grand livre refusé : reste affiché après router.refresh(), jusqu’au prochain enregistrement.
  const [ledgerNote, setLedgerNote] = useState<string | null>(null);
  const [openStep, setOpenStep] = useState<string | null>(openHotelItemId);
  // `?hotel=` (toast « l’hôtel a répondu ») ouvre le bureau de cet hôtel dès le montage.
  const [refundLines, setRefundLines] = useState<{ carte_id: string; libelle: string; note: string | null; statut: string }[]>([]);
  const [deskFor, setDeskFor] = useState<string | null>(() => {
    if (!openHotelItemId) return null;
    const item = items.find((row) => row.id === openHotelItemId && row.kind === "hotel");
    return item && hotelRequests.some((row) => row.booking_item_id === item.id) ? item.id : null;
  });

  useEffect(() => {
    if (!openHotelItemId || deskFor !== openHotelItemId) return;
    document.getElementById(`hotel-desk-${openHotelItemId}`)?.scrollIntoView({ block: "center" });
  }, [deskFor, openHotelItemId]);
  useEffect(() => {
    let gone = false;
    void fetch(`/api/admin/bookings/${bookingId}/hotel-refund`)
      .then((response) => (response.ok ? response.json() : null))
      .then((json: { lignes?: { carte_id: string; libelle: string; note: string | null; statut: string }[] } | null) => {
        if (!gone && json?.lignes) setRefundLines(json.lignes);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [bookingId]);

  const highlightDoneRef = useRef(onHighlightDone);
  useEffect(() => {
    highlightDoneRef.current = onHighlightDone;
  });
  useEffect(() => {
    if (!highlightStepId) return;
    const node = document.getElementById(bookingStepAnchor(highlightStepId));
    if (!node) return;
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.add("booking-hidden-flash");
    const timer = window.setTimeout(() => {
      node.classList.remove("booking-hidden-flash");
      highlightDoneRef.current?.();
    }, 1600);
    return () => {
      window.clearTimeout(timer);
      node.classList.remove("booking-hidden-flash");
    };
  }, [highlightStepId, highlightToken]);

  // Montrer au client révèle tout de suite les cartes qui ne sont pas cachées,
  // sans attendre que la liste serveur remplace les lignes locales.
  const seenStayVisible = useRef(stayVisible);
  useEffect(() => {
    const previous = seenStayVisible.current;
    seenStayVisible.current = stayVisible;
    if (previous || !stayVisible || pendingRef.current) return;
    const current = rowsRef.current;
    let changed = false;
    const next = current.map((row) => {
      if (row.visible_to_client || keptHiddenFromClient(row.details) || !countsAsCarnetCard(row.kind)) return row;
      changed = true;
      return { ...row, visible_to_client: true };
    });
    if (!changed) return;
    rowsRef.current = next;
    baselineRef.current = baselineRef.current.map((row) => {
      if (row.visible_to_client || keptHiddenFromClient(row.details) || !countsAsCarnetCard(row.kind)) return row;
      return { ...row, visible_to_client: true };
    });
    setRows(next);
  }, [stayVisible]);

  const [offerVerify, setOfferVerify] = useState(false);
  const [markVerified, setMarkVerified] = useState(true);

  function startEdit(item: CrmBookingItem) {
    setEditingId(item.id);
    const next = toDraft(item);
    if (clientSettlesStay && !isExtraItemKind(item.kind)) next.include_in_ledger = false;
    setDraft(next);
    setOfferVerify(hasReviewMark(item.details));
    setMarkVerified(true);
    setError(null);
  }

  /** Dates proposées à l’ouverture d’une carte hôtel ; l’agence les change librement. */
  const hotelDatesRef = useRef<{ start_at: string; end_at: string } | null>(null);

  /** Changer de type retire les dates proposées pour l’hôtel si elles n’ont pas été touchées ; revenir à Hôtel les repropose. */
  function changeNewDraft(next: ItemDraft) {
    const proposed = hotelDatesRef.current;
    if (!proposed || next.kind === draft.kind) {
      setDraft(next);
      return;
    }
    const untouched = draft.start_at === proposed.start_at && draft.end_at === proposed.end_at;
    if (draft.kind === "hotel" && untouched) {
      setDraft({ ...next, start_at: "", end_at: "" });
      return;
    }
    if (next.kind === "hotel" && !next.start_at && !next.end_at) {
      setDraft({ ...next, ...proposed });
      return;
    }
    setDraft(next);
  }

  function startVip() {
    setEditingId("new");
    setDraft({
      kind: "accueil_vip",
      title: "Accueil VIP",
      supplier: "",
      confirmation_ref: "",
      start_at: "",
      end_at: "",
      amount: null,
      include_in_ledger: false,
      details: { vip_service: "arrival", passenger_count: 1, bag_count: 0, client_info: "" },
    });
    setOfferVerify(false);
    setError(null);
  }

  function remember(next: CrmBookingItem[]) {
    const cards = stayCards(next);
    rowsRef.current = next;
    cardRowsRef.current = visibleStayCards(cards);
    const plan = stepCommitPlan(baselineRef.current.map(toSnapshot), cards.map(toSnapshot));
    pendingRef.current = plan.pending;
    setPending(plan.pending);
    setRows(next);
  }

  const cardRows = visibleStayCards(stayCards(rows));
  const nameAliases: TravelerNameContext = { holder, companions, identityDocs };
  const travelerFaces = travelers.map((traveler) => ({
    id: traveler.id,
    partyKey: traveler.is_account_holder
      ? "holder"
      : traveler.companion_id
        ? `companion:${traveler.companion_id}`
        : `traveler:${traveler.id}`,
    name: [traveler.first_name, traveler.last_name].filter(Boolean).join(" ") || "Voyageur",
    first_name: traveler.first_name || "",
    last_name: traveler.last_name || "",
  }));
  const stepLinks = cardRows
    .filter((row) => (row.kind === "flight" || row.kind === "hotel") && !isDraftStepId(row.id))
    .map((row) => ({ id: row.id, label: stepTitle(row) }));
  const existingSteps: ExistingStep[] = cardRows
    .filter((row) => !isDraftStepId(row.id))
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      supplier: row.supplier,
      confirmation_ref: row.confirmation_ref,
      start_at: row.start_at,
      end_at: row.end_at,
      lifecycle: row.lifecycle,
      sort_order: row.sort_order,
      details: row.details || {},
    }));
  const checkinByItem = new Map(
    flightCheckinViews({ items: stayCards(rows), documents, rows: checkins, now: new Date() }).map((line) => [line.itemId, line])
  );

  useEffect(() => {
    rowsRef.current = rows;
    cardRowsRef.current = cardRows;
  });

  function applyCardOrder(nextCards: CrmBookingItem[]) {
    if (
      nextCards.length === cardRowsRef.current.length &&
      nextCards.every((item, index) => item.id === cardRowsRef.current[index]?.id)
    ) {
      return;
    }
    const expenses = rowsRef.current.filter((item) => isLedgerExpenseKind(item.kind));
    orderDirty.current = true;
    remember([...stitchCardOrder(nextCards, rowsRef.current), ...expenses]);
  }

  function finishCardDrag() {
    orderDirty.current = false;
  }

  /** Monter / Descendre au clavier : même ordre, même enregistrement que le glisser. */
  function moveCard(item: CrmBookingItem, delta: -1 | 1) {
    const current = cardRowsRef.current;
    const index = current.findIndex((row) => row.id === item.id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= current.length) return;
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];
    applyCardOrder(next);
    finishCardDrag();
  }

  const applyDraftToRows = useCallback(
    (current: CrmBookingItem[], editing: string, source: ItemDraft, newId?: string) => {
    if (!source.title.trim()) return null;
    const payload = {
      kind: source.kind,
      title: source.title.trim(),
      supplier: source.supplier || null,
      confirmation_ref: source.confirmation_ref || null,
      start_at: source.start_at || null,
      end_at: source.end_at || null,
      amount: source.amount ?? null,
      include_in_ledger:
        clientSettlesStay && !isExtraItemKind(source.kind) ? false : Boolean(source.include_in_ledger),
      details: source.details || {},
    };
    if (editing === "new") {
      const created: CrmBookingItem = {
        id: newId || `${DRAFT_STEP_PREFIX}${crypto.randomUUID()}`,
        booking_id: bookingId,
        kind: payload.kind,
        title: payload.title,
        supplier: payload.supplier,
        confirmation_ref: payload.confirmation_ref,
        start_at: payload.start_at,
        end_at: payload.end_at,
        amount: payload.amount,
        include_in_ledger: payload.include_in_ledger,
        sort_order: current.length,
        details: payload.details,
        visible_to_client: false,
        source_document_id: null,
        lifecycle: "active",
        created_at: "",
        updated_at: "",
      };
      return [...stayCards(current), created, ...current.filter((item) => isLedgerExpenseKind(item.kind))];
    }
    return current.map((item) => (item.id === editing ? { ...item, ...payload } : item));
  },
    [bookingId, clientSettlesStay]
  );

  const onLiveItemsRef = useRef(onLiveItems);
  useEffect(() => {
    onLiveItemsRef.current = onLiveItems;
  });
  useEffect(() => {
    if (!editingId) {
      onLiveItemsRef.current?.(rows);
      return;
    }
    const ready = prepareStepDraft(draft, rows, stayPriceMode === "forfait");
    const next = ready.ok
      ? applyDraftToRows(rows, editingId, ready.draft, `${DRAFT_STEP_PREFIX}live`) || rows
      : rows;
    onLiveItemsRef.current?.(next);
  }, [rows, editingId, draft, applyDraftToRows, stayPriceMode]);

  function draftReady(source: ItemDraft, verify: boolean): ItemDraft {
    if (!verify) return source;
    return { ...source, details: withoutReviewMark(source.details) };
  }

  function keepDraft() {
    if (!editingId) return;
    const ready = prepareStepDraft(draft, rowsRef.current, stayPriceMode === "forfait");
    if (!ready.ok) {
      setError(ready.error);
      return;
    }
    const verify = offerVerify && markVerified && !isDraftStepId(editingId);
    const next = applyDraftToRows(rowsRef.current, editingId, draftReady(ready.draft, verify));
    if (!next) {
      setError("Titre requis.");
      return;
    }
    setError(null);
    setEditingId(null);
    if (verify) setOfferVerify(false);
    remember(next);
    if (verify && onVerify) {
      void onVerify([editingId]).then((ok) => {
        if (!ok) setError("La vérification n’a pas été enregistrée. Enregistrer, en haut, l’écrit.");
      });
    }
  }

  async function flushSteps() {
    let current = rowsRef.current;
    const editing = editingRef.current;
    let verifyId: string | null = null;
    if (editing) {
      const ready = prepareStepDraft(draftRef.current, current, stayPriceMode === "forfait");
      if (!ready.ok) {
        setError(ready.error);
        return false;
      }
      const verify = offerVerifyRef.current && markVerifiedRef.current && !isDraftStepId(editing);
      if (verify) verifyId = editing;
      const next = applyDraftToRows(current, editing, draftReady(ready.draft, verify));
      if (!next) {
        setError("Titre requis.");
        return false;
      }
      current = next;
      setEditingId(null);
      if (verify) setOfferVerify(false);
      remember(next);
    }
    if (verifyId && onVerifyRef.current) {
      const ok = await onVerifyRef.current([verifyId]);
      if (!ok) setError("La vérification n’a pas été enregistrée. Enregistrer, en haut, l’écrit.");
      current = rowsRef.current;
    }
    const plan = stepCommitPlan(baselineRef.current.map(toSnapshot), stayCards(current).map(toSnapshot));
    if (!plan.pending) return true;
    if (plan.deleted.length) {
      const leaving = baselineRef.current.filter((item) => plan.deleted.includes(item.id));
      if (leaving.length) {
        const accepted = await new Promise<boolean>((resolve) => {
          removalAnswer.current = resolve;
          setRemovalAsk(removalConfirm(removalSignals(leaving, documents, checkins, baselineRef.current)));
        });
        if (!accepted) return "annule";
      }
    }
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/admin/bookings/${bookingId}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        commit: true,
        deleted: plan.deleted,
        updated: plan.updated,
        created: plan.created.map((step) => ({ ...step, client_id: step.id })),
        order: plan.order,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      ids?: Record<string, string>;
      warning?: string;
    };
    setBusy(false);
    if (!res.ok) {
      const message =
        typeof json.error === "string" && json.error ? json.error : "Les étapes n’ont pas été enregistrées.";
      setError(message);
      onStepErrorRef.current?.(message);
      return false;
    }
    onStepErrorRef.current?.(null);
    if (json.warning) setNotice(json.warning);
    setLedgerNote(readLedgerWarning(json));
    const ids = (json.ids || {}) as Record<string, string>;
    const remapped = current.map((item) => {
      const real = ids[item.id];
      return real ? { ...item, id: real } : item;
    });
    rowsRef.current = remapped;
    cardRowsRef.current = stayCards(remapped);
    baselineRef.current = cardRowsRef.current;
    pendingRef.current = false;
    setPending(false);
    setRows(remapped);
    return true;
  }

  const editingRef = useRef(editingId);
  const draftRef = useRef(draft);
  const offerVerifyRef = useRef(offerVerify);
  const markVerifiedRef = useRef(markVerified);
  const onVerifyRef = useRef(onVerify);
  const saveDraftRef = useRef(flushSteps);
  const onBindRef = useRef(onBindDraftSave);
  useEffect(() => {
    editingRef.current = editingId;
    draftRef.current = draft;
    offerVerifyRef.current = offerVerify;
    markVerifiedRef.current = markVerified;
    onVerifyRef.current = onVerify;
    saveDraftRef.current = flushSteps;
    onBindRef.current = onBindDraftSave;
  });

  function paintVerified(ids: readonly string[]) {
    if (!ids.length) return;
    const set = new Set(ids);
    const strip = (item: CrmBookingItem) =>
      set.has(item.id) && hasReviewMark(item.details) ? { ...item, details: withoutReviewMark(item.details) } : item;
    baselineRef.current = baselineRef.current.map(strip);
    const next = rowsRef.current.map(strip);
    if (editingRef.current && set.has(editingRef.current)) {
      setDraft((current) => ({ ...current, details: withoutReviewMark(current.details) }));
      setOfferVerify(false);
    }
    const plan = stepCommitPlan(baselineRef.current.map(toSnapshot), stayCards(next).map(toSnapshot));
    pendingRef.current = plan.pending;
    setPending(plan.pending);
    rowsRef.current = next;
    setRows(next);
  }

  const clearedKey = clearedReviewIds.join("\0");
  const seenClear = useRef("");
  useEffect(() => {
    if (!clearedKey || clearedKey === seenClear.current) return;
    seenClear.current = clearedKey;
    paintVerified(clearedKey.split("\0"));
  }, [clearedKey]);

  async function verifyIds(ids: string[]) {
    if (!ids.length || !onVerify || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const ok = await onVerify(ids);
    setBusy(false);
    if (!ok) setError("La vérification n’a pas été enregistrée.");
    else setNotice(ids.length > 1 ? "Cartes vérifiées." : "Carte vérifiée.");
  }

  async function searchHotel(itemId: string) {
    if (busy || isDraftStepId(itemId)) return;
    setBusy(true);
    setSearchingHotel(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-web`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
      });
      const payload = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      if (!res.ok) {
        setError(payload?.error || "Recherche impossible.");
        return;
      }
      setNotice(payload?.message || "Recherche terminée.");
      setFicheRevision((value) => value + 1);
      router.refresh();
    } catch {
      setError("Recherche impossible.");
    } finally {
      setSearchingHotel(false);
      setBusy(false);
    }
  }
  useEffect(() => {
    onBindRef.current?.(() => saveDraftRef.current());
    return () => onBindRef.current?.(null);
  }, []);

  function setCardVisible(item: CrmBookingItem, visible: boolean) {
    const decided = cardVisibilityUpdate(item, visible);
    if ("error" in decided) {
      setError(decided.error);
      onStepErrorRef.current?.(decided.error);
      return;
    }
    setError(null);
    onStepErrorRef.current?.(null);
    const paint = (row: CrmBookingItem) =>
      row.id === item.id
        ? { ...row, visible_to_client: decided.visible_to_client, details: decided.details }
        : row;
    remember(rowsRef.current.map(paint));
  }

  async function dismissEmail(emailId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/admin/email-ingest/${emailId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dismiss" }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Impossible d’écarter ce doublon");
      return;
    }
    setNotice("Doublon écarté. Le mail reste en archive, la carte du voyage aussi.");
    router.refresh();
  }

  async function restoreCard(item: CrmBookingItem) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/admin/bookings/${bookingId}/items/${item.id}/retablir`, { method: "POST" });
    const json = (await res.json().catch(() => ({}))) as { error?: string; visible_to_client?: boolean };
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "La carte n’a pas été rétablie.");
      return;
    }
    const next = rowsRef.current.map((row) =>
      row.id === item.id ? { ...row, lifecycle: "active" as const, superseded_by: null } : row
    );
    baselineRef.current = stayCards(next);
    remember(next);
    setNotice(json.visible_to_client ? "Carte rétablie." : "Carte rétablie. Elle reste cachée au client.");
    router.refresh();
  }

  async function removeItem(id: string) {
    const ids = new Set([id]);
    if (editingId && ids.has(editingId)) setEditingId(null);
    remember(rowsRef.current.filter((row) => !ids.has(row.id)));
  }

  return (
    <section className="admin-af-card rounded-3xl p-4 sm:p-5">
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Étapes du voyage</h2>
        <div className="flex flex-wrap gap-2 self-start sm:self-auto">
          <button type="button" className="admin-af-btn admin-tap inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm" onClick={startVip}>
            <Icon name={kindIcon("accueil_vip")} className="h-4 w-4" />
            Accueil VIP
          </button>
          <button
            type="button"
            className="admin-af-btn admin-tap rounded-full px-4 py-2 text-sm"
            onClick={() => {
              const last = cardRows[cardRows.length - 1];
              setComposer({ anchor: last ? anchorOf(last) : null, side: "fin", replaceId: null });
            }}
          >
            Ajouter une étape
          </button>
          <TicketMailForm bookingId={bookingId} />
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">Déplacez une étape par sa poignée. Monter et Descendre sont dans l’étape ouverte. Par défaut, l’ordre suit les dates.</p>
      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-white/70 p-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Prix du voyage</p>
        <div role="radiogroup" aria-label="Prix du voyage" className="mt-1.5 inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-white p-1 shadow-[inset_0_0_0_1px_var(--border)]">
          {([
            ["cartes", "Par carte"],
            ["forfait", "Prix forfait"],
          ] as const).map(([mode, label]) => {
            const selected = stayPriceMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onStayPrice?.(mode, mode === "forfait" ? forfaitAmount : null)}
                className={`admin-tap rounded-xl px-3.5 py-1.5 text-sm font-semibold ${
                  selected ? "bg-[var(--admin-navy)] text-white" : "text-[var(--admin-navy)] hover:bg-[#F4F1EA]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted">
          {stayPriceMode === "forfait"
            ? "Un seul prix pour le voyage. Aucune carte n’affiche de prix, et une seule ligne part dans les transactions."
            : "Chaque carte est Avec prix ou Sans prix. Avec prix crée sa ligne, même si la carte est masquée."}
        </p>
        {stayPriceMode === "forfait" ? (
          <label className="mt-3 flex max-w-xs flex-col gap-1 text-sm font-semibold text-[var(--admin-navy)]">
            Prix forfait
            <input
              inputMode="decimal"
              aria-label="Prix forfait"
              value={forfaitAmount == null ? "" : String(forfaitAmount)}
              onChange={(event) => {
                const raw = event.target.value.replace(",", ".").trim();
                const amount = raw === "" ? null : Number(raw);
                onStayPrice?.("forfait", amount != null && Number.isFinite(amount) ? amount : null);
              }}
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-semibold"
              placeholder="Montant"
            />
          </label>
        ) : null}
      </div>
      <div className="mt-3">
        <BusyBar active={busy} label={searchingHotel ? "Recherche de l’hôtel…" : "Enregistrement…"} />
      </div>
      {notice ? <p className="mt-2 text-sm text-[var(--admin-navy)]">{notice}</p> : null}
      <LedgerWarningNotice message={ledgerNote} onDismiss={() => setLedgerNote(null)} className="mt-2" />
      <Reorder.Group
        axis="y"
        values={cardRows}
        onReorder={applyCardOrder}
        className="mt-1 flex list-none flex-col p-0 text-sm"
      >
        {cardRows.map((item) => {
          const locked = editingId === item.id || busy;
          const docs = documentsForItems([item], documents, rows);
          const exclusifs = justificatifsRetiresAvec(item.id, rows, documents);
          const subtitle = stepSubtitle(item);
          const reading = readingLine(item);
          const durationLine = journeyDurationLine(item, cardRows);
          const flightDetails =
            item.kind === "flight" && flightSources ? flightPassengerDetails(item, flightSources) : null;
          const ticketTravelers =
            item.kind === "flight" || item.kind === "rail"
              ? ticketTravelerFaces(flightDetails || item.details)
              : [];
          const partyKeys = Array.isArray(item.details?.party_keys)
            ? item.details.party_keys.map((key) => String(key || "")).filter(Boolean)
            : [];
          const missingTickets =
            item.kind === "flight" && flightSources
              ? missingFlightTicketNames({
                  travelers,
                  passengers: (flightDetails?.passengers as { first_name?: string; last_name?: string }[]) || [],
                  partyKeys,
                  aliases: nameAliases,
                  flight: item,
                  sources: flightSources,
                })
              : [];
          const shortfall =
            item.kind === "flight" && flightSources
              ? flightPartyShortfall(item, flightSources, travelers, { partyKeys, aliases: nameAliases })
              : null;
          const missingTicketLine = missingTicketCopy(missingTickets);
          const checkin = checkinByItem.get(item.id);
          const when =
            item.kind === "hotel" ? shortStayRange(item.start_at, item.end_at) : shortStayDay(item.start_at);
          const retired =
            item.lifecycle === "superseded" || item.lifecycle === "cancelled";
          const cancelled = item.lifecycle === "cancelled";
          const retiredLabel = cancelled ? "" : retired ? "Remplacée" : "";
          const doubts = reviewDoubts(item);
          const concealed = cardHiddenFromClient(item, stayVisible);
          const priceMode = readCardPriceMode(item);
          const price =
            stayPriceMode === "forfait" || cancelled || priceMode === "sans" || !flightCountsInStay(item, rows)
              ? null
              : itemPriceLabel(item, currency);
          const sansPrix = !cancelled && stayPriceMode !== "forfait" && priceMode === "sans";
          const printed = readDocumentAmount(item.details);
          const stepAmount = item.amount == null ? null : Number(item.amount);
          const priceDiffers =
            printed != null && (stepAmount == null || Math.abs(printed - stepAmount) > 0.009);
          const counted = item.include_in_ledger && !(clientSettlesStay && !isExtraItemKind(item.kind));
          const documentPrice =
            priceDiffers && printed != null
              ? printedPrice(printed, typeof item.details?.document_currency === "string" ? item.details.document_currency : "")
              : "";
          const mark = concealed ? "hidden" : cancelled ? "cancelled" : doubts.length ? "review" : null;
          const position = cardRows.findIndex((row) => row.id === item.id);
          return (
          <ReorderStep key={item.id} item={item} locked={locked} onDragEnd={finishCardDrag}>
            {(handle) => (
            <>
            <ServiceInsert
              bookingId={bookingId}
              homeCity={homeCity}
              hotel={item}
              side="avant"
              travelers={travelerFaces}
              onOpen={() => setComposer({ anchor: anchorOf(item), side: "avant", replaceId: null })}
            />
            <div
              id={bookingStepAnchor(item.id)}
              className={`relative scroll-mt-40 rounded-2xl border px-3 py-3 lg:scroll-mt-28 ${
                concealed
                  ? "border-dashed border-[#0B192C]/45 bg-[#F4F1EA]"
                  : retired
                    ? "border-[var(--border)] bg-[#F4F1EA] text-muted"
                    : doubts.length
                      ? "border-accent bg-[var(--admin-peach)]"
                      : "border-[var(--border)] bg-white"
              }`}
            >
            {concealed ? (
              <div className="mb-2 flex justify-end">
                <HiddenCardBadge />
              </div>
            ) : null}
            <div className={concealed && editingId !== item.id ? "opacity-60" : undefined}>
            {editingId === item.id ? (
              <div className="space-y-2">
                {draft.kind === "accueil_vip" ? (
                  <AccueilVipForm
                    item={draft}
                    flights={savedFlights(rows)}
                    currency={currency || "EUR"}
                    onChange={setDraft}
                    onRemove={() => setEditingId(null)}
                  />
                ) : (
                <IngestItemCard
                  item={draft as BookingExtract["items"][number]}
                  household={household}
                  lockStayLedger={clientSettlesStay}
                  forfait={stayPriceMode === "forfait"}
                  onChange={setDraft}
                  onRemove={() => setEditingId(null)}
                />
                )}
                {item.id.startsWith(DRAFT_STEP_PREFIX) ? null : (
                <ItemAttachments
                  bookingId={bookingId}
                  customerId={customerId}
                  itemId={item.id}
                  docs={docs}
                  items={rows}
                  reference={reference}
                  ticket={item.kind === "flight"}
                />
                )}
                {offerVerify ? (
                  <label className="flex items-center gap-2 text-sm font-semibold text-[var(--admin-navy)]">
                    <input
                      type="checkbox"
                      checked={markVerified}
                      onChange={(event) => setMarkVerified(event.target.checked)}
                    />
                    Marquer comme vérifiée
                  </label>
                ) : null}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={keepDraft}
                    className="admin-af-btn admin-tap rounded-full px-4 py-2 text-sm"
                  >
                    Appliquer
                  </button>
                  <button type="button" className={flatBtn} onClick={() => setEditingId(null)}>
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <>
              <div className="min-w-0">
                <div className="flex min-w-0 items-start gap-2 lg:flex-1 lg:gap-3">
                <button
                  type="button"
                  aria-label={`Déplacer ${stepTitle(item)}`}
                  disabled={locked}
                  onPointerDown={handle.onPointerDown}
                  className="-ml-1 inline-flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted active:cursor-grabbing disabled:opacity-30 lg:mt-0.5 lg:h-6 lg:w-6"
                >
                  <Icon name="grip" className="h-4 w-4" />
                </button>
                <div className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-expanded={openStep === item.id}
                  onClick={() => setOpenStep(openStep === item.id ? null : item.id)}
                  className="flex w-full items-start gap-2 rounded-xl text-left lg:gap-3"
                >
                  <span className="hidden w-16 shrink-0 pt-0.5 text-xs font-semibold text-muted lg:block">{when || "Sans date"}</span>
                  {item.kind === "flight" || item.kind === "car" || (item.kind === "rail" && brandMarkForItem(item)) ? (
                    <BrandMark item={item} className="h-8 w-8 shrink-0" />
                  ) : (
                    <Icon name={kindIcon(item.kind)} className="mt-0.5 h-4 w-4 shrink-0 text-[var(--admin-navy)]" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className={`min-w-0 break-words text-sm font-semibold lg:truncate ${cancelled ? "text-muted line-through" : "text-[var(--admin-navy)]"}`}>
                        {stepTitle(item)}
                      </span>
                      {price ? (
                        <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--admin-navy)] lg:hidden">{price}</span>
                      ) : sansPrix ? (
                        <span className="shrink-0 text-xs font-semibold text-muted lg:hidden">Sans prix</span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-xs font-semibold text-muted lg:hidden">{when || "Sans date"}</span>
                    {reading ? <span className="block break-words text-xs text-muted lg:truncate">{reading}</span> : null}
                    {durationLine ? <span className="block break-words text-xs text-muted">{durationLine}</span> : null}
                    {isServiceRequest(item.details) && item.details?.service_kind !== "flight" ? (
                      <span className="mt-1 block text-xs font-semibold text-[var(--admin-navy)]">{trainAgentHint(String(item.details?.service_status || ""))}</span>
                    ) : null}
                  </span>
                  {price ? <span className="hidden shrink-0 text-sm font-semibold tabular-nums text-[var(--admin-navy)] lg:block">{price}</span> : sansPrix ? <span className="hidden shrink-0 text-xs font-semibold text-muted lg:block">Sans prix</span> : null}
                  {isServiceRequest(item.details) && serviceRequestStatusLabel(item.details) ? (
                    <span className={stepPill}>{serviceRequestStatusLabel(item.details)}</span>
                  ) : null}
                  {mark === "cancelled" ? <span className={stepPill}>Annulée</span> : null}
                  {mark === "review" ? <span className={stepPill}>À vérifier</span> : null}
                  <Icon
                    name="expand_more"
                    className={`mt-0.5 h-4 w-4 shrink-0 text-muted transition ${openStep === item.id ? "rotate-180" : ""}`}
                  />
                </button>
                {shortfall ? (
                  <p className="mt-1 text-xs font-semibold text-accent" data-alerte-billets="">
                    {shortfall.reason}
                  </p>
                ) : null}
                {missingTicketLine ? (
                  <p className="mt-1 text-xs font-semibold text-accent" data-billet-manquant="">
                    {missingTicketLine}
                  </p>
                ) : null}
                </div>
                </div>
              {openStep === item.id ? (
                <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
                  {typeof item.details?.train_request_id === "string" && item.details.service_kind !== "flight" ? (
                    <TrainRequestTrack bookingId={bookingId} requestId={item.details.train_request_id} />
                  ) : null}
                  {doubts.length ? <p className="break-words text-xs font-semibold text-accent">{reviewHeadline(item)}</p> : null}
                  {retiredLabel ? <p className="text-xs font-semibold text-muted">{retiredLabel}</p> : null}
                  {ticketTravelers.length ? <TravelerChips people={ticketTravelers} /> : null}
                  {subtitle ? <p className="text-xs text-muted">{subtitle}</p> : null}
                  {checkin ? <OnlineCheckinBadge line={checkin} /> : null}
                  {documentPrice ? <p className="text-xs text-muted">Prix d’achat : {documentPrice}</p> : null}
                  {counted ? <p className="text-xs font-semibold text-muted">Compté</p> : null}
                  {docs.length ? (
                    <p className="text-xs text-muted">{docs.length} pièce{docs.length > 1 ? "s" : ""}</p>
                  ) : null}
                  {item.kind === "hotel" && item.details?.hotel_profile_status === "auto" ? (
                    <span className={stepPill}>Fiche à vérifier</span>
                  ) : null}
                  {item.kind === "hotel" && item.details?.hotel_profile_status === "verified" ? (
                    <span className={stepPill}>Fiche vérifiée</span>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {doubts.length ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void verifyIds([item.id])}
                        className="admin-tap inline-flex h-11 items-center justify-center whitespace-nowrap rounded-full bg-[var(--admin-navy)] px-3 text-xs font-semibold text-white disabled:opacity-40 lg:h-8"
                      >
                        Vérifié
                      </button>
                    ) : null}
                    <button type="button" className={flatBtn} onClick={() => startEdit(item)}>
                      Modifier
                    </button>
                    {!isDraftStepId(item.id) ? (
                      <button type="button" className={flatBtn} onClick={() => setComposer({ anchor: anchorOf(item), side: "apres", replaceId: item.id })}>
                        Remplacer le document
                      </button>
                    ) : null}
                    {item.lifecycle === "superseded" && !isDraftStepId(item.id) ? (
                      <button type="button" className={flatBtn} disabled={busy} onClick={() => void restoreCard(item)}>
                        Rétablir la carte
                      </button>
                    ) : null}
                    {!retired ? (
                      <button type="button" className={flatBtn} disabled={busy} onClick={() => setCardVisible(item, concealed)}>
                        {concealed ? "Montrer" : "Cacher"}
                      </button>
                    ) : null}
                    <button type="button" className={`${flatBtn} gap-1`} disabled={busy || position <= 0} onClick={() => moveCard(item, -1)}>
                      <Icon name="arrow_up" className="h-3.5 w-3.5" />
                      Monter
                    </button>
                    <button
                      type="button"
                      className={`${flatBtn} gap-1`}
                      disabled={busy || position < 0 || position >= cardRows.length - 1}
                      onClick={() => moveCard(item, 1)}
                    >
                      <Icon name="arrow_down" className="h-3.5 w-3.5" />
                      Descendre
                    </button>
                    {countsAsCarnetCard(item.kind) ? (
                      <MoveToDossier
                        bookingId={bookingId}
                        kind="etape"
                        carteId={item.id}
                        titre={stepTitle(item)}
                        buttonClassName="admin-tap inline-flex h-11 items-center justify-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--admin-navy)] lg:h-8"
                      />
                    ) : null}
                    <ConfirmAction
                      size="sm"
                      tone="danger"
                      label="Retirer"
                      confirmLabel="Retirer l’étape"
                      ariaLabel={`Retirer ${stepTitle(item)}`}
                      question={retraitQuestion(exclusifs, docs.length)}
                      hint={exclusifs ? "Le fichier reste stocké. Un retrait se restaure." : null}
                      disabled={busy}
                      onConfirm={async () => {
                        removeItem(item.id);
                      }}
                    />
                  </div>
                  {item.kind === "hotel" && refundLines.some((row) => row.carte_id === item.id) ? (
                    <p className="mt-2 rounded-xl border border-[#e5e0d4] bg-[#faf9f6] px-3 py-2 text-xs text-[#0B192C]">
                      <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-[#C5A880]" aria-hidden />
                      Remboursement · {refundLines.find((row) => row.carte_id === item.id)?.libelle}
                      {refundLines.find((row) => row.carte_id === item.id)?.note
                        ? ` · ${refundLines.find((row) => row.carte_id === item.id)?.note}`
                        : ""}
                    </p>
                  ) : null}
                  {item.kind === "hotel" && hotelRequests.some((row) => row.booking_item_id === item.id) ? (
                    <div>
                      {deskFor === item.id ? null : (
                        <HotelChecklistGlance itemId={item.id} requests={hotelRequests} thread={hotelThreadMessages} />
                      )}
                      <button
                        type="button"
                        className={flatBtn}
                        onClick={() => setDeskFor(deskFor === item.id ? null : item.id)}
                      >
                        {deskFor === item.id ? "Fermer l’hôtel" : "Écrire à l’hôtel"}
                      </button>
                      {deskFor === item.id ? (
                        <HotelDesk
                          bookingId={bookingId}
                          item={item}
                          requests={hotelRequests}
                          today={today}
                          travelers={travelers}
                          identityDocs={identityDocs}
                          holder={holder}
                          cardLast4={arrivals.find((arrival) => arrival.booking_item_id === item.id)?.card_last4 || null}
                          refundPaid={refundPaidOf(arrivals.find((arrival) => arrival.booking_item_id === item.id))}
                          printedAmount={printedStayAmount({
                            le: leStayAmount(
                              {
                                checkIn: (item.start_at || "").slice(0, 10),
                                hotelName: hotelDisplayName(item),
                                confirmationRef: item.confirmation_ref,
                              },
                              leStays.map((row) => ({
                                checkIn: row.check_in,
                                hotelName: row.hotel_name,
                                total: row.total_cost,
                                currency: row.currency,
                                confirmation: row.confirmation_number,
                              }))
                            ),
                            document: documentMoney(item.details),
                            netCents: arrivals.find((arrival) => arrival.booking_item_id === item.id)?.net_cents ?? null,
                            currency,
                          })}
                          messages={hotelMessages}
                          thread={hotelThreadMessages}
                          attached={attachedEmails}
                          items={rows}
                          reference={reference || ""}
                          currency={currency || "EUR"}
                          leConfirmations={leStays.map((row) => row.confirmation_number)}
                          signatory={hotelSignatory}
                          focusReply={openHotelItemId === item.id}
                          initialRelanceId={openHotelItemId === item.id ? openRelanceId : null}
                          initialReplyId={openHotelItemId === item.id ? openReplyId : null}
                          otherHotels={cardRows
                            .filter((row) => row.kind === "hotel" && row.id !== item.id && !isDraftStepId(row.id))
                            .map((row) => ({ id: row.id, name: hotelDisplayName(row) || row.title || "Hôtel" }))}
                        />
                      ) : null}
                    </div>
                  ) : null}
                  {item.kind === "hotel" &&
                  !isDraftStepId(item.id) &&
                  autonomousHotel(item.details) &&
                  arrivals.some((row) => row.booking_item_id === item.id && !row.requested_at && !row.chain_paused) ? (
                    <AskHotelLink bookingId={bookingId} itemId={item.id} />
                  ) : null}
                  {item.kind === "hotel" && !isDraftStepId(item.id) ? (
                    <button
                      type="button"
                      className={flatBtn}
                      disabled={busy}
                      onClick={() => void searchHotel(item.id)}
                    >
                      Rechercher les infos de l’hôtel
                    </button>
                  ) : null}
                  {item.kind === "hotel" && !isDraftStepId(item.id) ? (
                    <HotelDirectoryFiche bookingId={bookingId} itemId={item.id} revision={ficheRevision} />
                  ) : null}
                  {item.kind === "hotel" && hotelPhotos(item).length ? (
                    <div className="overflow-hidden rounded-2xl">
                      <HotelGallery photos={hotelPhotos(item)} title={stepTitle(item)} />
                    </div>
                  ) : null}
                  {item.kind === "hotel" ? <HotelStayFacts item={item} /> : null}
                  <ItemAttachments
                    bookingId={bookingId}
                    customerId={customerId}
                    itemId={item.id}
                    docs={docs}
                    items={rows}
                    reference={reference}
                    filesOnly
                    ticket={item.kind === "flight"}
                  />
                </div>
              ) : null}
              </div>
              </>
            )}
            </div>
            </div>
            <ServiceInsert
              bookingId={bookingId}
              homeCity={homeCity}
              hotel={item}
              side="apres"
              travelers={travelerFaces}
              onOpen={() => setComposer({ anchor: anchorOf(item), side: "apres", replaceId: null })}
            />
            </>
            )}
          </ReorderStep>
          );
        })}
      </Reorder.Group>
      <ProposedDuplicates
        duplicates={visibleEmailDuplicates(attachedEmails, rows)}
        busy={busy}
        onDismiss={(id) => void dismissEmail(id)}
      />
      {editingId === "new" ? (
        <div className="mt-3 space-y-2">
          {draft.kind === "accueil_vip" ? (
            <AccueilVipForm
              item={draft}
              flights={savedFlights(rows)}
              currency={currency || "EUR"}
              onChange={setDraft}
              onRemove={() => setEditingId(null)}
            />
          ) : (
          <IngestItemCard
            item={draft as BookingExtract["items"][number]}
            household={household}
            lockStayLedger={clientSettlesStay}
            forfait={stayPriceMode === "forfait"}
            onChange={changeNewDraft}
            onRemove={() => setEditingId(null)}
          />
          )}
          <button
            type="button"
            disabled={busy}
            onClick={keepDraft}
            className="admin-af-btn admin-tap rounded-full px-4 py-2 text-sm"
          >
            Appliquer
          </button>
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm text-accent">{error}</p> : null}
      {composer ? (
        <StepAddDialog
          bookingId={bookingId}
          travelers={travelerFaces}
          anchor={composer.anchor}
          side={composer.side}
          homeCity={homeCity}
          stayStart={tripStart}
          stayEnd={tripEnd}
          existing={existingSteps}
          links={stepLinks}
          replaceItemId={composer.replaceId}
          onClose={() => setComposer(null)}
          onSaved={(notice) => {
            setNotice(notice);
            setComposer(null);
            router.refresh();
          }}
        />
      ) : null}
      <p className="mt-2 text-xs text-muted">
        Retirer une étape la retire de la liste. Le voyage change à l’enregistrement. Ses justificatifs partent avec elle, sauf s’ils restent sur une autre carte. Le fichier reste stocké.
      </p>
      {removalAsk && typeof document !== "undefined"
        ? createPortal(
            <div className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center">
              <section
                role="dialog"
                aria-modal="true"
                aria-labelledby={removalTitleId}
                className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#e8e4dc] bg-white text-[#1a1c1a] shadow-2xl"
              >
                <div className="border-b border-[#e8e4dc] bg-[#faf9f6] px-5 py-4">
                  <p id={removalTitleId} className="font-display text-lg font-bold text-[#0b192c]">
                    {removalAsk.title}
                  </p>
                  <p className="mt-0.5 text-sm text-[#44474c]">{removalAsk.intro}</p>
                </div>
                <div className="space-y-3 overflow-y-auto px-5 py-4">
                  <ul className="space-y-1.5 text-sm text-[#0b192c]">
                    {removalAsk.lines.map((line, index) => (
                      <li key={`${index}-${line}`}>{line}</li>
                    ))}
                  </ul>
                  {removalAsk.warning ? (
                    <p className="rounded-2xl bg-[#f8e8e4] px-4 py-3 text-sm font-semibold text-[var(--admin-red)]">
                      {removalAsk.warning}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8e4dc] px-5 py-4">
                  <button
                    type="button"
                    onClick={() => answerRemoval(false)}
                    className="admin-tap inline-flex h-11 items-center justify-center rounded-full border border-[#e8e4dc] bg-white px-4 text-sm font-semibold text-[#0b192c]"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={() => answerRemoval(true)}
                    className="admin-tap inline-flex h-11 items-center justify-center rounded-full bg-[var(--admin-red)] px-4 text-sm font-semibold text-white"
                  >
                    {removalAsk.confirmLabel}
                  </button>
                </div>
              </section>
            </div>,
            document.body
          )
        : null}
    </section>
  );
}

function removalSignals(
  leaving: CrmBookingItem[],
  documents: CrmBookingDocument[],
  checkins: StoredFlightCheckin[],
  dossier: CrmBookingItem[]
): RemovalSignal[] {
  return leaving.map((item) => {
    const docs = documentsForItems([item], documents, dossier);
    const passes = docs.filter((doc) => isBoardingPassDocument(doc));
    const stored = checkins.find((row) => row.booking_item_id === item.id);
    return {
      id: item.id,
      title: stepTitle(item),
      checkin: cardHasOnlineCheckin(stored),
      boardingPass: passes.length > 0,
      documents: Math.max(0, docs.length - passes.length),
    };
  });
}

function retraitQuestion(exclusifs: number, lies: number) {
  const mention = mentionRetraitJustificatifs(exclusifs);
  if (mention) return `${mention} Le voyage change à l’enregistrement.`;
  if (lies > 0) {
    return "La carte sera retirée. Ses justificatifs restent sur les autres cartes. Le voyage change à l’enregistrement.";
  }
  return "L’étape quitte la liste. Elle quitte le voyage à l’enregistrement du séjour.";
}

function TicketMailForm({ bookingId, itemId }: { bookingId: string; itemId?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    if (itemId) fd.set("booking_item_id", itemId);
    setBusy(true);
    setError(null);
    setNote(null);
    const result = await adminAction<{ pnr?: string | null; cree?: boolean }>(
      `/api/admin/bookings/${bookingId}/billet`,
      { method: "POST", formData: fd }
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "Le billet n’a pas été déposé.");
      return;
    }
    form.reset();
    const pnr = result.data?.pnr;
    setNote(pnr ? `Billet déposé. PNR ${pnr}.` : "Billet déposé sur le vol.");
    router.refresh();
  }

  return (
    <form onSubmit={upload} className="flex flex-wrap items-center gap-2">
      <input name="file" type="file" accept=".pdf,.eml,application/pdf,message/rfc822" required disabled={busy} aria-label="E-mail ou PDF du billet" className="text-xs" />
      <button type="submit" disabled={busy} className={flatBtn}>
        {busy ? "Lecture…" : "Déposer le billet"}
      </button>
      {note ? <p className="basis-full text-xs text-[var(--admin-navy)]">{note}</p> : null}
      {error ? (
        <p role="alert" className="basis-full text-xs text-[var(--admin-red)]">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function ItemAttachments({
  bookingId,
  customerId = "",
  itemId,
  docs,
  items,
  reference = null,
  compact = false,
  filesOnly = false,
  ticket = false,
}: {
  bookingId: string;
  customerId?: string;
  itemId: string;
  docs: CrmBookingDocument[];
  items: CrmBookingItem[];
  reference?: string | null;
  compact?: boolean;
  /** Ligne déroulée : la vignette et Retirer, comme les pièces jointes. */
  filesOnly?: boolean;
  ticket?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    fd.set("booking_item_id", itemId);
    setBusy(true);
    setError(null);
    const result = await adminAction(`/api/admin/bookings/${bookingId}/documents`, {
      method: "POST",
      formData: fd,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "Pièce non jointe. Réessayez.");
      return;
    }
    form.reset();
    router.refresh();
  }

  /** Confirmé sur la vignette : renvoie l’erreur pour l’afficher sous le bouton. */
  async function removeDoc(documentId: string) {
    const result = await adminAction(
      `/api/admin/bookings/${bookingId}/documents?id=${encodeURIComponent(documentId)}`,
      { method: "DELETE" }
    );
    if (!result.ok) return result.error || "Retrait impossible. Réessayez.";
    router.refresh();
    return undefined;
  }

  if (compact) return null;

  const files = attachmentPreviews(docs, items, reference);

  return (
    <div className={filesOnly ? "space-y-1" : "mt-2 space-y-1"}>
      {files.length ? (
        <FilePreviewGrid
          files={files}
          onRemove={(file) => removeDoc(file.id)}
          removeQuestion={(file) => `${file.label} quitte le dossier et son fichier est supprimé.`}
          aside={
            customerId
              ? (file) => (
                  <MovePieceButton
                    pieceId={file.id}
                    label={file.label}
                    customerId={customerId}
                    sourceBookingId={bookingId}
                  />
                )
              : undefined
          }
        />
      ) : filesOnly ? (
        <p className="text-xs text-muted">Aucun justificatif sur cette étape.</p>
      ) : null}
      {filesOnly ? null : (
      <form onSubmit={upload} className="flex flex-wrap items-center gap-2">
        <BusyBar active={busy} label="Envoi…" />
        <select name="kind" defaultValue="other" disabled={busy} aria-label="Type de pièce" className="rounded-full border border-[var(--border)] bg-white px-2 py-1 text-xs text-[var(--admin-navy)]">
          <option value="other">Confirmation</option>
          <option value="carte d'embarquement">Carte d’embarquement</option>
        </select>
        <input name="file" type="file" required disabled={busy} aria-label="Confirmation PDF ou photo" className="text-xs" />
        <button type="submit" disabled={busy} className={flatBtn}>
          {busy ? "Envoi…" : "Joindre"}
        </button>
        {error ? (
          <p role="alert" className="basis-full text-xs text-[var(--admin-red)]">
            {error}
          </p>
        ) : null}
      </form>
      )}
      {ticket ? <TicketMailForm bookingId={bookingId} itemId={itemId} /> : null}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BusyBar } from "@/components/crm/BusyBar";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { HotelFollowUp } from "@/components/admin/HotelFollowUp";
import { HotelMailTo } from "@/components/admin/HotelMailTo";
import { HotelThread } from "@/components/admin/HotelThread";
import { PrecheckPack } from "@/components/admin/PrecheckPack";
import { hotelDisplayName } from "@/lib/crm/carnet";
import { shownPersonName } from "@/lib/crm/identity";
import { classificationStillHolds } from "@/lib/crm/hotel-courrier-board";
import { alignHotelMailSubject, applyHotelSalutation, bookingToken, ensureHotelMailIdentity, followUpSubject, hotelDeskDraft, hotelLetterParty, hotelMailSubjectKey, hotelSendDefaults, hotelSendPeople, hotelStayChecklist, hotelThread, placeholderRefundRequest, precheckGuaranteeStored, requestsForHotelCard, signHotelLetter, type DeskRosterPerson, type HotelMailPiece, type HotelThreadTurn } from "@/lib/crm/hotel-desk";
import { parseRefundAmount } from "@/lib/crm/hotel-refund";
import { applyPaymentLinkChoice, bookedViaLittleEmperors, finishPaymentLinkLetter, formatArrivalAmount, hotelLanguage } from "@/lib/crm/hotel-arrival";
import { hotelContact } from "@/lib/crm/hotel-contact";
import { followUpBody, followUpLanguage } from "@/lib/crm/mail-followup";
import { isMylerCopyAddress, mylerAlreadyInThread, mylerRoster, partiesFromThreadRows, replyAddresses, replyDraftBody, threadPartyAddresses, type ThreadParty } from "@/lib/crm/mail-reply";
import { precheckParty } from "@/lib/crm/hotel-precheck";
import type { CrmBookingItem, CrmBookingTraveler, CrmHotelMessage, CrmHotelRequest, CrmHotelThreadMessage, CrmTravelDocument, HotelDeskKind } from "@/lib/crm/types";

const letterFieldClass =
  "w-full rounded-xl border border-[#d9d1c3] bg-[#faf9f6] px-3 py-2.5 text-sm text-[#0B192C] outline-none transition placeholder:text-[#3d4654] focus:border-[#0B192C] focus:bg-white";

function classTurns(row: CrmHotelRequest, thread: CrmHotelThreadMessage[]) {
  const keys = new Set(
    [...(row.sent_subjects || []), row.subject || ""].map((subject) => hotelMailSubjectKey(subject)).filter(Boolean)
  );
  const turns = thread
    .filter(
      (turn) =>
        turn.direction === "in" &&
        (turn.request_id === row.id || (turn.booking_item_id === row.booking_item_id && keys.has(turn.subject_key)))
    )
    .map((turn) => ({ at: turn.received_at, direction: "in" as const }));
  if (row.replied_at) turns.push({ at: row.replied_at, direction: "in" });
  return turns;
}

function classedCaption(row: CrmHotelRequest) {
  const when = row.classified_at
    ? new Date(row.classified_at).toLocaleDateString("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" })
    : "";
  const dated = when && when !== "Invalid Date" ? `Classé le ${when}` : "Classé";
  const who = (row.classified_by_name || "").trim();
  const note = (row.classified_note || "").replace(/\s+/g, " ").trim();
  const head = [dated, who ? `par ${who}` : ""].filter(Boolean).join(" ");
  return note ? `${head}. ${note}` : head;
}

export function HotelChecklistGlance({
  itemId,
  requests,
  thread = [],
}: {
  itemId: string;
  requests: CrmHotelRequest[];
  thread?: CrmHotelThreadMessage[];
}) {
  const stay = hotelStayChecklist(
    itemId,
    requests,
    thread.map((row) => ({
      requestId: row.request_id,
      direction: row.direction,
      link: row.link,
      body: row.body,
      countsAsReply: row.counts_as_reply,
    }))
  );
  if (!stay.summary) return null;
  return (
    <p className={`mt-1 text-xs font-medium ${stay.attention || !stay.complete ? "text-[#0B192C]" : "text-[#3d4654]"}`}>
      {stay.complete && !stay.attention ? null : (
        <span className="mr-1.5 inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-[#C5A880]" aria-hidden />
      )}
      {stay.summary}
    </p>
  );
}

export function HotelDesk({
  bookingId,
  item,
  requests,
  travelers = [],
  identityDocs = [],
  holder = null,
  cardLast4 = null,
  messages = [],
  thread = [],
  attached = [],
  signatory = "",
  items = [],
  reference = "",
  currency = "EUR",
  leConfirmations = [],
  focusReply = false,
  initialRelanceId = null,
  initialReplyId = null,
  printedAmount = null,
  otherHotels = [],
  refundPaid = null,
}: {
  bookingId: string;
  item: CrmBookingItem;
  requests: CrmHotelRequest[];
  today: string;
  travelers?: CrmBookingTraveler[];
  identityDocs?: CrmTravelDocument[];
  holder?: { first_name: string; last_name: string } | null;
  cardLast4?: string | null;
  messages?: CrmHotelMessage[];
  thread?: CrmHotelThreadMessage[];
  attached?: HotelMailPiece[];
  signatory?: string;
  items?: CrmBookingItem[];
  reference?: string;
  currency?: string;
  leConfirmations?: (string | null | undefined)[];
  focusReply?: boolean;
  initialRelanceId?: string | null;
  initialReplyId?: string | null;
  /** Montant brut de la confirmation. Le prix de vente n’entre pas dans le courrier. */
  printedAmount?: { cents: number; currency: string } | null;
  otherHotels?: { id: string; name: string }[];
  /** Paiement Pliant déjà constaté. Absent : le modèle est un virement, sans carte. */
  refundPaid?: { paidCents: number; currency: string; cardLast4: string | null; paidAt?: string | null } | null;
}) {
  const storedRows = requestsForHotelCard(item.id, requests);
  const rows = storedRows.some((row) => row.kind === "refund") || !storedRows.length ? storedRows : [...storedRows, placeholderRefundRequest(item)];
  const router = useRouter();
  const replyFormRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<HotelDeskKind | null>(focusReply && !initialRelanceId && !initialReplyId ? "other" : null);
  const [relanceKey, setRelanceKey] = useState<string | null>(initialRelanceId);
  const [replyKey, setReplyKey] = useState<string | null>(initialReplyId);
  const [marking, setMarking] = useState<string | null>(null);
  const [markError, setMarkError] = useState<string | null>(null);
  const [classDraft, setClassDraft] = useState<HotelDeskKind | null>(null);
  const [classNote, setClassNote] = useState("");
  const turns = hotelThread({ item, requests, messages, thread, attached });
  const relanceTurn =
    relanceKey == null
      ? null
      : turns.find(
          (turn) => turn.relance && (turn.relance.requestId === relanceKey || turn.relance.messageId === relanceKey)
        ) || null;
  const replyTurn =
    replyKey == null
      ? null
      : turns.find((turn) => {
          const reply = turn.reply;
          if (!reply) return false;
          if (reply.threadId && reply.threadId === replyKey) return true;
          if (reply.pieceId && reply.pieceId === replyKey) return true;
          if (!reply.threadId && !reply.pieceId && (reply.requestId === replyKey || reply.messageId === replyKey)) return true;
          return false;
        }) || null;
  const replyParties = replyTurn?.reply ? replyPartiesFor(item, requests, messages, thread, attached, replyTurn) : null;
  const relanceParties = relanceTurn?.relance ? relancePartiesFor(item, requests, messages, thread, relanceTurn) : null;
  const replyFormId = replyTurn?.id || "";
  useEffect(() => {
    if (!replyFormId) return;
    replyFormRef.current?.scrollIntoView({ block: "nearest" });
  }, [replyFormId]);
  if (!rows.length) return null;
  const stay = hotelStayChecklist(
    item.id,
    rows,
    thread.map((row) => ({
      requestId: row.request_id,
      direction: row.direction,
      link: row.link,
      body: row.body,
      countsAsReply: row.counts_as_reply,
    }))
  );
  const party = hotelLetterParty({ item, travelers, holder });
  const relanceIdentity = {
    lang: hotelLanguage(hotelContact(item).country),
    guest: party.guest,
    ref: bookingToken(item.confirmation_ref),
  };

  async function classify(row: CrmHotelRequest, action: "classer" | "rouvrir", note = "") {
    if (marking) return;
    setMarking(row.kind);
    setMarkError(null);
    const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-desk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, itemId: row.booking_item_id, kind: row.kind, note }),
    });
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    setMarking(null);
    if (!res.ok) {
      setMarkError(json?.error || "Le courrier n’a pas pu être classé.");
      return;
    }
    setClassDraft(null);
    setClassNote("");
    router.refresh();
  }

  async function mark(row: CrmHotelRequest, action: "skip" | "restore") {
    if (marking) return;
    setMarking(row.kind);
    setMarkError(null);
    const result = await post(bookingId, row, action);
    setMarking(null);
    if (!result.ok) {
      setMarkError(result.error || "Le courrier n’a pas pu être marqué.");
      return;
    }
    if (open === row.kind) setOpen(null);
    router.refresh();
  }

  return (
    <div id={`hotel-desk-${item.id}`} className="mt-3 scroll-mt-24 space-y-3">
      <section className="overflow-hidden rounded-2xl border border-[#e5e0d4] bg-[#faf9f6]" aria-label={`Courriers pour ${hotelDisplayName(item) || item.title}`}>
        <p className="border-b border-[#e5e0d4] px-3 py-2 text-xs font-medium text-[#0B192C]">{stay.summary}</p>
        {marking ? (
          <div className="px-3 py-2">
            <BusyBar label="Mise à jour du courrier…" />
          </div>
        ) : null}
        {markError ? (
          <p role="alert" className="px-3 py-2 text-xs font-semibold text-red-700">
            {markError}
          </p>
        ) : null}
        <ul>
          {stay.lines.map((line) => {
            const row = rows.find((itemRow) => itemRow.kind === line.kind);
            if (!row) return null;
            const selected = open === line.kind;
            const canClass = row.status === "sent" || row.status === "follow_up" || row.status === "replied";
            const held = canClass && classificationStillHolds(row.classified_at, classTurns(row, thread));
            const classed = held ? classedCaption(row) : "";
            return (
              <li key={line.kind} className="border-t border-[#e5e0d4] first:border-t-0">
                <div className="flex items-center">
                <button
                  type="button"
                  className={`flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left ${selected ? "bg-white" : ""}`}
                  onClick={() => setOpen(selected ? null : line.kind)}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${line.mark === "open" ? "bg-[#C5A880]" : "bg-[#0B192C]/20"}`}
                    aria-hidden
                  />
                  <span className="truncate text-sm font-semibold text-[#0B192C]">{line.title}</span>
                  <span className={`ml-auto shrink-0 text-xs font-medium ${line.caption === "Réponse reçue, lien introuvable" ? "text-[#6f552c]" : line.mark === "unneeded" ? "text-[#3d4654]" : "text-[#0B192C]"}`}>
                    {held ? "Classé" : line.caption}
                  </span>
                </button>
                {line.mark === "open" ? (
                  <button
                    type="button"
                    className="shrink-0 px-3 py-2.5 text-xs font-semibold text-[#0B192C] disabled:opacity-50"
                    disabled={Boolean(marking)}
                    onClick={() => void mark(row, "skip")}
                  >
                    {marking === line.kind ? "…" : "Pas besoin"}
                  </button>
                ) : null}
                {line.mark === "unneeded" ? (
                  <button
                    type="button"
                    className="shrink-0 px-3 py-2.5 text-xs font-semibold text-[#0B192C] disabled:opacity-50"
                    disabled={Boolean(marking)}
                    onClick={() => void mark(row, "restore")}
                  >
                    {marking === line.kind ? "…" : "Remettre"}
                  </button>
                ) : null}
                {canClass && held ? (
                  <button
                    type="button"
                    className="shrink-0 px-3 py-2.5 text-xs font-semibold text-[#0B192C] disabled:opacity-50"
                    disabled={Boolean(marking)}
                    onClick={() => void classify(row, "rouvrir")}
                  >
                    {marking === line.kind ? "…" : "Rouvrir"}
                  </button>
                ) : null}
                {canClass && !held ? (
                  <button
                    type="button"
                    className="shrink-0 px-3 py-2.5 text-xs font-semibold text-[#0B192C] disabled:opacity-50"
                    disabled={Boolean(marking)}
                    title="Classe le fil sans envoyer d’e-mail"
                    onClick={() => {
                      setClassDraft(line.kind);
                      setClassNote("");
                      setMarkError(null);
                    }}
                  >
                    Classer
                  </button>
                ) : null}
                </div>
                {classed ? <p className="px-3 pb-2 text-xs text-[#3d4654]">{classed}</p> : null}
                {classDraft === line.kind ? (
                  <form
                    className="flex flex-wrap items-center gap-2 border-t border-[#e5e0d4] px-3 py-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void classify(row, "classer", classNote);
                    }}
                  >
                    <label className="sr-only" htmlFor={`class-note-${row.id}`}>
                      Note de classement
                    </label>
                    <input
                      id={`class-note-${row.id}`}
                      value={classNote}
                      maxLength={500}
                      placeholder="Note, facultative"
                      onChange={(event) => setClassNote(event.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[#d9d1c3] bg-white px-2 py-1.5 text-xs text-[#0B192C] outline-none focus:border-[#0B192C]"
                    />
                    <button type="submit" className="text-xs font-semibold text-[#0B192C] disabled:opacity-50" disabled={Boolean(marking)}>
                      {marking === line.kind ? "…" : "Classer, sans e-mail"}
                    </button>
                    <button type="button" className="text-xs font-semibold text-[#3d4654]" onClick={() => setClassDraft(null)}>
                      Annuler
                    </button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      {open ? (
        <HotelDeskEditor
          key={open}
          bookingId={bookingId}
          item={item}
          row={rows.find((row) => row.kind === open) || null}
          travelers={travelers}
          identityDocs={identityDocs}
          holder={holder}
          cardLast4={cardLast4}
          signatory={signatory}
          items={items}
          reference={reference}
          currency={currency}
          leConfirmations={leConfirmations}
          printedAmount={printedAmount}
          refundPaid={refundPaid}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <HotelThread
        item={item}
        requests={requests}
        messages={messages}
        thread={thread}
        attached={attached}
        turns={turns}
        onRelance={(turn: HotelThreadTurn) => {
          const key = turn.relance?.requestId || turn.relance?.messageId;
          if (!key) return;
          setOpen(null);
          setReplyKey(null);
          setRelanceKey(key);
        }}
        onReply={(turn: HotelThreadTurn) => {
          const reply = turn.reply;
          const key = reply?.threadId || reply?.pieceId || reply?.requestId || reply?.messageId;
          if (!key) return;
          setOpen(null);
          setRelanceKey(null);
          setReplyKey(key);
        }}
        destinations={otherHotels}
        onMove={async ({ messageId, carteCible, fil, confirmer }) => {
          const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-desk`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "deplacer-courrier", itemId: item.id, messageId, carteCible, fil, confirmer }),
          });
          const json = (await res.json().catch(() => null)) as {
            error?: string;
            ecrit?: boolean;
            vers?: { hotel: string };
            messages?: { extrait: string }[];
          } | null;
          if (!res.ok) return { error: json?.error || "Le courrier n’a pas pu être déplacé." };
          if (json?.ecrit) router.refresh();
          return json || {};
        }}
      />
      {relanceTurn?.relance && relanceParties ? (
        <HotelFollowUp
          key={relanceTurn.id}
          bookingId={bookingId}
          itemId={item.id}
          requestId={relanceTurn.relance.requestId}
          messageId={relanceTurn.relance.messageId}
          people={relanceParties.people}
          recipients={relanceParties.to}
          ccRecipients={relanceParties.cc}
          subject={followUpSubject(relanceTurn.subject)}
          body={signHotelLetter(
            ensureHotelMailIdentity(followUpBody({ body: relanceTurn.body, sentAt: relanceTurn.at, lang: relanceIdentity.lang }), {
              ...relanceIdentity,
              lang: followUpLanguage({ body: relanceTurn.body, fallback: relanceIdentity.lang }),
            }),
            signatory
          )}
          onClose={() => setRelanceKey(null)}
        />
      ) : null}
      {replyTurn?.reply && replyParties ? (
        <div ref={replyFormRef}>
          <HotelFollowUp
            key={replyTurn.id}
            mode="reponse"
            bookingId={bookingId}
            itemId={item.id}
            threadId={replyTurn.reply.threadId}
            pieceId={replyTurn.reply.pieceId}
            requestId={replyTurn.reply.requestId}
            messageId={replyTurn.reply.messageId}
            people={replyParties.people}
            recipients={replyParties.to}
            ccRecipients={replyParties.cc}
            subject={followUpSubject(replyTurn.subject)}
            body={signHotelLetter(
              ensureHotelMailIdentity(
                replyDraftBody({ body: replyTurn.body, at: replyTurn.at, speaker: replyTurn.speaker }),
                relanceIdentity
              ),
              signatory
            )}
            onClose={() => setReplyKey(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

function HotelDeskEditor({
  bookingId,
  item,
  row,
  travelers,
  identityDocs,
  holder,
  cardLast4,
  signatory,
  items = [],
  reference = "",
  currency = "EUR",
  leConfirmations = [],
  printedAmount = null,
  refundPaid = null,
  onClose,
}: {
  bookingId: string;
  item: CrmBookingItem;
  row: CrmHotelRequest | null;
  travelers: CrmBookingTraveler[];
  identityDocs: CrmTravelDocument[];
  holder: { first_name: string; last_name: string } | null;
  cardLast4: string | null;
  signatory: string;
  items?: CrmBookingItem[];
  reference?: string;
  currency?: string;
  leConfirmations?: (string | null | undefined)[];
  printedAmount?: { cents: number; currency: string } | null;
  refundPaid?: { paidCents: number; currency: string; cardLast4: string | null; paidAt?: string | null } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const party = precheckParty(travelers, identityDocs, holder);
  const availableIds = party.flatMap((traveler) => traveler.pieces.map((piece) => piece.id));
  const people = hotelSendPeople(item, row ? [row] : []);
  const letterLang = hotelLanguage(hotelContact(item).country);
  const letterParty = hotelLetterParty({ item, travelers, holder });
  const littleEmperors = Boolean(
    row && (row.kind === "payment_link" || row.kind === "refund") && bookedViaLittleEmperors(item, leConfirmations)
  );
  const cardRefund = Boolean(
    row?.kind === "refund" && refundPaid && refundPaid.paidCents > 0 && (refundPaid.cardLast4 || "").replace(/\D/g, "").length === 4
  );
  function refundDraft(cents: number | null, devise: string) {
    const code = (devise || refundPaid?.currency || currency || "EUR").toUpperCase().slice(0, 3) || "EUR";
    return hotelDeskDraft({
      kind: row?.kind || "other",
      item,
      items,
      reference,
      guest: letterParty.guest,
      companions: letterParty.companions,
      signatory,
      currency: code,
      holidays: [],
      printedAmount,
      refund:
        row?.kind === "refund"
          ? cardRefund
            ? {
                mode: "carte",
                paidCents: refundPaid?.paidCents,
                expectedCents: refundPaid?.paidCents,
                feeCents: 0,
                currency: refundPaid?.currency || code,
                cardLast4: refundPaid?.cardLast4,
                paidAt: refundPaid?.paidAt || null,
                littleEmperors,
              }
            : { mode: "virement", amountCents: cents, currency: code, littleEmperors }
          : null,
    });
  }
  const fresh = refundDraft(null, currency || "EUR");
  const alignedSubject = alignHotelMailSubject(row?.subject || "", {
    guest: letterParty.guest,
    ref: bookingToken(item.confirmation_ref) || bookingToken(reference),
    foreign: letterParty.fromCard ? letterParty.dossierClient : "",
  });
  const initialRecipients = row ? hotelSendDefaults(item, [row]) : [];
  const storedCopy = initialRecipients.filter((email) => isMylerCopyAddress(email));
  const storedTo = initialRecipients.filter((email) => !isMylerCopyAddress(email));
  const [subject, setSubject] = useState(row?.edited ? alignedSubject : fresh.subject);
  const [body, setBody] = useState(() => {
    const paymentShown =
      printedAmount && printedAmount.cents > 0 ? formatArrivalAmount(printedAmount.cents, printedAmount.currency || "EUR") : "";
    const source = row?.kind === "payment_link"
      ? finishPaymentLinkLetter({
          body: row?.edited ? row.body || "" : fresh.body,
          lang: letterLang,
          amount: paymentShown,
          littleEmperors,
        })
      : row?.edited
        ? row.body || ""
        : fresh.body;
    const saluted = applyHotelSalutation(source, letterLang, people, initialRecipients);
    // Un courrier déjà modifié garde le prénom écrit. Le modèle, lui, propose celui de l’agent.
    return row?.edited ? saluted : signHotelLetter(saluted, signatory);
  });
  const [bodyDirty, setBodyDirty] = useState(Boolean(row?.edited));
  const [refundAmount, setRefundAmount] = useState("");
  const [refundCurrency, setRefundCurrency] = useState((refundPaid?.currency || currency || "EUR").toUpperCase().slice(0, 3) || "EUR");
  const [picked, setPicked] = useState<string[] | null>(null);
  const recipients = picked ?? storedTo;
  const [copied, setCopied] = useState<string[] | null>(null);
  const copy =
    copied ??
    (littleEmperors ? mylerRoster().map((person) => person.email) : storedCopy);
  const [chargeCard, setChargeCard] = useState(row?.card_choice === "pliant");
  const [guaranteeCard, setGuaranteeCard] = useState(() => precheckGuaranteeStored(item.details));
  const paymentAmount =
    printedAmount && printedAmount.cents > 0
      ? formatArrivalAmount(printedAmount.cents, printedAmount.currency || "EUR")
      : null;
  const [pieceIds, setPieceIds] = useState<string[]>(() =>
    row?.identity_picked ? (row.identity_document_ids || []).filter((id) => availableIds.includes(id)) : availableIds
  );
  const [last4, setLast4] = useState(cardLast4);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!row) return null;
  const cardChoice =
    row.kind === "payment_link" ? (chargeCard ? "pliant" : null) : row.kind === "precheckin" ? (guaranteeCard ? "pliant" : null) : null;

  async function run(action: "save" | "send" | "skip", next = recipients, pieces = pieceIds) {
    setBusy(action);
    setError(null);
    const result = await post(bookingId, row!, action, {
      subject,
      body,
      recipients: next,
      cc: row!.kind === "payment_link" || row!.kind === "refund" ? copy : [],
      cardChoice,
      carte_garantie: row!.kind === "precheckin" ? guaranteeCard : undefined,
      identityDocumentIds: row!.kind === "precheckin" ? pieces : undefined,
    });
    setBusy(null);
    if (!result.ok) {
      const message = result.error || "Action impossible";
      setError(message);
      return message;
    }
    if (action !== "save") {
      onClose();
      router.refresh();
    }
    return true;
  }

  async function generateCard() {
    setBusy("card");
    setError(null);
    const result = await post(bookingId, row!, "issue-card", {
      subject,
      body,
      recipients,
      cardChoice: "pliant",
      identityDocumentIds: pieceIds,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error || "La carte n'a pas pu être créée.");
      return;
    }
    if (result.last4) setLast4(result.last4);
  }

  return (
    <div className="space-y-2 rounded-2xl border border-[#e5e0d4] bg-white p-3 text-[#0B192C]">
      {row.kind === "precheckin" ? (
        <PrecheckPack
          bookingId={bookingId}
          itemId={item.id}
          party={party}
          selectedIds={pieceIds}
          last4={last4}
          holder={shownPersonName(holder)}
          hotel={hotelDisplayName(item) || item.title}
          disabled={Boolean(busy)}
          generating={busy === "card"}
          guarantee={guaranteeCard}
          onGuarantee={setGuaranteeCard}
          onToggle={(id) => {
            const next = pieceIds.includes(id) ? pieceIds.filter((value) => value !== id) : [...pieceIds, id];
            setPieceIds(next);
            void run("save", recipients, next);
          }}
          onGenerate={() => void generateCard()}
        />
      ) : null}
      {row.kind === "payment_link" ? (
        <label className="flex items-center gap-2 text-sm text-[#0B192C]">
          <input
            type="checkbox"
            className="accent-[#0B192C]"
            checked={chargeCard}
            disabled={Boolean(busy)}
            onChange={(event) => {
              const next = event.target.checked;
              setChargeCard(next);
              setBody(applyPaymentLinkChoice(body, next, letterLang, paymentAmount));
            }}
          />
          Prélever sur la carte
        </label>
      ) : null}
      <HotelMailTo
        people={people}
        selected={recipients}
        onChange={(next) => {
          setPicked(next);
          setBody((current) => applyHotelSalutation(current, letterLang, people, next));
        }}
        fieldClassName={letterFieldClass}
      />
      {row.kind === "payment_link" || row.kind === "refund" ? (
        <HotelMailTo
          people={mylerRoster()}
          selected={copy}
          onChange={setCopied}
          fieldClassName={letterFieldClass}
          legend="Copie"
          hint="Little Emperors, en copie. Coché quand la chambre est une réservation Little Emperors."
        />
      ) : null}
      {row.kind === "refund" && !cardRefund ? (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6rem]">
          <label className="block text-xs font-semibold text-[#0B192C]">
            Montant
            <input
              inputMode="decimal"
              className={`${letterFieldClass} mt-1`}
              value={refundAmount}
              placeholder="Facultatif"
              onChange={(event) => {
                const next = event.target.value;
                setRefundAmount(next);
                if (bodyDirty) return;
                const letter = refundDraft(parseRefundAmount(next), refundCurrency);
                setSubject(letter.subject);
                setBody(signHotelLetter(applyHotelSalutation(letter.body, letterLang, people, recipients), signatory));
              }}
            />
          </label>
          <label className="block text-xs font-semibold text-[#0B192C]">
            Devise
            <input
              className={`${letterFieldClass} mt-1 uppercase`}
              value={refundCurrency}
              maxLength={3}
              onChange={(event) => {
                const next = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
                setRefundCurrency(next);
                if (bodyDirty || next.length !== 3) return;
                const letter = refundDraft(parseRefundAmount(refundAmount), next);
                setSubject(letter.subject);
                setBody(signHotelLetter(applyHotelSalutation(letter.body, letterLang, people, recipients), signatory));
              }}
            />
          </label>
          <p className="text-xs text-[#3d4654] sm:col-span-2">Sans montant, le courrier ne cite pas de somme. Le virement part sur le compte de l’agence, sans IBAN dans le texte.</p>
        </div>
      ) : null}
      <label className="block text-xs font-semibold text-[#0B192C]">
        Objet
        <input className={`${letterFieldClass} mt-1`} value={subject} onChange={(event) => setSubject(event.target.value)} />
      </label>
      <label className="block text-xs font-semibold text-[#0B192C]">
        Message
        <textarea
          className={`${letterFieldClass} mt-1 min-h-40`}
          value={body}
          onChange={(event) => {
            setBodyDirty(true);
            setBody(event.target.value);
          }}
        />
      </label>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="flex flex-wrap items-start gap-2">
        <ConfirmAction
          label="Envoyer"
          confirmLabel="Envoyer le courrier"
          question={`Envoyer ce courrier à ${recipients.length > 1 ? `${recipients.length} destinataires` : recipients[0] || "l’hôtel"} ?`}
          hint="Le courrier part tout de suite par Gmail. Rien d’autre ne change sur le dossier."
          busyLabel="Envoi…"
          disabled={Boolean(busy) || recipients.length === 0}
          className="admin-af-btn rounded-full bg-[#0B192C] px-3 py-2 text-sm text-[#faf9f6] disabled:opacity-50"
          onConfirm={async () => {
            const sent = await run("send");
            return sent === true ? null : sent;
          }}
        />
        <button
          type="button"
          className="rounded-full border border-[#d9d1c3] bg-white px-3 py-2 text-sm font-semibold text-[#0B192C]"
          disabled={Boolean(busy)}
          onClick={() =>
            void run("save").then((saved) => {
              if (saved === true) router.refresh();
            })
          }
        >
          {busy === "save" ? "…" : "Enregistrer le brouillon"}
        </button>
        <button type="button" className="px-3 py-2 text-sm font-medium text-[#3d4654]" disabled={Boolean(busy)} onClick={() => void run("skip")}>
          Pas besoin
        </button>
      </div>
    </div>
  );
}

function partiesForSubject(itemId: string, subject: string, thread: CrmHotelThreadMessage[]) {
  const key = hotelMailSubjectKey(subject);
  if (!key) return [];
  return partiesFromThreadRows(thread.filter((row) => row.booking_item_id === itemId && row.subject_key === key));
}

function withPartyPeople(people: DeskRosterPerson[], addresses: string[]) {
  const next = [...people];
  for (const email of addresses) {
    if (!next.some((person) => person.email === email)) next.push({ email, firstName: "", lastName: "", role: "" });
  }
  return next;
}

function replyPartiesFor(
  item: CrmBookingItem,
  requests: CrmHotelRequest[],
  messages: CrmHotelMessage[],
  thread: CrmHotelThreadMessage[],
  attached: HotelMailPiece[],
  turn: HotelThreadTurn
) {
  const reply = turn.reply;
  const from = reply ? replySender(reply, thread, requests, messages, attached) : "";
  const originals = replyOriginals(item, requests, messages, reply);
  const parties = partiesForSubject(item.id, turn.subject, thread);
  const addresses = threadPartyAddresses({
    mode: "reply",
    from,
    originals,
    parties,
  });
  const base = addresses.to.length ? addresses : replyAddresses({ from, originals });
  const cc = mergeMylerCopy(base.cc, base.to, parties);
  return { to: base.to, cc, people: withPartyPeople(hotelSendPeople(item, requests, messages), [...base.to, ...cc]) };
}

function relancePartiesFor(
  item: CrmBookingItem,
  requests: CrmHotelRequest[],
  messages: CrmHotelMessage[],
  thread: CrmHotelThreadMessage[],
  turn: HotelThreadTurn
) {
  const relance = turn.relance;
  const originals = relance ? relanceRecipients(item, requests, messages, relance) : [];
  const parties = partiesForSubject(item.id, turn.subject, thread);
  const addresses = threadPartyAddresses({
    mode: "followup",
    originals,
    parties,
  });
  const to = addresses.to.length ? addresses.to : originals;
  const cc = mergeMylerCopy(addresses.cc, to, parties);
  return { to, cc, people: withPartyPeople(hotelSendPeople(item, requests, messages), [...to, ...cc]) };
}

function mergeMylerCopy(cc: string[], to: string[], parties: ThreadParty[]) {
  const seen = new Set([...to, ...cc].map((email) => email.toLowerCase()));
  return [...cc, ...mylerAlreadyInThread(parties).filter((email) => !seen.has(email))];
}

function replySender(
  reply: NonNullable<HotelThreadTurn["reply"]>,
  thread: CrmHotelThreadMessage[],
  requests: CrmHotelRequest[],
  messages: CrmHotelMessage[],
  attached: HotelMailPiece[]
) {
  if (reply.threadId) return thread.find((row) => row.id === reply.threadId)?.from_email || "";
  if (reply.requestId) return requests.find((row) => row.id === reply.requestId)?.reply_from || "";
  if (reply.messageId) return messages.find((row) => row.id === reply.messageId)?.reply_from || "";
  if (reply.pieceId) return attached.find((row) => row.id === reply.pieceId)?.from_email || "";
  return "";
}

function replyOriginals(
  item: CrmBookingItem,
  requests: CrmHotelRequest[],
  messages: CrmHotelMessage[],
  reply: HotelThreadTurn["reply"]
) {
  const letter = reply?.requestId ? requests.find((row) => row.id === reply.requestId) : undefined;
  const note = reply?.messageId ? messages.find((row) => row.id === reply.messageId) : undefined;
  const listed = letter?.recipients?.length ? letter.recipients : note?.recipients || [];
  return listed.length ? listed : hotelSendDefaults(item, requests, messages);
}

function relanceRecipients(
  item: CrmBookingItem,
  requests: CrmHotelRequest[],
  messages: CrmHotelMessage[],
  relance: { requestId: string | null; messageId: string | null }
) {
  const letter = relance.requestId ? requests.find((row) => row.id === relance.requestId) : undefined;
  const note = relance.messageId ? messages.find((row) => row.id === relance.messageId) : undefined;
  const listed = letter?.recipients?.length ? letter.recipients : note?.recipients || [];
  return listed.length ? listed : hotelSendDefaults(item, requests, messages);
}

async function post(
  bookingId: string,
  row: CrmHotelRequest,
  action: string,
  extra?: {
    subject: string;
    body: string;
    recipients: string[];
    cc?: string[];
    cardChoice: "pliant" | "client" | null;
    carte_garantie?: boolean;
    identityDocumentIds?: string[];
    clientCard?: File | null;
  }
) {
  const fields = {
    action,
    itemId: row.booking_item_id,
    kind: row.kind,
    subject: extra?.subject ?? row.subject,
    body: extra?.body ?? row.body,
    recipients: extra?.recipients ?? row.recipients,
    cc: extra?.cc ?? [],
    cardChoice: extra?.cardChoice ?? row.card_choice,
    carte_garantie: extra?.carte_garantie,
    identityDocumentIds: extra?.identityDocumentIds,
  };
  const res = extra?.clientCard
    ? await fetch(`/api/admin/bookings/${bookingId}/hotel-desk`, {
        method: "POST",
        body: (() => {
          const form = new FormData();
          form.set("action", fields.action);
          form.set("itemId", fields.itemId);
          form.set("kind", fields.kind);
          form.set("subject", fields.subject);
          form.set("body", fields.body);
          form.set("recipients", JSON.stringify(fields.recipients));
          form.set("cc", JSON.stringify(fields.cc));
          form.set("cardChoice", fields.cardChoice || "");
          if (typeof fields.carte_garantie === "boolean") form.set("carte_garantie", fields.carte_garantie ? "true" : "false");
          form.set("identityDocumentIds", JSON.stringify(fields.identityDocumentIds || []));
          form.set("clientCard", extra.clientCard as File);
          return form;
        })(),
      })
    : await fetch(`/api/admin/bookings/${bookingId}/hotel-desk`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fields),
      });
  const json = (await res.json().catch(() => null)) as { error?: string; last4?: string; name?: string } | null;
  if (!res.ok) return { ok: false, error: json?.error || "Action impossible", last4: "", name: "" };
  return { ok: true, error: "", last4: json?.last4 || "", name: json?.name || "" };
}

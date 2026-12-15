import assert from "node:assert/strict";
import test from "node:test";
import { MYLER_COPY_ADDRESSES } from "./mail-reply";
import { hotelDeskDraft } from "./hotel-desk";
import { runHotelRefundTool } from "./hotel-refund-run";
import {
  assessHotelRefund,
  matchPliantRefundCredit,
  nextRefundFollowUpOn,
  planRefundDispatch,
  readRefundReplyParts,
  refundJournalSummary,
  refundRequestLetter,
  REFUND_FOLLOW_UP_CAP,
  type HotelCancelTerms,
  type HotelPaymentFact,
} from "./hotel-refund";
import type { CrmBookingItem } from "./types";

const PAID: HotelPaymentFact = {
  source: "pliant_link",
  cents: 120000,
  currency: "EUR",
  paidAt: "2026-11-01T10:00:00Z",
  cardLast4: "4242",
  pliantCardId: "card-1",
  transactionRef: "TX-9",
  merchant: "The Ritz",
};

function terms(patch: Partial<HotelCancelTerms> = {}): HotelCancelTerms {
  return {
    cancelledAt: "2026-11-20T09:00:00Z",
    deadline: "2026-12-01T18:00:00Z",
    policy: "Free cancellation before 1 December 2026",
    isCancellable: true,
    supplierConfirmed: false,
    feeCents: null,
    feeCurrency: null,
    cancellationRef: "CX-1",
    ...patch,
  };
}

test("rien de payé, pas de demande", () => {
  const decision = assessHotelRefund({ payments: [], terms: terms() });
  assert.equal(decision.action, "note");
  if (decision.action === "note") assert.equal(decision.reason, "impaye");
});

test("paiement carte, manuel ou séjour payé : annulation gratuite dans le délai", () => {
  for (const source of ["pliant_link", "manual", "stay_paid", "pliant_spend"] as const) {
    const decision = assessHotelRefund({ payments: [{ ...PAID, source }], terms: terms() });
    assert.equal(decision.action, "request");
    if (decision.action !== "request") continue;
    assert.equal(decision.refundability, "free");
    assert.equal(decision.expectedCents, 120000);
    assert.equal(decision.feeCents, 0);
  }
});

test("frais partiels : le montant attendu est le payé moins les frais", () => {
  const decision = assessHotelRefund({
    payments: [PAID],
    terms: terms({
      cancelledAt: "2026-12-02T09:00:00Z",
      policy: "Free cancellation before 1 December 2026 after which a charge of EUR 162.74 will be incurred.",
      isCancellable: false,
    }),
  });
  assert.equal(decision.action, "request");
  if (decision.action !== "request") return;
  assert.equal(decision.refundability, "partial");
  assert.equal(decision.feeCents, 16274);
  assert.equal(decision.expectedCents, 120000 - 16274);
});

test("non remboursable, ou frais qui couvrent le paiement : note interne", () => {
  const blocked = assessHotelRefund({
    payments: [PAID],
    terms: terms({ policy: "Non-refundable rate", isCancellable: false, deadline: null }),
  });
  assert.equal(blocked.action, "note");
  if (blocked.action === "note") assert.equal(blocked.reason, "non_remboursable");
  const covered = assessHotelRefund({
    payments: [{ ...PAID, cents: 16274 }],
    terms: terms({
      cancelledAt: "2026-12-02T09:00:00Z",
      policy: "A charge of EUR 162.74 will be incurred.",
      isCancellable: false,
    }),
  });
  assert.equal(covered.action, "note");
});

test("annulation Little Emperors confirmée sans frais", () => {
  const decision = assessHotelRefund({
    payments: [PAID],
    terms: terms({ policy: "", deadline: null, isCancellable: null, supplierConfirmed: true, cancellationRef: null }),
  });
  assert.equal(decision.action, "request");
  if (decision.action === "request") assert.equal(decision.refundability, "free");
});

test("conditions inconnues : pas de demande", () => {
  const decision = assessHotelRefund({
    payments: [PAID],
    terms: terms({ policy: "", deadline: null, isCancellable: null, supplierConfirmed: false }),
  });
  assert.equal(decision.action, "note");
  if (decision.action === "note") assert.equal(decision.reason, "inconnu");
});

test("le courrier nomme le titulaire de la chambre, pas un autre client", () => {
  const letter = refundRequestLetter({
    lang: "en",
    guest: "Camille Martin",
    hotel: "The Ritz",
    confirmation: "HB-9",
    checkIn: "2026-12-04",
    checkOut: "2026-12-08",
    cancelledAt: "2026-11-20",
    cancellationRef: "CX-1",
    paidCents: 120000,
    paidAt: "2026-11-01",
    currency: "EUR",
    cardLast4: "4242",
    transactionRef: "TX-9",
    expectedCents: 80000,
    feeCents: 40000,
    littleEmperors: true,
  });
  assert.match(letter.subject, /Camille Martin/);
  assert.match(letter.subject, /Refund request/);
  assert.match(letter.text, /Camille Martin/);
  assert.doesNotMatch(`${letter.subject}\n${letter.text}`, /Jean Dossier/);
  assert.match(letter.text, /HB-9/);
  assert.match(letter.text, /CX-1/);
  assert.match(letter.text, /1200,00 EUR/);
  assert.match(letter.text, /800,00 EUR/);
  assert.match(letter.text, /400,00 EUR/);
  assert.match(letter.text, /ending 4242/);
  assert.match(letter.text, /same card/);
  assert.match(letter.text, /credit note/);
  assert.match(letter.text, /myLER/);
  assert.deepEqual(letter.copie, [...MYLER_COPY_ADDRESSES]);
  assert.doesNotMatch(letter.text, /gross payment link/);
});

test("hors Little Emperors, pas de PS ni de copie myLER", () => {
  const letter = refundRequestLetter({
    lang: "en",
    guest: "Camille Martin",
    hotel: "The Ritz",
    confirmation: "HB-9",
    checkIn: "2026-12-04",
    checkOut: "2026-12-08",
    cancelledAt: "2026-11-20",
    cancellationRef: null,
    paidCents: 120000,
    paidAt: "2026-11-01",
    currency: "EUR",
    cardLast4: "4242",
    transactionRef: "TX-9",
    expectedCents: 120000,
    feeCents: 0,
    littleEmperors: false,
  });
  assert.deepEqual(letter.copie, []);
  assert.doesNotMatch(letter.text, /myLER|myler\.bookings/);
});

test("un numéro complet, un lien ou un jeton ne sortent pas", () => {
  const letter = refundRequestLetter({
    lang: "en",
    guest: "Camille Martin",
    hotel: "The Ritz",
    confirmation: "HB-9",
    checkIn: "2026-12-04",
    checkOut: "2026-12-08",
    cancelledAt: "2026-11-20",
    cancellationRef: "CX-1",
    paidCents: 120000,
    paidAt: "2026-11-01",
    currency: "EUR",
    cardLast4: "4242424242424242",
    transactionRef: "https://pay.example/token-secret",
    expectedCents: 120000,
    feeCents: 0,
    littleEmperors: false,
  });
  assert.doesNotMatch(letter.text, /4242424242424242/);
  assert.doesNotMatch(letter.text, /https:\/\//);
  assert.doesNotMatch(letter.text, /token-secret/);
  const journal = refundJournalSummary("Remboursement https://pay.example/abc 4242424242424242");
  assert.equal(journal, "Demande de remboursement hôtel.");
});

test("relance à J+3 ouvrés, puis chaque semaine, six fois au plus", () => {
  const holidays = new Set<string>();
  const first = nextRefundFollowUpOn({ sentOn: "2026-12-14", followUpCount: 0, lastFollowUpOn: null, holidays });
  assert.equal(first, "2026-12-17");
  const friday = nextRefundFollowUpOn({ sentOn: "2026-12-18", followUpCount: 0, lastFollowUpOn: null, holidays });
  assert.equal(friday, "2026-12-23");
  const week = nextRefundFollowUpOn({ sentOn: "2026-12-14", followUpCount: 1, lastFollowUpOn: "2026-12-17", holidays });
  assert.equal(week, "2026-12-24");
  assert.equal(
    nextRefundFollowUpOn({ sentOn: "2026-12-14", followUpCount: REFUND_FOLLOW_UP_CAP, lastFollowUpOn: "2027-01-28", holidays }),
    null
  );
});

test("l’envoi auto attend l’interrupteur et la boîte d’essai", () => {
  const decision = assessHotelRefund({ payments: [PAID], terms: terms() });
  const off = planRefundDispatch({
    enabled: false,
    decision,
    status: null,
    today: "2026-12-15",
    nextOn: null,
    live: false,
    testInbox: "essai@travelba.fr",
    hotelEmail: "reservations@ritz.test",
  });
  assert.equal(off.action, "wait");
  const blocked = planRefundDispatch({
    enabled: true,
    decision,
    status: null,
    today: "2026-12-15",
    nextOn: null,
    live: false,
    testInbox: null,
    hotelEmail: "reservations@ritz.test",
  });
  assert.equal(blocked.action, "wait");
  if (blocked.action === "wait") assert.equal(blocked.reason, "test_inbox");
  const send = planRefundDispatch({
    enabled: true,
    decision,
    status: null,
    today: "2026-12-15",
    nextOn: null,
    live: false,
    testInbox: "essai@travelba.fr",
    hotelEmail: "reservations@ritz.test",
  });
  assert.equal(send.action, "send");
  const follow = planRefundDispatch({
    enabled: true,
    decision,
    status: "demande",
    today: "2026-12-17",
    nextOn: "2026-12-17",
    live: true,
    testInbox: null,
    hotelEmail: "reservations@ritz.test",
  });
  assert.equal(follow.action, "follow");
  const early = planRefundDispatch({
    enabled: true,
    decision,
    status: "demande",
    today: "2026-12-16",
    nextOn: "2026-12-17",
    live: true,
    testInbox: null,
    hotelEmail: "reservations@ritz.test",
  });
  assert.equal(early.action, "wait");
});

test("le crédit Pliant du même montant passe à remboursé, sans grand livre", () => {
  const full = matchPliantRefundCredit({
    cardId: "card-1",
    hotel: "The Ritz London",
    currency: "EUR",
    expectedCents: 120000,
    alreadyRefundedCents: 0,
    tx: {
      id: "tx-r",
      cardId: "card-1",
      type: "REFUND",
      status: "BOOKED",
      billingCents: -120000,
      currency: "EUR",
      merchant: "RITZ LONDON",
    },
  });
  assert.equal(full?.status, "rembourse");
  assert.equal(full?.ledger, false);
  assert.equal(full?.proofId, "tx-r");
  const partial = matchPliantRefundCredit({
    cardId: "card-1",
    hotel: "The Ritz London",
    currency: "EUR",
    expectedCents: 120000,
    alreadyRefundedCents: 0,
    tx: {
      id: "tx-p",
      cardId: "card-1",
      type: "REFUND",
      status: "CONFIRMED",
      billingCents: 40000,
      currency: "EUR",
      merchant: "RITZ",
    },
  });
  assert.equal(partial?.status, "partiel");
  assert.equal(partial?.ledger, false);
  const other = matchPliantRefundCredit({
    cardId: "card-1",
    hotel: "The Ritz London",
    currency: "EUR",
    expectedCents: 120000,
    alreadyRefundedCents: 0,
    tx: {
      id: "tx-x",
      cardId: "card-1",
      type: "REFUND",
      status: "BOOKED",
      billingCents: 120000,
      currency: "EUR",
      merchant: "AIR FRANCE",
    },
  });
  assert.equal(other, null);
});

test("une réponse, y compris le texte d’un mail joint, est lue", () => {
  assert.equal(readRefundReplyParts(["Please see the attached confirmation.", "The amount has been refunded to the card."]), "rembourse");
  assert.equal(readRefundReplyParts(["This rate is non-refundable and we cannot refund."]), "refuse");
  assert.equal(readRefundReplyParts(["We issued a partial refund."]), "partiel");
});

function hotel(patch: Partial<CrmBookingItem> = {}): CrmBookingItem {
  return {
    id: "item-1",
    booking_id: "booking-1",
    kind: "hotel",
    title: "The Ritz",
    supplier: patch.supplier ?? "Direct",
    confirmation_ref: "HB-9",
    start_at: "2026-12-04",
    end_at: "2026-12-08",
    amount: null,
    include_in_ledger: false,
    sort_order: 0,
    details: { hotel_name: "The Ritz", country: "United Kingdom" },
    visible_to_client: false,
    source_document_id: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-20T00:00:00Z",
    ...patch,
  };
}

test("sans paiement carte, le modèle est un virement, sans numéro ni somme inventée", () => {
  const item = hotel();
  const draft = hotelDeskDraft({
    kind: "refund",
    item,
    items: [item],
    reference: "TB-2026-0001",
    guest: "Camille Martin",
    currency: "EUR",
    holidays: [],
  });
  assert.equal(draft.status, "skipped");
  assert.match(draft.subject, /Camille Martin/);
  assert.match(draft.body, /Camille Martin/);
  assert.match(draft.body, /bank transfer/);
  assert.match(draft.body, /agency account/);
  assert.doesNotMatch(draft.body, /card|carte/i);
  assert.doesNotMatch(draft.body, /myLER|IBAN|[A-Z]{2}\d{2}/);
  const le = hotelDeskDraft({
    kind: "refund",
    item: hotel({ supplier: "Little Emperors", confirmation_ref: "64570SH046795" }),
    items: [item],
    reference: "TB-2026-0001",
    guest: "Camille Martin",
    currency: "EUR",
    holidays: [],
  });
  assert.match(le.body, /myLER/);
  assert.match(le.body, /bank transfer/);
  assert.doesNotMatch(le.body, /same card/);
  const priced = hotelDeskDraft({
    kind: "refund",
    item,
    items: [item],
    reference: "TB-2026-0001",
    guest: "Camille Martin",
    currency: "EUR",
    holidays: [],
    refund: { mode: "virement", amountCents: 150050, currency: "EUR" },
  });
  assert.match(priced.body, /1500,50 EUR/);
  assert.match(priced.body, /bank transfer/);
  assert.doesNotMatch(priced.body, /card/i);
  const fr = hotelDeskDraft({
    kind: "refund",
    item: hotel({ details: { hotel_name: "Sofitel Marrakech", country: "France", email: "reservations@sofitel.test" } }),
    items: [item],
    reference: "TB-2026-0350",
    guest: "Jeremy Lellouche",
    currency: "EUR",
    holidays: [],
  });
  assert.equal(fr.status, "skipped");
  assert.match(fr.subject, /Jeremy Lellouche/);
  assert.match(fr.body, /virement sur le compte de l’agence/);
  assert.doesNotMatch(fr.body, /carte|IBAN/i);
});

test("un paiement Pliant garde le modèle carte", () => {
  const item = hotel();
  const draft = hotelDeskDraft({
    kind: "refund",
    item,
    items: [item],
    reference: "TB-2026-0001",
    guest: "Camille Martin",
    currency: "EUR",
    holidays: [],
    refund: {
      mode: "carte",
      paidCents: 120000,
      expectedCents: 120000,
      feeCents: 0,
      currency: "EUR",
      cardLast4: "4242",
      paidAt: "2026-11-01",
      cancelledAt: "2026-11-20",
      cancellationRef: "CX-1",
    },
  });
  assert.match(draft.body, /ending 4242/);
  assert.match(draft.body, /same card/);
  assert.match(draft.body, /1200,00 EUR/);
  assert.match(draft.subject, /Camille Martin/);
  assert.doesNotMatch(draft.body, /bank transfer/);
});

test("l’outil MCP reste en aperçu sans confirmer", async () => {
  const writes: string[] = [];
  const admin = {
    from(table: string) {
      const payload = () => {
        if (table === "crm_bookings") return { data: [{ id: "11111111-1111-4111-8111-111111111111" }], error: null };
        if (table === "crm_booking_items") {
          return { data: [{ id: "item-1", title: "The Ritz", details: { hotel_name: "The Ritz" }, kind: "hotel" }], error: null };
        }
        return {
          data: {
            status: "a_demander",
            internal_note: "À demander",
            expected_cents: 120000,
            currency: "EUR",
            card_last4: "4242",
            follow_up_count: 0,
          },
          error: null,
        };
      };
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        limit: () => query,
        maybeSingle: () => Promise.resolve(payload()),
        update: () => {
          writes.push(table);
          return query;
        },
        insert: () => {
          writes.push(table);
          return query;
        },
        then: (ok: (value: unknown) => unknown, err?: (reason: unknown) => unknown) => Promise.resolve(payload()).then(ok, err),
      };
      return query;
    },
  };
  const preview = await runHotelRefundTool(admin as never, { dossier_id: "11111111-1111-4111-8111-111111111111" });
  assert.equal(preview.apercu, true);
  assert.equal(preview.envoye, false);
  assert.equal(preview.carte_terminant, "4242");
  assert.equal(writes.length, 0);
  assert.doesNotMatch(JSON.stringify(preview), /424242/);
  const wire = await runHotelRefundTool(admin as never, {
    dossier_id: "11111111-1111-4111-8111-111111111111",
    mode: "virement",
  });
  assert.equal(wire.envoye, false);
  assert.equal(wire.ecrit, false);
  assert.equal(wire.mode, "virement");
  assert.equal(wire.carte_terminant, null);
  assert.equal(wire.montant_attendu, null);
  assert.match(String(wire.corps), /bank transfer|virement/);
  assert.doesNotMatch(String(wire.corps), /card|carte/i);
  assert.doesNotMatch(String(wire.corps), /IBAN/);
  assert.equal(writes.length, 0);
  const sent: { body: string }[] = [];
  await assert.rejects(
    () =>
      runHotelRefundTool(
        admin as never,
        { dossier_id: "11111111-1111-4111-8111-111111111111", confirmer: true, mode: "virement" },
        async (letter) => {
          sent.push({ body: letter.body });
        }
      ),
    /adresse/
  );
  assert.equal(sent.length, 0);
});

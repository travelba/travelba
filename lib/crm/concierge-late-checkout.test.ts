import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { ensureConfirmQuestion } from "./concierge-actions";
import { asksHotelDesk, asksLateCheckout, resolveHotelDeskTarget } from "./concierge-hotel-case";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { CONCIERGE_CHAT_SIGNATURE } from "./whatsapp";

const NOW = new Date("2026-12-27T23:58:00.000Z");
const VOICE = "Note vocale : Peux-tu demander à l'hôtel à Montpellier d'avoir un late check-out?";
const PRODUCTION_REPLY =
  "La demande de départ tardif le 30 mars à l’Hôtel Richer de Belleval est envoyée. L’équipe Travel BA vous confirmera l’horaire accordé et les éventuels frais.";

function stayBooking(
  id: string,
  reference: string,
  title: string,
  destination: string,
  start: string,
  end: string
) {
  return {
    id,
    reference,
    title,
    destination,
    start_date: start,
    end_date: end,
    currency: "EUR",
    total_amount: 0,
    visible_to_client: true,
    prices_visible: false,
    cover_image_path: null,
    notes_client: null,
    share_code: null,
  };
}

function hotelItem(id: string, bookingId: string, start: string, end: string, confirmation: string) {
  return {
    id,
    booking_id: bookingId,
    kind: "hotel" as const,
    title: "Hôtel Richer de Belleval",
    start_at: `${start}T00:00:00+00:00`,
    end_at: `${end}T00:00:00+00:00`,
    amount: null,
    visible_to_client: true,
    confirmation_ref: confirmation,
    details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier" },
  };
}

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      stayBooking("stay-mx", "TB-2026-0075", "Mayakoba · Isla Holbox · Acapulco", "Mayakoba", "2026-12-15", "2026-12-29"),
      stayBooking("stay-mpl-27", "TB-2026-0391", "Montpellier", "Montpellier", "2027-03-27", "2027-03-28"),
      stayBooking("stay-mpl-28", "TB-2026-0390", "Hôtel Richer de Belleval", "Montpellier", "2027-03-28", "2027-03-29"),
      stayBooking("stay-mpl-29", "TB-2026-0110", "Montpellier", "Montpellier", "2027-03-29", "2027-03-30"),
    ],
    items: [
      {
        id: "hotel-mx",
        booking_id: "stay-mx",
        kind: "hotel" as const,
        title: "Fairmont Mayakoba",
        start_at: "2026-12-15T00:00:00+00:00",
        end_at: "2026-12-22T00:00:00+00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "MX-1",
        details: { hotel_name: "Fairmont Mayakoba", city: "Mayakoba" },
      },
      hotelItem("hotel-27", "stay-mpl-27", "2027-03-27", "2027-03-28", "MPL-27"),
      hotelItem("hotel-28", "stay-mpl-28", "2027-03-28", "2027-03-29", "MPL-28"),
      hotelItem("hotel-29", "stay-mpl-29", "2027-03-29", "2027-03-30", "MPL-29"),
    ],
  });
}

const history = [
  { direction: "inbound" as const, body: "Ok 15h05", at: "2026-12-27T23:50:18.000Z" },
  {
    direction: "outbound" as const,
    body: "C’est retenu : retour Air France AF7465, Montpellier → Paris, mardi 30 mars 2027, 15h05.",
    at: "2026-12-27T23:50:30.000Z",
  },
];

test("la note vocale de late check-out identifie l’hôtel et le 30 mars", () => {
  assert.equal(asksLateCheckout(VOICE), true);
  assert.equal(asksHotelDesk(VOICE), true);
  const target = resolveHotelDeskTarget(VOICE, dossier(), NOW);
  assert.equal(target?.hotel, "Hôtel Richer de Belleval");
  assert.equal(target?.checkOut, "2027-03-30");
  assert.equal(target?.bookingId, "stay-mpl-29");
});

test("la réponse de production ne recolle ni Rien n’est réservé ni la retransmission", () => {
  const glued = ensureConfirmQuestion(PRODUCTION_REPLY);
  assert.doesNotMatch(glued, /Rien n’est réservé/);
  assert.doesNotMatch(glued, /Souhaitez-vous que je transmette/);
});

test("la note vocale réelle obtient un accusé sobre, sans contradiction", async () => {
  const phase = await planPhase2({
    phone: "+33600000000",
    message: VOICE,
    dossier: dossier(),
    history,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      tools.ouvrir_demande("Demande de late check-out à l’hôtel de Montpellier.", "change");
      return { text: PRODUCTION_REPLY };
    },
    agent: {
      sources: [],
      documents: [],
      companions: [],
      hotel: {
        hotel: "Fairmont Mayakoba",
        itemId: "hotel-mx",
        recipients: ["reception@mayakoba.example"],
        guest: "Benjamin",
        reference: "MX-1",
        dates: "2026-12-15 → 2026-12-22",
      },
    },
  });

  assert.equal(phase.hotelCase, true);
  assert.equal(phase.proposal?.kind, "hotel_mail");
  assert.equal(phase.proposal?.payload?.bookingId, "stay-mpl-29");
  assert.equal(phase.turn.bookingId, "stay-mpl-29");
  assert.match(phase.turn.text, /Hôtel Richer de Belleval/);
  assert.match(phase.turn.text, /30 mars/);
  assert.match(phase.turn.text, /transmise à l’équipe Travel BA/);
  assert.match(phase.turn.text, /horaire accordé/);
  assert.match(phase.turn.text, /éventuels frais/);
  assert.equal(phase.turn.text.includes(CONCIERGE_CHAT_SIGNATURE), true);
  assert.equal((phase.turn.text.match(/Le Concierge - Travel BA/g) || []).length, 1);
  assert.doesNotMatch(phase.turn.text, /est envoyée/);
  assert.doesNotMatch(phase.turn.text, /Rien n’est réservé/);
  assert.doesNotMatch(phase.turn.text, /Souhaitez-vous que je transmette/);
  assert.doesNotMatch(phase.turn.text, /Fairmont|Mayakoba|Little Emperors|commission|prix net/i);
  assert.equal(phase.turn.interactive, null);
  assert.match(phase.proposal?.draftBody || "", /late check-out/);
  assert.doesNotMatch(phase.proposal?.draftBody || "", /Fairmont Mayakoba/);
});

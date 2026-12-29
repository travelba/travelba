import { buildConciergeDossier } from "./whatsapp-concierge";

export const STRESS_NOW = new Date("2026-12-25T22:30:00.000Z");

function booking(id: string, title: string, destination: string, start: string, end: string | null, visible = true) {
  return {
    id,
    reference: id,
    title,
    destination,
    start_date: start,
    end_date: end,
    currency: "EUR",
    total_amount: 0,
    visible_to_client: visible,
    prices_visible: false,
    cover_image_path: null,
    notes_client: null,
    share_code: null,
  };
}

/** Séjour en cours : destination CRM fausse, vols passés et à venir, escale, changement d’aéroport. */
export function mayaStay() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [booking("DOSSIER-MAYA", "Mayakoba · Acapulco", "Nice", "2026-12-15", "2026-12-29")],
    items: [
      {
        id: "h1",
        booking_id: "DOSSIER-MAYA",
        kind: "hotel",
        title: "Banyan Tree Cabo Marques",
        start_at: "2026-12-22T00:00:00",
        end_at: "2026-12-27T00:00:00",
        amount: null,
        visible_to_client: true,
        details: { hotel_name: "Banyan Tree Cabo Marques", city: "Acapulco", check_in_time: "15:00", check_out_time: "12:00" },
      },
      {
        id: "f-past",
        booking_id: "DOSSIER-MAYA",
        kind: "flight",
        title: "Cancún → Acapulco",
        start_at: "2026-12-22T15:20:00",
        end_at: "2026-12-22T16:55:00",
        amount: null,
        visible_to_client: true,
        details: {
          flight_number: "VB6398",
          from: "CUN",
          to: "ACA",
          city_from: "Cancún",
          city_to: "Acapulco",
          baggage: "1 bagage à main",
        },
      },
      {
        id: "f1",
        booking_id: "DOSSIER-MAYA",
        kind: "flight",
        title: "Acapulco → Mexico",
        start_at: "2026-12-27T11:08:00",
        end_at: "2026-12-27T12:15:00",
        amount: null,
        visible_to_client: true,
        details: {
          flight_number: "VB7067",
          from: "ACA",
          to: "NLU",
          city_from: "Acapulco",
          city_to: "Mexico",
          baggage: "4 valises en soute",
        },
      },
      {
        id: "f2",
        booking_id: "DOSSIER-MAYA",
        kind: "flight",
        title: "Mexico → Amsterdam",
        start_at: "2026-12-27T21:50:00",
        end_at: "2026-12-28T15:10:00",
        amount: null,
        visible_to_client: true,
        details: { flight_number: "KL686", from: "MEX", to: "AMS", city_from: "Mexico", city_to: "Amsterdam" },
      },
      {
        id: "f3",
        booking_id: "DOSSIER-MAYA",
        kind: "flight",
        title: "Amsterdam → Paris",
        start_at: "2026-12-28T16:35:00",
        end_at: "2026-12-28T17:50:00",
        amount: null,
        visible_to_client: true,
        details: { flight_number: "KL1409", from: "AMS", to: "CDG", city_from: "Amsterdam", city_to: "Paris" },
      },
    ],
    bookingDocuments: [
      {
        id: "bp-old",
        booking_id: "DOSSIER-MAYA",
        kind: "carte d'embarquement",
        file_name: "boarding_pass-VB6398.pdf",
        visible_to_client: true,
      },
    ],
  });
}

/** Doublons de vol, préfixe doublé, hôtel sans horaire. */
export function duplicateStay() {
  const flight = {
    booking_id: "DOSSIER-DUP",
    kind: "flight" as const,
    title: "Paris → Marrakech",
    start_at: "2027-03-14T07:45:00",
    end_at: "2027-03-14T10:10:00",
    amount: null,
    visible_to_client: true,
    details: {
      flight_number: "VYVY8033",
      from: "ORY",
      to: "RAK",
      city_from: "Paris",
      city_to: "Marrakech",
    },
  };
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [booking("DOSSIER-DUP", "Marrakech", "Marrakech", "2027-03-14", "2027-03-17")],
    items: [
      { ...flight, id: "dup-a" },
      { ...flight, id: "dup-b" },
      {
        id: "hotel-dup",
        booking_id: "DOSSIER-DUP",
        kind: "hotel",
        title: "Villa Noria",
        start_at: "2027-03-14T00:00:00",
        end_at: "2027-03-17T00:00:00",
        amount: null,
        visible_to_client: true,
        details: { hotel_name: "Villa Noria", city: "Marrakech" },
      },
    ],
  });
}

/** Trois options voiture encore en proposition, plus un vol en double. */
export function quoteCarStay() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [booking("DOSSIER-CAR", "Tel Aviv", "Tel Aviv", "2027-01-11", "2027-01-17")],
    items: [
      {
        id: "car-1",
        booking_id: "DOSSIER-CAR",
        kind: "car",
        title: "Option voiture 1 – Monospace standard",
        start_at: null,
        end_at: null,
        amount: null,
        visible_to_client: true,
        details: {},
      },
      {
        id: "car-2",
        booking_id: "DOSSIER-CAR",
        kind: "car",
        title: "Option voiture 2 – SUV",
        start_at: null,
        end_at: null,
        amount: null,
        visible_to_client: true,
        details: {},
      },
      {
        id: "out",
        booking_id: "DOSSIER-CAR",
        kind: "flight",
        title: "Paris → Tel Aviv",
        start_at: "2027-01-11T09:00:00",
        end_at: "2027-01-11T14:15:00",
        amount: null,
        visible_to_client: true,
        details: { flight_number: "AF962", from: "CDG", to: "TLV", city_from: "Paris", city_to: "Tel Aviv" },
      },
    ],
  });
}

/** Deux séjours Lagos du même client. */
export function twinLagos() {
  const flight = (id: string, bookingId: string) => ({
    id,
    booking_id: bookingId,
    kind: "flight" as const,
    title: "Lagos → Addis Abeba",
    start_at: "2026-12-20T14:19:00",
    end_at: "2026-12-20T21:12:00",
    amount: null,
    visible_to_client: true,
    details: { flight_number: "ET900", from: "LOS", to: "ADD", city_from: "Lagos", city_to: "Addis Abeba" },
  });
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [
      booking("DOSSIER-LAG-A", "Lagos", "Lagos", "2026-12-16", "2026-12-21"),
      booking("DOSSIER-LAG-B", "Lagos", "Lagos", "2026-12-16", "2026-12-21"),
    ],
    items: [flight("fa", "DOSSIER-LAG-A"), flight("fb", "DOSSIER-LAG-B")],
  });
}

/** Train seulement, carte mal rangée. */
export function railStay() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [booking("DOSSIER-RAIL", "Chambéry", "Chambéry", "2026-12-20", "2026-12-26")],
    items: [
      {
        id: "rail-back",
        booking_id: "DOSSIER-RAIL",
        kind: "rail",
        title: "TGV 9250 Chambéry → Paris",
        start_at: "2026-12-26T20:24:00",
        end_at: "2026-12-26T23:16:00",
        amount: null,
        visible_to_client: true,
        details: {},
      },
    ],
    bookingDocuments: [
      {
        id: "rail-card",
        booking_id: "DOSSIER-RAIL",
        kind: "carte d'embarquement",
        file_name: "boarding_pass.pdf",
        visible_to_client: true,
      },
    ],
  });
}

export function emptyPublished() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [booking("DOSSIER-DRAFT", "New Delhi", "New Delhi", "2026-12-01", "2026-12-04", false)],
    items: [],
  });
}

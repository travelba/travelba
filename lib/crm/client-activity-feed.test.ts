import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientActivity } from "../../components/admin/ClientActivity";
import {
  buildClientActivityFeed,
  clientActivityDayLabel,
  filterHotelActivityFeed,
  parisCalendarDay,
  parisClock,
  type ClientActivityBooking,
  type ClientActivityCustomer,
  type ClientActivityEventRow,
  type ClientActivityLogin,
} from "./client-activity-feed";

const TODAY = "2026-10-19";

const CAMILLE: ClientActivityCustomer = {
  id: "client-1",
  first_name: "Camille",
  last_name: "Morel",
  auth_user_id: "user-camille",
};

const JONAS: ClientActivityCustomer = {
  id: "client-2",
  first_name: "Jonas",
  last_name: "Keller",
  auth_user_id: "user-jonas",
};

const AGENT: ClientActivityCustomer = {
  id: "staff-customer",
  first_name: "Agence",
  last_name: "Martin",
  auth_user_id: "user-agent",
};

const STAY: ClientActivityBooking = {
  id: "booking-1",
  reference: "TB-2026-0055",
  title: "Tel-Aviv",
  destination: "Tel-Aviv",
};

function login(partial: Partial<ClientActivityLogin> & Pick<ClientActivityLogin, "id" | "created_at">): ClientActivityLogin {
  return {
    customer_id: "client-1",
    auth_user_id: "user-camille",
    method: "password",
    staff_id: null,
    ...partial,
  };
}

function gesture(
  partial: Partial<ClientActivityEventRow> & Pick<ClientActivityEventRow, "id" | "created_at" | "summary">
): ClientActivityEventRow {
  return {
    customer_id: "client-1",
    auth_user_id: "user-camille",
    action: "view",
    detail: null,
    booking_id: null,
    ...partial,
  };
}

test("l’heure et le jour se lisent à Paris", () => {
  assert.equal(parisCalendarDay("2026-10-19T22:30:00.000Z"), "2026-10-20");
  assert.equal(parisClock("2026-10-19T22:30:00.000Z"), "00h30");
  assert.equal(parisCalendarDay("2026-11-08T23:30:00.000Z"), "2026-11-09");
  assert.equal(parisClock("2026-10-19T12:32:00.000Z"), "14h32");
  assert.equal(clientActivityDayLabel("2026-10-19", TODAY), "Aujourd’hui");
  assert.equal(clientActivityDayLabel("2026-10-18", TODAY), "Hier");
  assert.equal(clientActivityDayLabel("2026-10-14", TODAY), "Mercredi 14 octobre");
});

test("les connexions se groupent sur sept jours, sans l’agence", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: ["user-agent", "USER-PARTNER"],
    customers: [CAMILLE, JONAS, AGENT],
    bookings: [STAY],
    logins: [
      login({ id: "late", created_at: "2026-10-19T16:00:00.000Z" }),
      login({ id: "early", created_at: "2026-10-19T07:15:00.000Z", method: "magiclink" }),
      login({ id: "yesterday", created_at: "2026-10-18T18:00:00.000Z" }),
      login({ id: "edge", created_at: "2026-10-11T22:30:00.000Z" }),
      login({ id: "too-old", created_at: "2026-10-11T20:00:00.000Z" }),
      login({ id: "desk", created_at: "2026-10-19T15:00:00.000Z", method: "desk", staff_id: "staff-1" }),
      login({
        id: "agent",
        created_at: "2026-10-19T15:10:00.000Z",
        customer_id: "staff-customer",
        auth_user_id: "user-agent",
      }),
      login({
        id: "partner-face",
        created_at: "2026-10-19T15:20:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-partner",
      }),
      login({
        id: "jonas",
        created_at: "2026-10-19T09:00:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
        method: "entry",
      }),
    ],
    activity: [
      gesture({
        id: "stay",
        created_at: "2026-10-19T07:20:00.000Z",
        summary: "A ouvert le séjour Tel-Aviv (TB-2026-0055)",
        detail: "12 — 18 octobre 2026",
        booking_id: "booking-1",
      }),
      gesture({
        id: "download",
        created_at: "2026-10-19T07:40:00.000Z",
        action: "download",
        summary: "A téléchargé un document du séjour Tel-Aviv (TB-2026-0055)",
        booking_id: "booking-1",
      }),
      gesture({
        id: "other-day",
        created_at: "2026-10-18T18:05:00.000Z",
        summary: "A ouvert l’accueil",
      }),
      gesture({
        id: "without-login",
        created_at: "2026-10-17T10:00:00.000Z",
        summary: "A ouvert ses pièces",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
      }),
      gesture({
        id: "unknown-booking",
        created_at: "2026-10-19T08:00:00.000Z",
        summary: "A ouvert un séjour retiré",
        booking_id: "missing",
      }),
    ],
  });

  assert.deepEqual(
    groups.map((group) => group.label),
    ["Aujourd’hui", "Hier", "Samedi 17 octobre", "Lundi 12 octobre"]
  );
  const today = groups[0].rows;
  assert.deepEqual(
    today.map((row) => row.name),
    ["Camille Morel", "Jonas Keller"]
  );
  assert.equal(today[0].href, "/admin/clients/client-1");
  assert.equal(today[0].meta, "Dernière connexion à 18h00 · 2 connexions · 3 gestes");
  assert.deepEqual(today[0].dossiers, [
    {
      id: "booking-1",
      href: "/admin/reservations/booking-1",
      label: "Tel-Aviv (TB-2026-0055)",
    },
  ]);
  assert.deepEqual(
    today[0].events.map((event) => event.text),
    [
      "Connexion · Lien magique",
      "A ouvert le séjour Tel-Aviv (TB-2026-0055)",
      "A téléchargé un document du séjour Tel-Aviv (TB-2026-0055)",
      "A ouvert un séjour retiré",
      "Connexion · Mot de passe",
    ]
  );
  assert.equal(today[0].events[1].detail, "12 — 18 octobre 2026");
  assert.equal(today[0].events[1].time, "09h20");
  assert.equal(groups[1].rows[0].meta, "Dernière connexion à 20h00 · 1 geste");
  assert.equal(groups[1].rows[0].events[1].text, "A ouvert l’accueil");
  assert.equal(groups[2].rows[0].name, "Jonas Keller");
  assert.equal(groups[2].rows[0].meta, "Actif à 12h00 (session déjà ouverte) · 1 geste");
  assert.equal(groups[2].rows[0].events[0].text, "A ouvert ses pièces");
  assert.equal(groups[3].rows[0].meta, "Dernière connexion à 00h30");
  assert.equal(JSON.stringify(groups).includes("Agence Martin"), false);
  assert.equal(JSON.stringify(groups).includes("Ouverture par l’agence"), false);
});

test("sans connexion, le bloc le dit, et le nom n’est pas coupé par un badge", () => {
  const empty = renderToStaticMarkup(createElement(ClientActivity, { groups: [], today: TODAY }));
  assert.match(empty, /Aucune connexion/);
  assert.match(empty, /Aucune connexion aujourd’hui ni hier/);
  assert.match(empty, /Voir plus/);
  assert.match(empty, /Aucune connexion les jours précédents/);
  assert.doesNotMatch(empty, /ces sept derniers jours/);
  assert.doesNotMatch(empty, /Activité clients[\s\S]*truncate/);

  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [CAMILLE],
    bookings: [STAY],
    logins: [login({ id: "now", created_at: "2026-10-19T12:32:00.000Z" })],
    activity: [
      gesture({
        id: "open",
        created_at: "2026-10-19T12:40:00.000Z",
        summary: "A ouvert le séjour Tel-Aviv (TB-2026-0055)",
        booking_id: "booking-1",
      }),
    ],
  });
  const html = renderToStaticMarkup(
    createElement(ClientActivity, { groups, today: TODAY, initialOpen: [groups[0].rows[0].id] })
  );
  assert.match(html, /Activité clients/);
  assert.match(html, /Connexions et visites de l’espace client, aujourd’hui et hier/);
  assert.doesNotMatch(html, /Voir plus/);
  assert.match(html, /Aujourd’hui/);
  assert.match(html, /1 aujourd’hui/);
  assert.match(html, /href="\/admin\/clients\/client-1"/);
  assert.match(html, /Camille Morel/);
  assert.match(html, /break-words/);
  assert.match(html, /flex-wrap/);
  assert.match(html, /min-h-11/);
  assert.match(html, /Dernière connexion à 14h32/);
  assert.match(html, /href="\/admin\/reservations\/booking-1"/);
  assert.match(html, /Tel-Aviv \(TB-2026-0055\)/);
  assert.match(html, /A ouvert le séjour/);
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /truncate/);
});

test("une visite sans connexion du jour reste une ligne, et une journée mixte garde la dernière connexion", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: ["user-agent"],
    customers: [CAMILLE, JONAS, AGENT],
    bookings: [STAY],
    logins: [
      login({ id: "morning", created_at: "2026-10-19T07:15:00.000Z", method: "magiclink" }),
      login({ id: "desk-only", created_at: "2026-10-18T15:58:00.000Z", method: "desk", staff_id: "staff-1" }),
      login({
        id: "agent",
        created_at: "2026-10-19T19:40:00.000Z",
        customer_id: "staff-customer",
        auth_user_id: "user-agent",
      }),
    ],
    activity: [
      gesture({
        id: "after-login",
        created_at: "2026-10-19T08:00:00.000Z",
        summary: "A ouvert l’accueil",
      }),
      gesture({
        id: "view-accueil",
        created_at: "2026-10-19T15:58:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
        summary: "A ouvert l’accueil",
      }),
      gesture({
        id: "view-stay",
        created_at: "2026-10-19T19:35:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
        summary: "A ouvert le séjour Tel-Aviv (TB-2026-0055)",
        detail: "5 pages",
        booking_id: "booking-1",
      }),
      gesture({
        id: "view-pieces",
        created_at: "2026-10-19T19:37:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
        summary: "A ouvert ses pièces",
      }),
      gesture({
        id: "blank",
        created_at: "2026-10-19T19:50:00.000Z",
        customer_id: "client-2",
        auth_user_id: "user-jonas",
        summary: "   ",
      }),
      gesture({
        id: "staff-browse",
        created_at: "2026-10-19T19:45:00.000Z",
        customer_id: "client-1",
        auth_user_id: "user-agent",
        summary: "A ouvert l’accueil pour l’agence",
      }),
      gesture({
        id: "agent-own",
        created_at: "2026-10-19T19:46:00.000Z",
        customer_id: "staff-customer",
        auth_user_id: "user-agent",
        summary: "A ouvert l’accueil",
      }),
      gesture({
        id: "yesterday-open",
        created_at: "2026-10-18T15:58:00.000Z",
        summary: "A ouvert ses transactions",
      }),
    ],
  });

  assert.deepEqual(
    groups.map((group) => group.label),
    ["Aujourd’hui", "Hier"]
  );
  assert.deepEqual(
    groups[0].rows.map((row) => row.name),
    ["Jonas Keller", "Camille Morel"]
  );
  assert.equal(groups[0].rows[0].meta, "Actif à 21h37 (session déjà ouverte) · 3 gestes");
  assert.equal(groups[0].rows[0].href, "/admin/clients/client-2");
  assert.deepEqual(
    groups[0].rows[0].events.map((event) => `${event.time} ${event.text}`),
    [
      "17h58 A ouvert l’accueil",
      "21h35 A ouvert le séjour Tel-Aviv (TB-2026-0055)",
      "21h37 A ouvert ses pièces",
    ]
  );
  assert.equal(groups[0].rows[0].events[1].detail, "5 pages");
  assert.deepEqual(groups[0].rows[0].dossiers, [
    {
      id: "booking-1",
      href: "/admin/reservations/booking-1",
      label: "Tel-Aviv (TB-2026-0055)",
    },
  ]);
  assert.equal(groups[0].rows[1].meta, "Dernière connexion à 09h15 · 1 geste");
  assert.deepEqual(
    groups[0].rows[1].events.map((event) => event.text),
    ["Connexion · Lien magique", "A ouvert l’accueil"]
  );
  assert.equal(groups[1].rows.length, 1);
  assert.equal(groups[1].rows[0].name, "Camille Morel");
  assert.equal(groups[1].rows[0].meta, "Actif à 17h58 (session déjà ouverte) · 1 geste");
  assert.equal(groups[1].rows[0].events[0].text, "A ouvert ses transactions");
  assert.equal(JSON.stringify(groups).includes("Agence Martin"), false);
  assert.equal(JSON.stringify(groups).includes("pour l’agence"), false);
  assert.equal(JSON.stringify(groups).includes("Ouverture par l’agence"), false);
});

test("le tableau n’ouvre qu’aujourd’hui et hier, le reste se déplie", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [CAMILLE, JONAS],
    bookings: [],
    logins: [
      login({ id: "now", created_at: "2026-10-19T12:00:00.000Z" }),
      login({ id: "yesterday", created_at: "2026-10-18T12:00:00.000Z" }),
      login({ id: "older", created_at: "2026-10-17T12:00:00.000Z", customer_id: "client-2", auth_user_id: "user-jonas" }),
    ],
    activity: [],
  });
  const html = renderToStaticMarkup(createElement(ClientActivity, { groups, today: TODAY }));
  assert.match(html, /Aujourd’hui/);
  assert.match(html, /Hier/);
  assert.match(html, /Voir plus/);
  assert.match(html, /Voir moins/);
  assert.match(html, /Samedi 17 octobre/);
  const foldAt = html.indexOf("Voir plus");
  assert.match(html.slice(foldAt), /Samedi 17 octobre/);
  assert.doesNotMatch(html.slice(0, foldAt), /Samedi 17 octobre/);
  assert.match(html, /Recherches hôtels/);
});

test("le filtre Recherches hôtels ne garde que la rubrique, avec le nom dans la phrase", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [CAMILLE],
    bookings: [],
    logins: [login({ id: "now", created_at: "2026-10-19T08:00:00.000Z" })],
    activity: [
      gesture({
        id: "open-hotels",
        created_at: "2026-10-19T08:05:00.000Z",
        action: "view",
        path: "/mon-compte/hotels",
        summary: "A ouvert les hôtels",
      }),
      gesture({
        id: "search",
        created_at: "2026-10-19T08:06:00.000Z",
        action: "hotel_search",
        path: "/mon-compte/hotels",
        summary: "A cherché Mykonos, 12–19 juil., 2 adultes",
        detail: "14 hôtels · réel",
      }),
      gesture({
        id: "home",
        created_at: "2026-10-19T08:07:00.000Z",
        summary: "A ouvert l’accueil",
        path: "/mon-compte",
      }),
    ],
  });
  const hotel = filterHotelActivityFeed(groups);
  assert.equal(hotel.length, 1);
  assert.equal(hotel[0].rows.length, 1);
  assert.equal(hotel[0].rows[0].href, "/admin/clients/client-1");
  assert.equal(hotel[0].rows[0].meta, "2 gestes dans Hôtels");
  assert.deepEqual(
    hotel[0].rows[0].events.map((event) => event.text),
    [
      "Camille Morel a ouvert les hôtels",
      "Camille Morel a cherché Mykonos, 12–19 juil., 2 adultes",
    ]
  );
  assert.equal(hotel[0].rows[0].events[1].detail, "14 hôtels · réel");
  assert.equal(JSON.stringify(hotel).includes("A ouvert l’accueil"), false);
  assert.equal(JSON.stringify(hotel).includes("Connexion"), false);
});

test("le webhook SEPA de 3 h n’est pas une visite des paiements", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [CAMILLE],
    bookings: [],
    logins: [],
    activity: [
      gesture({
        id: "webhook",
        created_at: "2026-10-19T01:06:00.000Z",
        action: "pay_settled",
        summary: "A réglé l’encours société par prélèvement SEPA · 7 198,00 € · Paiement reçu",
        detail: "Paiement reçu",
        path: "pi:pi_3UYj4N",
      }),
      gesture({
        id: "real",
        created_at: "2026-10-19T16:00:00.000Z",
        summary: "A ouvert ses transactions",
        path: "/mon-compte/transactions",
      }),
    ],
  });
  const events = groups.flatMap((group) => group.rows.flatMap((row) => row.events.map((event) => event.text)));
  assert.deepEqual(events, ["A ouvert ses transactions"]);
  assert.equal(JSON.stringify(groups).includes("03h06"), false);
  assert.equal(JSON.stringify(groups).includes("A réglé"), false);
});

test("l’accueil montre la réservation autonome confirmée, pas seulement la demande", () => {
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [{ id: "client-1", first_name: "Jeremy", last_name: "Lellouche", auth_user_id: "user-jeremy" }],
    bookings: [],
    logins: [],
    activity: [
      gesture({
        id: "ask",
        created_at: "2026-10-19T10:00:00.000Z",
        action: "hotel_request",
        summary: "A envoyé une demande pour Sofitel Marrakech Palais Imperial, chambre Chambre deluxe",
        detail: "règlement par l’agence · réel",
        path: "/mon-compte/hotels",
      }),
      gesture({
        id: "booked",
        created_at: "2026-10-19T10:01:00.000Z",
        action: "hotel_booked",
        summary: "A réservé seul Sofitel Marrakech Palais Imperial — confirmé Little Emperors 3569ALH0636 · 663 €",
        detail: "réel",
        path: "/mon-compte/hotels",
      }),
      gesture({
        id: "card",
        created_at: "2026-10-19T10:02:00.000Z",
        action: "hotel_chain",
        summary: "Carte Pliant de l'agence créée pour le séjour de Jeremy Lellouche — Sofitel Marrakech Palais Imperial · 663 €",
        detail: "réel",
        path: "/admin/accueil",
      }),
    ],
  });
  const html = renderToStaticMarkup(
    createElement(ClientActivity, { groups, today: TODAY, initialOpen: [groups[0].rows[0].id] })
  );
  assert.match(html, /Jeremy Lellouche a envoyé une demande pour Sofitel Marrakech Palais Imperial/);
  assert.match(html, /Jeremy Lellouche a réservé seul Sofitel Marrakech Palais Imperial — confirmé Little Emperors 3569ALH0636 · 663 €/);
  assert.match(html, /Carte Pliant de l(?:'|&#x27;)agence créée pour le séjour de Jeremy Lellouche — Sofitel Marrakech Palais Imperial · 663 €/);
  assert.doesNotMatch(html, /a obtenu la carte Pliant/);
  assert.doesNotMatch(html, /\/mon-compte/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { departureLead, homeTripNotice, mergeHomeTripNotice, type HomeFlight } from "./home-trip-notice";

const BOOKING = "33132eb8-4701-407c-9931-60ba5488d4e4";

function leg(patch: Partial<HomeFlight> & Pick<HomeFlight, "startAt">): HomeFlight {
  return {
    bookingId: BOOKING,
    reference: "TB-2026-0075",
    endAt: null,
    details: { from: "CDG", to: "CUN" },
    endsOn: "2026-12-29",
    ...patch,
  };
}

const outbound = leg({
  startAt: "2026-12-15T13:25:00+00:00",
  endAt: "2026-12-15T17:57:00+00:00",
  details: { from: "CDG", to: "CUN", flight_number: "AF 650" },
});

const back = leg({
  startAt: "2026-12-28T21:00:00+00:00",
  endAt: "2026-12-29T12:30:00+00:00",
  details: { from: "CUN", to: "CDG", flight_number: "AF 651" },
});

const stale = {
  id: "stored-depart",
  title: "Départ demain",
  message: "Votre départ CDG → CUN est demain.",
  url: "/mon-compte/reservations/TB-2026-0075",
  createdAt: "2026-12-14T07:08:17.454Z",
  idempotencyKey: `travel:depart:${BOOKING}:2026-12-15`,
  bookingId: BOOKING,
};

test("départ demain : le jour civil de l’aéroport, tant que le vol n’est pas parti", () => {
  const now = new Date("2026-12-14T09:00:00.000Z");
  const card = homeTripNotice({ now, flights: [outbound, back] });
  assert.equal(card?.title, "Départ demain");
  assert.equal(card?.body, "Votre départ CDG → CUN est demain.");
  assert.equal(departureLead(outbound.startAt, outbound.details, now), "tomorrow");
});

test("départ aujourd’hui : pas « demain » le matin du vol", () => {
  const now = new Date("2026-12-15T07:00:00.000Z");
  const card = homeTripNotice({
    now,
    flights: [outbound],
    transfers: [{ bookingId: BOOKING, title: "Maison", startAt: "2026-12-15T10:30:00+00:00" }],
  });
  assert.equal(card?.title, "Départ aujourd’hui");
  assert.match(card?.body || "", /CDG → CUN est aujourd’hui/);
  assert.match(card?.body || "", /Maison/);
  assert.match(card?.body || "", /10h30/);
  assert.equal(card?.body.includes("demain"), false);
});

test("vol déjà parti, séjour en cours : Voyage en cours, avec la date du retour", () => {
  const now = new Date("2026-12-16T08:00:00.000Z");
  const card = homeTripNotice({ now, flights: [outbound, back] });
  assert.equal(card?.title, "Voyage en cours");
  assert.equal(card?.body, "Votre retour CUN → CDG est le 28 décembre.");
  assert.equal(card?.body.includes("demain"), false);
  const shown = mergeHomeTripNotice([stale], card, now);
  assert.equal(shown[0]?.title, "Voyage en cours");
  assert.equal(
    shown.some((notice) => notice.title === "Départ demain"),
    false
  );
});

test("séjour terminé : plus de carte de départ", () => {
  const now = new Date("2026-12-29T15:00:00.000Z");
  const card = homeTripNotice({ now, flights: [outbound, back] });
  assert.equal(card, null);
  const shown = mergeHomeTripNotice([stale], card, now);
  assert.equal(shown.length, 0);
});

test("un vol dans plusieurs jours ne devient ni « demain » ni « dans N jours »", () => {
  const now = new Date("2026-12-10T09:00:00.000Z");
  const card = homeTripNotice({ now, flights: [outbound, back] });
  assert.equal(card, null);
  assert.equal(departureLead(outbound.startAt, outbound.details, now), "later");
  const stored = {
    ...stale,
    id: "dans",
    title: "Départ dans 5 jours",
    message: "Votre départ CDG → CUN est dans 5 jours.",
  };
  const shown = mergeHomeTripNotice([stored], card, now);
  assert.equal(shown.length, 0);
});

test("soirée UTC−5 : le jour est celui de Cancún, pas le lendemain de Paris", () => {
  const evening = leg({
    startAt: "2026-12-28T21:00:00-05:00",
    endAt: "2026-12-29T12:30:00+01:00",
    details: { from: "CUN", to: "CDG" },
    endsOn: null,
  });
  const stillAhead = new Date("2026-12-29T00:30:00.000Z");
  assert.equal(departureLead(evening.startAt, evening.details, stillAhead), "today");
  const today = homeTripNotice({ now: stillAhead, flights: [evening] });
  assert.equal(today?.title, "Départ aujourd’hui");
  assert.equal(today?.body.includes("demain"), false);

  const parisAlreadyNext = new Date("2026-12-28T03:00:00.000Z");
  assert.equal(departureLead(evening.startAt, evening.details, parisAlreadyNext), "tomorrow");
  const tomorrow = homeTripNotice({ now: parisAlreadyNext, flights: [evening] });
  assert.equal(tomorrow?.title, "Départ demain");
  assert.match(tomorrow?.body || "", /CUN → CDG est demain/);
});

test("le retour déjà parti ne redevient pas un départ demain", () => {
  const now = new Date("2026-12-29T03:00:00.000Z");
  const card = homeTripNotice({ now, flights: [outbound, back] });
  assert.equal(card?.title, "Voyage en cours");
  assert.equal(card?.body, "Votre vol CUN → CDG atterrit aujourd’hui.");
  assert.equal(card?.body.includes("demain"), false);
});

test("les chiffres +00 d’un vol de Cancún restent l’heure locale", () => {
  const now = new Date("2026-12-29T00:30:00.000Z");
  assert.equal(departureLead(back.startAt, back.details, now), "today");
  assert.equal(homeTripNotice({ now, flights: [back] })?.title, "Départ aujourd’hui");
});

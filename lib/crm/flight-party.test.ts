import assert from "node:assert/strict";
import test from "node:test";
import { ticketTravelerFaces } from "./document-passengers";
import {
  flightPartyShortfall,
  flightPartySourcesFromExtract,
  flightPassengerDetails,
  missingFlightTicketNames,
  planFlightPartyRepair,
  withFlightPartyPassengers,
} from "./flight-party";
import type { MatchableItem } from "./item-match";

const outbound: MatchableItem = {
  kind: "flight",
  confirmation_ref: "X453NW",
  start_at: "2026-12-15T13:10:00",
  title: "Paris → Cancún",
  details: {
    airline: "Air France",
    flight_number: "AF650",
    from: "CDG",
    to: "CUN",
    cabin: "Economy",
    pnr: "X453NW",
    passengers: [{ first_name: "Eden", last_name: "Boukris" }],
    ticket_count: 1,
  },
};

function mail(first: string, flight = "AF650", from = "CDG", to = "CUN", start = "2026-12-15T13:10:00") {
  return {
    travelers: [{ first_name: first, last_name: "Boukris" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: start,
        details: { flight_number: flight, from, to, pnr: "X453NW", cabin: "Economy" },
      },
    ],
  };
}

const travelers = ["Benjamin", "Victoria", "Eden", "Eliott"].map((first) => ({
  first_name: first,
  last_name: "Boukris",
}));

test("les billets du même vol s’ajoutent à la carte, avec la classe", () => {
  const sources = ["Eden", "Victoria", "Eliott", "Benjamin"].flatMap((first) => flightPartySourcesFromExtract(mail(first)));
  const details = flightPassengerDetails(outbound, sources);
  const faces = ticketTravelerFaces(details);
  assert.deepEqual(
    faces.map((person) => person.name),
    ["Eden Boukris", "Victoria Boukris", "Eliott Boukris", "Benjamin Boukris"]
  );
  assert.equal(faces.every((person) => person.detail === "Economy"), true);
  assert.deepEqual(
    missingFlightTicketNames({
      travelers,
      passengers: (details.passengers as { first_name: string; last_name: string }[]) || [],
      flight: outbound,
      sources,
    }),
    []
  );
  assert.equal(details.ticket_count, 1);
});

test("un passager du dossier sans billet pour ce vol n’est pas affiché comme présent", () => {
  const sources = flightPartySourcesFromExtract(mail("Eden"));
  const details = flightPassengerDetails(outbound, sources);
  const faces = ticketTravelerFaces(details);
  assert.deepEqual(faces.map((person) => person.name), ["Eden Boukris"]);
  assert.deepEqual(
    missingFlightTicketNames({
      travelers,
      passengers: (details.passengers as { first_name: string; last_name: string }[]) || [],
      flight: outbound,
      sources,
    }),
    []
  );
});

test("le retour ne prend pas l’aller, le même vol le même jour si, même avec un autre PNR", () => {
  const sources = flightPartySourcesFromExtract({
    travelers: [{ first_name: "Victoria", last_name: "Boukris" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "AUTREP",
        start_at: "2026-12-15T13:10:00",
        details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "AUTREP", cabin: "Economy" },
      },
    ],
  });
  const retour: MatchableItem = {
    ...outbound,
    start_at: "2026-12-28T21:00:00",
    details: { ...outbound.details, flight_number: "AF651", from: "CUN", to: "CDG", passengers: [{ first_name: "Eden", last_name: "Boukris" }] },
  };
  const sameDay = ticketTravelerFaces(flightPassengerDetails(outbound, sources)).map((person) => person.name);
  assert.equal(sameDay.includes("Victoria Boukris"), true);
  assert.equal(sameDay.filter((name) => name === "Victoria Boukris").length, 1);
  assert.equal(ticketTravelerFaces(flightPassengerDetails(retour, sources)).some((person) => person.name.startsWith("Victoria")), false);
  const returnMail = flightPartySourcesFromExtract(mail("Victoria", "651", "CUN", "CDG", "2026-12-28T21:00:00"));
  const back = ticketTravelerFaces(flightPassengerDetails(retour, returnMail));
  assert.equal(back.some((person) => person.name.startsWith("Victoria")), true);
  assert.equal(back.find((person) => person.name.startsWith("Victoria"))?.detail, "Economy");
});

test("le siège et le numéro de billet restent sur la personne qui les a", () => {
  const sources = flightPartySourcesFromExtract({
    travelers: [{ first_name: "Victoria", last_name: "Boukris", ticket_number: "0572123456789", seat: "14A" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: "2026-12-15T13:10:00",
        details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "X453NW", cabin: "Economy" },
      },
    ],
  });
  const shown = withFlightPartyPassengers([outbound], sources)[0];
  const faces = ticketTravelerFaces(shown?.details);
  assert.equal(faces.find((person) => person.name.startsWith("Eden"))?.detail, "Economy");
  assert.equal(faces.find((person) => person.name.startsWith("Victoria"))?.detail, "14A · Economy · 0572123456789");
});

test("l’ordre des mails ne change pas la liste et ne crée pas de doublon", () => {
  const victoria = flightPartySourcesFromExtract(mail("Victoria"));
  const benjamin = flightPartySourcesFromExtract(mail("Benjamin"));
  const eliott = flightPartySourcesFromExtract(mail("Eliott"));
  const names = (sources: ReturnType<typeof flightPartySourcesFromExtract>) =>
    ticketTravelerFaces(flightPassengerDetails(outbound, sources)).map((person) => person.name);
  const forward = names([...victoria, ...benjamin, ...eliott, ...victoria]).sort();
  const backward = names([...eliott, ...benjamin, ...victoria]).sort();
  assert.deepEqual(forward, backward);
  assert.equal(forward.filter((name) => name === "Benjamin Boukris").length, 1);
  const repair = planFlightPartyRepair([{ ...outbound, id: "vol-1" }], [...eliott, ...victoria, ...benjamin]);
  assert.equal(repair.length, 1);
  assert.equal(repair[0]?.added, 3);
  assert.equal(repair[0]?.details.ticket_count, 1);
  assert.equal(repair[0]?.details.passengers && Array.isArray(repair[0].details.passengers) && repair[0].details.passengers.length, 4);
  const again = planFlightPartyRepair(
    [{ ...outbound, id: "vol-1", details: repair[0]?.details }],
    [...eliott, ...victoria, ...benjamin]
  );
  assert.equal(again.length, 0);
  assert.equal(planFlightPartyRepair([{ ...outbound, id: "annule", lifecycle: "cancelled" }], [...eliott]).length, 0);
});

test("une alerte dit que la carte a moins de passagers que de billets du dossier", () => {
  const sources = ["Eden", "Victoria", "Eliott", "Benjamin"].flatMap((first) => flightPartySourcesFromExtract(mail(first)));
  const gap = flightPartyShortfall(outbound, sources, travelers);
  assert.equal(gap?.stored, 1);
  assert.equal(gap?.ticketed, 4);
  assert.match(gap?.reason || "", /La carte liste 1 passager/);
  assert.match(gap?.reason || "", /4 voyageurs du dossier ont un billet/);
  assert.match(gap?.reason || "", /Victoria Boukris/);
  assert.equal((gap?.reason || "").includes("057"), false);
  const filled = flightPassengerDetails(outbound, sources);
  assert.equal(flightPartyShortfall({ ...outbound, details: filled }, sources, travelers), null);
});

test("un code compagnie, un titre ou un mot de mail n’est pas ajouté", () => {
  const sources = flightPartySourcesFromExtract({
    travelers: [
      { first_name: "Eden", last_name: "Boukris" },
      { first_name: "Zlfjin", last_name: "Af" },
      { first_name: "Flt", last_name: "End" },
      { first_name: "Cancellation", last_name: "Reroute" },
      { first_name: "Monsieur", last_name: "Boukris" },
      { first_name: "Benjaminmr", last_name: "Boukris" },
      { first_name: "Victoria", last_name: "" },
    ],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: "2026-12-15T13:10:00",
        details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "X453NW", cabin: "Economy" },
      },
    ],
  });
  const names = ticketTravelerFaces(flightPassengerDetails(outbound, sources)).map((person) => person.name);
  assert.deepEqual(names, ["Eden Boukris", "Benjamin Boukris"]);
});

const lisaId = "d354bcaa";

test("un voyageur coché dont le nom d’usage est sur le billet n’est pas un billet manquant", () => {
  const names = missingFlightTicketNames({
    travelers: [
      { first_name: "Lisa Sabine", last_name: "Garnek", companion_id: lisaId },
      { first_name: "Paul", last_name: "Martin", is_account_holder: true },
    ],
    passengers: [{ first_name: "Lisa Sabine", last_name: "Albilia" }],
    partyKeys: [`companion:${lisaId}`],
    aliases: {
      companions: [
        { id: lisaId, first_name: "Lisa Sabine", last_name: "Garnek ep ALBILIA", usage_name: "Albilia" },
      ],
      identityDocs: [
        {
          doc_type: "passport",
          companion_id: lisaId,
          first_name: "Lisa Sabine",
          last_name: "Garnek",
          usage_name: "Albilia",
        },
      ],
    },
  });
  assert.deepEqual(names, []);
});

test("un voyageur non coché sur une carte qui a des party_keys n’est pas un billet manquant", () => {
  const names = missingFlightTicketNames({
    travelers: [
      { first_name: "Lisa Sabine", last_name: "Garnek", companion_id: lisaId },
      { first_name: "Paul", last_name: "Martin", is_account_holder: true },
    ],
    passengers: [{ first_name: "Paul", last_name: "Martin" }],
    partyKeys: ["holder"],
  });
  assert.deepEqual(names, []);
});

test("une carte sans passager donne une seule alerte, pas une par voyageur", () => {
  const names = missingFlightTicketNames({
    travelers: [
      { first_name: "Lisa Sabine", last_name: "Garnek", companion_id: lisaId },
      { first_name: "Paul", last_name: "Martin", is_account_holder: true },
    ],
    passengers: [],
    partyKeys: [`companion:${lisaId}`, "holder"],
  });
  assert.deepEqual(names, ["noms des passagers non lus"]);
});

test("Penalties Apply Non-Endo n’est jamais un passager", () => {
  const card: MatchableItem = {
    ...outbound,
    details: {
      ...outbound.details,
      passengers: [
        { first_name: "Penalties", last_name: "Apply" },
        { first_name: "Non-Endo", last_name: "Nonref" },
        { first_name: "Eden", last_name: "Boukris" },
      ],
    },
  };
  const sources = flightPartySourcesFromExtract({
    travelers: [
      { first_name: "Penalties Apply", last_name: "Non-Endo" },
      { first_name: "Eden", last_name: "Boukris" },
    ],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: "2026-12-15T13:10:00",
        details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "X453NW" },
      },
    ],
  });
  const names = ticketTravelerFaces(flightPassengerDetails(card, sources)).map((person) => person.name);
  assert.deepEqual(names, ["Eden Boukris"]);
  assert.equal(names.some((name) => /penalt|endo|nonref|apply/i.test(name)), false);
});

test("un voyageur coché absent sous toutes ses variantes reste signalé", () => {
  const names = missingFlightTicketNames({
    travelers: [
      { first_name: "Lisa Sabine", last_name: "Garnek", companion_id: lisaId },
      { first_name: "Paul", last_name: "Martin", is_account_holder: true },
    ],
    passengers: [{ first_name: "Paul", last_name: "Martin" }],
    partyKeys: [`companion:${lisaId}`, "holder"],
    aliases: {
      companions: [{ id: lisaId, first_name: "Lisa Sabine", last_name: "Garnek", usage_name: "Albilia" }],
    },
  });
  assert.deepEqual(names, ["Lisa Garnek"]);
});

test("un voyageur nommé par un mail qui couvre le vol, absent de la carte, reste signalé", () => {
  const revised: MatchableItem = {
    ...outbound,
    details: {
      ...outbound.details,
      passengers_revised: true,
      passengers: [{ first_name: "Eden", last_name: "Boukris" }],
    },
  };
  const sources = flightPartySourcesFromExtract(mail("Victoria"));
  const names = missingFlightTicketNames({
    travelers,
    passengers: (revised.details?.passengers as { first_name: string; last_name: string }[]) || [],
    flight: revised,
    sources,
  });
  assert.deepEqual(names, ["Victoria Boukris"]);
  const gap = flightPartyShortfall(revised, sources, travelers);
  assert.equal(gap?.missing.includes("Victoria Boukris"), true);
  assert.equal(gap?.missing.includes("Benjamin Boukris"), false);
});

test("une liste de passagers déjà révisée n’est pas rouverte par un ancien mail", () => {
  const revised: MatchableItem = {
    ...outbound,
    details: {
      ...outbound.details,
      passengers_revised: true,
      passengers: [{ first_name: "Eden", last_name: "Boukris" }],
    },
  };
  const faces = ticketTravelerFaces(flightPassengerDetails(revised, flightPartySourcesFromExtract(mail("Benjamin"))));
  assert.deepEqual(faces.map((person) => person.name), ["Eden Boukris"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  carClientFacts,
  clientSafeSupplier,
  hotelConfirmationRef,
  hotelHolderName,
  hotelReservationLine,
  mapsSearchHref,
  normalizeCardDetails,
  transferClientFacts,
} from "./card-fields";

test("un transfert en clés françaises se lit comme un transfert en anglais", () => {
  const facts = transferClientFacts({
    confirmation_ref: "SH2612135FBB",
    supplier: "Cancun Airport Transportation",
    details: {
      vol: "AF650 (Air France), suivi du vol par le chauffeur",
      note: "Suivi du chauffeur en direct via le lien MyTrip du mail de confirmation",
      depart: "Aéroport international de Cancún (CUN)",
      arrivee: "Fairmont Mayakoba",
      vehicule: "Van privé Premium",
      assistance: "+1 (305) 529-3806 · bookings@example.com",
      nom_reservation: "M. Benjamin BOUKRIS",
      pancarte: "BOUKRIS",
    },
  });
  assert.equal(facts.pickup, "Aéroport international de Cancún (CUN)");
  assert.equal(facts.dropoff, "Fairmont Mayakoba");
  assert.equal(facts.vehicle, "Van privé Premium");
  assert.match(facts.flight, /AF650/);
  assert.equal(facts.sign, "BOUKRIS");
  assert.equal(facts.phone, "+1 (305) 529-3806");
  assert.equal(facts.holder, "M. Benjamin BOUKRIS");
  assert.equal(facts.confirmation, "SH2612135FBB");
});

test("la location montre la consigne, la restitution et le conducteur déjà en base", () => {
  const facts = carClientFacts({
    supplier: "Expedia TAAP",
    confirmation_ref: "1209347615",
    details: {
      pickup: "Palma de Majorque (PMI)",
      dropoff: "Palma de Majorque (PMI)",
      pickup_note: "Comptoir de l’agence et voiture dans le terminal",
      driver: "David El Nouchi",
      notes: "Remboursement à 100 % jusqu’à 48 heures avant la prise en charge.",
    },
  });
  assert.equal(facts.pickupNote, "Comptoir de l’agence et voiture dans le terminal");
  assert.equal(facts.dropoff, "Palma de Majorque (PMI)");
  assert.equal(facts.driver, "David El Nouchi");
  assert.equal(facts.renter, "");
  assert.equal(facts.confirmation, "1209347615");
  assert.match(facts.notes, /Remboursement/);
});

test("la carte hôtel cite le titulaire et la confirmation, sans inventer", () => {
  assert.equal(
    hotelReservationLine({
      confirmation_ref: "A573ALE0504;QVFPGWRW",
      details: { guests: "Benjamin Boukris, Victoria Boukris", source_family: "little_emperors" },
    }),
    "Réservation au nom de Benjamin Boukris, Victoria Boukris · Réf. A573ALE0504 · QVFPGWRW"
  );
  assert.equal(hotelHolderName({ details: { guests: "2 adultes, 2 enfants" } }), "");
  assert.equal(hotelConfirmationRef({ confirmation_ref: null, details: {} }), "");
  assert.equal(hotelReservationLine({ confirmation_ref: null, details: {} }), "");
});

test("une note interne et un grossiste restent hors de la carte client", () => {
  assert.equal(clientSafeSupplier("Little Emperors"), "");
  assert.equal(clientSafeSupplier("RateHawk"), "");
  assert.equal(clientSafeSupplier("Expedia TAAP"), "");
  assert.equal(clientSafeSupplier("SIXT"), "SIXT");
  const facts = carClientFacts({
    supplier: "SIXT",
    details: { notes: "INTERNE : tarif direct sans commission" },
  });
  assert.equal(facts.notes, "");
  assert.equal(facts.renter, "SIXT");
});

test("la normalisation recopie les clés françaises sans écraser l’anglais", () => {
  const transfer = normalizeCardDetails("transfer", {
    depart: "CUN",
    arrivee: "Mayakoba",
    vehicule: "Van",
    pickup: "Aéroport",
  });
  assert.equal(transfer.pickup, "Aéroport");
  assert.equal(transfer.dropoff, "Mayakoba");
  assert.equal(transfer.vehicle, "Van");
  const flight = normalizeCardDetails("flight", { from: "ORY", to: "PMI", bagages: "1 bagage cabine" });
  assert.equal(flight.baggage, "1 bagage cabine");
  assert.equal(flight.departure_timezone, "Europe/Paris");
  assert.equal(flight.arrival_timezone, "Europe/Madrid");
});

test("l’itinéraire Maps n’est proposé que si le lieu est écrit", () => {
  assert.equal(mapsSearchHref(""), "");
  assert.match(mapsSearchHref("Carrer de Serra 4, Sóller"), /google\.com\/maps\/search/);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  expandInternalDuplicateHids,
  isInternalProviderDuplicate,
  parseHotelAddress,
  physicallyColocated,
  sameNormalizedAddress,
} from "./hotel-providers/internal-duplicate";
import { hotelMatchRefusal } from "./hotel-providers/matching";

const nestroy = {
  name: "IMLAUER Hotel Nestroy Wien",
  city: "Vienna",
  address: "Rotensterngasse 12",
  lat: 48.21642,
  lng: 16.38651,
};

const imlauer = {
  name: "Hotel Imlauer Vienna",
  city: "Vienna",
  address: "Rotensterngasse 10-12",
  lat: 48.216438,
  lng: 16.38651,
};

test("Rotensterngasse 12 et 10-12 sont la même adresse normalisée", () => {
  const left = parseHotelAddress("Rotensterngasse 12, 1020 Wien", "Vienna");
  const right = parseHotelAddress("Rotensterngasse 10-12", "Vienna");
  assert.equal(left?.street, "rotensterngasse");
  assert.equal(right?.street, "rotensterngasse");
  assert.equal(sameNormalizedAddress("Rotensterngasse 12", "Rotensterngasse 10-12", "Vienna", "Vienna"), true);
  assert.equal(sameNormalizedAddress("Mariahilfer Str. 80", "Mariahilfer Strasse 80", "Vienna", "Vienna"), true);
});

test("Imlauer Nestroy et Hotel Imlauer Vienna sont un doublon interne", () => {
  assert.equal(hotelMatchRefusal(nestroy, imlauer), null);
  assert.equal(physicallyColocated(nestroy, imlauer), true);
  assert.equal(isInternalProviderDuplicate(nestroy, imlauer), true);
});

test("le nom seul sans lieu ne fusionne pas", () => {
  assert.equal(
    isInternalProviderDuplicate(
      { name: nestroy.name, city: "Vienna" },
      { name: imlauer.name, city: "Vienna" }
    ),
    false
  );
});

test("Novotel et ibis, Marriott et JW Marriott, hôtel et résidence restent distincts", () => {
  const same = { city: "Vienna", address: "Hauptbahnhof 1", lat: 48.185, lng: 16.377 };
  assert.equal(
    isInternalProviderDuplicate(
      { ...same, name: "Novotel Wien Hauptbahnhof" },
      { ...same, name: "ibis Wien Hauptbahnhof", lat: 48.18509 }
    ),
    false
  );
  assert.equal(
    isInternalProviderDuplicate(
      { ...same, name: "Marriott Vienna" },
      { ...same, name: "JW Marriott Vienna", lat: 48.18509 }
    ),
    false
  );
  assert.equal(
    isInternalProviderDuplicate(
      { name: "King David Hotel", city: "Jerusalem", address: "23 King David Street", lat: 31.774, lng: 35.222 },
      { name: "King David Residence", city: "Jerusalem", address: "23 King David Street", lat: 31.77404, lng: 35.222 }
    ),
    false
  );
});

test("l’ancien nom Imlauer Nestroy ramène le doublon Hotel Imlauer Vienna", () => {
  const expanded = expandInternalDuplicateHids(
    [{ hid: 7815230, ...nestroy }],
    [
      { hid: 7815230, ...nestroy },
      { hid: 7446000, ...imlauer },
      {
        hid: 11,
        name: "ibis Wien Hauptbahnhof",
        city: "Vienna",
        address: "Rotensterngasse 12",
        lat: nestroy.lat,
        lng: nestroy.lng,
      },
      {
        hid: 12,
        name: "Novotel Wien Hauptbahnhof",
        city: "Vienna",
        address: "Rotensterngasse 10-12",
        lat: nestroy.lat,
        lng: nestroy.lng,
      },
      {
        hid: 13,
        name: "King David Residence",
        city: "Vienna",
        address: "Rotensterngasse 12",
        lat: nestroy.lat,
        lng: nestroy.lng,
      },
      {
        hid: 14,
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Mariahilfer Strasse 80",
        lat: nestroy.lat + 0.003,
        lng: nestroy.lng,
      },
    ]
  );
  assert.deepEqual(expanded, [7815230, 7446000]);
});

test("les mots génériques seuls, ou le même nom trop loin, ne fusionnent pas", () => {
  assert.equal(
    isInternalProviderDuplicate(
      { name: "Grand Hotel Wien", city: "Vienna", address: "Karntner Ring 9", lat: 48.201, lng: 16.371 },
      { name: "Grand Hotel Mercure Biedermeier Wien", city: "Vienna", address: "Karntner Ring 8", lat: 48.20113, lng: 16.371 }
    ),
    false
  );
  assert.equal(
    isInternalProviderDuplicate(
      { name: "Hotel Wien", city: "Vienna", address: "Karntner Ring 9", lat: 48.201, lng: 16.371 },
      { name: "City Hotel Wien", city: "Vienna", address: "Karntner Ring 8", lat: 48.20113, lng: 16.371 }
    ),
    false
  );
  assert.equal(
    isInternalProviderDuplicate(nestroy, {
      ...imlauer,
      address: "Mariahilfer Strasse 80",
      lat: nestroy.lat + 0.003,
    }),
    false
  );
});

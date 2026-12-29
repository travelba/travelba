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

const criviShort = {
  name: "Crivi's Hotel",
  city: "Milan",
  address: "Corso di Porta Vigentina, 46, Milan",
  lat: 45.452972,
  lng: 9.196165,
};

const criviLong = {
  name: "Hotel Crivi's",
  city: "Milan",
  address: "Corso di Porta Vigentina, 46 , Milan , Mi , IT , 20122, Milan",
  lat: 45.45295,
  lng: 9.196285,
};

test("les codes région et pays en fin d’adresse RateHawk sortent de la rue", () => {
  const short = parseHotelAddress(criviShort.address, "Milan");
  const long = parseHotelAddress(criviLong.address, "Milan");
  assert.equal(short?.street, "corso di porta vigentina");
  assert.equal(long?.street, "corso di porta vigentina");
  assert.equal(short?.start, 46);
  assert.equal(long?.start, 46);
  assert.equal(sameNormalizedAddress(criviShort.address, criviLong.address, "Milan", "Milan"), true);
  assert.equal(parseHotelAddress("Rue de la Paix 12, Paris", "Paris")?.street, "rue de la paix");
});

test("Crivi's Hotel et Hotel Crivi's sont un doublon interne", () => {
  assert.equal(hotelMatchRefusal(criviShort, criviLong), null);
  assert.equal(physicallyColocated(criviShort, criviLong), true);
  assert.equal(isInternalProviderDuplicate(criviShort, criviLong), true);
});

test("Four Seasons George V et Prince de Galles restent distincts", () => {
  const george = {
    name: "Four Seasons George V Hotel",
    city: "Paris",
    address: "Avenue George V 31, Paris",
    lat: 48.868744,
    lng: 2.300932,
  };
  const galles = {
    name: "Prince de Galles, a Luxury Collection Hotel, Paris",
    city: "Paris",
    address: "Avenue George V 33, Paris",
    lat: 48.869102,
    lng: 2.300798,
  };
  assert.equal(isInternalProviderDuplicate(george, galles), false);
});

test("SIRO One Za'abeel et One&Only One Za'abeel restent distincts", () => {
  const siro = {
    name: "SIRO One Za'abeel",
    city: "Dubai",
    address: "Za'abeel Street, Zabeel 1, Dubaï",
    lat: 25.22773,
    lng: 55.29099,
  };
  const one = {
    name: "One&Only One Za'abeel",
    city: "Dubai",
    address: "Za'abeel Street, Za'abeel 1, Dubaï",
    lat: 25.22791,
    lng: 55.29116,
  };
  assert.equal(physicallyColocated(siro, one), false);
  assert.equal(isInternalProviderDuplicate(siro, one), false);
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

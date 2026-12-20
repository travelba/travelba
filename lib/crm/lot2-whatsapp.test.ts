import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LOT2_DEFAULT_SIDS,
  LOT2_SIGNATURE,
  arriveeVeilleVariables,
  carnetPretVariables,
  hotelArrivalParagraph,
  lot2Preview,
  resolveLot2Sid,
  trainDepartH24Variables,
  volAlerteVariables,
  volDepartH24Variables,
} from "./lot2-whatsapp";

test("les cinq SID Twilio sont les valeurs par défaut", () => {
  assert.equal(LOT2_DEFAULT_SIDS.carnet_pret, "HXe6039f050644b99f6c51e798f80b86da");
  assert.equal(LOT2_DEFAULT_SIDS.vol_depart_h24, "HXa9fc38ddec3ea9a24b6be20afa0bbd2d");
  assert.equal(LOT2_DEFAULT_SIDS.train_depart_h24, "HX80aba1cf3f1eebbcd17317a9d5ff25cc");
  assert.equal(LOT2_DEFAULT_SIDS.arrivee_veille_consolide, "HX15ca4aa16aebb2a406ed889e41fde065");
  assert.equal(LOT2_DEFAULT_SIDS.vol_alerte_temps_reel, "HX42c43fd6e767d7212420b45de6e1d452");
});

test("carnet_pret porte le jeton du lien /v/, pas l’URL entière", () => {
  const variables = carnetPretVariables({ firstName: "Camille Martin", destination: "Lyon", token: "ABCD2345" });
  assert.deepEqual(variables, { "1": "Camille", "2": "Lyon", "3": "ABCD2345" });
  const preview = lot2Preview("carnet_pret", variables!);
  assert.match(preview || "", /https:\/\/travelba\.fr\/v\/ABCD2345/);
  assert.equal(preview?.trimEnd().endsWith(LOT2_SIGNATURE), true);
  assert.equal(carnetPretVariables({ firstName: "Camille", destination: "Lyon", token: "https://travelba.fr/v/ABCD2345" }), null);
});

test("vol_depart_h24 et train_depart_h24 ont huit variables, média en 8", () => {
  const vol = volDepartH24Variables({
    firstName: "Camille",
    flight: "AF1620",
    departClock: "10h00",
    departPlace: "CDG · 2E",
    arrivePlace: "Tel Aviv",
    arriveClock: "15h10",
    reference: "ABC123",
    mediaPath: "jeton/Billet.pdf",
  });
  assert.equal(vol?.["8"], "jeton/Billet.pdf");
  assert.equal(vol?.["2"], "AF1620");
  const train = trainDepartH24Variables({
    firstName: "Camille",
    train: "TGV 6941",
    departClock: "12h46",
    departStation: "Paris Gare de Lyon",
    arriveStation: "Chambéry",
    arriveClock: "15h36",
    reference: "XY12",
    mediaPath: "jeton/Billet-train.pdf",
  });
  assert.equal(Object.keys(train || {}).length, 8);
  assert.equal(volDepartH24Variables({
    firstName: "Camille",
    flight: "AF1620",
    departClock: "10h00",
    departPlace: "CDG",
    arrivePlace: "TLV",
    arriveClock: "",
    reference: "",
    mediaPath: "https://example.com/x.pdf",
  }), null);
});

test("arrivee_veille_consolide et vol_alerte_temps_reel suivent les variables Meta", () => {
  const hotel = hotelArrivalParagraph({
    hotel: "Villa Florentine",
    reservation: "ABC123",
    breakfast: "inclus",
    precheckinUrl: "https://hotel.example/checkin",
  });
  assert.match(hotel, /petit-déjeuner inclus/);
  assert.match(hotel, /Pré-check-in/);
  const arrivee = arriveeVeilleVariables({
    firstName: "Camille",
    destination: "Lyon",
    hotelParagraph: hotel,
    practicalParagraph: "Navette à 18 h.",
    token: "ABCD2345",
  });
  assert.equal(arrivee?.["5"], "ABCD2345");
  const alerte = volAlerteVariables({
    firstName: "Camille",
    flight: "AF1620",
    route: "CDG → TLV",
    reason: "Retard de 25 minutes",
    estimated: "13 h 15",
    place: "Terminal 2E · Porte K42",
  });
  assert.equal(alerte?.["4"], "Retard de 25 minutes");
  assert.equal(lot2Preview("vol_alerte_temps_reel", alerte!)?.includes(LOT2_SIGNATURE), true);
});

test("un modèle encore pending chez Meta ne part pas", async () => {
  const sid = await resolveLot2Sid(
    "vol_depart_h24",
    async () => null,
    async () => false
  );
  assert.equal(sid, null);
  const ready = await resolveLot2Sid(
    "vol_depart_h24",
    async () => null,
    async (value) => value === LOT2_DEFAULT_SIDS.vol_depart_h24
  );
  assert.equal(ready, LOT2_DEFAULT_SIDS.vol_depart_h24);
});

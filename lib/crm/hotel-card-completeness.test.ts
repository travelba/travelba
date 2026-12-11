import assert from "node:assert/strict";
import test from "node:test";
import { hotelCardCompleteness, hotelsACompleter, repeatedPostalCode } from "./hotel-card-completeness";

const PHOTO = "https://proj.supabase.co/storage/v1/object/public/hotel-photos/regnum/facade.jpg";

test("une adresse au code postal répété est signalée, avec le pays manquant", () => {
  assert.equal(repeatedPostalCode("2770, Asanitsa 2770, Bansko"), "2770");
  assert.equal(repeatedPostalCode("Via Gesù 6/8, 20121 Milan"), "");
  const check = hotelCardCompleteness({
    id: "97748f91-a140-4570-93d6-e6f673623aef",
    kind: "hotel",
    title: "Regnum Bansko Mountain Resort",
    start_at: "2027-03-10T16:00:00+00:00",
    end_at: "2027-03-14T11:00:00+00:00",
    lifecycle: "active",
    details: {
      hotel_name: "Regnum Bansko Mountain Resort",
      city: "Bansko",
      address: "2770, Asanitsa 2770, Bansko",
      website: "https://www.regnumbansko.com/",
      photos: [{ url: PHOTO, kind: "hotel" }],
    },
  });
  assert.equal(check?.complet, false);
  assert.deepEqual(
    check?.champs.map((row) => row.champ),
    ["adresse", "pays"]
  );
  assert.match(check?.champs[0]?.message || "", /2770/);
  const gaps = hotelsACompleter([
    {
      id: "97748f91-a140-4570-93d6-e6f673623aef",
      kind: "hotel",
      title: "Regnum Bansko Mountain Resort",
      start_at: "2027-03-10T16:00:00+00:00",
      end_at: "2027-03-14T11:00:00+00:00",
      details: {
        hotel_name: "Regnum Bansko Mountain Resort",
        city: "Bansko",
        address: "2770, Asanitsa 2770, Bansko",
        photos: [{ url: PHOTO }],
      },
    },
    { kind: "flight", title: "Sofia" },
  ]);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0]?.carte_id, "97748f91-a140-4570-93d6-e6f673623aef");
});

test("une carte hôtel complète ne signale rien", () => {
  const check = hotelCardCompleteness({
    kind: "hotel",
    title: "Four Seasons Hotel Milano",
    start_at: "2026-06-01T15:00:00+00:00",
    end_at: "2026-06-04T11:00:00+00:00",
    details: {
      hotel_name: "Four Seasons Hotel Milano",
      city: "Milan",
      country: "Italie",
      address: "Via Gesù 6/8",
      photos: [{ url: PHOTO }],
    },
  });
  assert.equal(check?.complet, true);
  assert.deepEqual(check?.champs, []);
});

test("ville seule, départ le jour de l’arrivée, photo absente", () => {
  const check = hotelCardCompleteness({
    kind: "hotel",
    title: "Bansko",
    start_at: "2027-03-10",
    end_at: "2027-03-10",
    details: { city: "Bansko", address: "2770, Bansko", country: "Bulgarie" },
  });
  assert.deepEqual(
    check?.champs.map((row) => `${row.champ}:${row.message}`),
    [
      "nom:Nom de l’hôtel manquant",
      "adresse:L’adresse n’indique pas de voie",
      "dates:Le départ n’est pas après l’arrivée",
      "photo:Photo manquante",
    ]
  );
  assert.equal(hotelCardCompleteness({ kind: "hotel", lifecycle: "cancelled", title: "X" }), null);
});

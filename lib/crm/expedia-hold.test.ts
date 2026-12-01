import assert from "node:assert/strict";
import test from "node:test";
import { absoluteExpediaTestHref, expediaTestRecipient, readExpediaHold, signExpediaHold } from "./expedia/hold";

test("un jeton Expedia de test se relit, une adresse hors agence est refusée", () => {
  const token = signExpediaHold(
    {
      kind: "book",
      priceCheck: "https://test.ean.com/v3/properties/1/rooms/2/rates/3?token=abc",
      profileId: "616819",
      hotel: "Grand",
      room: "Chambre",
      total: "606.20",
      currency: "EUR",
      checkIn: "2027-01-15",
      checkOut: "2027-01-17",
      cancellation: "Non remboursable.",
    },
    "secret-test"
  );
  assert.ok(token);
  const hold = readExpediaHold(token || "", "secret-test");
  assert.equal(hold?.hotel, "Grand");
  assert.equal(hold?.profileId, "616819");
  const relative = signExpediaHold(
    {
      kind: "book",
      priceCheck: "/v3/properties/1/rooms/2/rates/3?token=abc",
      profileId: "616819",
      hotel: "Grand",
      room: "Chambre",
      total: "606.20",
      currency: "EUR",
      checkIn: "2027-01-15",
      checkOut: "2027-01-17",
      cancellation: "Non remboursable.",
    },
    "secret-test"
  );
  assert.equal(readExpediaHold(relative || "", "secret-test")?.priceCheck, "https://test.ean.com/v3/properties/1/rooms/2/rates/3?token=abc");
  const longToken = signExpediaHold(
    {
      kind: "book",
      priceCheck: `/v3/properties/1/rooms/2/rates/3?token=${"a".repeat(5000)}`,
      profileId: "616819",
      hotel: "Grand",
      room: "Chambre",
      total: "606.20",
      currency: "EUR",
      checkIn: "2027-01-15",
      checkOut: "2027-01-17",
      cancellation: "",
    },
    "secret-test"
  );
  assert.ok(longToken);
  assert.equal(readExpediaHold(longToken || "", "secret-test")?.priceCheck?.includes("test.ean.com/v3/"), true);
  assert.equal(absoluteExpediaTestHref("https://api.ean.com/v3/properties/1"), null);
  assert.equal(readExpediaHold(token || "", "autre"), null);
  assert.equal(expediaTestRecipient("expedia.review@travelba.fr"), "expedia.review@travelba.fr");
  assert.equal(expediaTestRecipient("client@example.com"), null);
  assert.equal(
    signExpediaHold(
      {
        kind: "book",
        priceCheck: "https://api.ean.com/v3/properties/1",
        profileId: "616819",
        hotel: "Grand",
        room: "Chambre",
        total: "1",
        currency: "EUR",
        checkIn: "2027-01-15",
        checkOut: "2027-01-17",
        cancellation: "",
      },
      "secret-test"
    ),
    null
  );
});

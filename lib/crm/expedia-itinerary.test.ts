import assert from "node:assert/strict";
import test from "node:test";
import { expediaCancelLinks, expediaDepositFigures, expediaRoomCount } from "./expedia/itinerary";

test("une annulation par chambre, les acomptes restent des montants", () => {
  const payload = {
    itinerary_id: "1",
    rooms: [
      {
        links: { cancel: { method: "DELETE", href: "/v3/itineraries/1/rooms/a?token=secret-a" } },
        deposits: [{ value: "40.00", currency: "EUR" }],
      },
      {
        links: { cancel: { method: "DELETE", href: "https://test.ean.com/v3/itineraries/1/rooms/b?token=secret-b" } },
        rate: { deposit: { request_currency: { value: "15.50", currency: "EUR" } } },
      },
    ],
    links: { retrieve: { href: "https://api.ean.com/v3/itineraries/1?token=no" } },
  };
  const links = expediaCancelLinks(payload);
  assert.equal(links.length, 2);
  assert.equal(links[0]?.href.startsWith("https://test.ean.com/v3/"), true);
  assert.equal(links.some((item) => item.href.includes("api.ean.com")), false);
  assert.equal(expediaRoomCount(payload), 2);
  assert.deepEqual(expediaDepositFigures(payload), ["40.00", "15.50"]);
});

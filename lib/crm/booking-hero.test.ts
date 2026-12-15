import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingHero } from "../../components/crm/BookingHero";
import { bookingCoverPlan } from "./covers";

test("chaque moitié nomme la ville quand l’image n’est pas encore là", () => {
  const html = renderToStaticMarkup(
    createElement(BookingHero, {
      booking: { destination: "Dubai · Abu Dhabi", title: "Dubai · Abu Dhabi", cover_image_path: null },
      places: ["Dubai", "Abu Dhabi"],
      list: true,
      plain: true,
    })
  );
  assert.match(html, /Dubai/);
  assert.match(html, /Abu Dhabi/);
  assert.match(html, /clip-path:polygon\(0_0,100%_0,0_100%\)/);
  assert.match(html, /clip-path:polygon\(100%_0,100%_100%,0_100%\)/);
  assert.match(html, /photo-city-abu-dhabi/);
  assert.match(html, /bg-\[var\(--admin-navy\)\]/);
  assert.match(html, /bg-\[var\(--admin-gold\)\]/);
  assert.match(html, /text-\[#F6F1E7\]/);
  assert.doesNotMatch(html, /#(?:ff|f00|0f0|dc2626|16a34a)/i);
});

test("Abu Dhabi sans image retombe sur la photo des Émirats", () => {
  const plan = bookingCoverPlan(
    { destination: "Dubai · Abu Dhabi", title: "Dubai · Abu Dhabi", cover_image_path: null },
    { places: ["Dubai", "Abu Dhabi"] }
  );
  assert.equal(plan.mode, "split");
  if (plan.mode !== "split") return;
  assert.match(plan.srcB, /photo-city-abu-dhabi/);
  assert.equal(plan.labelB, "Abu Dhabi");
  assert.ok(plan.fallbackB);
  assert.doesNotMatch(plan.fallbackB || "", /photo-city-/);
});

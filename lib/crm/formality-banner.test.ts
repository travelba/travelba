import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFormalityBanner } from "./formality-banner";
import { hotelPrecheckinUrl, shownPracticalInfo } from "./practical-info";

test("le bandeau Formalités dit Validé ou En cours, sans erreur brute", () => {
  const rows = buildFormalityBanner({
    travelers: [
      { id: "t1", name: "Camille" },
      { id: "t2", name: "Louis" },
    ],
    statuses: [
      { traveler_id: "t1", status: "pret" },
      { traveler_id: "t2", status: "en_cours" },
    ],
    documents: [{ traveler_id: "t1", href: "/api/files?path=doc" }],
  });
  assert.equal(rows[0]?.label, "Validé · PDF disponible");
  assert.equal(rows[0]?.href, "/api/files?path=doc");
  assert.equal(rows[1]?.label, "En cours par votre conseiller");
  assert.equal(JSON.stringify(rows).includes("timeout"), false);
});

test("les infos pratiques et le pré-check-in restent sobres", () => {
  assert.equal(shownPracticalInfo("null"), null);
  assert.equal(shownPracticalInfo("  Navette hôtel  "), "Navette hôtel");
  assert.equal(hotelPrecheckinUrl({ precheckin_url: "https://hotel.example/in" }), "https://hotel.example/in");
  assert.equal(hotelPrecheckinUrl({ precheckin_url: "http://hotel.example/in" }), "");
});

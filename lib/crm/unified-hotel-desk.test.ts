import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ADMIN_MOBILE_TABS, adminNavGroups, adminPageTitle, mobileTabActive } from "./admin-nav";
import { classifyAgencyRoute } from "./agency-routes";
import {
  commissionText,
  distanceLabel,
  formatDeskCancellationLabel,
  formatDeskHotelAddress,
  formatNet,
  parseReviewDecision,
  reviewBadge,
  scoreLabel,
  searchRequestFromForm,
} from "./hotel-providers/desk-view";
import { fillSearchCoords } from "./hotel-providers/unified-search";

const root = process.cwd();

test("le menu agence montre la recherche unifiée seulement si le drapeau est ouvert", () => {
  const closed = adminNavGroups({ role: "admin", unifiedHotelSearch: false });
  const open = adminNavGroups({ role: "agent", unifiedHotelSearch: true });
  const hrefs = (groups: ReturnType<typeof adminNavGroups>) => groups.flatMap((group) => group.items.map((item) => item.href));
  assert.equal(hrefs(closed).includes("/admin/hotels/recherche"), false);
  assert.ok(hrefs(closed).includes("/admin/ratehawk"));
  assert.ok(hrefs(closed).includes("/admin/reglages/liens-hotels"));
  assert.ok(hrefs(open).includes("/admin/hotels/recherche"));
  assert.equal(hrefs(open).includes("/admin/ratehawk"), false);
  assert.ok(hrefs(open).includes("/admin/reglages/liens-hotels"));
  const partner = adminNavGroups({ role: "partner", unifiedHotelSearch: true });
  assert.equal(hrefs(partner).includes("/admin/hotels/recherche"), false);
  assert.equal(adminPageTitle(open, "/admin/hotels/recherche"), "Recherche hôtels");
  assert.equal(adminPageTitle(open, "/admin/reglages/liens-hotels"), "Correspondances hôtels");
  const dossiers = ADMIN_MOBILE_TABS.find((tab) => tab.id === "dossiers")!;
  assert.equal(mobileTabActive(dossiers, "/admin/hotels/recherche"), true);
});

test("la saisie du formulaire et les coordonnées du catalogue", () => {
  const missing = searchRequestFromForm({
    destination: "P",
    hotel: "",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, ages: [] }],
    lat: "",
    lng: "",
  });
  assert.equal(missing.ok, false);
  const body = searchRequestFromForm({
    destination: "Paris",
    hotel: "Hôtel de Sers",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, ages: [8, 4] }],
    lat: "48,86",
    lng: "2,30",
  });
  assert.equal(body.ok, true);
  if (!body.ok) return;
  const coords = body.body.coords as { lat: number; lng: number };
  assert.equal(coords.lat, 48.86);
  assert.equal((body.body.rooms as { children: { age: number }[] }[])[0].children[1].age, 4);
  const filled = fillSearchCoords({
    destination: "Paris",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: null,
  });
  assert.equal(filled.source, "catalogue");
  assert.ok(filled.query.coords);
  const typed = fillSearchCoords({
    destination: "Paris",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: { lat: 1, lng: 2 },
  });
  assert.equal(typed.source, "saisies");
  assert.equal(typed.query.coords?.lat, 1);
  const unknown = fillSearchCoords({
    destination: "Zzzvilleqq",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: null,
  });
  assert.equal(unknown.source, "absentes");
  const milan = fillSearchCoords({
    destination: "Milan",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: null,
  });
  assert.equal(milan.source, "catalogue");
  assert.ok((milan.query.coords?.lat || 0) > 45);
});

test("l’écran montre le net, la commission, le badge, et la distance", () => {
  assert.match(formatNet(12345, "EUR"), /123,45/);
  assert.equal(commissionText({ commission: null, commissionLabel: "non communiquée", currency: "EUR" }), "non communiquée");
  assert.equal(
    commissionText({ commission: { amountCents: 500, percent: null }, commissionLabel: null, currency: "EUR" }),
    formatNet(500, "EUR")
  );
  assert.equal(reviewBadge("propose"), null);
  assert.equal(reviewBadge("confirme"), null);
  assert.match(scoreLabel(0.72), /72/);
  assert.match(distanceLabel(120), /120/);
  assert.equal(distanceLabel(null), "Distance inconnue");
  assert.equal(parseReviewDecision("confirm"), "confirmed");
  assert.equal(parseReviewDecision("rejeter"), "rejected");
  assert.equal(parseReviewDecision("autre"), null);
});

test("l’adresse d’une carte hôtel ne répète ni la ville ni le pays", () => {
  assert.equal(
    formatDeskHotelAddress({
      address: "15 Rue de la Grande Chaumiere, 75006 Paris, France, 75006, Paris, France, Paris, Paris, France",
      city: "Paris",
      countryCode: "FR",
    }),
    "15 Rue de la Grande Chaumiere, 75006 Paris, France"
  );
  assert.equal(
    formatDeskHotelAddress({
      address: "15 Rue de la Grande Chaumiere",
      city: "Paris",
      countryCode: "FR",
    }),
    "15 Rue de la Grande Chaumiere, Paris, France"
  );
  assert.equal(
    formatDeskHotelAddress({
      address: "15 Rue de la Grande Chaumière, 75006, Paris, France",
      city: "paris",
      countryCode: "France",
    }),
    "15 Rue de la Grande Chaumière, 75006, Paris, France"
  );
  assert.equal(formatDeskHotelAddress({ address: "  ", city: "", countryCode: null }), "");
});

test("le libellé d’annulation formate l’ISO RateHawk et laisse Little Emperors", () => {
  assert.equal(
    formatDeskCancellationLabel("Annulation gratuite jusqu’au 2027-01-05T00:00:00."),
    "Annulation gratuite jusqu’au 5 janvier 2027"
  );
  assert.equal(
    formatDeskCancellationLabel("Annulation gratuite jusqu’au 2027-01-05T23:59:00."),
    "Annulation gratuite jusqu’au 5 janvier 2027 à 23h59"
  );
  assert.equal(
    formatDeskCancellationLabel("Annulation gratuite jusqu’au 2027-06-01."),
    "Annulation gratuite jusqu’au 1 juin 2027"
  );
  assert.equal(
    formatDeskCancellationLabel("Annulation gratuite jusqu’au 5 janvier 2027 à 23:59"),
    "Annulation gratuite jusqu’au 5 janvier 2027 à 23:59"
  );
  assert.equal(formatDeskCancellationLabel("Non remboursable."), "Non remboursable.");
  assert.equal(formatDeskCancellationLabel("", { refundable: true }), "Remboursable");
  assert.equal(formatDeskCancellationLabel(null, { refundable: false }), "Non remboursable");
});

test("les pages agence sont coupées par défaut et le parcours client ne les lit pas", () => {
  for (const file of ["app/admin/hotels/recherche/page.tsx", "app/admin/reglages/liens-hotels/page.tsx"]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.match(src, /notFound/);
    assert.match(src, /unifiedHotelSearchEnabled/);
    assert.match(src, /requireStaffPage/);
  }
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const review = readFileSync(join(root, "components/admin/HotelSupplierReview.tsx"), "utf8");
  assert.match(search, /Réserver/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  assert.equal(review.includes("Réserver"), false);
  assert.equal(review.toLowerCase().includes("marge"), false);
  assert.equal(review.includes("prix de vente"), false);
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  const helpers = readFileSync(join(root, "lib/crm/hotel-providers/desk-rate-compare.ts"), "utf8");
  assert.match(search, /À partir de|DeskStartingPrice/);
  assert.match(compare, /À partir de/);
  assert.match(helpers, /net fournisseur/);
  assert.match(search, /min-h-\[44px\]/);
  assert.match(search, /md:w-auto/);
  const page = readFileSync(join(root, "app/admin/hotels/recherche/page.tsx"), "utf8");
  assert.match(page, /safe-area-inset-bottom/);
  assert.match(page, /lg:pb-0/);
  const omnibox = readFileSync(join(root, "components/admin/UnifiedHotelOmnibox.tsx"), "utf8");
  assert.match(omnibox, /Ville, nom d’hôtel ou pays/);
  assert.match(search, /UnifiedHotelStayCalendar/);
  assert.match(search, /UnifiedHotelPartyPicker/);
  assert.equal(search.includes("DateFrInput"), false);
  assert.equal(search.includes('type="date"'), false);
  const calendar = readFileSync(join(root, "components/admin/UnifiedHotelStayCalendar.tsx"), "utf8");
  assert.match(calendar, /Confirmer les dates/);
  assert.match(calendar, /Lu/);
  const party = readFileSync(join(root, "components/admin/UnifiedHotelPartyPicker.tsx"), "utf8");
  assert.match(party, /Confirmer les voyageurs/);
  assert.match(party, /Nombre de chambres/);
  assert.match(party, /Adultes par chambre/);
  assert.match(search, /formatDeskHotelAddress/);
  assert.match(search, /DeskRateCancelLine/);
  assert.match(helpers, /formatDeskRateCancellation/);
  assert.equal(search.includes("Lien à vérifier"), false);
  assert.match(review, /Confirmer/);
  assert.match(review, /Rejeter/);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "app/mon-compte/hotels/page.tsx",
    "lib/crm/hotel-search.ts",
    "components/account/HotelSearch.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("hotels/recherche"), false, file);
    assert.equal(src.includes("hotels/rapprochements"), false, file);
    assert.equal(src.includes("init_partners"), false, file);
    assert.equal(src.includes("retour-3ds"), false, file);
  }
  const prepare = classifyAgencyRoute("POST", "/api/admin/hotels/recherche/prepare");
  const book = classifyAgencyRoute("POST", "/api/admin/hotels/recherche/book");
  const finalize = classifyAgencyRoute("POST", "/api/admin/hotels/recherche/finaliser");
  assert.equal(prepare?.permission, "edit_dossiers");
  assert.equal(prepare?.journal, true);
  assert.equal(book?.permission, "edit_dossiers");
  assert.equal(book?.journal, true);
  assert.equal(finalize?.permission, "edit_dossiers");
  assert.equal(finalize?.summary, "Retour 3D Secure RateHawk.");
  assert.match(search, /Cryptogramme/);
  assert.match(search, /n’est pas enregistré/);
  const recherche = classifyAgencyRoute("POST", "/api/admin/hotels/recherche");
  const rooms = classifyAgencyRoute("POST", "/api/admin/hotels/recherche/rooms");
  const decision = classifyAgencyRoute("POST", "/api/admin/hotels/rapprochements");
  assert.equal(recherche?.permission, "edit_dossiers");
  assert.equal(recherche?.journal, true);
  assert.equal(rooms?.summary, "Chambres d’une fiche hôtel.");
  assert.equal(decision?.summary, "Rapprochement d’hôtel confirmé ou rejeté.");
});

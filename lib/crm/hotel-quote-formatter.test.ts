import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { formatDeskRateCancellation } from "./hotel-providers/desk-rate-compare";
import {
  formatHotelQuoteWhatsApp,
  hotelQuoteBreakfastLabel,
  hotelQuoteCancellationLabel,
  hotelQuoteClientPrice,
  hotelQuoteLeaksInternal,
  hotelQuoteOptionFromDesk,
  hotelQuoteSelectionLabel,
  MAX_HOTEL_QUOTE_OPTIONS,
  toggleHotelQuoteSelection,
  type HotelQuoteOption,
} from "./hotel-providers/quote-formatter";
import { hotelQuoteProposalCard, parseHotelQuoteAttach } from "./hotel-providers/quote-dossier";
import { cleanDeskVisibleCopy, deskOccupancyLabel, deskStayGuestLabel } from "./hotel-providers/desk-copy";
import { clusterDeskMapHotels } from "./hotel-providers/desk-map-cluster";
import { hotelDossierIsPickable, hotelDossierPickLabel } from "./hotel-providers/quote-dossier-search";

const stay = {
  checkIn: "2027-01-15",
  checkOut: "2027-01-17",
  rooms: [{ adults: 2, children: [{ age: 8 }] }],
};

function option(partial?: Partial<HotelQuoteOption["rate"]> & { name?: string; source?: string }): HotelQuoteOption {
  return hotelQuoteOptionFromDesk({
    hotelId: "hotel-1",
    hotel: { name: partial?.name || "Le Bristol", city: "Paris", stars: 5, providers: [partial?.source || "ratehawk"] },
    rate: {
      source: partial?.source || "ratehawk",
      providerHotelId: "rh-1",
      roomName: "Chambre Deluxe",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: {
        text: "Annulation gratuite jusqu’au 2027-01-10T18:00:00Z",
        refundable: true,
        freeUntil: "2027-01-10T18:00:00Z",
      },
      netCents: 100000,
      currency: "EUR",
      eurCents: 100000,
      ...partial,
    },
    stay,
  });
}

test("le texte WhatsApp donne le prix client, jamais le net, la commission ni le fournisseur", () => {
  const ratehawk = option({ source: "ratehawk", netCents: 100000 });
  const emperors = option({
    name: "Plaza Athénée",
    source: "little_emperors",
    netCents: 120000,
    board: { code: "RO", label: "Chambre seule" },
  });
  const expedia = option({ name: "Lutetia", source: "expedia", netCents: 90000 });
  const text = formatHotelQuoteWhatsApp([ratehawk, emperors, expedia]);
  assert.match(text, /Le Bristol/);
  assert.match(text, /5 étoiles/);
  assert.match(text, /Paris/);
  assert.match(text, /2 nuits/);
  assert.match(text, /1 chambre · 2 adultes · 1 enfant/);
  assert.match(text, /Chambre Deluxe/);
  assert.match(text, /Pension : Petit-déjeuner inclus/);
  assert.doesNotMatch(text, /Petit-déjeuner · petit-déjeuner inclus/);
  assert.match(text, /petit-déjeuner non inclus/);
  assert.match(text, /\(Paris\)/);
  assert.doesNotMatch(text, /heure de Paris/);
  assert.match(text, /1\s?100/);
  assert.equal(hotelQuoteClientPrice(ratehawk.rate).includes("1"), true);
  assert.equal(text.includes("1 000"), false);
  assert.equal(text.includes("1000"), false);
  assert.equal(hotelQuoteLeaksInternal(text), false);
  assert.doesNotMatch(text, /RateHawk|Little Emperors|Expedia|commission|marge|net fournisseur/i);
});

test("l’annulation du devis reprend une seule fois l’heure de Paris de l’écran", () => {
  const littleEmperors = {
    source: "little_emperors",
    cancellation: {
      text: "Annulation gratuite jusqu’au 8 février 2027 à 15:00",
      refundable: true,
      freeUntil: "2027-02-08T15:00:00",
    },
  };
  const ratehawk = {
    source: "ratehawk",
    cancellation: {
      text: "Annulation gratuite jusqu’au 2027-02-08T00:00:00.",
      refundable: true,
      freeUntil: "2027-02-08T00:00:00",
    },
  };
  const telAvivUtc = {
    source: "little_emperors",
    cancellation: {
      text: "Annulation gratuite jusqu’au 8 février 2027 à 16:00",
      refundable: true,
      freeUntil: "2027-02-08T14:00:00Z",
    },
  };
  const ratehawkUtc = {
    source: "ratehawk",
    cancellation: {
      text: "Annulation gratuite jusqu’au 2027-02-08T00:00:00Z.",
      refundable: true,
      freeUntil: "2027-02-08T00:00:00Z",
    },
  };
  for (const rate of [littleEmperors, ratehawk, telAvivUtc, ratehawkUtc]) {
    const screen = formatDeskRateCancellation(rate);
    const quote = hotelQuoteCancellationLabel(rate);
    assert.equal(quote, screen);
    assert.equal((quote.match(/2027/g) || []).length, 1);
    assert.doesNotMatch(quote, /heure de Paris/);
  }
  assert.equal(
    hotelQuoteCancellationLabel(littleEmperors),
    "Annulation gratuite jusqu’au 8 février 2027 à 15h00 (Paris)"
  );
  assert.equal(
    hotelQuoteCancellationLabel(ratehawk),
    "Annulation gratuite jusqu’au 8 février 2027 à 01h00 (Paris)"
  );
  assert.equal(
    hotelQuoteCancellationLabel(telAvivUtc),
    "Annulation gratuite jusqu’au 8 février 2027 à 15h00 (Paris)"
  );
  const text = formatHotelQuoteWhatsApp([
    option({
      name: "The Norman",
      source: "little_emperors",
      cancellation: littleEmperors.cancellation,
    }),
    option({
      name: "The Norman",
      source: "ratehawk",
      cancellation: ratehawk.cancellation,
    }),
  ]);
  assert.match(text, /Annulation : Annulation gratuite jusqu’au 8 février 2027 à 15h00 \(Paris\)/);
  assert.match(text, /Annulation : Annulation gratuite jusqu’au 8 février 2027 à 01h00 \(Paris\)/);
  assert.doesNotMatch(text, /22:00|07:00|16:00|heure de Paris/);
});

test("la pension et les avantages VIP du devis restent en français, sans doublon", () => {
  assert.equal(hotelQuoteBreakfastLabel({ board: { code: "BB", label: "Petit-déjeuner" } }), "Petit-déjeuner inclus");
  const text = formatHotelQuoteWhatsApp([
    option({
      source: "little_emperors",
      perks: [
        "Daily breakfast for two guests",
        "$100 food & beverage credit per stay",
        "Crédit hôtel de 100 $ par séjour",
        "Priority upgrade at check-in",
        "Early check-in / late check-out",
      ],
    }),
  ]);
  assert.match(text, /Avantages :/);
  assert.match(text, /Petit-déjeuner quotidien pour deux personnes/);
  assert.match(text, /Surclassement prioritaire à l'enregistrement/);
  assert.match(text, /Enregistrement anticipé et départ tardif/);
  assert.equal((text.match(/100 \$/g) || []).length, 1);
  assert.doesNotMatch(text, /food & beverage|Daily breakfast|Priority upgrade/i);
  assert.equal(hotelQuoteLeaksInternal(text), false);
});

test("la sélection s’arrête à trois options et le libellé le dit", () => {
  assert.equal(MAX_HOTEL_QUOTE_OPTIONS, 3);
  assert.equal(hotelQuoteSelectionLabel(2), "2 / 3 options sélectionnées");
  const one = option({ roomName: "A" });
  const two = option({ roomName: "B" });
  const three = option({ roomName: "C" });
  const four = option({ roomName: "D" });
  let selected = toggleHotelQuoteSelection([], one);
  selected = toggleHotelQuoteSelection(selected, two);
  selected = toggleHotelQuoteSelection(selected, three);
  selected = toggleHotelQuoteSelection(selected, four);
  assert.equal(selected.length, 3);
  selected = toggleHotelQuoteSelection(selected, two);
  assert.equal(selected.length, 2);
});

test("la proposition de dossier reste cachée, sans prix de vente ni fournisseur", () => {
  const card = hotelQuoteProposalCard(option());
  assert.equal(card.kind, "hotel");
  assert.equal(card.amount, null);
  assert.equal(card.supplier, null);
  assert.equal(card.visible_to_client, false);
  assert.equal(card.details.client_hidden, true);
  assert.equal(card.details.proposal, true);
  assert.equal(card.details.price_mode, "sans");
  assert.equal(typeof card.details.quoted_price, "string");
  assert.equal(String(card.details.quoted_price).includes("1"), true);
  const parsed = parseHotelQuoteAttach({
    dossier_id: "11111111-1111-4111-8111-111111111111",
    options: [option()],
  });
  assert.equal(parsed.ok, true);
});

test("l’occupation famille, la copie hôtel et la carte restent lisibles", () => {
  assert.equal(deskOccupancyLabel(2, 1, 1), "2 adultes, 1 enfant · 1 chambre");
  assert.equal(deskStayGuestLabel(2, 1), "2 adultes, 1 enfant");
  assert.equal(deskStayGuestLabel(2, 0), "2 adultes");
  const cleaned = cleanDeskVisibleCopy(
    "Les Jardins du Marais. Avantages : Daily breakfast for two guests · Petit-déjeuner quotidien pour deux personnes · $100 food & beverage credit per stay · Crédit hôtel de 100 $ par séjour."
  );
  assert.match(cleaned, /Les Jardins du Marais/);
  assert.match(cleaned, /Petit-déjeuner quotidien pour deux personnes/);
  assert.equal((cleaned.match(/Petit-déjeuner quotidien pour deux personnes/g) || []).length, 1);
  assert.equal((cleaned.match(/100 \$/g) || []).length, 1);
  assert.doesNotMatch(cleaned, /Daily breakfast|food & beverage/i);
  const clustered = clusterDeskMapHotels(
    [
      { id: "a", lat: 48.85, lng: 2.35 },
      { id: "b", lat: 48.8501, lng: 2.3501 },
      { id: "c", lat: 48.9, lng: 2.4 },
    ],
    (hotel) => ({ x: hotel.lng * 1000, y: hotel.lat * 1000 }),
    20
  );
  assert.equal(clustered.filter((row) => row.kind === "cluster").length, 1);
  assert.equal(clustered.filter((row) => row.kind === "pin").length, 1);
  assert.equal(
    hotelDossierIsPickable({ archived_at: null, status: "draft", visible_to_client: false }),
    true
  );
  assert.equal(
    hotelDossierIsPickable({ archived_at: "2026-01-01", status: "confirmed", visible_to_client: true }),
    false
  );
  assert.match(
    hotelDossierPickLabel({
      id: "11111111-1111-4111-8111-111111111111",
      reference: "TB-2027-0001",
      title: "Tel Aviv",
      destination: "Tel Aviv",
      start_date: "2027-02-15",
      status: "draft",
      visible_to_client: false,
      archived_at: null,
      customer_id: "22222222-2222-4222-8222-222222222222",
      customer_name: "Camille Martin",
    }),
    /TB-2027-0001 · Camille Martin · Tel Aviv/
  );
});

test("les outils commerciaux restent sur la recherche agence, hors parcours client et hors bulle WhatsApp", () => {
  const root = process.cwd();
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const bar = readFileSync(join(root, "components/admin/hotel-search/QuoteSelectionBar.tsx"), "utf8");
  const actions = readFileSync(join(root, "components/admin/hotel-search/QuoteRateActions.tsx"), "utf8");
  const modal = readFileSync(join(root, "components/admin/hotel-search/AddHotelToDossierModal.tsx"), "utf8");
  const filters = readFileSync(join(root, "components/admin/hotel-search/HotelResultsFilters.tsx"), "utf8");
  assert.match(search, /QuoteSelectionBar/);
  assert.match(search, /QuoteRateActions/);
  assert.match(search, /Afficher plus/);
  assert.match(search, /HOTEL_RESULTS_PAGE/);
  assert.match(actions, /Ajouter au dossier client/);
  assert.match(bar, /Copier pour devis \/ WhatsApp/);
  assert.match(bar, /Copié !/);
  assert.match(bar, /9\.75rem/);
  assert.match(bar, /lg:right-28/);
  assert.match(bar, /z-30/);
  assert.match(filters, /Filtres avancés/);
  assert.match(modal, /\/api\/admin\/hotels\/recherche\/dossier\?q=/);
  assert.doesNotMatch(modal, /BookingPickDialog/);
  assert.doesNotMatch(modal, /\/api\/admin\/clients\?pick=1/);
  for (const file of [
    "components/account/HotelSearch.tsx",
    "app/mon-compte/hotels/page.tsx",
    "components/admin/WhatsappDock.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("QuoteSelectionBar"), false, file);
    assert.equal(src.includes("quote-formatter"), false, file);
    assert.equal(src.includes("AddHotelToDossierModal"), false, file);
  }
  const route = readFileSync(join(root, "app/api/admin/hotels/recherche/dossier/route.ts"), "utf8");
  assert.match(route, /requireStaff/);
  assert.match(route, /attachHotelQuotesToDossier/);
  assert.match(route, /export async function GET/);
  assert.equal(route.includes("recherche/book"), false);
  assert.equal(route.includes("prepare"), false);
});
 
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  formatHotelQuoteWhatsApp,
  hotelQuoteClientPrice,
  hotelQuoteLeaksInternal,
  hotelQuoteOptionFromDesk,
  hotelQuoteSelectionLabel,
  MAX_HOTEL_QUOTE_OPTIONS,
  toggleHotelQuoteSelection,
  type HotelQuoteOption,
} from "./hotel-providers/quote-formatter";
import { hotelQuoteProposalCard, parseHotelQuoteAttach } from "./hotel-providers/quote-dossier";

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
  assert.match(text, /petit-déjeuner inclus/);
  assert.match(text, /petit-déjeuner non inclus/);
  assert.match(text, /heure de Paris/);
  assert.match(text, /1\s?100/);
  assert.equal(hotelQuoteClientPrice(ratehawk.rate).includes("1"), true);
  assert.equal(text.includes("1 000"), false);
  assert.equal(text.includes("1000"), false);
  assert.equal(hotelQuoteLeaksInternal(text), false);
  assert.doesNotMatch(text, /RateHawk|Little Emperors|Expedia|commission|marge|net fournisseur/i);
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

test("les outils commerciaux restent sur la recherche agence, hors parcours client et hors bulle WhatsApp", () => {
  const root = process.cwd();
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const bar = readFileSync(join(root, "components/admin/hotel-search/QuoteSelectionBar.tsx"), "utf8");
  const actions = readFileSync(join(root, "components/admin/hotel-search/QuoteRateActions.tsx"), "utf8");
  const modal = readFileSync(join(root, "components/admin/hotel-search/AddHotelToDossierModal.tsx"), "utf8");
  assert.match(search, /QuoteSelectionBar/);
  assert.match(search, /QuoteRateActions/);
  assert.match(actions, /Ajouter au dossier client/);
  assert.match(bar, /Copier pour devis \/ WhatsApp/);
  assert.match(bar, /Copié !/);
  assert.match(bar, /9\.75rem/);
  assert.match(bar, /lg:right-28/);
  assert.match(bar, /z-30/);
  assert.match(modal, /\/api\/admin\/clients\?pick=1/);
  assert.match(modal, /\/api\/admin\/revolut\/bookings|BookingPickDialog/);
  assert.match(modal, /Aucune réservation/);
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
  assert.equal(route.includes("recherche/book"), false);
  assert.equal(route.includes("prepare"), false);
});

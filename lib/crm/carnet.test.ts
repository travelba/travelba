import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CrmBookingDocument, CrmBookingItem } from "./types";
import {
  canConfirmCarnetPublish,
  detailsForCardVisibility,
  publishConfirmHold,
  carnetVisible,
  coverQuery,
  stayHeadline,
  stayNameField,
  tripHeadline,
  tripPlaceLine,
  stayHeroPlace,
  carClosedFace,
  carDayRole,
  frenchVehicleName,
  airportPlaceLabel,
  hotelNightFace,
  clientVisibleItems,
  flightCardSubtitle,
  flightCardTitle,
  flightCities,
  flightIata,
  flightPass,
  groupByDay,
  hotelCityLine,
  hotelDisplayName,
  hotelStayLabel,
  itemClock,
  insuranceLineLabel,
  itemPriceLabel,
  nextFlightPass,
  nextTimelineFlight,
  clientShowDocs,
  clientShowList,
  pendingPublishCards,
  publishRevealIds,
  documentsForItems,
  showClientCardCountCopy,
  unlinkedDocuments,
  whatsappModifyHref,
} from "./carnet";
import { canPublishCarnet } from "./bookings";
import { bookingCoverUrl } from "./covers";
import { sanitizeExtractedPrices } from "./ingest-types";
import { formatMoney } from "./money";

function item(partial: Partial<CrmBookingItem>): CrmBookingItem {
  return {
    id: "i",
    booking_id: "b",
    kind: "flight",
    title: "Vol",
    supplier: null,
    confirmation_ref: null,
    start_at: null,
    end_at: null,
    amount: null,
    include_in_ledger: false,
    sort_order: 0,
    details: {},
    visible_to_client: true,
    source_document_id: null,
    created_at: "",
    updated_at: "",
    ...partial,
  };
}

describe("carnet", () => {
  it("liste à part les pièces non rattachées à une carte", () => {
    const doc = (id: string) => ({
      id,
      booking_id: "b",
      kind: "pdf",
      file_name: `${id}.pdf`,
      mime_type: "application/pdf",
      storage_path: `bookings/b/${id}.pdf`,
      visible_to_client: true,
      created_at: "",
    });
    const docs = [doc("linked"), doc("voucher")];
    const orphans = unlinkedDocuments(docs, [item({ source_document_id: "linked" })]);
    assert.deepEqual(orphans.map((d) => d.id), ["voucher"]);
    assert.equal(unlinkedDocuments(docs, []).length, 2);
  });

  it("écrit 3 nuits sans répéter les jours", () => {
    const label = hotelStayLabel(
      item({
        kind: "hotel",
        start_at: "2026-08-12",
        end_at: "2026-08-15",
      })
    );
    assert.match(label, /3 nuits/);
  });

  it("affiche le nom d’hôtel avant la ville", () => {
    const hotel = item({
      kind: "hotel",
      title: "Santa Teresa",
      details: { hotel_name: "Nantipa", city: "Santa Teresa" },
    });
    assert.equal(hotelDisplayName(hotel), "Nantipa");
    assert.equal(hotelCityLine(hotel), "Santa Teresa");
    assert.equal(
      hotelDisplayName(item({ kind: "hotel", title: "Andaz", details: { city: "Marrakech" } })),
      "Andaz"
    );
  });

  it("laisse la dépense libre hors de l’itinéraire", () => {
    const groups = groupByDay([
      item({ id: "f", start_at: "2026-08-12T10:00:00", title: "Aller" }),
      item({
        id: "e",
        kind: "expense",
        title: "Pourboire",
        start_at: "2026-08-12",
        amount: 40,
      }),
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0][1].some((row) => row.kind === "expense"), false);
    assert.equal(
      carnetVisible({ visible_to_client: true }, [
        item({ kind: "expense", visible_to_client: true, title: "Pourboire" }),
      ]),
      false
    );
    assert.equal(
      carnetVisible({ visible_to_client: true }, [
        item({ kind: "hotel", visible_to_client: false, title: "Indigo" }),
      ]),
      false
    );
    assert.equal(
      carnetVisible({ visible_to_client: true }, [
        item({ kind: "hotel", visible_to_client: true, title: "Indigo" }),
      ]),
      true
    );
  });

  it("saute les jours sans prestation", () => {
    const groups = groupByDay([
      item({ start_at: "2026-08-12T10:00:00Z", title: "Aller" }),
      item({ start_at: "2026-08-20T18:00:00Z", title: "Retour" }),
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0][0], "2026-08-12");
  });

  it("répète l’hôtel chaque nuit du séjour", () => {
    const groups = groupByDay([
      item({
        id: "h",
        kind: "hotel",
        title: "Andaz",
        start_at: "2026-08-12",
        end_at: "2026-08-15",
      }),
      item({ id: "f", start_at: "2026-08-12T10:00:00", title: "Aller" }),
    ]);
    assert.equal(groups.map(([day]) => day).join(","), "2026-08-12,2026-08-13,2026-08-14");
    assert.equal(groups[1][1].some((row) => row.title === "Andaz"), true);
    assert.equal(groups[1][1].some((row) => row.title === "Aller"), false);
  });

  it("n’affiche l’activité ski que le jour d’arrivée", () => {
    const groups = groupByDay([
      item({
        id: "h",
        kind: "hotel",
        title: "L'Amara",
        start_at: "2027-03-20",
        end_at: "2027-03-27",
      }),
      item({
        id: "a",
        kind: "activity",
        title: "Forfaits Les Portes du Soleil",
        start_at: "2027-03-20",
        end_at: "2027-03-27",
      }),
    ]);
    assert.equal(groups.map(([day]) => day).join(","), "2027-03-20,2027-03-21,2027-03-22,2027-03-23,2027-03-24,2027-03-25,2027-03-26");
    assert.equal(groups[0][1].some((row) => row.kind === "activity"), true);
    assert.equal(groups[1][1].some((row) => row.kind === "activity"), false);
  });

  it("répète la location et montre la restitution le matin du retour", () => {
    const groups = groupByDay([
      item({
        id: "c",
        kind: "car",
        title: "Hertz",
        start_at: "2026-08-12T09:30:00",
        end_at: "2026-08-15T09:30:00",
        sort_order: 2,
      }),
      item({
        id: "f",
        kind: "flight",
        title: "Retour",
        start_at: "2026-08-15T11:40:00",
        sort_order: 0,
      }),
    ]);
    assert.equal(groups.map(([day]) => day).join(","), "2026-08-12,2026-08-13,2026-08-14,2026-08-15");
    assert.equal(groups[3][1].map((row) => row.id).join(","), "c,f");
  });

  it("affiche le prix vendu seulement le premier jour", () => {
    const hotel = item({
      kind: "hotel",
      amount: 800,
      start_at: "2026-08-12",
      end_at: "2026-08-15",
    });
    assert.equal(itemPriceLabel(hotel, "EUR", "2026-08-12"), formatMoney(800, "EUR"));
    assert.equal(itemPriceLabel(hotel, "EUR", "2026-08-13"), null);
    assert.equal(itemPriceLabel(hotel, "EUR", "2026-08-14"), null);
    assert.equal(itemPriceLabel(hotel, "EUR"), formatMoney(800, "EUR"));

    const flight = item({
      kind: "flight",
      amount: 250,
      start_at: "2026-08-12T22:00:00",
      end_at: "2026-08-13T08:00:00",
    });
    assert.equal(itemPriceLabel(flight, "EUR", "2026-08-12"), formatMoney(250, "EUR"));
    assert.equal(itemPriceLabel(flight, "EUR", "2026-08-13"), null);

    const car = item({
      kind: "car",
      amount: 400,
      start_at: "2026-08-12",
      end_at: "2026-08-18",
    });
    assert.equal(itemPriceLabel(car, "EUR", "2026-08-12"), formatMoney(400, "EUR"));
    assert.equal(itemPriceLabel(car, "EUR", "2026-08-15"), null);
  });

  it("cache un séjour sans carte visible", () => {
    assert.equal(
      carnetVisible({ visible_to_client: true }, [
        item({ visible_to_client: false, kind: "hotel" }),
      ]),
      false
    );
    assert.equal(
      carnetVisible({ visible_to_client: true }, [
        item({ visible_to_client: true, kind: "hotel" }),
      ]),
      true
    );
  });

  it("prend la ville d’arrivée, pas Paris", () => {
    assert.equal(coverQuery("Marrakech · Essaouira", "Voyage"), "Marrakech");
    assert.equal(coverQuery("Paris · Marrakech", "Voyage"), "Marrakech");
    assert.equal(coverQuery("CDG → RAK", "Vol"), "RAK");
    assert.equal(coverQuery("Paris", "Week-end"), "Paris");
    assert.equal(coverQuery("Nice, France", null), "Nice");
    assert.equal(coverQuery("Avoriaz - Haute Savoie", "Séjour"), "Avoriaz");
  });

  it("affiche le titre saisi, pas la destination, comme nom du séjour", () => {
    assert.equal(tripHeadline("40 ans", "Marrakech"), "40 ans");
    assert.equal(tripHeadline("  ", "Marrakech"), "Marrakech");
    assert.equal(tripHeadline("", "", "Prochain séjour"), "Prochain séjour");
    assert.equal(tripPlaceLine("40 ans", "Marrakech"), "Marrakech");
    assert.equal(tripPlaceLine("Marrakech", "marrakech"), null);
    assert.equal(tripPlaceLine("", "Marrakech"), null);
    assert.equal(
      stayHeadline("Miami Beach", "Miami Beach", ["New York", "Miami Beach"]),
      "New York · Miami Beach"
    );
    assert.equal(stayHeadline("40 ans", "Miami Beach", ["New York", "Miami Beach"]), "40 ans");
    assert.equal(stayHeadline("Marrakech", "Marrakech", ["Marrakech"]), "Marrakech");
    assert.equal(
      stayHeadline("Paris · Milan", "Paris · Milan", ["Paris", "Milan", "Rome"]),
      "Paris · Milan · Rome"
    );
    assert.equal(
      stayHeadline("Paris · Milano", "Paris · Milan", ["Paris", "Milan", "Rome"]),
      "Paris · Milan · Rome"
    );
    assert.equal(stayHeadline("40 ans", "Paris · Milan", ["Paris", "Milan", "Rome"]), "40 ans");
    assert.equal(
      stayHeadline("40 ans à Marrakech", "Marrakech", ["Tahannaout"]),
      "40 ans à Marrakech"
    );
    const shown = stayHeadline("Paris · Milan", "Paris · Milan", ["Paris", "Milan", "Rome"]);
    assert.equal(shown, "Paris · Milan · Rome");
    assert.equal(stayNameField(shown, "40 ans").value, "40 ans");
    assert.equal(stayNameField(shown, "40 ans").dirty, true);
    assert.equal(stayNameField(shown, "Paris · Milan").value, "Paris · Milan");
    assert.equal(stayNameField(shown, "Paris · Milan").dirty, true);
    assert.equal(stayNameField(shown, shown).dirty, false);
    assert.equal(tripPlaceLine("Paris · Milan · Rome", "Paris · Milan"), null);
    assert.equal(tripPlaceLine("40 ans", "Marrakech"), "Marrakech");
    assert.equal(stayHeadline("", "Nice", ["Mayakoba"]), "Mayakoba");
    assert.equal(stayHeadline("", "Marrakech", []), "Marrakech");
    assert.equal(stayHeroPlace("Nice · Bordeaux · Mayakoba", "Nice"), null);
    assert.equal(stayHeroPlace("40 ans", "Marrakech"), "Marrakech");
  });

  it("sert la photo catalogue du lieu, pas Unsplash", () => {
    const url = bookingCoverUrl(
      { destination: "Marrakech", title: "Voyage", cover_image_path: null },
      800
    );
    if (!url) throw new Error("couverture attendue");
    assert.match(url, /^\/api\/covers\/photo-/);
    assert.match(url, /[?&]w=800(?:&|$)/);
    assert.doesNotMatch(url, /unsplash/);
  });

  it("respecte l’ordre agent dans un même jour", () => {
    const groups = groupByDay([
      item({ id: "b", start_at: "2026-08-12T18:00:00", title: "Soir", sort_order: 0 }),
      item({ id: "a", start_at: "2026-08-12T08:00:00", title: "Matin", sort_order: 1 }),
    ]);
    assert.equal(groups[0][1][0].title, "Soir");
    assert.equal(groups[0][1][1].title, "Matin");
  });

  it("prépare le WhatsApp de modification", () => {
    const href = whatsappModifyHref("33756841315", "TBA-1042", "Marrakech");
    assert.match(href, /wa\.me\/33756841315/);
    assert.match(href, /TBA-1042/);
  });

  it("affiche l’heure locale imprimée sans conversion", () => {
    assert.equal(itemClock("2026-08-12T08:40:00"), "08h40");
    assert.equal(itemClock("2026-08-12T00:00:00"), "");
  });

  it("donne trois visages à une location de plusieurs jours", () => {
    const car = item({
      kind: "car",
      title: "PEUGEOT 3008 AUTOMATICO ou similaire",
      supplier: "Expedia TAAP",
      confirmation_ref: "1209347615",
      start_at: "2026-12-20T09:30:00",
      end_at: "2026-12-27T09:30:00",
      details: {
        vehicle: "PEUGEOT 3008 AUTOMATICO ou similaire",
        pickup: "Palma de Majorque (PMI)",
        dropoff: "Palma de Majorque (PMI)",
      },
    });
    assert.equal(frenchVehicleName("PEUGEOT 3008 AUTOMATICO ou similaire"), "Peugeot 3008 automatique ou similaire");
    assert.equal(airportPlaceLabel("Palma de Majorque (PMI)"), "Aéroport de Palma (PMI)");
    assert.equal(carDayRole(car, "2026-12-20"), "pickup");
    assert.equal(carDayRole(car, "2026-12-22"), "during");
    assert.equal(carDayRole(car, "2026-12-27"), "return");
    const pickup = carClosedFace(car, "2026-12-20");
    assert.equal(pickup.kicker, "Voiture · prise en charge 09h30");
    assert.equal(pickup.subtitle, "Aéroport de Palma (PMI)");
    assert.equal(pickup.quiet, false);
    assert.doesNotMatch(pickup.kicker, /→/);
    const middle = carClosedFace(car, "2026-12-22");
    assert.equal(middle.quiet, true);
    assert.match(middle.title, /avec vous jusqu’au 27 décembre/);
    assert.equal(middle.subtitle, "");
    const back = carClosedFace(car, "2026-12-27");
    assert.equal(back.kicker, "Voiture · restitution 09h30");
    const sameDay = carClosedFace(
      item({
        kind: "car",
        title: "Fiat",
        start_at: "2026-08-12T09:30:00",
        end_at: "2026-08-12T18:00:00",
      }),
      "2026-08-12"
    );
    assert.equal(sameDay.kicker, "Voiture · 09h30 → 18h00");
    const hotel = item({
      kind: "hotel",
      title: "Can Verí",
      start_at: "2026-12-21",
      end_at: "2026-12-28",
      details: { city: "Sóller", hotel_name: "Can Verí Suites" },
    });
    assert.equal(hotelNightFace(hotel, "2026-12-21").first, true);
    assert.equal(hotelNightFace(hotel, "2026-12-21").total, 7);
    assert.equal(hotelNightFace(hotel, "2026-12-23").index, 3);
    assert.equal(stayHeroPlace("Majorque", "Majorque", [hotel]), "Sóller");
    assert.equal(stayHeroPlace("Sóller", "Sóller", [hotel]), null);
  });

  it("sépare IATA et villes sur le vol", () => {
    const flight = item({
      title: "Paris → Marrakech",
      details: { from: "CDG", to: "RAK", city_from: "Paris", city_to: "Marrakech" },
    });
    assert.equal(flightIata(flight), "CDG → RAK");
    assert.equal(flightCities(flight), "Paris → Marrakech");
    assert.equal(flightCardTitle(flight), "Paris → Marrakech");
    assert.equal(flightCardSubtitle(flight), "CDG → RAK");
  });

  it("remplace le montant par la phrase unique quand les prix sont masqués", () => {
    const hotel = item({
      kind: "hotel",
      amount: 800,
      start_at: "2026-08-12",
      end_at: "2026-08-15",
    });
    assert.equal(itemPriceLabel(hotel, "EUR", "2026-08-12", false), "Prix à la publication");
    assert.equal(itemPriceLabel(hotel, "EUR", "2026-08-13", false), null);
    assert.equal(itemPriceLabel(item({ kind: "insurance", amount: 40 }), "EUR", null, false), "Prix à la publication");
    assert.equal(itemPriceLabel(item({ kind: "insurance", amount: null }), "EUR", null, false), null);
  });

  it("ne montre pas un vol masqué ni une heure inventée", () => {
    const hidden = item({
      id: "hid",
      kind: "flight",
      visible_to_client: false,
      supplier: "Air France",
      start_at: "2026-08-12T08:40:00",
      details: { airline: "Air France", flight_number: "AF 1" },
    });
    const midnight = item({
      id: "mid",
      kind: "flight",
      visible_to_client: true,
      start_at: "2026-08-12T00:00:00",
      details: { airline: "Air France", flight_number: "AF 2" },
    });
    const next = item({
      id: "next",
      kind: "flight",
      visible_to_client: true,
      sort_order: 1,
      start_at: "2026-09-01T09:15:00",
      details: { airline: "Copa", flight_number: "CM 123" },
    });
    assert.equal(flightPass(hidden), null);
    assert.equal(flightPass(midnight)?.time, null);
    assert.equal(flightPass(midnight)?.airports, null);
    const routed = item({
      id: "route",
      kind: "flight",
      visible_to_client: true,
      start_at: "2026-08-12",
      supplier: "Air France",
      details: { flight_number: "AF 9", from: "CDG", to: "JFK", city_from: "Paris", city_to: "New York" },
    });
    assert.equal(flightPass(routed)?.time, null);
    assert.equal(flightPass(routed)?.airports, "Paris CDG → New York JFK");
    assert.equal(
      flightPass(item({
        kind: "flight",
        visible_to_client: true,
        supplier: "Air France",
        details: { flight_number: "AF 8", from: "CDG", to: "JFK" },
      }))?.airports,
      "CDG → JFK"
    );
    assert.equal(nextFlightPass([hidden, midnight, next], "2026-08-01")?.number, "AF 2");
    assert.equal(nextFlightPass([hidden, next], "2026-08-20")?.number, "CM 123");
    assert.equal(nextTimelineFlight([item({ kind: "hotel", start_at: "2026-08-02", visible_to_client: true }), next], "2026-08-01"), null);
    assert.equal(nextTimelineFlight([next], "2026-08-01")?.airline, "Copa");
    assert.equal(clientVisibleItems([hidden, next]).map((row) => row.id).join(","), "next");
  });

  it("suit details.price_mode, puis la colonne, pour l’admin, le client et le lien public", () => {
    const avecColonneSans = item({
      kind: "hotel",
      amount: 900,
      price_mode: "sans",
      details: { price_mode: "avec", hotel_name: "The Siam" },
    });
    assert.equal(itemPriceLabel(avecColonneSans, "EUR"), formatMoney(900, "EUR"));
    assert.equal(itemPriceLabel(avecColonneSans, "EUR", null, false), "Prix à la publication");
    assert.equal(itemPriceLabel(avecColonneSans, "EUR", null, true, "forfait"), null);

    const sansColonneAvec = item({
      kind: "flight",
      amount: 450,
      price_mode: "avec",
      details: { price_mode: "sans" },
    });
    assert.equal(itemPriceLabel(sansColonneAvec, "EUR"), null);
    assert.equal(itemPriceLabel(sansColonneAvec, "EUR", null, false), null);

    const hotelAncien = item({
      kind: "hotel",
      title: "Can Verí",
      amount: 640,
      price_mode: "avec",
      details: {},
    });
    assert.equal(itemPriceLabel(hotelAncien, "EUR"), formatMoney(640, "EUR"));
  });

  it("affiche le prix unitaire × billets", () => {
    const flight = item({
      kind: "flight",
      amount: 250,
      details: { ticket_count: 5 },
    });
    assert.equal(itemPriceLabel(flight, "EUR"), `5 × ${formatMoney(250, "EUR")}`);
    assert.equal(
      itemPriceLabel(item({ kind: "flight", amount: 250 }), "EUR"),
      formatMoney(250, "EUR")
    );
  });

  it("refuse de publier un carnet sans carte métier", () => {
    assert.equal(canPublishCarnet([{ kind: "fee" }]), false);
    assert.equal(canPublishCarnet([{ kind: "hotel" }]), true);
    assert.equal(canPublishCarnet([{ kind: "chauffeur" }, { kind: "fee" }]), false);
    assert.equal(canPublishCarnet([{ kind: "expense" }]), false);
    assert.equal(canPublishCarnet([{ kind: "hotel" }, { kind: "expense" }]), true);
  });

  it("confirme une photo sur un séjour déjà ouvert, sans carte nouvelle", () => {
    assert.equal(
      canConfirmCarnetPublish({ stayVisible: true, revealCards: 0, revealDocs: 1 }),
      true
    );
    assert.equal(
      canConfirmCarnetPublish({ stayVisible: false, revealCards: 0, revealDocs: 1 }),
      false
    );
    assert.equal(
      canConfirmCarnetPublish({ stayVisible: false, revealCards: 1, revealDocs: 0 }),
      true
    );
    assert.equal(
      publishConfirmHold({
        stayVisible: false,
        revealCards: 0,
        revealDocs: 2,
        hiddenLabels: ["Phuket, 15–20 juil", "Phuket, 15–20 août"],
      }),
      "Phuket, 15–20 juil · Phuket, 15–20 août sont cachées. Un fichier seul n’ouvre pas le séjour."
    );
    assert.equal(
      publishConfirmHold({ stayVisible: false, revealCards: 1, revealDocs: 0, hiddenLabels: [] }),
      null
    );
    assert.equal(detailsForCardVisibility({ city: "Phuket", client_hidden: true }, false).client_hidden, true);
    assert.equal("client_hidden" in detailsForCardVisibility({ city: "Phuket" }, false), false);
    assert.equal("client_hidden" in detailsForCardVisibility({ client_hidden: true }, true), false);
    const rows = [
      item({ id: "hotel", kind: "hotel", visible_to_client: true }),
      item({ id: "alcool", kind: "expense", visible_to_client: false, title: "Alcool" }),
      item({
        id: "masque",
        kind: "flight",
        visible_to_client: false,
        details: { client_hidden: true },
      }),
    ];
    assert.deepEqual(
      pendingPublishCards(rows).map((row) => row.id),
      []
    );
    assert.deepEqual(publishRevealIds(rows), ["hotel"]);
    assert.deepEqual(
      publishRevealIds([
        ...rows,
        item({ id: "ancien", kind: "hotel", visible_to_client: true, lifecycle: "superseded" }),
      ]),
      ["hotel"]
    );
    assert.deepEqual(
      pendingPublishCards([
        item({ id: "nuit", kind: "hotel", visible_to_client: false }),
        item({ id: "frais", kind: "expense", visible_to_client: false }),
      ]).map((row) => row.id),
      ["nuit"]
    );
    const imported = item({
      id: "importe",
      kind: "hotel",
      visible_to_client: false,
      details: { client_hidden: true, needs_review: true, city: "Rome" },
    });
    const chosen = item({
      id: "choisi",
      kind: "flight",
      visible_to_client: false,
      details: { client_hidden: true },
    });
    const retired = item({
      id: "retire",
      kind: "hotel",
      visible_to_client: false,
      lifecycle: "cancelled",
      details: { client_hidden: true },
    });
    const shown = item({ id: "deja", kind: "hotel", visible_to_client: true });
    const batch = [imported, chosen, retired, shown, item({ id: "alcool", kind: "expense", visible_to_client: false })];
    assert.deepEqual(publishRevealIds(batch, { includeKeptHidden: true }), ["importe", "choisi", "deja"]);
    assert.deepEqual(
      clientShowList(batch, false).map((row) => row.id),
      ["importe", "choisi", "deja"]
    );
    assert.deepEqual(
      clientShowList(batch, true).map((row) => row.id),
      ["importe", "choisi"]
    );
    const pendingDocs = [
      { id: "piece-hotel", booking_item_id: "importe", visible_to_client: false },
      { id: "piece-vol", booking_item_id: "choisi", visible_to_client: false },
      { id: "piece-deja", booking_item_id: "deja", visible_to_client: true },
      { id: "piece-retire", booking_item_id: "retire", visible_to_client: false },
      { id: "piece-dossier", booking_item_id: null, visible_to_client: false },
    ];
    assert.deepEqual(
      clientShowDocs(pendingDocs, batch, true).map((doc) => doc.id),
      ["piece-hotel", "piece-vol", "piece-dossier"]
    );
    assert.equal(
      clientShowList(batch, true).length + clientShowDocs(pendingDocs, batch, true).length,
      5
    );
    const shownBatch = batch.map((row) =>
      row.id === "importe" || row.id === "choisi"
        ? { ...row, visible_to_client: true, details: detailsForCardVisibility(row.details, true) }
        : row
    );
    const shownDocs = pendingDocs.map((doc) =>
      doc.id === "piece-hotel" || doc.id === "piece-vol" || doc.id === "piece-dossier"
        ? { ...doc, visible_to_client: true }
        : doc
    );
    assert.deepEqual(clientShowList(shownBatch, true).map((row) => row.id), []);
    assert.deepEqual(clientShowDocs(shownDocs, shownBatch, true).map((doc) => doc.id), []);
    assert.equal(showClientCardCountCopy(0), "");
    assert.equal(showClientCardCountCopy(1), "1 carte va devenir visible.");
    assert.equal(showClientCardCountCopy(3), "3 cartes vont devenir visibles.");
  });

  it("garde le montant document hors du prix vendu et du total séjour", () => {
    const cleaned = sanitizeExtractedPrices({
      document_status: "confirmed",
      title: "Marrakech",
      destination: "Marrakech",
      start_date: "2026-08-12",
      end_date: "2026-08-15",
      currency: "EUR",
      total_amount: 858.8,
      notes_client: null,
      customer_email: null,
      customer_first_name: null,
      customer_last_name: null,
      items: [
        {
          kind: "hotel",
          title: "Andaz",
          supplier: null,
          confirmation_ref: "97620170",
          start_at: "2026-08-12",
          end_at: "2026-08-15",
          amount: 858.8,
          details: {},
        },
      ],
      travelers: [],
    });
    assert.equal(cleaned.total_amount, 0);
    assert.equal(cleaned.items[0].amount, null);
    assert.equal(cleaned.items[0].details?.document_amount, 858.8);
    assert.equal(cleaned.items[0].details?.document_currency, "EUR");
  });

  it("cache un dossier archivé même s’il était publié", () => {
    assert.equal(
      carnetVisible({ visible_to_client: true, archived_at: "2026-09-30T12:00:00.000Z" }, [
        item({ visible_to_client: true, title: "Hôtel" }),
      ]),
      false
    );
  });
});

describe("insuranceLineLabel", () => {
  it("ne préfixe pas par « Assurance » quand le titre le contient déjà", () => {
    assert.equal(insuranceLineLabel("Assurance voyage"), "Assurance voyage");
    assert.equal(insuranceLineLabel("assurance annulation Allianz"), "assurance annulation Allianz");
    assert.equal(insuranceLineLabel("Multirisque Allianz"), "Assurance Multirisque Allianz");
    assert.equal(insuranceLineLabel("  "), "Assurance");
    assert.equal(insuranceLineLabel(null), "Assurance");
  });
});

describe("billets sur plusieurs vols", () => {
  function doc(partial: Partial<CrmBookingDocument> & { id: string }): CrmBookingDocument {
    return {
      booking_id: "b1",
      kind: "pdf",
      file_name: `${partial.id}.pdf`,
      mime_type: "application/pdf",
      storage_path: `bookings/b1/${partial.id}.pdf`,
      visible_to_client: true,
      created_at: "2026-04-01",
      ...partial,
    };
  }
  const ek78 = item({
    id: "ek78",
    title: "Nice → Dubaï",
    confirmation_ref: "ZU5TCO",
    start_at: "2027-04-13T15:50:00",
    details: { pnr: "KDP4AS", flight_number: "EK 78", from: "NCE", to: "DXB" },
  });
  const ek209 = item({
    id: "ek209",
    title: "Dubaï → Athènes",
    confirmation_ref: "ZU5TCO",
    start_at: "2027-04-20T10:50:00",
    details: { pnr: "KDP4AS", flight_number: "EK 209", from: "DXB", to: "ATH" },
  });
  const aegean = item({
    id: "a3690",
    title: "Athènes → Nice",
    confirmation_ref: "YFFRS8",
    start_at: "2027-05-02T09:00:00",
    details: { pnr: "YFFRS8", flight_number: "A3 690", from: "ATH", to: "NCE" },
  });
  const hotel = item({
    id: "hotel",
    kind: "hotel",
    title: "Hôtel",
    confirmation_ref: "H1",
    details: { hotel_name: "Hôtel" },
  });

  it("montre les cinq e-tickets sur chaque vol du PNR, pas sur l’autre réservation", () => {
    const emirates = ["p1", "p2", "p3", "p4"].map((id) => doc({ id, booking_item_id: "ek78", visible_to_client: true }));
    const imported = doc({ id: "p5", booking_item_id: "ek209", kind: "pdf", visible_to_client: false });
    const returns = ["r1", "r2", "r3", "r4", "r5"].map((id) => doc({ id, booking_item_id: "a3690" }));
    const voucher = doc({ id: "hotel-pdf", booking_item_id: "hotel", file_name: "voucher-hotel.pdf" });
    const pass = doc({ id: "pass", booking_item_id: "ek78", kind: "carte d'embarquement", file_name: "carte.pdf" });
    const docs = [...emirates, imported, ...returns, voucher, pass];
    const dossier = [ek78, ek209, aegean, hotel];
    const on78 = documentsForItems([ek78], docs, dossier).map((row) => row.id);
    const on209 = documentsForItems([ek209], docs, dossier).map((row) => row.id);
    const onReturn = documentsForItems([aegean], docs, dossier).map((row) => row.id);
    const onHotel = documentsForItems([hotel], docs, dossier).map((row) => row.id);
    assert.deepEqual(on78.filter((id) => /^p\d$/.test(id)).sort(), ["p1", "p2", "p3", "p4", "p5"]);
    assert.deepEqual(on209.filter((id) => /^p\d$/.test(id)).sort(), ["p1", "p2", "p3", "p4", "p5"]);
    assert.equal(on78.includes("pass"), true);
    assert.equal(on209.includes("pass"), false);
    assert.deepEqual(onReturn.sort(), ["r1", "r2", "r3", "r4", "r5"]);
    assert.deepEqual(onHotel, ["hotel-pdf"]);
    assert.equal(imported.visible_to_client, false);
    const loose = unlinkedDocuments(docs, dossier).map((row) => row.id);
    assert.equal(loose.includes("p1"), false);
    assert.equal(loose.includes("hotel-pdf"), false);
  });
});

describe("unlinkedDocuments", () => {
  it("garde en bas une pièce rattachée à une carte cachée au client", () => {
    const doc = (partial: Partial<CrmBookingDocument> & { id: string }): CrmBookingDocument => ({
      booking_id: "b1",
      kind: "confirmation",
      file_name: null,
      mime_type: null,
      storage_path: `bookings/b1/${partial.id}.pdf`,
      visible_to_client: true,
      created_at: "2026-01-01",
      ...partial,
    });
    const shown = { ...item({ title: "Hôtel montré" }), id: "shown", source_document_id: "d-source" };
    const docs = [
      doc({ id: "d-free" }),
      doc({ id: "d-hidden-card", booking_item_id: "hidden" }),
      doc({ id: "d-shown-card", booking_item_id: "shown" }),
      doc({ id: "d-source" }),
    ];
    assert.deepEqual(
      unlinkedDocuments(docs, [shown]).map((row) => row.id),
      ["d-free", "d-hidden-card"]
    );
  });
});

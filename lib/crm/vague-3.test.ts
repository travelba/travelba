import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { isEmptyGenericJournal, journalDiffLines } from "./agency-journal";
import { redirectWithSearch } from "./admin-list";
import { bookingDocumentKind } from "./booking-document-write";
import { customerDirectoryName } from "./customer-search";
import { dedupeIdentityDeadlines, identityHolderLabel, nameDeadlinesFromCompanions } from "./identity-deadlines";
import { listedPersonName } from "./identity";
import { capSerpHotels, SERP_HOTEL_CAP, serpHotelCap } from "./ratehawk/serp-slim";
import { buildStripeSplit } from "./stripe-payout";
import { previewSaleLinesFromItems } from "./trip-costs";

test("la recherche région ne garde que les hôtels les moins chers", () => {
  const hotels = Array.from({ length: 60 }, (_, index) => ({
    hid: index + 1,
    name: `Hôtel ${index}`,
    rates: [
      {
        book_hash: `h-${index}`,
        room_name: "Chambre",
        payment_options: { payment_types: [{ amount: String(200 - index), show_amount: String(200 - index), currency_code: "EUR" }] },
        daily_prices: Array.from({ length: 30 }, () => "9.99"),
      },
    ],
    images: Array.from({ length: 40 }, (_, photo) => `https://cdn.example/${index}/${photo}.jpg`),
  }));
  const capped = capSerpHotels({ hotels });
  assert.equal(capped.total, 60);
  const kept = (capped.data as { hotels: { hid: number; rates: { daily_prices?: unknown }[]; images: unknown[] }[] }).hotels;
  assert.equal(kept.length, SERP_HOTEL_CAP);
  assert.equal(kept[0].hid, 60);
  assert.equal(kept[0].rates[0].daily_prices, undefined);
  assert.equal(kept[0].images.length, 1);
  const asked = capSerpHotels(
    {
      hotels: [
        { hid: 10480189, id: "hotel_10480189", rates: [{ book_hash: "h-a", payment_options: { payment_types: [{ show_amount: "50" }] } }] },
        {
          hid: 7947215,
          id: "four_seasons_george_v",
          name: "Four Seasons Hotel George V",
          rates: [{ book_hash: "h-b", payment_options: { payment_types: [{ show_amount: "3000" }] } }],
        },
      ],
    },
    serpHotelCap("/api/b2b/v3/search/serp/hotels/")
  );
  const askedHotels = (asked.data as { hotels: { hid: number; id?: string }[] }).hotels;
  assert.deepEqual(
    askedHotels.map((row) => row.hid),
    [10480189, 7947215]
  );
  assert.equal(askedHotels.find((row) => row.hid === 7947215)?.id, "four_seasons_george_v");
  assert.equal(serpHotelCap("/api/b2b/v3/search/serp/region/"), SERP_HOTEL_CAP);
});

test("deux accompagnateurs sans nom sur la pièce restent deux échéances", () => {
  const named = nameDeadlinesFromCompanions(
    [
      { id: "ezra", customer_id: "simon", companion_id: "c-ezra", doc_type: "eta", expires_on: "2027-02-15", first_name: null, last_name: null },
      { id: "leoh", customer_id: "simon", companion_id: "c-leoh", doc_type: "eta", expires_on: "2027-02-15", first_name: null, last_name: null },
      { id: "holder", customer_id: "raphael", companion_id: null, doc_type: "visa", expires_on: "2027-03-07", first_name: null, last_name: null },
      { id: "spouse", customer_id: "raphael", companion_id: "c-noemie", doc_type: "visa", expires_on: "2027-03-07", first_name: null, last_name: null },
    ],
    [
      { id: "c-ezra", first_name: "Ezra", last_name: "Albilia" },
      { id: "c-leoh", first_name: "Leoh", last_name: "Albilia" },
      { id: "c-noemie", first_name: "Noémie", last_name: "Bécache" },
    ]
  );
  const rows = dedupeIdentityDeadlines(named);
  assert.deepEqual(rows.map((row) => row.id).sort(), ["ezra", "holder", "leoh", "spouse"]);
  assert.equal(identityHolderLabel(named.find((row) => row.id === "ezra")!, "Simon Albilila"), "Ezra Albilia");
  assert.equal(identityHolderLabel(named.find((row) => row.id === "leoh")!, "Simon Albilila"), "Leoh Albilia");
  assert.equal(identityHolderLabel(named.find((row) => row.id === "spouse")!, "Raphael Fettaya"), "Noémie Bécache");
  assert.equal(identityHolderLabel(named.find((row) => row.id === "holder")!, "Raphael Fettaya"), "Raphael Fettaya");
});

test("le même voyageur, avec ou sans accent, ne compte qu’une fois", () => {
  const rows = dedupeIdentityDeadlines([
    { id: "a", customer_id: "c", companion_id: null, doc_type: "eta", expires_on: "2027-03-04", first_name: "Raphaël", last_name: "Zerdoun", storage_path: "a.pdf" },
    { id: "b", customer_id: "c", companion_id: "other", doc_type: "ETA", expires_on: "2027-03-04T00:00:00.000Z", first_name: "raphael", last_name: "zerdoun" },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["a"]);
});

test("le deuxième prénom reste dans le titre et l’annuaire", () => {
  assert.equal(listedPersonName({ first_name: "Jean Pierre", last_name: "Martin" }), "Jean Pierre Martin");
  assert.equal(customerDirectoryName({ first_name: "Jean Pierre", last_name: "Martin" }), "Martin Jean Pierre");
});

test("une création vide de client est du bruit d’historique", () => {
  assert.equal(isEmptyGenericJournal({ action: "create", entity_type: "client", summary: "Création · Client", diff: {} }), true);
  assert.equal(
    isEmptyGenericJournal({
      action: "update",
      entity_type: "client",
      summary: "Fiche modifiée.",
      diff: { last_name: { avant: "MARTIN", apres: "Martin" } },
    }),
    false
  );
});

test("un diff de cartes ne s’affiche pas en JSON brut, et l’heure est à Paris", () => {
  const lines = journalDiffLines({
    cartes: { id: "abc", title: "Vol" },
    start_at: "2026-01-15T12:00:00.000Z",
  });
  const cards = lines.find((line) => line.key === "cartes");
  assert.equal(cards?.label, "Cartes");
  assert.equal(String(cards?.after).includes("{"), false);
  assert.match(String(cards?.after), /Vol/);
  const when = lines.find((line) => line.key === "start_at");
  assert.match(String(when?.after), /13:00/);
});

test("une confirmation déposée garde son type", () => {
  assert.equal(bookingDocumentKind("confirmation"), "confirmation");
  assert.equal(bookingDocumentKind("Confirmation"), "confirmation");
  assert.equal(bookingDocumentKind("carte d'embarquement"), "carte d'embarquement");
});

test("un séjour masqué calcule la vente sur les cartes", () => {
  const lines = previewSaleLinesFromItems([
    { id: "h1", kind: "hotel", title: "Nantipa", amount: 400, lifecycle: "active" },
    { id: "f1", kind: "flight", title: "Aller", amount: 120, lifecycle: "active", details: { from: "CDG", to: "BKK" } },
  ]);
  assert.equal(lines.reduce((sum, line) => sum + line.sale, 0), 520);
});

test("les anciennes adresses gardent la requête", () => {
  assert.equal(redirectWithSearch("/admin/reservations?vue=formalites", { q: "tel-aviv", page: "2" }), "/admin/reservations?vue=formalites&q=tel-aviv&page=2");
  assert.equal(redirectWithSearch("/admin/restaurants", {}), "/admin/restaurants");
});

test("Held reserved funds n’est pas un remboursement", () => {
  const built = buildStripeSplit({
    parent: { revolutTransactionId: "rev", amount: 90, currency: "EUR", bookedAt: "2026-12-01" },
    payoutId: "po",
    balance: [
      {
        id: "ch",
        type: "charge",
        amountCents: 10000,
        feeCents: 0,
        netCents: 10000,
        description: "Paiement",
        name: "Camille",
        email: null,
        paymentIntentId: "pi",
        chargeId: "ch",
        sourceId: null,
        metadata: {},
      },
      {
        id: "rs",
        type: "reserve_transaction",
        amountCents: -1000,
        feeCents: 0,
        netCents: -1000,
        description: "Held reserved funds",
        name: null,
        email: null,
        paymentIntentId: null,
        chargeId: null,
        sourceId: "rs",
        metadata: {},
      },
    ],
    links: { customers: [], history: [], pieces: [], bookings: [], posted: [] },
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const reserve = built.drafts.find((row) => row.category === "reserve");
  assert.equal(reserve?.counterparty_name, "Fonds réservés Stripe");
  assert.equal(built.drafts.some((row) => row.category === "remboursement"), false);
});

test("les deux crons ferroviaires ne font pas le même travail", () => {
  const morning = readFileSync(join(process.cwd(), "app/api/cron/train-billets/route.ts"), "utf8");
  const rail = readFileSync(join(process.cwd(), "app/api/cron/rail-tickets/route.ts"), "utf8");
  const vercel = readFileSync(join(process.cwd(), "vercel.json"), "utf8");
  assert.match(morning, /runMorningTrainTickets/);
  assert.match(rail, /runRailTickets/);
  assert.equal(morning.includes("runRailTickets"), false);
  assert.match(vercel, /\/api\/cron\/train-billets/);
  assert.match(vercel, /\/api\/cron\/rail-tickets/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CoherenceBlock, CoherenceList } from "../../components/admin/CoherencePanel";
import {
  auditBooking,
  compareCoherenceReports,
  departsWithin48h,
  passportNameAgrees,
  type CoherenceItem,
  type CoherenceSnapshot,
} from "./coherence";

const NOW = new Date("2026-06-01T08:00:00Z");

function flight(partial: Partial<CoherenceItem> & { id: string }): CoherenceItem {
  const { details, ...rest } = partial;
  return {
    kind: "flight",
    title: "Paris → Tel Aviv",
    supplier: "El Al",
    confirmation_ref: "ZLFJIN",
    start_at: "2026-06-02T09:00:00",
    end_at: "2026-06-02T15:00:00",
    amount: 800,
    lifecycle: "active",
    ...rest,
    details: {
      pnr: "ZLFJIN",
      flight_number: "LY 325",
      from: "CDG",
      to: "TLV",
      city_from: "Paris",
      city_to: "Tel Aviv",
      ...(details || {}),
    },
  };
}

function base(over: Partial<CoherenceSnapshot> = {}): CoherenceSnapshot {
  return {
    now: NOW,
    booking: {
      id: "b1",
      reference: "TB-2026-0001",
      title: "Tel Aviv",
      status: "confirmed",
      visible_to_client: true,
      start_date: "2026-06-02",
      end_date: "2026-06-10",
      currency: "EUR",
      total_amount: 800,
      include_in_ledger: true,
      destination: "Tel Aviv",
    },
    items: [],
    travelers: [{ id: "t1", first_name: "Marie", last_name: "Martin", is_account_holder: true }],
    holder: { first_name: "Marie", last_name: "Martin", birth_date: "1990-04-02" },
    passports: [],
    cards: [],
    costs: [],
    customerBalance: 0,
    ...over,
  };
}

test("le prénom et le nom retrouvés sur le passeport concordent, même avec un autre prénom ou une graphie proche", () => {
  assert.equal(
    passportNameAgrees(
      { first_name: "Jean Pierre", last_name: "Martin" },
      { first_name: "Jean", last_name: "Martin" }
    ),
    true
  );
  assert.equal(
    passportNameAgrees(
      { first_name: "Raphael", last_name: "Boukris" },
      { first_name: "Raphaël", last_name: "Boukriss" }
    ),
    true
  );
  assert.equal(
    passportNameAgrees(
      { first_name: "Paul", last_name: "Martin" },
      { first_name: "Sophie", last_name: "Martin" }
    ),
    false
  );
});

test("nom de jeune fille et nom d’épouse ne sont pas une anomalie", () => {
  assert.equal(
    passportNameAgrees(
      { first_name: "Marie", last_name: "Martin", usage_name: "Dupont" },
      { first_name: "Marie", last_name: "Dupont" }
    ),
    true
  );
  assert.equal(
    passportNameAgrees(
      { first_name: "Marie Claire", last_name: "Martin" },
      { first_name: "Marie", last_name: "Dupont" }
    ),
    true
  );
  const report = auditBooking(
    base({
      passports: [
        {
          id: "p1",
          customer_id: "c1",
          traveler_id: "t1",
          doc_type: "passport",
          first_name: "Marie",
          last_name: "Dupont",
          expires_on: "2030-01-01",
        },
      ],
      items: [
        flight({
          id: "aller",
          details: {
            pnr: "ZLFJIN",
            flight_number: "LY 325",
            from: "CDG",
            to: "TLV",
            city_from: "Paris",
            city_to: "Tel Aviv",
          },
        }),
      ],
    })
  );
  assert.equal(report.findings.some((row) => row.code === "passeport_nom"), false);
});

test("un prénom différent sur le passeport lié reste à vérifier", () => {
  const report = auditBooking(
    base({
      travelers: [{ id: "t1", first_name: "Paul", last_name: "Martin", is_account_holder: true }],
      holder: { first_name: "Paul", last_name: "Martin", birth_date: "1985-01-01" },
      passports: [
        {
          id: "p1",
          customer_id: "c1",
          traveler_id: "t1",
          doc_type: "passport",
          first_name: "Sophie",
          last_name: "Martin",
          expires_on: "2030-01-01",
        },
      ],
    })
  );
  assert.equal(report.findings.some((row) => row.code === "passeport_nom"), true);
});

test("l’aller-retour au même PNR ne signale pas le retour à zéro", () => {
  const aller = flight({
    id: "aller",
    amount: 800,
    details: {
      pnr: "ZLFJIN",
      flight_number: "LY 325",
      from: "CDG",
      to: "TLV",
      city_from: "Paris",
      city_to: "Tel Aviv",
    },
  });
  const retour = flight({
    id: "retour",
    title: "Tel Aviv → Paris",
    amount: 0,
    start_at: "2026-06-10T18:00:00",
    end_at: "2026-06-10T23:00:00",
    details: {
      pnr: "ZLFJIN",
      flight_number: "LY 324",
      from: "TLV",
      to: "CDG",
      city_from: "Tel Aviv",
      city_to: "Paris",
    },
  });
  const report = auditBooking(
    base({
      items: [aller, retour],
      costs: [{ id: "c", booking_item_id: "aller", amount_eur: 600 }],
      passports: [
        {
          id: "p1",
          customer_id: "c1",
          traveler_id: "t1",
          doc_type: "passport",
          first_name: "Marie",
          last_name: "Martin",
          expires_on: "2027-06-01",
        },
      ],
    })
  );
  const prices = report.findings.filter((row) => row.code === "vente_nulle" || row.code === "cout_manquant" || row.code === "marge_negative");
  assert.equal(prices.length, 0, prices.map((row) => row.detail).join(" | "));
});

test("un retour sans prix ne masque pas le coût manquant de l’aller", () => {
  const report = auditBooking(
    base({
      items: [
        flight({
          id: "aller",
          amount: 800,
          details: { pnr: "ZLFJIN", flight_number: "LY 325", from: "CDG", to: "TLV" },
        }),
        flight({
          id: "retour",
          amount: null,
          start_at: "2026-06-10T18:00:00",
          details: { pnr: "ZLFJIN", flight_number: "LY 324", from: "TLV", to: "CDG" },
        }),
      ],
    })
  );
  const missing = report.findings.filter((row) => row.code === "cout_manquant");
  assert.equal(missing.length, 1);
  assert.match(missing[0].detail, /Paris|CDG|LY|Tel Aviv|aller|Prestation|→/i);
  assert.equal(report.findings.some((row) => row.code === "vente_nulle"), false);
});

test("hors Schengen, le passeport doit couvrir le retour plus six mois", () => {
  const passport = {
    id: "p1",
    customer_id: "c1",
    traveler_id: "t1",
    doc_type: "passport",
    first_name: "Marie",
    last_name: "Martin",
    expires_on: "2026-08-01",
  };
  const short = auditBooking(
    base({
      items: [flight({ id: "aller", details: { pnr: "ZLFJIN", flight_number: "LY 325", from: "CDG", to: "TLV" } })],
      passports: [passport],
    })
  );
  assert.equal(short.findings.some((row) => row.code === "passeport_validite"), true);

  const schengen = auditBooking(
    base({
      booking: {
        ...base().booking,
        title: "Rome",
        destination: "Rome",
      },
      items: [
        flight({
          id: "aller",
          title: "Paris → Rome",
          details: { pnr: "ABCDEF", flight_number: "AF 1204", from: "CDG", to: "FCO", city_from: "Paris", city_to: "Rome" },
        }),
      ],
      passports: [passport],
    })
  );
  assert.equal(schengen.findings.some((row) => row.code === "passeport_validite"), false);
});

test("le total, la marge négative et la vente à zéro sont des critiques", () => {
  const report = auditBooking(
    base({
      booking: { ...base().booking, total_amount: 100, destination: "Rome" },
      items: [
        {
          id: "h1",
          kind: "hotel",
          title: "Hotel de Rome",
          confirmation_ref: "CONF1",
          start_at: "2026-06-02",
          end_at: "2026-06-10",
          amount: 0,
          lifecycle: "active",
          details: { hotel_name: "Hotel de Rome", country: "Italie" },
        },
      ],
      costs: [{ id: "cost", booking_item_id: "h1", amount_eur: 400 }],
    })
  );
  assert.equal(report.findings.some((row) => row.code === "vente_nulle" && row.severity === "critique"), true);
  assert.equal(report.findings.some((row) => row.code === "total_ecart"), true);
  const margin = auditBooking(
    base({
      booking: { ...base().booking, total_amount: 100, destination: "Rome" },
      items: [
        {
          id: "h1",
          kind: "hotel",
          title: "Hotel de Rome",
          confirmation_ref: "CONF1",
          start_at: "2026-06-02",
          end_at: "2026-06-10",
          amount: 100,
          lifecycle: "active",
          details: { hotel_name: "Hotel de Rome", country: "Italie" },
        },
      ],
      costs: [{ id: "cost", booking_item_id: "h1", amount_eur: 400 }],
    })
  );
  assert.equal(margin.findings.some((row) => row.code === "marge_negative" && row.severity === "critique"), true);
});

test("deux fois le même vol le même jour est un doublon, une date hors période est à vérifier", () => {
  const leg = flight({
    id: "a",
    details: { pnr: "AAAAAA", flight_number: "AF 1", from: "CDG", to: "JFK" },
  });
  const copy = flight({
    id: "b",
    details: { pnr: "BBBBBB", flight_number: "AF 1", from: "CDG", to: "JFK" },
  });
  const early = flight({
    id: "c",
    start_at: "2026-05-01T09:00:00",
    details: { pnr: "CCCCCC", flight_number: "AF 2", from: "CDG", to: "JFK" },
  });
  const report = auditBooking(base({ items: [leg, copy, early], booking: { ...base().booking, total_amount: 2400 } }));
  assert.equal(report.findings.some((row) => row.code === "doublon_vol" && row.severity === "critique"), true);
  assert.equal(report.findings.some((row) => row.code === "dates_prestation"), true);
});

test("les départs Visible sous 48 h passent devant", () => {
  const soon = auditBooking(base());
  const later = auditBooking(
    base({
      booking: {
        ...base().booking,
        id: "b2",
        reference: "TB-2026-0002",
        start_date: "2026-07-01",
        end_date: "2026-07-08",
        visible_to_client: false,
        status: "draft",
      },
    })
  );
  assert.equal(departsWithin48h("2026-06-02", NOW), true);
  assert.equal(departsWithin48h("2026-06-20", NOW), false);
  assert.ok(compareCoherenceReports(soon, later) < 0);
});

test("le chargeur groupe les lectures et n’appelle pas la comptabilité dossier par dossier", () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "coherence-load.ts"), "utf8");
  assert.equal(source.includes("readComptabiliteVoyage"), false);
  assert.equal(source.includes("comptabilite_voyage"), false);
  assert.match(source, /\.in\(/);
});

test("le bloc Contrôle et la liste nomment les critiques et les départs sous 48 h", () => {
  const report = auditBooking(base());
  const block = renderToStaticMarkup(createElement(CoherenceBlock, { report }));
  assert.match(block, /Contrôle/);
  assert.match(block, /Départ sous 48 h/);
  assert.match(block, /Départs à contrôler/);
  const list = renderToStaticMarkup(
    createElement(CoherenceList, { reports: [report].filter((row) => row.findings.length), jours: 14, tronque: false })
  );
  assert.match(list, /Sous 48 h/);
  assert.match(list, /TB-2026-0001/);
  assert.match(list, /href="\/admin\/reservations\/b1"/);
});

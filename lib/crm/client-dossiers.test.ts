import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MCP_TOOLS } from "./mcp-registry";
import { prepareClientUpdate } from "./mcp-write";
import {
  classifyClientDossiers,
  clientDossierPublicLines,
  type ClassifiedClientDossier,
  type ClientDossierBooking,
  type ClientDossierTraveler,
  type ClientDossierViewer,
} from "./client-dossiers";
import { SPOUSE_EXCLUDED_BOOKING_REFERENCE, type ShareCompanion } from "./spouse-share";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const SARAH = "0cb8b2bf-69bb-440a-a8ea-7bbba2d2c742";
const YONI = "ba64d635-47bc-49ec-9fe9-6cbdb9dc4535";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const sarah: ClientDossierViewer = {
  id: SARAH,
  first_name: "Sarah",
  last_name: "Bouganim",
  usage_name: "Cohen",
  birth_date: "1990-05-02",
};

function companion(patch: Partial<ShareCompanion> & Pick<ShareCompanion, "id" | "customerId">): ShareCompanion {
  return {
    first_name: "Noa",
    last_name: "Bouganim",
    relationship: "enfant",
    birth_date: "2018-03-03",
    ...patch,
  };
}

function stay(
  id: string,
  customerId: string,
  reference: string | null = null,
  trip_purpose: string | null = "perso"
): ClientDossierBooking {
  return { id, customer_id: customerId, reference, trip_purpose };
}

function traveler(bookingId: string, patch: Partial<ClientDossierTraveler> = {}): ClientDossierTraveler {
  return { booking_id: bookingId, is_account_holder: false, first_name: null, last_name: null, ...patch };
}

function liens(rows: ClassifiedClientDossier[]) {
  return Object.fromEntries(rows.map((row) => [row.id, row.lien]));
}

const childYoni = companion({ id: "child-yoni", customerId: YONI });
const childSarah = companion({ id: "child-sarah", customerId: SARAH });
const sarahOnYoni = companion({
  id: "sarah-yoni",
  customerId: YONI,
  first_name: "Sarah",
  last_name: "Cohen",
  usage_name: "Bouganim",
  relationship: "conjoint",
  birth_date: "1990-05-02",
});

test("le conjoint voyageur, l’enfant commun et le nom de naissance entrent une seule fois", () => {
  const bookings = [
    stay("sarah-own", SARAH, "TB-2026-0100"),
    stay("yoni-couple", YONI, "TB-2026-0351"),
    stay("yoni-couple", YONI, "TB-2026-0351"),
    stay("yoni-enfant", YONI, "TB-2026-0400"),
    stay("yoni-seul", YONI, "TB-2026-0401"),
    stay("yoni-prive", YONI, SPOUSE_EXCLUDED_BOOKING_REFERENCE),
    stay("autre-naissance", OTHER, "TB-2026-0500"),
    stay("autre-compagnon", OTHER, "TB-2026-0501"),
  ];
  const travelers = [
    traveler("sarah-own", { is_account_holder: true, first_name: "Sarah", last_name: "Bouganim" }),
    traveler("yoni-couple", { is_account_holder: true, first_name: "Yoni", last_name: "Bouganim" }),
    traveler("yoni-couple", { companion_id: "sarah-yoni", first_name: "Sarah", last_name: "Bouganim" }),
    traveler("yoni-enfant", { companion_id: "child-yoni", first_name: "Noa", last_name: "Bouganim" }),
    traveler("yoni-seul", { is_account_holder: true, first_name: "Yoni", last_name: "Bouganim" }),
    traveler("yoni-prive", { companion_id: "sarah-yoni", first_name: "Sarah", last_name: "Bouganim" }),
    traveler("yoni-prive", { companion_id: "child-yoni", first_name: "Noa", last_name: "Bouganim" }),
    traveler("autre-naissance", { first_name: "Sarah", last_name: "Cohen" }),
    traveler("autre-compagnon", { companion_id: "sarah-ailleurs" }),
  ];
  const companions = [
    childYoni,
    childSarah,
    sarahOnYoni,
    companion({
      id: "sarah-ailleurs",
      customerId: OTHER,
      first_name: "Sarah",
      last_name: "Cohen",
      usage_name: "Bouganim",
      relationship: "ami",
      birth_date: "1990-05-02",
    }),
  ];
  const rows = classifyClientDossiers({
    viewer: sarah,
    twinIds: [YONI],
    bookings,
    travelers,
    companions,
  });
  assert.deepEqual(liens(rows), {
    "sarah-own": "titulaire",
    "yoni-couple": "voyageur",
    "autre-naissance": "voyageur",
    "autre-compagnon": "voyageur",
  });
  assert.equal(rows.some((row) => row.reference === SPOUSE_EXCLUDED_BOOKING_REFERENCE), false);
  assert.equal(rows.some((row) => row.id === "yoni-seul"), false);
  assert.equal(rows.some((row) => row.id === "yoni-enfant"), false);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);

  const lines = clientDossierPublicLines(
    rows.map((row) => ({
      ...row,
      customer_id: row.customerId,
      title: "Séjour",
      destination: null,
      start_date: "2026-08-01",
      end_date: null,
      created_at: null,
      archived_at: null,
      status: null,
      titulaire: row.lien === "titulaire" ? null : "Yoni",
    }))
  );
  assert.equal(lines[0] && "montant" in lines[0], false);
  assert.equal(lines[0] && "encours" in lines[0], false);
  assert.equal(lines.find((row) => row.id === "yoni-couple")?.lien, "voyageur");
  assert.equal(lines.find((row) => row.id === "yoni-couple")?.titulaire, "Yoni");
  assert.equal(lines.find((row) => row.id === "sarah-own")?.titulaire, null);
});

test("Margot voit le séjour du conjoint même sous son nom de passeport", () => {
  const MARGOT = "97ac9bfe-4c0c-4a00-943b-04e13619131a";
  const BENJAMIN = "bdcec465-e287-4cc9-ba22-1a0c99e0ed45";
  const margot: ClientDossierViewer = {
    id: MARGOT,
    first_name: "Margot",
    last_name: "Amar",
  };
  const passport = companion({
    id: "margot-passport",
    customerId: BENJAMIN,
    first_name: "Margot Marion",
    last_name: "Dessaint",
    relationship: null,
    birth_date: "1986-12-03",
  });
  const rows = classifyClientDossiers({
    viewer: margot,
    twinIds: [BENJAMIN],
    bookings: [
      stay("chambery", BENJAMIN, "TB-2026-0151"),
      stay("deauville", BENJAMIN, "TB-2026-0362"),
      stay("solo", BENJAMIN, "TB-2026-0145"),
      stay("ami", BENJAMIN, "TB-2026-0143"),
      stay("prive", BENJAMIN, SPOUSE_EXCLUDED_BOOKING_REFERENCE),
      stay("pro", BENJAMIN, "TB-2026-0999", "pro"),
    ],
    travelers: [
      traveler("chambery", { is_account_holder: true, first_name: "Benjamin Salomon", last_name: "Amar" }),
      traveler("chambery", { companion_id: "margot-passport", first_name: "Margot Marion", last_name: "Dessaint" }),
      traveler("chambery", { first_name: "Joseph Meyer Serge David", last_name: "Amar" }),
      traveler("deauville", { is_account_holder: true, first_name: "Benjamin Salomon", last_name: "Amar" }),
      traveler("deauville", { companion_id: "margot-passport", first_name: "Margot Marion", last_name: "Dessaint" }),
      traveler("solo", { is_account_holder: true, first_name: "Benjamin Salomon", last_name: "Amar" }),
      traveler("ami", { first_name: "Sid Ahmed", last_name: "Badsi" }),
      traveler("prive", { companion_id: "margot-passport", first_name: "Margot Marion", last_name: "Dessaint" }),
      traveler("pro", { is_account_holder: true, first_name: "Benjamin Salomon", last_name: "Amar" }),
      traveler("pro", { companion_id: "margot-passport", first_name: "Margot Marion", last_name: "Dessaint" }),
    ],
    companions: [passport],
  });
  assert.deepEqual(liens(rows), {
    chambery: "voyageur",
    deauville: "voyageur",
  });
  assert.equal(rows.some((row) => row.id === "solo" || row.id === "ami" || row.id === "pro"), false);
  assert.equal(rows.some((row) => row.reference === SPOUSE_EXCLUDED_BOOKING_REFERENCE), false);
});

test("la fiche agence montre ces dossiers sans les donner au grand livre", () => {
  const src = readFileSync(join(root, "app/admin/clients/[id]/page.tsx"), "utf8");
  assert.match(src, /loadClientDossierLinks/);
  assert.match(src, /greetingGivenName\(traveler\.first_name\)/);
  assert.match(src, /ledgerBookingIds/);
  assert.match(src, /openPersonalDossiers\(activeBookings\.filter\(\(booking\) => ledgerBookingIds\.has\(booking\.id\)\)\)/);
  assert.match(src, /\.from\("crm_customer_balances"\)[\s\S]{0,120}\.eq\("customer_id", id\)/);
  assert.match(src, /ficheBookingTravelerLine/);
});

test("les outils nomment le compteur, la liste et le nom d’usage", () => {
  assert.match(MCP_TOOLS.find((tool) => tool.name === "chercher_clients")?.description || "", /TB-2026-0033/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "chercher_clients")?.description || "", /sans doublon/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /conjoint/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /voyageur/);
  assert.match(MCP_TOOLS.find((tool) => tool.name === "fiche_client")?.description || "", /encours/);
  const update = MCP_TOOLS.find((tool) => tool.name === "mettre_a_jour_client");
  assert.match(update?.description || "", /nom_usage/);
  assert.match(update?.description || "", /usage_name/);
  assert.match(update?.description || "", /effacer/);
  assert.equal(prepareClientUpdate({ id: SARAH, nom_usage: "Cohen" }).patch.usage_name, "Cohen");
  assert.equal(prepareClientUpdate({ id: SARAH, nom_usage: "" }).patch.usage_name, null);
  assert.equal(prepareClientUpdate({ id: SARAH, nom_usage: "   " }).patch.usage_name, null);
});

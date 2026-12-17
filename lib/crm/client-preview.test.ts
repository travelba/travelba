import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { foreignPriceOwnerIds, stripClientMoneyItem } from "./client-price-privacy";
import {
  CLIENT_PREVIEW_SUMMARY,
  clientPreviewAllowed,
  clientPreviewDenial,
  previewAllowsAction,
  previewClientHref,
  previewHidesMoney,
  previewLedgerRows,
  previewOpenShouldJournal,
  previewOwnerIds,
  previewRequestAllowed,
  previewShownCards,
  previewShowsHotels,
  previewStayListed,
  previewVisibleStays,
  PREVIEW_BLOCKED_ACTIONS,
} from "./client-preview";
import { clientPreviewBasePath, isClientPreviewPath } from "./client-preview-path";
import type { CrmBookingItem, CrmTransaction } from "./types";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const MARGOT = "97ac9bfe-4c0c-4a00-943b-04e13619131a";
const BENJAMIN = "bdcec465-e287-4cc9-ba22-1a0c99e0ed45";

const shownCard = { kind: "hotel", visible_to_client: true, lifecycle: "active" } as CrmBookingItem;
const hiddenCard = { kind: "flight", visible_to_client: false, lifecycle: "active" } as CrmBookingItem;

function stay(id: string, owner: string, visible: boolean, items: CrmBookingItem[] = [shownCard]) {
  return {
    booking: { id, customer_id: owner, visible_to_client: visible, archived_at: null },
    items,
  };
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

test("l’aperçu est réservé aux administrateurs", () => {
  assert.equal(clientPreviewAllowed({ kind: "staff", role: "admin" }), true);
  assert.equal(clientPreviewDenial({ kind: "staff", role: "admin" }), null);
  for (const role of ["agent", "manager", "comptable", "lecture", "partner", "ratehawk_cert"]) {
    assert.equal(clientPreviewAllowed({ kind: "staff", role }), false);
    assert.match(clientPreviewDenial({ kind: "staff", role }) || "", /administrateurs/);
  }
  assert.equal(clientPreviewAllowed({ kind: "client" }), false);
  assert.match(clientPreviewDenial({ kind: "client" }) || "", /agence/);
  assert.equal(clientPreviewAllowed({ kind: "anonymous" }), false);
  assert.match(clientPreviewDenial({ kind: "anonymous" }) || "", /Connexion/);
});

test("l’aperçu n’autorise aucune écriture du client", () => {
  for (const action of PREVIEW_BLOCKED_ACTIONS) {
    assert.equal(previewAllowsAction(action), false);
  }
  assert.equal(previewAllowsAction("vu"), false);
  assert.equal(previewAllowsAction("opt_in"), false);
  assert.equal(previewRequestAllowed("GET"), true);
  assert.equal(previewRequestAllowed("HEAD"), true);
  assert.equal(previewRequestAllowed("POST"), false);
  assert.equal(previewRequestAllowed("PATCH"), false);
  assert.equal(previewRequestAllowed("DELETE"), false);
});

test("Margot voit ses dossiers visibles et ceux de Benjamin, pas un séjour caché ni celui d’un collaborateur", () => {
  const scope = { ownerIds: previewOwnerIds(MARGOT, [BENJAMIN]), travelerBookingIds: [] as string[] };
  assert.ok(scope.ownerIds.includes(MARGOT));
  assert.ok(scope.ownerIds.includes(BENJAMIN));
  const collab = "11111111-1111-4111-8111-111111111111";
  const listed = previewVisibleStays(
    [
      stay("1", MARGOT, true),
      stay("2", MARGOT, true),
      stay("3", BENJAMIN, true),
      stay("4", BENJAMIN, true),
      stay("5", BENJAMIN, true, [shownCard, hiddenCard]),
      stay("6", MARGOT, false),
      stay("7", collab, true),
      stay("8", MARGOT, true, [hiddenCard]),
    ],
    scope
  );
  assert.deepEqual(
    listed.map((row) => row.id),
    ["1", "2", "3", "4", "5"]
  );
  assert.equal(previewShownCards([shownCard, hiddenCard]).length, 1);
  assert.equal(
    previewStayListed(stay("9", collab, true).booking, [shownCard], {
      ownerIds: previewOwnerIds(MARGOT, []),
      travelerBookingIds: ["9"],
    }),
    true
  );
});

test("masquer_prix retire les montants, un jumeau ne l’impose pas", () => {
  assert.equal(previewHidesMoney({ hide_client_prices: true }, MARGOT, new Set()), true);
  assert.equal(previewHidesMoney({ hide_client_prices: false }, BENJAMIN, new Set()), false);
  const foreign = foreignPriceOwnerIds(MARGOT, [BENJAMIN, "autre"], [BENJAMIN]);
  assert.deepEqual(foreign, ["autre"]);
  assert.equal(previewHidesMoney({ hide_client_prices: false }, BENJAMIN, new Set(foreign)), false);
  assert.equal(previewHidesMoney({ hide_client_prices: false }, "autre", new Set(foreign)), true);
  const stripped = stripClientMoneyItem({
    title: "Tel Aviv",
    amount: 1200,
    details: { supplier_net: 800, flight_number: "AF132" },
  });
  assert.equal("amount" in stripped, false);
  assert.equal(stripped.title, "Tel Aviv");
  assert.equal((stripped.details as { flight_number?: string }).flight_number, "AF132");
  assert.equal("supplier_net" in (stripped.details as object), false);
});

test("le payeur voit les dépenses de l’équipe, pas le carnet d’un collaborateur", () => {
  const expense = { id: "depense", booking_id: "sejour-collab", direction: "debit", amount: 400 } as CrmTransaction;
  const credit = { id: "credit", booking_id: null, direction: "credit", amount: 1000 } as CrmTransaction;
  const own = { id: "sien", booking_id: "sejour-membre", direction: "debit", amount: 80 } as CrmTransaction;
  assert.equal(previewLedgerRows([expense, credit], { companyRole: "admin", travelerBookingIds: [] }).length, 2);
  const member = previewLedgerRows([expense, credit, own], {
    companyRole: "member",
    travelerBookingIds: ["sejour-membre"],
  });
  assert.deepEqual(
    member.map((row) => row.id),
    ["sien"]
  );
  assert.equal(
    previewStayListed(
      { id: "sejour-collab", customer_id: "collab", visible_to_client: true, archived_at: null },
      [shownCard],
      { ownerIds: previewOwnerIds(MARGOT, []), travelerBookingIds: [] }
    ),
    false
  );
});

test("l’accès Hôtels suit le même bouton, et le lien ne sort pas de l’aperçu", () => {
  assert.equal(previewShowsHotels({ hotel_booking_enabled: true }, "authorized"), true);
  assert.equal(previewShowsHotels({ hotel_booking_enabled: false }, "authorized"), false);
  assert.equal(previewShowsHotels({ hotel_booking_enabled: false }, "everyone"), true);
  const base = clientPreviewBasePath(MARGOT);
  assert.equal(previewClientHref(base, "/mon-compte/reservations/TB-1"), `${base}/reservations/TB-1`);
  assert.equal(previewClientHref(base, "https://travelba.fr/mon-compte"), null);
  assert.equal(previewClientHref(base, "/api/client/hotels/acces"), null);
  assert.equal(isClientPreviewPath(base), true);
  assert.equal(isClientPreviewPath(`/admin/clients/${MARGOT}`), false);
});

test("l’ouverture se journalise une fois, pas à chaque page de l’aperçu", () => {
  const now = Date.parse("2026-12-01T16:00:00.000Z");
  assert.equal(previewOpenShouldJournal([], now), true);
  assert.equal(
    previewOpenShouldJournal([{ summary: CLIENT_PREVIEW_SUMMARY, at: "2026-12-01T15:59:30.000Z" }], now),
    false
  );
  assert.equal(
    previewOpenShouldJournal([{ summary: CLIENT_PREVIEW_SUMMARY, at: "2026-12-01T15:50:00.000Z" }], now),
    true
  );
  assert.equal(previewOpenShouldJournal([{ summary: "Autre", at: "2026-12-01T15:59:30.000Z" }], now), true);
});

test("l’écran d’aperçu ne porte aucune action d’écriture", () => {
  const files = walk(join(root, "app/admin/clients/[id]/apercu"));
  assert.ok(files.length > 0);
  const banned = [
    "recordCustomerActivity",
    "ensureTripShareCode",
    "EncoursPayment",
    "HotelSearch",
    "ProfileForm",
    "createDeskLink",
    "whatsapp_opt",
    "seen_at",
    "reconcileCustomerSepa",
    "signInWithPassword",
    "route.ts",
  ];
  for (const file of files) {
    assert.equal(file.endsWith("route.ts"), false);
    const source = readFileSync(file, "utf8");
    for (const token of banned) {
      if (token === "route.ts") continue;
      assert.equal(source.includes(token), false, `${file} contient ${token}`);
    }
  }
  const open = readFileSync(join(root, "lib/crm/client-preview-open.ts"), "utf8");
  assert.match(open, /loadClientCarnets/);
  assert.match(open, /clientBookingScope/);
  assert.match(open, /clientTwinIds/);
  assert.match(open, /clientPreviewAllowed/);
  assert.match(open, /recordAgencyJournal/);
  assert.equal(open.includes("DESK_COOKIE"), false);
  assert.equal(open.includes("cookies().set"), false);
  const home = readFileSync(join(root, "app/admin/clients/[id]/apercu/page.tsx"), "utf8");
  const ledger = readFileSync(join(root, "app/admin/clients/[id]/apercu/transactions/page.tsx"), "utf8");
  assert.match(home, /reconcile: false/);
  assert.match(ledger, /reconcile: false/);
  const fiche = readFileSync(join(root, "app/admin/clients/[id]/page.tsx"), "utf8");
  const buttonAt = fiche.indexOf("Voir comme le client");
  assert.ok(buttonAt > 0);
  assert.match(fiche.slice(Math.max(0, buttonAt - 500), buttonAt), /staff\.role === "admin"/);
  assert.match(fiche.slice(Math.max(0, buttonAt - 500), buttonAt), /\/apercu/);
  const banner = readFileSync(join(root, "components/account/ClientPreviewBanner.tsx"), "utf8");
  assert.match(banner, /Aperçu en tant que \{name\} — lecture seule/);
  assert.match(banner, /Retour à la fiche/);
  const nav = readFileSync(join(root, "components/admin/AdminNav.tsx"), "utf8");
  assert.match(nav, /isClientPreviewPath/);
  const gate = readFileSync(join(root, "lib/supabase/middleware.ts"), "utf8");
  assert.match(gate, /CLIENT_PREVIEW_HEADER/);
  assert.match(gate, /headers\.delete\(CLIENT_PREVIEW_HEADER\)/);
});

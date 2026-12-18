import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ClientVoyageLecture } from "../../components/account/ClientVoyageLecture";
import {
  createVoyageShare,
  isVoyageShareToken,
  projectVoyageLecture,
  readVoyageShareLink,
  revokeVoyageShare,
  voyageShareCreatedSummary,
  voyageShareHash,
  voyageShareRevokedSummary,
  voyageShareToken,
  type VoyageBookingInput,
  type VoyageDocInput,
  type VoyageItemInput,
} from "./voyage-share";

const BOOKING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HOTEL = "11111111-1111-4111-8111-111111111111";
const FLIGHT = "22222222-2222-4222-8222-222222222222";
const HIDDEN = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  const writes: { table: string; op: "insert" | "update"; payload: Row }[] = [];
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    let inserted: Row | null = null;
    const run = () => {
      if (op === "insert" && inserted) {
        tables[table].push(inserted);
        writes.push({ table, op, payload: inserted });
        return [inserted];
      }
      const matched = tables[table].filter((row) => filters.every((filter) => filter(row)));
      if (op === "update") {
        writes.push({ table, op, payload });
        for (const row of matched) Object.assign(row, payload);
      }
      return matched;
    };
    const api = {
      select() {
        return api;
      },
      insert(value: Row) {
        op = "insert";
        inserted = { id: crypto.randomUUID(), ...value };
        return api;
      },
      update(value: Row) {
        op = "update";
        payload = value;
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      maybeSingle() {
        const rows = run();
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void) {
        return Promise.resolve({ data: run(), error: null }).then(resolve);
      },
    };
    return api;
  }
  return { from, tables, writes };
}

function stay(over: Partial<VoyageBookingInput> = {}): VoyageBookingInput {
  return {
    id: BOOKING,
    reference: "TB-2026-9001",
    title: "Marrakech",
    destination: "Marrakech",
    start_date: "2026-12-04",
    end_date: "2026-12-07",
    currency: "EUR",
    status: "confirmed",
    visible_to_client: true,
    prices_visible: true,
    notes_client: "Bienvenue à Marrakech.",
    notes_internal: "marge interne APST",
    cover_image_path: `bookings/${BOOKING}/cover.webp`,
    ...over,
  };
}

function hotel(): VoyageItemInput {
  return {
    id: HOTEL,
    booking_id: BOOKING,
    kind: "hotel",
    title: "Riad de l’Exemple",
    start_at: "2026-12-04",
    end_at: "2026-12-07",
    amount: 2400,
    visible_to_client: true,
    details: {
      hotel_name: "Riad de l’Exemple",
      city: "Marrakech",
      notes_internal: "marge secrète",
      review_reason: "Les codes IATA ne sont pas imprimés.",
      hotel_contacts: [{ email: "secret@hotel.test" }],
    },
  };
}

function flight(): VoyageItemInput {
  return {
    id: FLIGHT,
    booking_id: BOOKING,
    kind: "flight",
    title: "Paris → Marrakech",
    start_at: "2026-12-04T10:30:00",
    end_at: "2026-12-04T13:45:00",
    amount: 420,
    visible_to_client: true,
    details: { city_from: "Paris", city_to: "Marrakech", from: "CDG", to: "RAK" },
  };
}

function hidden(): VoyageItemInput {
  return {
    id: HIDDEN,
    booking_id: BOOKING,
    kind: "transfer",
    title: "Transfert secret",
    start_at: "2026-12-04T14:00:00",
    amount: 80,
    visible_to_client: false,
  };
}

function docs(): VoyageDocInput[] {
  return [
    {
      id: "pass",
      booking_id: BOOKING,
      storage_path: `customers/${BOOKING}/passport.pdf`,
      file_name: "passeport.pdf",
      visible_to_client: true,
      kind: "passport",
    },
    {
      id: "voucher",
      booking_id: BOOKING,
      storage_path: `bookings/${BOOKING}/voucher.pdf`,
      file_name: "confirmation.pdf",
      visible_to_client: true,
      kind: "voucher",
    },
    {
      id: "cache",
      booking_id: BOOKING,
      storage_path: `bookings/${BOOKING}/cache.pdf`,
      file_name: "cache.pdf",
      visible_to_client: false,
      kind: "voucher",
    },
  ];
}

function lecture() {
  const projected = projectVoyageLecture({
    booking: stay(),
    items: [hotel(), flight(), hidden()],
    docs: docs(),
    hidePrices: false,
    travelerCount: 2,
    agencyFeeRate: 0,
  });
  assert.equal(projected.open, true);
  if (!projected.open) throw new Error("séjour fermé");
  return projected.lecture;
}

test("le jeton est long, l’empreinte ne le contient pas", () => {
  const token = voyageShareToken();
  assert.equal(isVoyageShareToken(token), true);
  assert.equal(isVoyageShareToken("court"), false);
  const hash = voyageShareHash(token);
  assert.equal(hash.includes(token), false);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(voyageShareCreatedSummary("TB-2026-9001", false).includes(token), false);
  assert.equal(voyageShareRevokedSummary("TB-2026-9001").includes(token), false);
});

test("la page ne montre que le séjour client, avec les prix", () => {
  const view = lecture();
  assert.deepEqual(
    view.items.map((item) => item.title).sort(),
    ["Paris → Marrakech", "Riad de l’Exemple"]
  );
  assert.equal(view.docs.length, 1);
  assert.equal(view.docs[0]?.file_name, "confirmation.pdf");
  assert.match(view.priceLabel || "", /2[\s\u00a0\u202f]?820/);
  const html = renderToStaticMarkup(createElement(ClientVoyageLecture, { lecture: view, token: "a".repeat(43) }));
  assert.match(html, /Riad de l’Exemple/);
  assert.match(html, /Paris → Marrakech/);
  assert.match(html, /Montant du séjour/);
  assert.match(html, /Bienvenue à Marrakech/);
  assert.match(html, /Lecture seule/);
  assert.match(html, /confirmation\.pdf/);
  assert.equal(html.includes("Transfert secret"), false);
  assert.equal(html.includes("marge secrète"), false);
  assert.equal(html.includes("marge interne"), false);
  assert.equal(html.includes("IATA"), false);
  assert.equal(html.includes("APST"), false);
  assert.equal(html.includes("passeport"), false);
  assert.equal(html.includes("customers/"), false);
  assert.equal(html.includes("secret@hotel.test"), false);
  assert.equal(html.includes("/mon-compte"), false);
  assert.equal(html.includes("Modifier ce voyage"), false);
  assert.equal(html.includes("Payer"), false);
  assert.equal(html.includes("Annuler cette réservation"), false);
});

test("un séjour caché ou aux prix masqués ne fuit rien", () => {
  const closed = projectVoyageLecture({
    booking: stay({ visible_to_client: false, title: "Séjour secret" }),
    items: [hotel()],
    docs: docs(),
    hidePrices: false,
    travelerCount: 1,
    agencyFeeRate: 0,
  });
  assert.equal(closed.open, false);
  assert.equal(JSON.stringify(closed).includes("Séjour secret"), false);

  const masked = projectVoyageLecture({
    booking: stay(),
    items: [hotel(), flight()],
    docs: docs(),
    hidePrices: true,
    travelerCount: 1,
    agencyFeeRate: 0,
  });
  assert.equal(masked.open, true);
  if (!masked.open) return;
  assert.equal(masked.lecture.priceLabel, null);
  assert.equal(JSON.stringify(masked.lecture.items).includes("2400"), false);
  assert.equal(JSON.stringify(masked.lecture.items).includes("420"), false);
});

test("créer, régénérer et désactiver gardent l’empreinte et ne touchent pas au dossier", async () => {
  const admin = memoryAdmin({
    crm_bookings: [{ id: BOOKING, reference: "TB-2026-9001", visible_to_client: true }],
  });
  const db = admin as unknown as SupabaseClient;
  const created = await createVoyageShare(db, {
    bookingId: BOOKING,
    staffId: null,
    origin: "https://travelba.fr",
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const token = created.url.split("/voyage/")[1];
  assert.match(created.url, /^https:\/\/travelba\.fr\/voyage\/[A-Za-z0-9_-]{43,}$/);
  const stored = admin.tables.crm_voyage_shares[0];
  assert.equal(stored.token_hash, voyageShareHash(token));
  assert.equal(JSON.stringify(stored).includes(token), false);
  assert.equal(admin.writes.some((row) => row.table === "crm_bookings"), false);
  const again = await createVoyageShare(db, { bookingId: BOOKING, staffId: null, origin: "https://travelba.fr" });
  assert.equal(again.ok, false);
  if (again.ok) return;
  assert.equal(again.error, "Un lien est déjà actif.");

  const replaced = await createVoyageShare(db, {
    bookingId: BOOKING,
    staffId: null,
    origin: "https://travelba.fr",
    replace: true,
  });
  assert.equal(replaced.ok, true);
  if (!replaced.ok) return;
  const next = replaced.url.split("/voyage/")[1];
  assert.notEqual(next, token);
  const old = await readVoyageShareLink(db, token);
  assert.equal(old.state, "revoked");
  const live = await readVoyageShareLink(db, next);
  assert.equal(live.state, "valid");
  assert.equal(live.bookingId, BOOKING);

  const revoked = await revokeVoyageShare(db, { bookingId: BOOKING, shareId: replaced.partage_id });
  assert.equal(revoked.ok, true);
  if (!revoked.ok) return;
  assert.equal(revoked.revoque, 1);
  assert.equal((await readVoyageShareLink(db, next)).state, "revoked");
  assert.equal(voyageShareCreatedSummary(replaced.reference, true).includes(next), false);
});

test("le menu ajoute l’entrée sans changer le cadre du menu", () => {
  const editor = readFileSync(new URL("../../components/admin/BookingEditor.tsx", import.meta.url), "utf8");
  const menu = editor.slice(editor.indexOf("const moreMenu ="), editor.indexOf("const dossierMenu ="));
  assert.ok(menu.indexOf("Lien interne équipe") < menu.indexOf("Partager le carnet au client"));
  assert.ok(menu.indexOf("Partager le carnet au client") < menu.indexOf("Aperçu public du carnet"));
  assert.match(menu, /setVoyageOpen\(true\)/);
  assert.match(editor, /<VoyageShareDialog/);
  assert.match(editor, /<AnchoredMenu/);
  const frame = readFileSync(new URL("../../components/admin/AnchoredMenu.tsx", import.meta.url), "utf8");
  assert.match(frame, /className="relative" data-dossier-menu/);
  assert.equal(editor.includes("absolute right-0 z-30 mt-2"), false);
  const page = readFileSync(new URL("../../app/voyage/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /ClientVoyageLecture/);
  assert.match(page, /index: false/);
  const proxy = readFileSync(new URL("../../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /\/voyage/);
  assert.match(proxy, /noindex, nofollow/);
  const files = readFileSync(new URL("../../app/api/files/route.ts", import.meta.url), "utf8");
  assert.ok(files.indexOf("isVoyageShareToken") < files.indexOf("isTripShareCode(partage)"));
  const mcp = readFileSync(new URL("./mcp-voyage-share.ts", import.meta.url), "utf8");
  assert.match(mcp, /voyageShareCreatedSummary/);
  assert.equal(mcp.includes("console."), false);
});

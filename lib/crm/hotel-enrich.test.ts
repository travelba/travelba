import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  HOTEL_PHOTO_BACKFILL_CONFIRM,
  corrigerFicheHotel,
  poserPhotoHotel,
  detecterFichesVerifieesSansPhoto,
  hotelBackfillLine,
  hotelPhotoBackfillDecision,
  planHotelBackfill,
  planVerifiedHotelPhotoBackfill,
  runHotelEnrichment,
  validerFicheHotel,
  verifiedHotelPhotoBackfillBlocked,
} from "./hotel-enrich";
import { mergeHotelProfile, sniffHotelImage, splitHotelKey, verifyHotelProfile, type HotelProfile } from "./hotel-profile";
import { emptyHotelWebFacts, hotelCacheKey, hotelCityKey, hotelNameKey } from "./hotel-web";

const DESCRIPTION =
  "Palace au cœur de Paris, face à la place Vendôme, avec un salon et un jardin intérieur.";

function jpeg(width = 1200, height = 800) {
  const bytes = new Uint8Array(64);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  bytes[4] = 0x00;
  bytes[5] = 11;
  bytes[6] = 8;
  bytes[7] = (height >> 8) & 255;
  bytes[8] = height & 255;
  bytes[9] = (width >> 8) & 255;
  bytes[10] = width & 255;
  bytes[11] = 1;
  bytes[15] = 0xff;
  bytes[16] = 0xd9;
  return bytes;
}

function memoryAdmin(tables: Record<string, Record<string, unknown>[]>) {
  const uploads: string[] = [];
  const updates: { table: string; values: Record<string, unknown> }[] = [];
  function from(table: string) {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let limitN = 1000;
    const rows = () => {
      if (!tables[table]) tables[table] = [];
      return tables[table];
    };
    const matched = () => rows().filter((row) => filters.every((fn) => fn(row))).slice(0, limitN);
    const api = {
      select() {
        return api;
      },
      eq(col: string, val: unknown) {
        filters.push((row) => row[col] === val);
        return api;
      },
      ilike(col: string, pattern: string) {
        const token = pattern.replace(/%/g, "").toLowerCase();
        filters.push((row) => String(row[col] || "").toLowerCase().includes(token));
        return api;
      },
      in(col: string, values: unknown[]) {
        filters.push((row) => values.includes(row[col]));
        return api;
      },
      contains(col: string, value: Record<string, unknown>) {
        filters.push((row) => {
          const cell = row[col];
          if (!cell || typeof cell !== "object") return false;
          return Object.entries(value).every(([key, item]) => (cell as Record<string, unknown>)[key] === item);
        });
        return api;
      },
      limit(n: number) {
        limitN = n;
        return api;
      },
      order() {
        return api;
      },
      range() {
        return api;
      },
      maybeSingle: async () => ({ data: matched()[0] || null, error: null }),
      upsert: async (row: Record<string, unknown>) => {
        const list = rows();
        const index = list.findIndex((item) => {
          if (row.cache_key) return item.cache_key === row.cache_key;
          return item.name_key === row.name_key && item.city_key === row.city_key;
        });
        if (index >= 0) list[index] = { ...list[index], ...row };
        else list.push({ id: `id-${list.length + 1}`, ...row });
        return { error: null };
      },
      update(values: Record<string, unknown>) {
        return {
          eq(col: string, val: unknown) {
            filters.push((row) => row[col] === val);
            updates.push({ table, values });
            for (const row of matched()) Object.assign(row, values);
            return { error: null };
          },
        };
      },
      then(resolve: (value: unknown) => void) {
        resolve({ data: matched(), error: null });
      },
    };
    return api;
  }
  return {
    from,
    storage: {
      from() {
        return {
          upload: async (path: string) => {
            uploads.push(path);
            return { error: null };
          },
        };
      },
    },
    uploads,
    updates,
    tables,
  };
}

function savedDetails(admin: { tables: Record<string, Record<string, unknown>[]> }) {
  return admin.tables.crm_booking_items[0].details as Record<string, unknown>;
}

function card(details: Record<string, unknown>, extra?: Record<string, unknown>) {
  return {
    id: "carte-1",
    kind: "hotel",
    title: "Ritz",
    supplier: null,
    lifecycle: "active",
    details,
    ...extra,
  };
}

const fullProfile = {
  id: "fiche-1",
  name_key: "ritz",
  city_key: "paris",
  hotel_name: "Ritz",
  city: "Paris",
  country: "France",
  address: "15 Place Vendôme, 75001 Paris",
  website: "https://www.ritzparis.com/",
  phone: "+33142603830",
  description: DESCRIPTION,
  check_in_time: "15:00",
  check_out_time: "12:00",
  contacts: {
    reception: { email: "desk@ritzparis.com", phone: "+33142603830", email_status: "a_verifier" },
    reservations: { email: "reservations@ritzparis.com", phone: null, email_status: "a_verifier" },
    concierge: { email: null, phone: "+33143163070", email_status: null },
  },
  photos: [{ path: "ritz-paris/a.jpg", url: "https://proj.supabase.co/storage/v1/object/public/hotel-photos/ritz-paris/a.jpg", caption: "Façade" }],
  sources: ["https://www.ritzparis.com/fr"],
  citations: ["https://www.ritzparis.com/fr"],
  status: "auto",
  attempts: 1,
  searched_at: "2026-11-18T00:00:00.000Z",
  last_searched_at: "2026-11-18T00:00:00.000Z",
  last_verified_at: null,
};

test("la fiche complète est lue avant Perplexity et ne change pas la visibilité", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Ritz", city: "Paris", visible_to_client: true, client_hidden: false })],
    crm_hotel_profiles: [fullProfile],
    crm_le_hotels: [],
  });
  let called = false;
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    fetchImpl: async () => {
      called = true;
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(called, false);
  assert.equal(result.depuis_fiche, true);
  assert.equal(result.fiche?.statut, "auto");
  assert.equal(result.fiche?.adresse, "15 Place Vendôme, 75001 Paris");
  const saved = admin.tables.crm_booking_items[0].details as Record<string, unknown>;
  assert.equal(saved.address, "15 Place Vendôme, 75001 Paris");
  assert.equal(saved.description, DESCRIPTION);
  assert.equal(saved.visible_to_client, true);
  assert.equal(saved.client_hidden, false);
  assert.equal(saved.needs_review, true);
  assert.equal(admin.updates.every((update) => !("visible_to_client" in update.values)), true);
  assert.ok(result.rempli.includes("adresse"));
  assert.ok(!result.rempli.includes("photos") || Array.isArray(saved.photos));
});

test("une recherche stocke la photo officielle et laisse l’adresse déjà écrite", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Ritz", city: "Paris", address: "15 Place Vendôme, 75001 Paris" })],
    crm_hotel_profiles: [],
    crm_le_hotels: [],
    crm_hotel_web_profiles: [],
  });
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test", NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co" },
    fetchImpl: async (input) => {
      if (String(input).includes("perplexity")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    address: "1 Rue Autre, 75002 Paris",
                    website: "https://www.ritzparis.com/",
                    description: DESCRIPTION,
                    check_in: "15:00",
                    check_out: "12:00",
                    reception: { phone: "+33142603830", email: "desk@ritzparis.com" },
                    reservations: { phone: null, email: "reservations@ritzparis.com" },
                    concierge: { phone: "+33143163070", email: null },
                    photos: [],
                    sources: ["https://www.ritzparis.com/fr"],
                  }),
                },
              },
            ],
            images: [
              { image_url: "https://www.ritzparis.com/media/facade.jpg" },
              { image_url: "https://images.unsplash.com/photo.jpg" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(jpeg(), { status: 200 });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(admin.uploads.length, 1);
  const saved = admin.tables.crm_booking_items[0].details as Record<string, unknown>;
  assert.equal(saved.address, "15 Place Vendôme, 75001 Paris");
  const photos = saved.photos as { url: string }[];
  assert.equal(photos.length, 1);
  assert.match(photos[0].url, /hotel-photos/);
  assert.equal(photos.some((photo) => photo.url.includes("unsplash")), false);
  const fiche = admin.tables.crm_hotel_profiles[0];
  assert.equal(fiche.status, "auto");
  const contacts = fiche.contacts as { reception: { email_status: string } };
  assert.equal(contacts.reception.email_status, "a_verifier");
  assert.equal(result.fiche?.contacts.reception.email, "desk@ritzparis.com");
});

test("le fournisseur Little Emperors ne suffit pas, le catalogue oui", async () => {
  const supplier = memoryAdmin({
    crm_booking_items: [
      card(
        { hotel_name: "St. Regis Dubai", city: "Dubai" },
        { title: "St. Regis Dubai", supplier: "Little Emperors" }
      ),
    ],
    crm_le_hotels: [],
    crm_hotel_profiles: [],
    crm_hotel_web_profiles: [],
  });
  let called = false;
  await runHotelEnrichment(supplier as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async () => {
      called = true;
      return new Response("{}", { status: 500 });
    },
  });
  assert.equal(called, true);

  const catalog = memoryAdmin({
    crm_booking_items: [
      card({ hotel_name: "Hotel Viu Milan", city: "Milan" }, { title: "Hotel Viu Milan", supplier: "Little Emperors" }),
    ],
    crm_le_hotels: [{ hotel_name: "Hotel Viu Milan", city: "Milan", le_hotel_id: 9 }],
  });
  let catalogCalled = false;
  const ignored = await runHotelEnrichment(catalog as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async (input) => {
      if (String(input).includes("perplexity")) catalogCalled = true;
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(ignored.statut, "ignore");
  assert.equal(catalogCalled, false);
  assert.match(ignored.message, /Little Emperors/);
  assert.equal(savedDetails(catalog).le_hotel_id, undefined);

  const linked = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Park Hyatt", city: "Phu Quoc", le_hotel_id: 44 })],
    crm_le_hotels: [],
  });
  const byId = await runHotelEnrichment(linked as unknown as SupabaseClient, "carte-1", {
    fetchImpl: async () => {
      throw new Error("perplexity");
    },
  });
  assert.equal(byId.statut, "ignore");
});

test("valider une fiche sans photo prend les images du site officiel et ne montre pas la carte", async () => {
  const html = '<img src="https://www.ritzparis.com/wp-content/uploads/2026/07/facade.png" alt="Façade"><img src="https://www.ritzparis.com/wp-content/uploads/logo.png">';
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Ritz", city: "Paris", visible_to_client: false, website: "https://www.ritzparis.com/" })],
    crm_hotel_profiles: [{ ...fullProfile, photos: [], status: "auto" }],
    crm_ratehawk_hotels: [],
  });
  const result = await validerFicheHotel(admin as unknown as SupabaseClient, "carte-1", {
    supabaseUrl: "https://proj.supabase.co",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes(".png")) return new Response(jpeg(), { status: 200 });
      return new Response(html, { status: 200 });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.fiche?.statut, "verified");
  assert.equal(result.fiche?.raison_photos, "");
  assert.equal(result.fiche?.photos.length, 1);
  assert.match(result.fiche?.photos[0]?.url || "", /hotel-photos/);
  assert.equal(result.fiche?.photos[0]?.source, "site");
  const saved = savedDetails(admin);
  assert.equal(saved.visible_to_client, false);
  assert.equal(saved.hotel_profile_status, "verified");
  const photos = saved.photos as { url: string }[];
  assert.equal(photos.length, 1);
  assert.match(photos[0].url, /hotel-photos/);
});

test("valider sans photo avertit l’agent et ne montre pas la carte", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Ritz", city: "Paris", visible_to_client: false, website: "https://www.ritzparis.com/" })],
    crm_hotel_profiles: [{ ...fullProfile, photos: [], status: "auto" }],
    crm_ratehawk_hotels: [],
  });
  const result = await validerFicheHotel(admin as unknown as SupabaseClient, "carte-1", {
    supabaseUrl: "https://proj.supabase.co",
    fetchImpl: async () => new Response("", { status: 404 }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.fiche?.statut, "verified");
  assert.equal(result.fiche?.photos.length, 0);
  assert.match(result.avertissement || "", /Aucune photo/);
  assert.match(result.message, /sans photo/);
  assert.match(result.message, /Aucun message/);
  assert.match(result.message, /visibilité/);
  const saved = savedDetails(admin);
  assert.equal(saved.visible_to_client, false);
  assert.equal(saved.hotel_profile_status, "verified");
});

test("le rattrapage des fiches vérifiées sans photo n’écrit en production qu’avec la phrase exacte", () => {
  assert.equal(verifiedHotelPhotoBackfillBlocked({ supabaseUrl: "https://fsmfozxgujskluxakeoq.supabase.co" }), "base de production");
  assert.equal(verifiedHotelPhotoBackfillBlocked({ siteUrl: "https://travelba.fr" }), "site de production");
  assert.equal(verifiedHotelPhotoBackfillBlocked({ vercelEnv: "production" }), "environnement de production");
  assert.equal(verifiedHotelPhotoBackfillBlocked({ supabaseUrl: "https://exemple.supabase.co", siteUrl: "http://localhost:3000" }), "");
  const prod = { write: true, siteUrl: "https://travelba.fr", supabaseUrl: "https://fsmfozxgujskluxakeoq.supabase.co" };
  assert.equal(hotelPhotoBackfillDecision({ ...prod, confirm: "" }).ecrire, false);
  assert.equal(hotelPhotoBackfillDecision({ ...prod, confirm: "oui" }).ecrire, false);
  assert.equal(hotelPhotoBackfillDecision({ ...prod, write: false, confirm: HOTEL_PHOTO_BACKFILL_CONFIRM }).ecrire, false);
  assert.equal(hotelPhotoBackfillDecision({ ...prod, confirm: HOTEL_PHOTO_BACKFILL_CONFIRM }).ecrire, true);
  assert.equal(
    hotelPhotoBackfillDecision({ write: true, confirm: "", supabaseUrl: "https://exemple.supabase.co" }).ecrire,
    true
  );
  assert.deepEqual(
    planVerifiedHotelPhotoBackfill([
      { hotel_name: "AWA Holbox", city: "Isla Holbox", status: "verified", website: "https://www.awaholbox.com/", photos: [] },
      {
        hotel_name: "Ritz",
        city: "Paris",
        status: "verified",
        photos: [{ url: "https://proj.supabase.co/storage/v1/object/public/hotel-photos/ritz/a.jpg" }],
      },
      { hotel_name: "Vide", city: "Lyon", status: "auto", photos: [] },
    ]).map((line) => line.nom),
    ["AWA Holbox"]
  );
});

test("le contrôle lit les fiches vérifiées sans photo et ignore les autres", async () => {
  const admin = memoryAdmin({
    crm_hotel_profiles: [
      { hotel_name: "AWA Holbox", city: "Isla Holbox", status: "verified", website: "https://www.awaholbox.com/", photos: [] },
      {
        hotel_name: "Ritz",
        city: "Paris",
        status: "verified",
        photos: [{ url: "https://proj.supabase.co/storage/v1/object/public/hotel-photos/ritz/a.jpg" }],
      },
      { hotel_name: "Vide", city: "Lyon", status: "auto", photos: [] },
    ],
  });
  const found = await detecterFichesVerifieesSansPhoto(admin as unknown as SupabaseClient);
  assert.equal(found.erreur, "");
  assert.equal(found.nombre, 1);
  assert.equal(found.fiches[0]?.nom, "AWA Holbox");
});

test("valider la fiche ne publie pas la carte et ne prépare aucun envoi", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [
      card({
        hotel_name: "Ritz",
        city: "Paris",
        visible_to_client: false,
        needs_review: true,
        review_reason: "Infos hôtel trouvées par recherche web",
      }),
    ],
    crm_hotel_profiles: [fullProfile],
  });
  const result = await validerFicheHotel(admin as unknown as SupabaseClient, "carte-1");
  assert.equal(result.ok, true);
  assert.match(result.message, /Aucun message/);
  assert.match(result.message, /visibilité/);
  assert.equal(result.fiche?.statut, "verified");
  assert.equal(result.fiche?.contacts.reception.email_status, "verifie");
  const saved = admin.tables.crm_booking_items[0].details as Record<string, unknown>;
  assert.equal(saved.visible_to_client, false);
  assert.equal(saved.hotel_profile_status, "verified");
  assert.equal("needs_review" in saved, false);
  assert.equal("review_reason" in saved, false);
  assert.equal(admin.updates.every((update) => update.values.visible_to_client === undefined && "details" in update.values), true);
});

test("le plan de rattrapage dédoublonne et écarte Little Emperors", () => {
  const plan = planHotelBackfill(
    [
      { id: "a", kind: "hotel", title: "St. Regis Dubai", supplier: "Little Emperors", lifecycle: "active", details: { hotel_name: "St. Regis Dubai", city: "Dubai", address: "1 Sheikh Mohammed bin Rashid Blvd, Dubai" } },
      { id: "b", kind: "hotel", title: "St. Regis Dubai", supplier: "Expedia", lifecycle: "active", details: { hotel_name: "St. Regis Dubai", city: "Dubai", address: "1 Sheikh Mohammed bin Rashid Blvd, Dubai" } },
      { id: "c", kind: "hotel", title: "Hotel Viu Milan", lifecycle: "active", details: { hotel_name: "Hotel Viu Milan", city: "Milan" } },
      { id: "d", kind: "hotel", title: "Park Hyatt", lifecycle: "active", details: { hotel_name: "Park Hyatt", city: "Phu Quoc", le_hotel_id: 8 } },
      { id: "e", kind: "hotel", title: "Mondrian", lifecycle: "cancelled", details: { hotel_name: "Mondrian", city: "Bordeaux" } },
    ],
    [{ hotel_name: "Hotel Viu Milan", city: "Milan" }]
  );
  assert.equal(plan.length, 1);
  assert.equal(plan[0].name, "St. Regis Dubai");
  assert.deepEqual(plan[0].ids, ["a", "b"]);
  assert.ok(plan[0].gaps.includes("site"));
  assert.ok(!plan[0].gaps.includes("adresse"));
});

test("une fiche vérifiée ne remplace pas un e-mail, un e-mail nouveau reste à vérifier", () => {
  const current = {
    id: "1",
    name_key: "ritz",
    city_key: "paris",
    hotel_name: "Ritz",
    city: "Paris",
    country: "France",
    address: "15 Place Vendôme, 75001 Paris",
    website: "https://www.ritzparis.com/",
    description: DESCRIPTION,
    check_in_time: "15:00",
    check_out_time: "12:00",
    contacts: {
      reception: { email: "desk@ritzparis.com", phone: null, email_status: "verifie" as const },
      reservations: { email: null, phone: null, email_status: null },
      concierge: { email: null, phone: null, email_status: null },
    },
    photos: [],
    sources: [],
    status: "verified" as const,
    attempts: 1,
    last_searched_at: null,
    last_verified_at: "2026-11-01T00:00:00.000Z",
  } satisfies HotelProfile;
  const facts = emptyHotelWebFacts();
  facts.reception = { email: "autre@ritzparis.com", phone: "+33142603830" };
  facts.reservations = { email: "reservations@ritzparis.com", phone: null };
  const next = mergeHotelProfile(current, facts, { name: "Ritz", city: "Paris", searched: true });
  assert.equal(next.contacts.reception.email, "desk@ritzparis.com");
  assert.equal(next.contacts.reception.email_status, "verifie");
  assert.equal(next.contacts.reservations.email, "reservations@ritzparis.com");
  assert.equal(next.contacts.reservations.email_status, "a_verifier");
  assert.equal(next.status, "auto");
  const verified = verifyHotelProfile(next);
  assert.equal(verified.status, "verified");
  assert.equal(verified.contacts.reservations.email_status, "verifie");
  assert.equal(sniffHotelImage(jpeg())?.type, "image/jpeg");
  assert.equal(sniffHotelImage(new Uint8Array([0x3c, 0x73, 0x76, 0x67])), null);
});

const LE_DESCRIPTION =
  "Hôtel en bord de mer, avec un hall clair, une piscine et un jardin planté face à la plage.";

function lePayload(id: number, name: string) {
  return {
    id,
    name,
    description: LE_DESCRIPTION,
    website: "https://www.editionhotels.com/miami-beach/",
    address: "2901 Collins Avenue, Miami Beach",
    short_info: { check_in_time: "16:00", check_out_time: "11:00" },
    images_gallery: [{ image_url: "https://d13bre0qp8legl.cloudfront.net/lobby.jpg", description: "Lobby" }],
    reservations_email: "reservations@edition.test",
  };
}

test("une carte Little Emperors reprend la fiche Little sans recherche", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        { hotel_name: "The NoMad Hotel", city: "London", le_hotel_id: 9882 },
        { supplier: "Little Emperors" }
      ),
    ],
    crm_le_hotels: [{ le_hotel_id: 9882, hotel_name: "The NoMad Hotel, London", city: "London", country: "United Kingdom" }],
    crm_hotel_contacts: [
      { le_hotel_id: 9882, contact_type: "Reception", email: "reception@nomad.test", phone: "+33142603830" },
    ],
  });
  let perplexity = false;
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("perplexity")) perplexity = true;
      if (url.includes("/hotels/9882")) return new Response(JSON.stringify(lePayload(9882, "The NoMad Hotel, London")), { status: 200 });
      return new Response("{}", { status: 404 });
    },
  });
  assert.equal(perplexity, false);
  assert.equal(result.statut, "complete");
  assert.match(result.message, /Aucune recherche/);
  const details = savedDetails(admin);
  assert.equal(details.le_hotel_id, 9882);
  assert.equal(details.description, LE_DESCRIPTION);
  const contacts = details.hotel_contacts as { email: string }[];
  assert.equal(contacts.some((person) => person.email === "reception@nomad.test"), true);
  const photos = details.photos as { url: string }[];
  assert.match(photos[0].url, /lobby\.jpg/);
  assert.equal(admin.tables.crm_hotel_profiles, undefined);
});

test("une carte Expedia d’un hôtel Little Emperors reprend cette fiche sans identifiant ni Perplexity", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [
      card({ hotel_name: "EDITION Miami", city: "Miami" }, { supplier: "Expedia", title: "EDITION Miami" }),
    ],
    crm_le_hotels: [
      { le_hotel_id: 803, hotel_name: "The Miami Beach EDITION", city: "Miami", country: "United States" },
      { le_hotel_id: 8360, hotel_name: "The New York EDITION", city: "New York", country: "United States" },
    ],
    crm_hotel_contacts: [
      { le_hotel_id: 803, contact_type: "Concierge", email: "concierge@edition.test", phone: "" },
    ],
  });
  let perplexity = false;
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("perplexity")) perplexity = true;
      if (url.includes("/hotels/803")) return new Response(JSON.stringify(lePayload(803, "The Miami Beach EDITION")), { status: 200 });
      return new Response("{}", { status: 404 });
    },
  });
  assert.equal(perplexity, false);
  assert.equal(result.statut, "complete");
  const details = savedDetails(admin);
  assert.equal(details.le_hotel_id, undefined);
  assert.equal(details.source_family, undefined);
  assert.equal(details.description, LE_DESCRIPTION);
  const contacts = details.hotel_contacts as { type: string; email: string }[];
  assert.equal(contacts.some((person) => person.email === "concierge@edition.test"), true);
  assert.equal(contacts.some((person) => person.email === "reservations@edition.test"), true);
  const photos = details.photos as { url: string }[];
  assert.match(photos[0].url, /lobby\.jpg/);
  assert.equal(admin.tables.crm_hotel_profiles, undefined);
});

test("un hôtel absent de Little Emperors lance Perplexity et enregistre la fiche", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Maison Calme", city: "Lyon" })],
    crm_le_hotels: [{ le_hotel_id: 803, hotel_name: "The Miami Beach EDITION", city: "Miami" }],
    crm_hotel_profiles: [],
    crm_hotel_web_profiles: [],
  });
  let perplexity = false;
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async (input) => {
      if (!String(input).includes("perplexity")) return new Response("{}", { status: 404 });
      perplexity = true;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  address: "12 Rue de la République, 69002 Lyon",
                  website: "https://www.maison-calme.test/",
                  description: LE_DESCRIPTION,
                  check_in: "15:00",
                  check_out: "11:00",
                  reception: { phone: "+33142603830", email: "reception@maison-calme.test" },
                  reservations: { phone: null, email: "reservations@maison-calme.test" },
                  concierge: { phone: null, email: null },
                  photos: [],
                  sources: ["https://www.maison-calme.test/"],
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    },
  });
  assert.equal(perplexity, true);
  assert.equal(result.statut, "complete");
  const details = savedDetails(admin);
  assert.equal(details.le_hotel_id, undefined);
  const contacts = details.hotel_contacts as { email: string }[];
  assert.equal(contacts.some((person) => person.email === "reception@maison-calme.test"), true);
  assert.equal(admin.tables.crm_hotel_profiles.length, 1);
  const profile = admin.tables.crm_hotel_profiles[0];
  const profileContacts = profile.contacts as { reception: { email: string } };
  assert.equal(profileContacts.reception.email, "reception@maison-calme.test");
});

test("le plan reconnaît Little Emperors, écarte les faux hôtels et dédoublonne", () => {
  const catalogue = [
    { hotel_name: "The NoMad Hotel, London", city: "London", country: "United Kingdom" },
    { hotel_name: "Six Senses Con Dao", city: "Vung Tau", country: "Vietnam" },
    { hotel_name: "The Miami Beach EDITION", city: "Miami", country: "United States" },
    { hotel_name: "Hotel Nantipa - A Tico Beach Experience", city: "Santa Teresa", country: "Costa Rica" },
    { hotel_name: "The Savoy London", city: "London", country: "United Kingdom" },
    { hotel_name: "Lotte New York Palace", city: "New York", country: "United States" },
    { hotel_name: "AMARA Limassol", city: "Limassol", country: "Cyprus" },
  ];
  const plan = planHotelBackfill(
    [
      { id: "nomad", kind: "hotel", title: "The NoMad Hotel", lifecycle: "active", details: { hotel_name: "The NoMad Hotel", city: "London" } },
      { id: "condao", kind: "hotel", title: "Six Senses Con Dao", lifecycle: "active", details: { hotel_name: "Six Senses Con Dao", city: "Con Dao" } },
      { id: "edition", kind: "hotel", title: "EDITION Miami", lifecycle: "active", details: { hotel_name: "EDITION Miami", city: "Miami" } },
      { id: "nantipa", kind: "hotel", title: "Nantipa", lifecycle: "active", details: { hotel_name: "Nantipa", city: "Santa Teresa" } },
      { id: "savoy", kind: "hotel", title: "Hôtel Le Savoy", lifecycle: "active", details: { hotel_name: "Hôtel Le Savoy", city: "Méribel", country: "France" } },
      { id: "lotte", kind: "hotel", title: "New Yorker by Lotte", lifecycle: "active", details: { hotel_name: "New Yorker by Lotte", city: "New York" } },
      { id: "amara", kind: "hotel", title: "AMARA", lifecycle: "active", details: { hotel_name: "AMARA", city: "Avoriaz", country: "France", website: "https://amara-avoriaz.test/" } },
      { id: "phuket", kind: "hotel", title: "Phuket", lifecycle: "active", details: { hotel_name: "Phuket", city: "Phuket" } },
      { id: "france", kind: "hotel", title: "France", lifecycle: "active", details: { hotel_name: "France", city: "Paris" } },
      { id: "airbnb", kind: "hotel", supplier: "Airbnb", title: "Loft du port", lifecycle: "active", details: { hotel_name: "Loft du port", city: "Lisbonne" } },
      { id: "villa", kind: "hotel", supplier: "Location de villa", title: "Casa do Mar", lifecycle: "active", details: { hotel_name: "Casa do Mar", city: "Comporta" } },
      {
        id: "verde-a",
        kind: "hotel",
        title: "Verdelago Resort",
        lifecycle: "active",
        details: { hotel_name: "Verdelago Resort", city: "Altura", website: "https://www.verdelago.com/" },
      },
      {
        id: "verde-b",
        kind: "hotel",
        title: "Verdelago Resort",
        lifecycle: "active",
        details: { hotel_name: "Verdelago Resort", city: "Castro Marim", website: "https://verdelago.com/fr", address: "Praia Verde, 8950-412 Castro Marim" },
      },
      {
        id: "sol-a",
        kind: "hotel",
        title: "Casa Sol",
        lifecycle: "active",
        details: { hotel_name: "Casa Sol", city: "Altura", address: "Rua das Dunas 4, 8950 Altura" },
      },
      {
        id: "sol-b",
        kind: "hotel",
        title: "Casa Sol",
        lifecycle: "active",
        details: { hotel_name: "Casa Sol", city: "Castro Marim", address: "Rua das Dunas 4, 8950 Altura" },
      },
    ],
    catalogue
  );
  const names = plan.map((group) => group.name).sort();
  assert.deepEqual(names, ["AMARA", "Casa Sol", "Hôtel Le Savoy", "New Yorker by Lotte", "Verdelago Resort"]);
  assert.deepEqual(plan.find((group) => group.name === "Verdelago Resort")?.ids, ["verde-a", "verde-b"]);
  assert.deepEqual(plan.find((group) => group.name === "Casa Sol")?.ids, ["sol-a", "sol-b"]);
  assert.equal(plan.some((group) => group.ids.includes("phuket") || group.ids.includes("airbnb")), false);
});

test("W South Beach reste à chercher, et Kyriad sans ville est signalé", () => {
  const plan = planHotelBackfill(
    [
      {
        id: "w",
        kind: "hotel",
        title: "W South Beach",
        lifecycle: "active",
        details: { hotel_name: "W South Beach", city: "Miami Beach" },
      },
      {
        id: "kyriad",
        kind: "hotel",
        title: "Kyriad Blois Nord",
        lifecycle: "active",
        details: { hotel_name: "Kyriad Blois Nord" },
      },
      {
        id: "edition",
        kind: "hotel",
        title: "EDITION Miami",
        lifecycle: "active",
        details: { hotel_name: "EDITION Miami", city: "Miami" },
      },
    ],
    [
      { hotel_name: "1 Hotel South Beach", city: "Miami", country: "United States" },
      { hotel_name: "W Miami (Brickell)", city: "Miami", country: "United States" },
      { hotel_name: "The Miami Beach EDITION", city: "Miami", country: "United States" },
    ]
  );
  assert.equal(plan.some((group) => group.ids.includes("edition")), false);
  const south = plan.find((group) => group.ids.includes("w"));
  assert.ok(south);
  assert.equal(south?.ville_absente, false);
  const kyriad = plan.find((group) => group.ids.includes("kyriad"));
  assert.ok(kyriad);
  assert.equal(kyriad?.ville_absente, true);
  assert.equal(kyriad?.city, "");
  assert.match(hotelBackfillLine(kyriad!), /Kyriad Blois Nord/);
  assert.match(hotelBackfillLine(kyriad!), /ville absente, recherche par le nom/);
});

test("une carte sans ville est cherchée par le nom seul", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [card({ hotel_name: "Kyriad Blois Nord" }, { title: "Kyriad Blois Nord" })],
    crm_le_hotels: [],
    crm_hotel_profiles: [],
    crm_hotel_web_profiles: [],
  });
  const skipped = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    fetchImpl: async () => {
      throw new Error("réseau");
    },
  });
  assert.equal(skipped.statut, "ville_absente");

  let prompt = "";
  const searched = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    nomSeul: true,
    env: { PERPLEXITY_API_KEY: "test" },
    fetchImpl: async (input, init) => {
      if (!String(input).includes("perplexity")) return new Response("{}", { status: 404 });
      const body = JSON.parse(String(init?.body || "{}")) as { messages?: { role?: string; content?: string }[] };
      prompt = body.messages?.find((message) => message.role === "user")?.content || "";
      return new Response("{}", { status: 500 });
    },
  });
  assert.equal(searched.statut, "reponse_invalide");
  assert.match(prompt, /Kyriad Blois Nord/);
  assert.match(prompt, /inconnue/);
  assert.match(prompt, /nom seul/);
});

test("corrige les réservations et valide la fiche sans montrer la carte", async () => {
  const parts = splitHotelKey(hotelCacheKey("Dolce by Wyndham Versailles", "Versailles"));
  assert.ok(parts);
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        {
          hotel_name: "Dolce by Wyndham Versailles",
          city: "Versailles",
          country: "France",
          visible_to_client: true,
          needs_review: true,
          review_reason: "Infos hôtel trouvées par recherche web",
        },
        { id: "carte-dolce", booking_id: "11111111-1111-4111-8111-111111111111" }
      ),
    ],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        id: "fiche-dolce",
        name_key: parts.name_key,
        city_key: parts.city_key,
        hotel_name: "Dolce by Wyndham Versailles",
        city: "Versailles",
      },
    ],
  });
  const refused = await corrigerFicheHotel(admin as unknown as SupabaseClient, {
    dossier_id: "11111111-1111-4111-8111-111111111111",
    carte_id: "carte-dolce",
    contacts: [{ role: "réservations", email: "pas-un-email", telephone: "+33 1 73 95 60 00" }],
    valider: true,
  });
  assert.equal(refused.ok, false);
  assert.equal(admin.tables.crm_hotel_profiles[0]?.status, "auto");

  const result = await corrigerFicheHotel(admin as unknown as SupabaseClient, {
    dossier_id: "11111111-1111-4111-8111-111111111111",
    carte_id: "carte-dolce",
    contacts: [
      { role: "réservations", email: "reservations@dolcehotelversailles.com", telephone: "+33 1 73 95 60 00" },
    ],
    valider: true,
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /Aucun message/);
  assert.match(result.message, /visibilité/);
  assert.equal(result.fiche?.statut, "verified");
  assert.equal(result.fiche?.contacts.reservations.email, "reservations@dolcehotelversailles.com");
  assert.equal(result.fiche?.contacts.reservations.phone, "+33173956000");
  assert.equal(result.fiche?.contacts.reservations.email_status, "verifie");
  assert.equal(result.fiche?.contacts.reception.email, "desk@ritzparis.com");
  const saved = admin.tables.crm_booking_items[0];
  const details = saved?.details as Record<string, unknown>;
  assert.equal(details.visible_to_client, true);
  assert.equal(details.hotel_profile_status, "verified");
  assert.equal("needs_review" in details, false);
  assert.equal(admin.updates.every((update) => update.values.visible_to_client === undefined), true);

  const elsewhere = await corrigerFicheHotel(admin as unknown as SupabaseClient, {
    dossier_id: "22222222-2222-4222-8222-222222222222",
    carte_id: "carte-dolce",
    valider: true,
  });
  assert.equal(elsewhere.ok, false);

  const byId = await corrigerFicheHotel(admin as unknown as SupabaseClient, {
    fiche_id: "fiche-dolce",
    contacts: { reception: { telephone: "+33 1 73 95 60 00" } },
  });
  assert.equal(byId.ok, true);
  assert.equal(byId.fiche?.contacts.reception.phone, "+33173956000");
  assert.equal(byId.validee, true);

  const country = await corrigerFicheHotel(admin as unknown as SupabaseClient, {
    fiche_id: "fiche-dolce",
    pays: "France",
  });
  assert.equal(country.ok, true);
  assert.equal(country.fiche?.pays, "France");
  assert.match(country.message, /Pays enregistré/);
  assert.equal(country.fiche?.contacts.reception.phone, "+33173956000");
});

test("pose une photo https vérifiée sur la carte ou la fiche", async () => {
  const parts = splitHotelKey(hotelCacheKey("Regnum Bansko Mountain Resort", "Bansko"));
  assert.ok(parts);
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        { hotel_name: "Regnum Bansko Mountain Resort", city: "Bansko", address: "2770, Asanitsa 2770, Bansko" },
        { id: "carte-regnum", booking_id: "11111111-1111-4111-8111-111111111111" }
      ),
    ],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        id: "fiche-regnum",
        name_key: parts.name_key,
        city_key: parts.city_key,
        hotel_name: "Regnum Bansko Mountain Resort",
        city: "Bansko",
        country: "",
        photos: [],
      },
    ],
  });
  const url = "https://cdn.example/regnum.jpg";
  const image = async (input: string) => {
    if (input === url) return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });
    return new Response("page", { status: 200, headers: { "content-type": "text/html" } });
  };
  const refused = await poserPhotoHotel(admin as unknown as SupabaseClient, { carte_id: "carte-regnum", url: "http://cdn.example/regnum.jpg" }, image);
  assert.equal(refused.ok, false);
  const html = await poserPhotoHotel(admin as unknown as SupabaseClient, { carte_id: "carte-regnum", url: "https://cdn.example/page" }, image);
  assert.equal(html.ok, false);
  const placed = await poserPhotoHotel(
    admin as unknown as SupabaseClient,
    { carte_id: "carte-regnum", fiche_id: "fiche-regnum", url },
    image
  );
  assert.equal(placed.ok, true, placed.ok ? "" : placed.message);
  assert.equal(placed.url, url);
  const details = admin.tables.crm_booking_items[0]?.details as { address?: string; photos?: { url: string }[] };
  assert.equal(details.address, "2770, Asanitsa 2770, Bansko");
  assert.equal(details.photos?.[0]?.url, url);
  const profile = admin.tables.crm_hotel_profiles[0];
  assert.equal((profile?.photos as { url: string }[])[0]?.url, url);
  assert.equal(admin.updates.every((update) => update.values.visible_to_client === undefined), true);
});

test("forcer_photos remplace une photo trop petite sur la carte et la fiche", async () => {
  const nameKey = hotelNameKey("Dan Carmel");
  const cityKey = hotelCityKey("Haifa");
  const smallUrl = "https://proj.supabase.co/storage/v1/object/public/hotel-photos/dan-carmel/small.jpg";
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        {
          hotel_name: "Dan Carmel",
          city: "Haifa",
          le_hotel_id: 501,
          photos: [{ url: smallUrl, thumb: smallUrl, caption: "bandeau", kind: "hotel" }],
        },
        { supplier: "Little Emperors", title: "Dan Carmel" }
      ),
    ],
    crm_le_hotels: [{ le_hotel_id: 501, hotel_name: "Dan Carmel", city: "Haifa", country: "Israel" }],
    crm_hotel_contacts: [],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        id: "fiche-dan",
        name_key: nameKey,
        city_key: cityKey,
        hotel_name: "Dan Carmel",
        city: "Haifa",
        photos: [{ path: "dan-carmel/small.jpg", url: smallUrl, caption: "bandeau" }],
      },
    ],
  });
  const payload = {
    ...lePayload(501, "Dan Carmel"),
    images_gallery: [
      { image_url: "https://d13bre0qp8legl.cloudfront.net/small.jpg", description: "Lobby" },
      { image_url: "https://d13bre0qp8legl.cloudfront.net/large.jpg", description: "Façade" },
    ],
  };
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    forcePhotos: true,
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co" },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("/hotels/501")) return new Response(JSON.stringify(payload), { status: 200 });
      if (url.endsWith("/small.jpg")) return new Response(jpeg(640, 240), { status: 200 });
      if (url.endsWith("/large.jpg")) return new Response(jpeg(1400, 900), { status: 200 });
      return new Response("{}", { status: 404 });
    },
  });
  assert.equal(result.statut, "complete");
  assert.equal(result.rempli.includes("photos"), true);
  const photos = savedDetails(admin).photos as { url: string; caption: string }[];
  assert.equal(photos.length, 1);
  assert.match(photos[0].url, /hotel-photos/);
  assert.equal(photos[0].caption, "Façade");
  assert.equal(photos[0].url.includes("small"), false);
  const fiche = admin.tables.crm_hotel_profiles[0];
  const fichePhotos = fiche.photos as { caption: string; url: string }[];
  assert.equal(fichePhotos.length, 1);
  assert.equal(fichePhotos[0].caption, "Façade");
  assert.match(fichePhotos[0].url, /hotel-photos/);
  assert.equal(savedDetails(admin).visible_to_client, undefined);
});

test("Banyan Tree Cabo Marques est trouvé malgré 40 homonymes et une photo 640x400", async () => {
  const decoys = Array.from({ length: 40 }, (_, index) => ({
    hid: 1000 + index,
    name: `Banyan Tree Resort ${index + 1}`,
    region_name: index % 2 ? "Phuket" : "Bali",
    country_code: index % 2 ? "TH" : "ID",
    address: `${index + 1} Beach Road`,
    check_in_time: "15:00",
    check_out_time: "12:00",
    images: [`https://cdn.worldota.net/t/640x400/content/decoy-${index}.jpeg`],
  }));
  const photo = "https://cdn.worldota.net/t/640x400/content/c4/71/cabo.jpeg";
  const nameKey = hotelNameKey("Banyan Tree Cabo Marques");
  const cityKey = hotelCityKey("Acapulco");
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        { hotel_name: "Banyan Tree Cabo Marques", city: "Acapulco", country: "Mexique" },
        { title: "Banyan Tree Cabo Marques" }
      ),
    ],
    crm_le_hotels: [],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        id: "fiche-cabo",
        name_key: nameKey,
        city_key: cityKey,
        hotel_name: "Banyan Tree Cabo Marques",
        city: "Acapulco",
        country: "Mexique",
        website: "https://www.banyantree.com/mexico/cabo-marques",
        photos: [],
      },
    ],
    crm_hotel_web_profiles: [],
    crm_ratehawk_hotels: [
      ...decoys,
      {
        hid: 7805524,
        name: "Banyan Tree Cabo Marques",
        region_name: "Acapulco",
        country_code: "MX",
        address: "Cabo Marques, Acapulco",
        check_in_time: "15:00",
        check_out_time: "12:00",
        images: [photo],
      },
    ],
  });
  const fetched: string[] = [];
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    force: true,
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co" },
    fetchImpl: async (input) => {
      const url = String(input);
      fetched.push(url);
      if (url.includes("/t/1920x1080/") || url.includes("/t/1024x768/")) {
        return new Response(jpeg(1611, 1080), { status: 200 });
      }
      if (url.includes("/t/640x400/")) return new Response(jpeg(640, 400), { status: 200 });
      if (url.includes("banyantree.com")) return new Response("", { status: 403 });
      return new Response("{}", { status: 404 });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(admin.uploads.length, 1);
  assert.equal(fetched.some((url) => url.includes("/t/1920x1080/content/c4/71/cabo.jpeg")), true);
  assert.equal(fetched.some((url) => url.includes("/t/640x400/content/c4/71/cabo.jpeg")), false);
  const fiche = admin.tables.crm_hotel_profiles[0];
  const photos = fiche.photos as { url: string }[];
  assert.equal(photos.length, 1);
  assert.match(photos[0].url, /hotel-photos/);
  assert.equal(result.fiche?.raison_photos, "");
});

test("le lookup hid RateHawk reste prioritaire", async () => {
  const photo = "https://cdn.worldota.net/t/640x400/content/hid.jpeg";
  const nameKey = hotelNameKey("Banyan Tree Cabo Marques");
  const cityKey = hotelCityKey("Acapulco");
  const admin = memoryAdmin({
    crm_booking_items: [
      card(
        { hotel_name: "Banyan Tree Cabo Marques", city: "Acapulco", hid: 7805524 },
        { title: "Banyan Tree Cabo Marques" }
      ),
    ],
    crm_le_hotels: [],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        name_key: nameKey,
        city_key: cityKey,
        hotel_name: "Banyan Tree Cabo Marques",
        city: "Acapulco",
        photos: [],
      },
    ],
    crm_ratehawk_hotels: [
      {
        hid: 7805524,
        name: "Banyan Tree Cabo Marques",
        region_name: "Acapulco",
        country_code: "MX",
        images: [photo],
      },
    ],
  });
  const result = await runHotelEnrichment(admin as unknown as SupabaseClient, "carte-1", {
    force: true,
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co" },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("worldota.net")) return new Response(jpeg(1400, 900), { status: 200 });
      return new Response("{}", { status: 404 });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(admin.uploads.length, 1);
});

test("sans photo, la validation ne dit pas que l’hôtel est absent du catalogue", async () => {
  const admin = memoryAdmin({
    crm_booking_items: [
      card({
        hotel_name: "Banyan Tree Cabo Marques",
        city: "Acapulco",
        visible_to_client: false,
        website: "https://www.banyantree.com/mexico/cabo-marques",
      }),
    ],
    crm_hotel_profiles: [
      {
        ...fullProfile,
        name_key: hotelNameKey("Banyan Tree Cabo Marques"),
        city_key: hotelCityKey("Acapulco"),
        hotel_name: "Banyan Tree Cabo Marques",
        city: "Acapulco",
        website: "https://www.banyantree.com/mexico/cabo-marques",
        photos: [],
        status: "auto",
      },
    ],
    crm_ratehawk_hotels: [
      {
        hid: 7805524,
        name: "Banyan Tree Cabo Marques",
        region_name: "Acapulco",
        country_code: "MX",
        images: [],
      },
    ],
  });
  const result = await validerFicheHotel(admin as unknown as SupabaseClient, "carte-1", {
    supabaseUrl: "https://proj.supabase.co",
    fetchImpl: async () => new Response("", { status: 403 }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.fiche?.photos.length, 0);
  assert.match(result.avertissement || "", /Aucune photo/);
  assert.equal((result.avertissement || "").includes("n’est pas au catalogue"), false);
  assert.equal((result.fiche?.raison_photos || "").includes("n’est pas au catalogue"), false);
});

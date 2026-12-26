import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  attachRatehawkRoomContent,
  cleanDeskText,
  descriptionFromStruct,
  frenchRoomAmenities,
  littleEmperorsHotelDescription,
  matchDeskRoomGroup,
  preferDeskDescription,
} from "./hotel-providers/desk-content";
import { deskHotelIsLuxury } from "./hotel-providers/desk-filters";
import { parseRatehawkHotelInfo, fetchRatehawkHotelInfos } from "./hotel-providers/ratehawk-hotel-info";
import { searchUnifiedHotels } from "./hotel-providers/unified-search";
import { loadUnifiedHotelRooms } from "./hotel-providers/unified-rooms";
import { rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";
import type { CanonicalMemory } from "./hotel-providers/canonical";

const root = process.cwd();
const memory: CanonicalMemory = { canonicals: [], links: [], hotels: [] };

function shown(net: string, room = "Deluxe"): ShownRateLike {
  return {
    book_hash: `h-${net}-${room}`,
    room_name: room,
    meal_code: "breakfast",
    meal_label: "Petit-déjeuner",
    payment_type: "deposit",
    net_amount: net,
    net_currency_code: "EUR",
    amount: net,
    currency_code: "EUR",
    free_cancellation_before: "2027-06-01T18:00:00Z",
    commission_info: { charge: { amount_gross: net, amount_commission: "10.00" } },
    rg_ext: { class: 3, quality: 2 },
  };
}

function rate(input: { provider: ProviderId; id: string; name: string; net: string; stars?: number | null; room?: string }): NormalizedRate {
  const built = rateFromShownRate(shown(input.net, input.room), {
    hotelId: input.id,
    name: input.name,
    city: "Tel Aviv",
    stars: input.stars === undefined ? 5 : input.stars,
    coords: { lat: 32.08, lng: 34.78 },
  });
  assert.ok(built);
  return {
    ...built,
    provider: input.provider,
    providerHotelId: input.id,
    hotel: { ...built.hotel, stars: input.stars === undefined ? 5 : input.stars },
  };
}

test("la recherche agence garde 4★, 5★ et Little Emperors sans étoiles, pas le reste", async () => {
  assert.equal(deskHotelIsLuxury({ canonical: { stars: 5 }, providers: ["ratehawk"] }), true);
  assert.equal(deskHotelIsLuxury({ canonical: { stars: 3 }, providers: ["ratehawk"] }), false);
  assert.equal(deskHotelIsLuxury({ canonical: { stars: null }, providers: ["ratehawk"] }), false);
  assert.equal(deskHotelIsLuxury({ canonical: { stars: null }, providers: ["little_emperors"] }), true);
  assert.equal(deskHotelIsLuxury({ canonical: { stars: 3 }, providers: ["little_emperors"] }), false);

  const result = await searchUnifiedHotels(
    { destination: "Tel Aviv", checkIn: "2027-06-10", checkOut: "2027-06-12", rooms: [{ adults: 2, children: [] }] },
    {
      enabled: () => true,
      memory,
      providers: [
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({
            rates: [
              rate({ provider: "ratehawk", id: "1", name: "Palace", net: "400.00", stars: 5 }),
              rate({ provider: "ratehawk", id: "2", name: "Ibis", net: "80.00", stars: 3 }),
              rate({ provider: "ratehawk", id: "3", name: "Sans étoiles", net: "90.00", stars: null }),
            ],
          }),
        },
        {
          id: "little_emperors",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "little_emperors", id: "10", name: "Soho House", net: "350.00", stars: null })],
          }),
        },
      ],
    }
  );
  assert.deepEqual(
    result.hotels.map((hotel) => hotel.canonical.name).sort(),
    ["Palace", "Soho House"]
  );

  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  assert.match(search, /HotelSearchSkeletons/);
  assert.match(search, /Bientôt réservable/);
  assert.equal(search.includes("Coordonnées du catalogue photo"), false);
  assert.equal(search.includes("Latitude"), false);
  const usage = readFileSync(join(root, "app/api/admin/ui-usage/route.ts"), "utf8");
  assert.match(usage, /createServiceClient/);
});

test("un hôtel Little Emperors sans étoiles reprend le classement RateHawk lié", async () => {
  const result = await searchUnifiedHotels(
    { destination: "Tel Aviv", checkIn: "2027-06-10", checkOut: "2027-06-12", rooms: [{ adults: 2, children: [] }] },
    {
      enabled: () => true,
      memory,
      loadRatehawkImages: async () => new Map(),
      loadRatehawkStars: async () => new Map([[77, 5]]),
      providers: [
        {
          id: "little_emperors",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "little_emperors", id: "8174", name: "The Jaffa Hotel, Tel Aviv", net: "350.00", stars: null })],
          }),
        },
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "ratehawk", id: "77", name: "The Jaffa Hotel, Tel Aviv", net: "340.00", stars: 5 })],
          }),
        },
      ],
    }
  );
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.stars, 5);
});

test("hotel/info complète photo et étoiles d’un RateHawk absent du catalogue", async () => {
  const template = "https://cdn.worldota.net/t/{size}/content/cucu.jpeg";
  const result = await searchUnifiedHotels(
    { destination: "Tel Aviv", checkIn: "2027-06-10", checkOut: "2027-06-12", rooms: [{ adults: 2, children: [] }] },
    {
      enabled: () => true,
      memory,
      loadRatehawkImages: async () => new Map(),
      loadRatehawkStars: async () => new Map(),
      loadRatehawkHotelInfo: async (hids) => {
        assert.deepEqual(hids, [6732]);
        return new Map([[6732, { stars: 4, images: [template.replace("{size}", "640x400")], description: "Face à la mer." }]]);
      },
      providers: [
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "ratehawk", id: "6732", name: "Cucu Hotel", net: "180.00", stars: null })],
          }),
        },
      ],
    }
  );
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.stars, 4);
  assert.equal(result.hotels[0]?.imageUrl, "https://cdn.worldota.net/t/640x400/content/cucu.jpeg");
  assert.equal(result.hotels[0]?.description, "Face à la mer.");
});

test("la fiche rapproche rg_ext, traduit les équipements et lit hotel/info", async () => {
  const groups = [
    {
      name: "Deluxe King",
      rg_ext: { class: 3, quality: 2 },
      images: ["https://cdn.worldota.net/t/{size}/content/room.jpeg"],
      room_amenities: ["air-conditioning", "minibar"],
    },
  ];
  assert.equal(matchDeskRoomGroup({ rgExt: { class: 3, quality: 2 }, roomName: "Autre" }, groups)?.name, "Deluxe King");
  assert.deepEqual(frenchRoomAmenities(["air-conditioning", "wifi"]), ["Climatisation", "Wifi"]);
  assert.deepEqual(frenchRoomAmenities(["private-bathroom", "fan", "hypoallergenic", "Private Bathroom"]), [
    "Salle de bain privative",
    "Ventilateur",
    "Hypoallergénique",
  ]);
  assert.match(cleanDeskText("Bienvenue au Hôtel. Il est situé àà quelques pas."), /situé à quelques pas/);
  assert.equal(
    preferDeskDescription("Palace au calme, face à la mer.", "Bienvenue au Hôtel. Il est situé àà quelques pas du centre."),
    "Palace au calme, face à la mer."
  );
  assert.match(descriptionFromStruct([{ title: "Lieu", paragraphs: ["Près de la plage."] }]), /Près de la plage/);
  assert.match(littleEmperorsHotelDescription({ description: "Palace.", benefits: ["Petit-déjeuner"] }), /Avantages/);
  assert.equal(
    littleEmperorsHotelDescription({
      description: "Maison de ville.",
      benefits: ["Petit-déjeuner", "petit-déjeuner", "  Petit-déjeuner  ", "Crédit hôtel", "Crédit  hôtel"],
    }),
    "Maison de ville. Avantages : Petit-déjeuner · Crédit hôtel."
  );

  const attached = attachRatehawkRoomContent(
    {
      source: "ratehawk",
      roomName: "Deluxe King",
      rgExt: { class: 3, quality: 2 },
      roomImages: [] as string[],
      roomAmenities: [] as string[],
    },
    groups
  );
  assert.equal(attached.roomImages?.[0], "https://cdn.worldota.net/t/640x400/content/room.jpeg");
  assert.deepEqual(attached.roomAmenities, ["Climatisation", "Minibar"]);

  const parsed = parseRatehawkHotelInfo(88, {
    hid: 88,
    star_rating: 5,
    images_ext: [{ url: "https://cdn.worldota.net/t/{size}/content/info.jpeg" }],
    description_struct: [{ title: "Hotel", paragraphs: ["A landmark."] }],
    room_groups: groups,
  });
  assert.equal(parsed?.stars, 5);
  assert.equal(parsed?.images[0], "https://cdn.worldota.net/t/640x400/content/info.jpeg");

  const rooms = await loadUnifiedHotelRooms(
    {
      ratehawkHids: [900],
      littleEmperorsIds: [],
      expediaPropertyIds: [],
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      currency: "EUR",
    },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async () => ({
        ok: true,
        enabled: true,
        memory,
        rates: [rate({ provider: "ratehawk", id: "900", name: "Cucu Hotel", net: "180.00", room: "Deluxe King" })],
      }),
      loadRatehawkContent: async () => new Map(),
      loadRatehawkHotelInfo: async () =>
        new Map([
          [
            900,
            {
              hid: 900,
              stars: 4,
              images: ["https://cdn.worldota.net/t/640x400/content/hotel.jpeg"],
              description: "Boutique près de la plage.",
              roomGroups: groups,
            },
          ],
        ]),
    }
  );
  assert.equal(rooms.ok, true);
  if (!rooms.ok) return;
  assert.equal(rooms.description, "Boutique près de la plage.");

  const kept = await loadUnifiedHotelRooms(
    {
      ratehawkHids: [900],
      littleEmperorsIds: ["30"],
      expediaPropertyIds: [],
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      currency: "EUR",
    },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async () => ({
        ok: true,
        enabled: true,
        memory,
        rates: [rate({ provider: "ratehawk", id: "900", name: "The Norman Tel Aviv", net: "180.00", room: "Deluxe King" })],
      }),
      searchLittleEmperors: async () => ({
        ok: true,
        memory,
        rates: [
          {
            ...rate({ provider: "little_emperors", id: "30", name: "The Norman Tel Aviv", net: "220.00", room: "Deluxe King" }),
            hotelDescription: "Maison de ville au cœur de Tel Aviv.",
          },
        ],
      }),
      loadRatehawkContent: async () => new Map(),
      loadRatehawkHotelInfo: async () =>
        new Map([
          [
            900,
            {
              hid: 900,
              stars: 5,
              images: [],
              description: "Bienvenue au Hôtel. Il est situé àà quelques pas du centre-ville.",
              roomGroups: groups,
            },
          ],
        ]),
    }
  );
  assert.equal(kept.ok, true);
  if (kept.ok) assert.equal(kept.description, "Maison de ville au cœur de Tel Aviv.");
  assert.equal(rooms.rates[0]?.roomImages?.[0], "https://cdn.worldota.net/t/640x400/content/room.jpeg");
  assert.deepEqual(rooms.rates[0]?.roomAmenities, ["Climatisation", "Minibar"]);
  assert.equal(JSON.stringify(rooms).includes("sellCents"), false);
});

test("hotel/info reste borné et n’interrompt pas un hid en échec", async () => {
  const found = await fetchRatehawkHotelInfos([1, 2, 3], {
    cap: 2,
    configured: () => true,
    post: async (_path, body) => {
      const hid = (body as { hid: number }).hid;
      if (hid === 1) throw new Error("timeout");
      return {
        httpStatus: 200,
        status: "ok",
        error: null,
        data: { hid, star_rating: 5, images: ["https://cdn.worldota.net/t/{size}/content/a.jpeg"] },
        durationMs: 1,
      };
    },
  });
  assert.equal(found.has(1), false);
  assert.equal(found.get(2)?.stars, 5);
  assert.equal(found.has(3), false);
});

test("le parcours client ne lit ni hotel/info ni le filtre 4-5 étoiles de l’agence", () => {
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "app/mon-compte/hotels/page.tsx",
    "lib/crm/hotel-search.ts",
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("ratehawk-hotel-info"), false, file);
    assert.equal(src.includes("deskHotelIsLuxury"), false, file);
    assert.equal(src.includes("desk-content"), false, file);
  }
  const info = readFileSync(join(root, "lib/crm/hotel-providers/ratehawk-hotel-info.ts"), "utf8");
  assert.match(info, /\/api\/b2b\/v3\/hotel\/info\//);
  assert.match(info, /RATEHAWK_HOTEL_INFO_CAP = 12/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HotelPlace } from "../../components/crm/HotelContact";
import { hotelMapEmbedSrc, hotelPopupMedia } from "./hotel-popup";
import type { CrmBookingItem } from "./types";

const PHOTO = "https://proj.supabase.co/storage/v1/object/public/hotel-photos/regnum/facade.jpg";

function hotel(details: Record<string, unknown>): CrmBookingItem {
  return {
    id: "carte",
    booking_id: "dossier",
    kind: "hotel",
    title: "Regnum Bansko Mountain Resort",
    supplier: null,
    confirmation_ref: null,
    start_at: "2027-03-10T16:00:00+00:00",
    end_at: "2027-03-14T11:00:00+00:00",
    amount: null,
    include_in_ledger: true,
    sort_order: 0,
    details,
    visible_to_client: true,
    source_document_id: null,
    created_at: "2026-12-11T00:00:00Z",
    updated_at: "2026-12-11T00:00:00Z",
  };
}

test("la popup montre la photo, jamais le site dans un cadre", () => {
  const item = hotel({
    hotel_name: "Regnum Bansko Mountain Resort",
    city: "Bansko",
    address: "2770, Asanitsa 2770, Bansko",
    website: "https://www.regnumbansko.com/",
    photos: [{ url: PHOTO, kind: "hotel" }],
  });
  const media = hotelPopupMedia(item);
  assert.equal(media?.kind, "photo");
  const html = renderToStaticMarkup(createElement(HotelPlace, { item, name: "Regnum Bansko Mountain Resort" }));
  assert.match(html, new RegExp(PHOTO.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(html.includes("<iframe"), false);
  assert.equal(html.includes("regnumbansko.com"), false);
  const source = readFileSync(new URL("../../components/crm/HotelContact.tsx", import.meta.url), "utf8");
  assert.match(source, /rel="noopener noreferrer"/);
  assert.match(source, /target="_blank"/);
  assert.equal(source.includes("src={contact.website}"), false);
});

test("sans photo, la carte Google Maps est un embed direct", () => {
  const item = hotel({
    hotel_name: "Maison Test",
    city: "Milan",
    country: "Italie",
    address: "Via Gesù 6/8",
    website: "https://www.maison-test.example/",
  });
  const media = hotelPopupMedia(item);
  assert.equal(media?.kind, "map");
  assert.match(media && media.kind === "map" ? media.src : "", /^https:\/\/www\.google\.com\/maps\/embed\?/);
  assert.match(media && media.kind === "map" ? media.src : "", /output|pb=/);
  assert.equal((media && media.kind === "map" ? media.src : "").includes("maison-test"), false);
  assert.equal(hotelMapEmbedSrc("Via Gesù 6/8, Milan, Italie").includes("maps.google.com/maps?"), false);
  const html = renderToStaticMarkup(createElement(HotelPlace, { item, name: "Maison Test" }));
  assert.match(html, /<iframe/);
  assert.match(html, /title="Carte de Maison Test"/);
  assert.equal((html.match(/<iframe/g) || []).length, 1);
});

test("les coordonnées priment sur l’adresse, et rien n’est cadré sans lieu", () => {
  const pinned = hotel({
    hotel_name: "Maison Test",
    latitude: 41.8248,
    longitude: 23.4725,
    website: "https://www.maison-test.example/",
  });
  const map = hotelPopupMedia(pinned);
  assert.equal(map?.kind, "map");
  assert.match(map && map.kind === "map" ? map.src : "", /41\.8248/);
  const empty = hotel({ hotel_name: "Maison Test", website: "https://www.maison-test.example/" });
  assert.equal(hotelPopupMedia(empty), null);
  const html = renderToStaticMarkup(createElement(HotelPlace, { item: empty, name: "Maison Test" }));
  assert.equal(html, "");
});

test("une photo cassée laisse la place à la carte", () => {
  const item = hotel({
    hotel_name: "Maison Test",
    city: "Bansko",
    address: "ul. Asanitsa, Bansko",
    photos: [{ url: PHOTO, kind: "hotel" }],
  });
  assert.equal(hotelPopupMedia(item, { photoBroken: true })?.kind, "map");
});

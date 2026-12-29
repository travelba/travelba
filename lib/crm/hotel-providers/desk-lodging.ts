import { foldHotelLabel } from "@/lib/crm/hotel-catalog";

/** Kinds RateHawk hors positionnement hôtelier 4–5★. Un 5★ n’y change rien. */
const OFF_DESK_KINDS = new Set([
  "apartment",
  "apart_hotel",
  "aparthotel",
  "cottages_and_houses",
  "cottage",
  "guesthouse",
  "guest_house",
  "bnb",
  "hostel",
  "camping",
  "glamping",
  "farm",
  "sanatorium",
]);

const HOTEL_KINDS = new Set(["hotel", "resort", "boutique_and_design", "boutique", "castle", "mini_hotel"]);

const OFF_DESK_LODGING =
  /\b(camping|campings|hostel|hostels|motel|motels|gite|gites|auberge de jeunesse|youth hostel|bed and breakfast|chambre d hotes|chambres d hotes|guest house|guesthouse|guest houses|guesthouses)\b/;
const PRIVATE_RENTAL =
  /\b(apartment|apartments|appartement|appartements|departamento|departamentos|apartamento|apartamentos|condo|condos|bnbme|bnbmehomes)\b/;
const RENTAL_BRAND = /\b(pierre and vacances|pierre vacances|maeva|odalys|lagrange|goelia|belambra|vacancesoleil)\b/;
const RENTAL_CODE =
  /\bfr\s*1\s*\d|\b\d+\s*pieces?\b|\b\d+\s*personnes?\b|\b\d+\s*bdr\b|\b\d+\s*br\b|\b\d+\s*bedrooms?\b|\blake\b.+\b(home|retreat|getaway)\b|\b(home|retreat|getaway)\b.+\blake\b/;
const RESIDENCE = /\b(residence|residences)\b/;
const LUXURY_RESIDENCE = /\b(spa|palace|hotel|six senses|ritz carlton|four seasons|rosewood|aman|cheval blanc)\b/;
const AUBERGE = /\bauberge\b/;
const LUXURY_AUBERGE = /\bauberge resorts collection\b/;

export type DeskLodgingHotel = {
  name: string;
  stars?: number | null;
  kind?: string | null;
};

function foldedKind(kind: string | null | undefined) {
  return (kind || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function deskLodgingKindAllowed(kind: string | null | undefined) {
  const folded = foldedKind(kind);
  if (!folded) return true;
  return !OFF_DESK_KINDS.has(folded);
}

function nameLooksLikeRental(hay: string) {
  if (!hay) return true;
  if (OFF_DESK_LODGING.test(hay)) return true;
  if (PRIVATE_RENTAL.test(hay)) return true;
  if (RENTAL_BRAND.test(hay)) return true;
  if (RENTAL_CODE.test(hay)) return true;
  return false;
}

/**
 * Hébergements hors recherche agence : appartements, locations, résidences
 * de tourisme, chalets de location, auberges, guest houses.
 * « La Réserve » reste un palace. « Six Senses Residences & Spa » aussi.
 */
export function deskLodgingAllowed(hotel: DeskLodgingHotel) {
  const hay = foldHotelLabel(hotel.name);
  if (!hay) return false;
  if (!deskLodgingKindAllowed(hotel.kind)) return false;
  if (nameLooksLikeRental(hay)) return false;
  if (AUBERGE.test(hay) && !LUXURY_AUBERGE.test(hay) && !(hotel.stars != null && hotel.stars >= 4)) return false;
  if (RESIDENCE.test(hay) && !LUXURY_RESIDENCE.test(hay)) {
    const hotelKind = HOTEL_KINDS.has(foldedKind(hotel.kind));
    const luxuryStars = hotel.stars != null && hotel.stars >= 4;
    if (!hotelKind && !luxuryStars) return false;
  }
  if (/\bchalet\b/.test(hay) && foldedKind(hotel.kind) === "cottages_and_houses") return false;
  const villaKind = foldedKind(hotel.kind) === "villas_and_bungalows" || foldedKind(hotel.kind) === "villa_and_bungalows";
  if (villaKind && /\b(villa|villas|chalet|house|home)\b/.test(hay) && !/\b(hotel|palace|spa|resort|oetker|fouquet)\b/.test(hay)) {
    return false;
  }
  if (hotel.stars != null && hotel.stars < 4) return false;
  return true;
}

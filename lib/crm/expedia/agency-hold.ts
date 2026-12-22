import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { isAgencyExpediaProfile, type ExpediaDeskCore, type ExpediaStayCopy } from "./desk";
import { signExpediaHold } from "./hold";
import { sanitizeExpediaOccupancy } from "./occupancy";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";

function clip(value: string, max = 1200) {
  return value.length > max ? value.slice(0, max) : value;
}

function clipStay(stay: ExpediaStayCopy): ExpediaStayCopy {
  return {
    checkinInstructions: clip(stay.checkinInstructions),
    checkinSpecial: clip(stay.checkinSpecial),
    checkout: clip(stay.checkout),
    fees: clip(stay.fees),
    policies: clip(stay.policies),
  };
}

function clipDesk(desk: ExpediaDeskCore): ExpediaDeskCore {
  return {
    ...desk,
    cancellation: clip(desk.cancellation, 400),
    depositPolicy: desk.depositPolicy ? clip(desk.depositPolicy, 240) : null,
    stay: clipStay(desk.stay),
    propertyFees: desk.propertyFees.slice(0, 8),
    deposits: desk.deposits.slice(0, 8),
  };
}

/** Signe un jeton par configuration de lit. Un profil carte client ne reçoit rien. */
export function attachAgencyBedHolds(
  rate: NormalizedRate,
  secret: string,
  stay: { checkIn: string; checkOut: string; rooms?: HotelRoomOccupancy[] }
): NormalizedRate {
  if (!isAgencyExpediaProfile(rate.rapidProfile)) return { ...rate, expedia: null };
  if (!rate.expedia) return rate;
  const token = rate.providerRateToken as { bedGroups?: { id?: string; description?: string; priceCheck?: string | null }[] } | null;
  const groups = Array.isArray(token?.bedGroups) ? token.bedGroups : [];
  const desk = clipDesk(rate.expedia);
  const fromStay = stay.rooms ? sanitizeExpediaOccupancy(stay.rooms) : null;
  const occupancy = stay.rooms ? fromStay : sanitizeExpediaOccupancy(rate.expedia.occupancy);
  const blocked = Boolean(stay.rooms) && !fromStay;
  const beds = groups.map((group) => {
    const id = typeof group.id === "string" ? group.id : "chambre";
    const description = typeof group.description === "string" ? group.description : rate.roomName;
    const priceCheck = typeof group.priceCheck === "string" ? group.priceCheck : "";
    const hold =
      priceCheck && !blocked
        ? signExpediaHold(
            {
              kind: "book",
              priceCheck,
              profileId: rate.rapidProfile!,
              hotel: rate.hotel.name,
              room: rate.roomName,
              total: desk.totalText,
              currency: desk.currency,
              checkIn: stay.checkIn,
              checkOut: stay.checkOut,
              cancellation: desk.cancellation,
              packageRate: desk.packageRate,
              merchant: desk.merchant,
              bedGroupId: id,
              bedDescription: description,
              ...(occupancy ? { occupancy } : {}),
              desk,
            },
            secret
          )
        : null;
    return { id, description, hold };
  });
  return { ...rate, expedia: { ...desk, beds, occupancy: occupancy ?? undefined } };
}

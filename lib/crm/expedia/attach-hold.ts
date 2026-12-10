import type { AgentCompareRate } from "@/lib/crm/hotel-providers/aggregate";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";
import { signExpediaHold } from "./hold";
import type { ExpediaProfile } from "./profiles";

/** Signe le price_check déjà ramené sur test.ean.com. Le client reçoit le jeton, pas l’URL. */
export function attachExpediaHolds(
  compares: AgentCompareRate[],
  rates: NormalizedRate[],
  stay: { hotelName: string; checkIn: string; checkOut: string },
  profile: ExpediaProfile,
  secret: string
): AgentCompareRate[] {
  if (!secret) return compares;
  return compares.map((compare) => {
    if (compare.provider !== "expedia" || !compare.providerHotelId) return compare;
    const rate = rates.find((item) => item.providerHotelId === compare.providerHotelId);
    const priceCheck = (rate?.providerRateToken as { priceCheck?: string | null } | null)?.priceCheck || "";
    if (!priceCheck) return compare;
    const hold = signExpediaHold(
      {
        kind: "book",
        priceCheck,
        profileId: profile.id,
        hotel: stay.hotelName,
        room: rate?.room.label || "",
        total: (compare.sellCents / 100).toFixed(2),
        currency: compare.currency,
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        cancellation: compare.cancellation,
        bed: compare.bed,
        arrival: compare.checkIn,
        taxes: compare.taxesCents != null ? (compare.taxesCents / 100).toFixed(2) : "",
        salesTax: compare.salesTaxCents != null ? (compare.salesTaxCents / 100).toFixed(2) : "",
        due: compare.dueAtPropertyCents ? (compare.dueAtPropertyCents / 100).toFixed(2) : "",
        base: compare.baseCents != null ? (compare.baseCents / 100).toFixed(2) : "",
        packaged: compare.packaged,
        merchant: compare.merchant,
      },
      secret
    );
    if (!hold) return compare;
    return { ...compare, hold, bookable: true };
  });
}

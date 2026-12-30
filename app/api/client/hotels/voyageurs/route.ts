import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { loadFamilyVault } from "@/lib/crm/family-vault";
import { hotelBookingEnabled } from "@/lib/crm/hotel-access";
import { knownTravelerNames, travelerDisplayName, type NamedPerson } from "@/lib/crm/hotel-party";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  if (!hotelBookingEnabled(auth.customer)) return jsonError("Introuvable", 404);
  const self = travelerDisplayName(auth.customer);
  const [vault, { data: travelers }] = await Promise.all([
    loadFamilyVault(createServiceClient(), auth.customer.id),
    auth.supabase.from("crm_booking_travelers").select("first_name, last_name").limit(80),
  ]);
  const people = knownTravelerNames(self, [
    ...(vault.companions as NamedPerson[]),
    ...((travelers || []) as NamedPerson[]),
  ]);
  return NextResponse.json({ self, people });
}

import "server-only";

import { HOTEL_ARRIVAL_PASSAGE, HOTEL_CHARGE_PASSAGE, passageInstant } from "@/lib/crm/hotel-auto";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

/** Le cron note son passage, même s’il n’envoie aucun courrier. */
export async function recordHotelCronPassage(admin: Admin, kind: "arrivee" | "paiement", at = new Date()) {
  const provider = kind === "arrivee" ? HOTEL_ARRIVAL_PASSAGE : HOTEL_CHARGE_PASSAGE;
  try {
    await admin.from("crm_integrations").upsert(
      { provider, extra: { at: at.toISOString() }, updated_at: at.toISOString() },
      { onConflict: "provider" }
    );
  } catch {
    // Un passage non écrit ne doit pas arrêter le cron.
  }
}

export async function readHotelCronPassage(admin: Admin, kind: "arrivee" | "paiement") {
  const provider = kind === "arrivee" ? HOTEL_ARRIVAL_PASSAGE : HOTEL_CHARGE_PASSAGE;
  try {
    const { data, error } = await admin.from("crm_integrations").select("extra").eq("provider", provider).maybeSingle();
    if (error) return null;
    return passageInstant(data && typeof data === "object" ? (data as { extra?: unknown }).extra : null);
  } catch {
    return null;
  }
}

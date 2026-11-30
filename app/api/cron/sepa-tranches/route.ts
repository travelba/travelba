import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { runDueSepaTranches } from "@/lib/crm/sepa-schedule";
import { getStripe } from "@/lib/crm/stripe";
import { createServiceClient } from "@/lib/supabase/admin";

/**
 * Relance les tranches de prélèvement SEPA dont la date est atteinte.
 * Deux passages par jour, 05:27 et 16:27 UTC (06:27 et 17:27 à Paris en hiver).
 * Idempotent : une tranche déjà en cours ou encaissée n’est pas recréée.
 * Un refus de plafond (`charge_exceeds_transaction_limit`, `charge_exceeds_weekly_limit`,
 * `charge_exceeds_source_limit`) reporte la tranche de 7 jours, sur le même mandat.
 * Un autre refus arrête l’échéancier et écrit une alerte dans `crm_agency_alerts`.
 * Rien ne part ici sans un échéancier créé par le clic « Lancer le prélèvement ».
 * Plafonds : `SEPA_TRANCHE_MAX_EUR` (défaut 10 000) et `SEPA_WEEKLY_MAX_EUR` (défaut 10 000).
 */
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  try {
    const result = await runDueSepaTranches(createServiceClient(), getStripe());
    return NextResponse.json(result);
  } catch (err) {
    console.error("[cron/sepa-tranches]", err instanceof Error ? err.message : "sync");
    return NextResponse.json({ error: "Prélèvements non relancés" }, { status: 502 });
  }
}

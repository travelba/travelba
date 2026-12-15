/**
 * Images manquantes des villes et des pays déjà cités par un dossier.
 * Une photo de catalogue, ou un fichier déjà en cache, est laissée telle quelle.
 * Une image à la fois, avec une pause entre chaque.
 *
 *   npm run covers:backfill -- --apercu
 *   npm run covers:backfill
 *   npm run covers:backfill -- --limit=3
 *
 * En production, préférer le cron (il n’est pas planifié) :
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://travelba.fr/api/cron/cover-backfill?apercu=1"
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://travelba.fr/api/cron/cover-backfill"
 * Relancer tant que `remaining` n’est pas 0. `limit` vaut 1, 3 au plus.
 */
import { loadEnvFile } from "node:process";
import { executeCoverBackfill } from "../lib/crm/cover-backfill";
import { createServiceClient } from "../lib/supabase/admin";

try {
  loadEnvFile(".env.local");
} catch {
  /* variables déjà fournies par l’environnement */
}

function flag(name: string) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : "";
}

async function main() {
  const preview = process.argv.includes("--apercu");
  const rawLimit = flag("limit");
  const limit = rawLimit ? Math.max(1, Number.parseInt(rawLimit, 10) || 1) : undefined;
  const result = await executeCoverBackfill(createServiceClient(), { preview, limit });
  if (preview) {
    console.log(`${result.pending} image(s) à générer`);
    for (const place of result.places || []) console.log(place.kind, place.place, place.id);
    return;
  }
  console.log(
    `${result.generated.length} générées, ${result.failed.length} échecs, ${result.remaining} restantes, ${result.pending} manquantes`
  );
  if (result.stopped) console.error("Génération interrompue. Un nouvel essai est possible dans quelques minutes.");
  if (result.failed.length || result.stopped) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.name : "error");
  process.exitCode = 1;
});

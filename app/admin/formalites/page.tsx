import { redirect } from "next/navigation";
import { redirectWithSearch } from "@/lib/crm/admin-list";
import { dossiersHref, LEGACY_DOSSIERS_ROUTES } from "@/lib/crm/dossiers-views";

/** Ancienne page : Formalités est une vue de Dossiers. La requête est conservée. */
export default async function LegacyFormalitesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(redirectWithSearch(dossiersHref(LEGACY_DOSSIERS_ROUTES["/admin/formalites"]), await searchParams));
}

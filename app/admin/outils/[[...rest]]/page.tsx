import { redirect } from "next/navigation";
import { redirectWithSearch } from "@/lib/crm/admin-list";

/** Les anciens liens « Outils » ouvrent Réglages, même sous-page, requête comprise. */
export default async function OutilsRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ rest?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { rest } = await params;
  const path = rest?.length ? `/admin/reglages/${rest.join("/")}` : "/admin/reglages";
  redirect(redirectWithSearch(path, await searchParams));
}

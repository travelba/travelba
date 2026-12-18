import { redirect } from "next/navigation";
import { redirectWithSearch } from "@/lib/crm/admin-list";

/** Ancienne orthographe (deux t). La page canonique est Billeterie. */
export default async function BilletterieRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(redirectWithSearch("/admin/reglages/billeterie", await searchParams));
}

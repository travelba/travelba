import { redirect } from "next/navigation";
import { redirectWithSearch } from "@/lib/crm/admin-list";

export default async function ConciergeSimulationRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(redirectWithSearch("/admin/whatsapp/qualite/simulation", await searchParams));
}

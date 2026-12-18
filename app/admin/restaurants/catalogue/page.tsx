import { redirect } from "next/navigation";
import { RestaurantCatalog } from "@/components/admin/RestaurantCatalog";
import { TabLinks } from "@/components/admin/TabLinks";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { restrictedRoleHome } from "@/lib/crm/session";
import { listRestaurants } from "@/lib/crm/restaurants-db";

export const metadata = { title: "Catalogue restaurants" };

export default async function RestaurantCatalogPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { supabase, staff } = await requireStaffPage();
  const home = restrictedRoleHome(staff.role);
  if (home) redirect(home);
  const { q } = await searchParams;
  const query = (q || "").slice(0, 40);
  const catalog = await listRestaurants(supabase, query);

  return (
    <div className="space-y-6">
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle
          title="Catalogue restaurants"
          subtitle="Une carte par restaurant. La fiche est complète quand la salle, le plat, la description, le prix et le lien sont là."
        />
      </div>
      <TabLinks
        ariaLabel="Restaurants"
        active="catalogue"
        tabs={[
          { id: "soir", href: "/admin/restaurants", label: "Ce soir" },
          { id: "catalogue", href: "/admin/restaurants/catalogue", label: "Catalogue" },
        ]}
      />
      {catalog.ready ? null : (
        <p className="rounded-3xl bg-[#faf9f6] px-5 py-4 text-sm text-[#0B192C]">
          {"error" in catalog && catalog.error ? catalog.error : "Le module restaurants n’est pas encore en place."}
        </p>
      )}
      <RestaurantCatalog rows={catalog.rows} query={query} />
    </div>
  );
}

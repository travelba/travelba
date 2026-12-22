import { notFound, redirect } from "next/navigation";
import { HotelLinkReview, type HotelLinkReviewRow } from "@/components/admin/HotelLinkReview";
import { HotelSupplierReview } from "@/components/admin/HotelSupplierReview";
import { Pagination } from "@/components/admin/Pagination";
import { TabLinks } from "@/components/admin/TabLinks";
import { requireStaffPage } from "@/lib/crm/auth";
import { restrictedRoleHome } from "@/lib/crm/session";
import { listProposedReviews } from "@/lib/crm/hotel-providers/review-store";
import { parseProposedReviewQuery } from "@/lib/crm/hotel-providers/review-page";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/unified-search";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: "Correspondances hôtels" };
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";

type LinkRow = {
  id: string;
  supplier_a: string;
  supplier_hotel_id_a: string;
  supplier_b: string;
  supplier_hotel_id_b: string;
  match_score: number;
  match_method: string;
};

const SUPPLIER_LABEL: Record<string, string> = {
  little_emperors: "Little Emperors",
  ratehawk: "Ratehawk",
  expedia: "Expedia",
};

const METHOD_LABEL: Record<string, string> = {
  name_city: "Même nom, même ville",
  name_city_gps: "Même nom, même ville, à moins de 150 m",
  manual: "Saisi par l’agence",
  mapping_code: "Code de correspondance",
};

const TABS = [
  { id: "fiches", href: "/admin/reglages/liens-hotels?onglet=fiches", label: "Fiches canoniques ↔ fournisseurs" },
  { id: "liens", href: "/admin/reglages/liens-hotels?onglet=liens", label: "Liens entre fournisseurs" },
];

function supplierLabel(supplier: string) {
  return SUPPLIER_LABEL[supplier] || supplier;
}

/** Correspondances hôtels : fiches canoniques et liens entre fournisseurs. */
export default async function HotelCorrespondencePage({
  searchParams,
}: {
  searchParams: Promise<{ onglet?: string; page?: string; ville?: string; confiance?: string }>;
}) {
  const { staff } = await requireStaffPage();
  const home = restrictedRoleHome(staff.role);
  if (home) redirect(home);
  const params = await searchParams;
  const { onglet } = params;
  const unified = unifiedHotelSearchEnabled();
  const tab = onglet === "liens" || onglet === "fiches" ? onglet : unified ? "fiches" : "liens";
  if (tab === "fiches" && !unified) notFound();

  return (
    <div>
      <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Correspondances hôtels</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {tab === "fiches"
          ? "Liens douteux entre une fiche canonique et un fournisseur. Confirmer les relie. Rejeter laisse les deux fiches séparées."
          : "Le même établissement chez deux fournisseurs. Confirmer relie les fiches. Refuser les laisse séparées. Les chambres restent chacune chez leur fournisseur, avec leur nom."}
      </p>
      <TabLinks tabs={TABS} active={tab} ariaLabel="Correspondances hôtels" />
      {tab === "fiches" ? <CanonicalReviews params={params} /> : <SupplierLinks admin={staff.role === "admin"} />}
    </div>
  );
}

function reviewHref(page: number, ville: string, confiance: string) {
  const query = new URLSearchParams({ onglet: "fiches" });
  if (page > 1) query.set("page", String(page));
  if (ville) query.set("ville", ville);
  if (confiance) query.set("confiance", confiance);
  return `/admin/reglages/liens-hotels?${query.toString()}`;
}

async function CanonicalReviews({
  params,
}: {
  params: { page?: string; ville?: string; confiance?: string };
}) {
  const query = parseProposedReviewQuery(params);
  const listed = await listProposedReviews(params);
  if (!listed.ok) return <p className="mt-6 text-sm text-[var(--admin-navy)]">{listed.message}</p>;
  return (
    <div className="mt-4 space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="onglet" value="fiches" />
        <label className="text-sm text-[var(--admin-navy)]">
          Ville
          <input
            name="ville"
            defaultValue={query.city}
            className="mt-1 block rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm text-[var(--admin-navy)]">
          Confiance minimale
          <input
            name="confiance"
            defaultValue={params.confiance || ""}
            placeholder="ex. 70"
            className="mt-1 block rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
          />
        </label>
        <button type="submit" className="rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white">
          Filtrer
        </button>
      </form>
      <p className="text-sm text-muted">
        {listed.total} rapprochement{listed.total > 1 ? "s" : ""} à valider
        {listed.remaining ? ` · ${listed.remaining} encore après cette page` : ""}.
      </p>
      <HotelSupplierReview rows={listed.rows} />
      <Pagination
        page={listed.page}
        total={listed.total}
        pageSize={listed.pageSize}
        hrefFor={(page) => reviewHref(page, query.city, params.confiance || "")}
        label="rapprochements"
      />
    </div>
  );
}

async function SupplierLinks({ admin }: { admin: boolean }) {
  if (!admin) {
    return <p className="mt-6 text-sm text-muted">Réservé aux administrateurs.</p>;
  }
  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_hotel_links")
    .select("id, supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, match_score, match_method")
    .eq("status", "pending_review")
    .order("match_score", { ascending: false })
    .limit(100);
  if (error) return <p className="mt-6 text-sm text-muted">La liste n’est pas encore en place.</p>;
  const links = (data || []) as LinkRow[];
  const names = await loadNames(db, links);
  const rows: HotelLinkReviewRow[] = links.map((row) => ({
    id: row.id,
    left: sideLabel(row.supplier_a, row.supplier_hotel_id_a, names),
    right: sideLabel(row.supplier_b, row.supplier_hotel_id_b, names),
    score: Number(row.match_score),
    method: METHOD_LABEL[row.match_method] || row.match_method,
  }));
  return (
    <div className="mt-4">
      <HotelLinkReview rows={rows} />
    </div>
  );
}

function sideLabel(supplier: string, id: string, names: Map<string, string>) {
  const name = names.get(`${supplier}|${id}`);
  return `${supplierLabel(supplier)} · ${name || id}`;
}

async function loadNames(db: ReturnType<typeof createServiceClient>, links: LinkRow[]) {
  const names = new Map<string, string>();
  const le = [...new Set(links.flatMap((row) => idsFor(row, "little_emperors")))];
  const ratehawk = [...new Set(links.flatMap((row) => idsFor(row, "ratehawk")))];
  if (le.length) {
    const { data } = await db.from("crm_le_hotels").select("le_hotel_id, hotel_name, city").in("le_hotel_id", le.map(Number));
    for (const row of data || []) {
      const item = row as { le_hotel_id: number; hotel_name: string; city: string };
      names.set(`little_emperors|${item.le_hotel_id}`, [item.hotel_name, item.city].filter(Boolean).join(", "));
    }
  }
  if (ratehawk.length) {
    const { data } = await db.from("crm_ratehawk_hotels").select("hid, name, region_name").in("hid", ratehawk.map(Number));
    for (const row of data || []) {
      const item = row as { hid: number; name: string; region_name: string | null };
      names.set(`ratehawk|${item.hid}`, [item.name, item.region_name].filter(Boolean).join(", "));
    }
  }
  return names;
}

function idsFor(row: LinkRow, supplier: string) {
  const ids: string[] = [];
  if (row.supplier_a === supplier) ids.push(row.supplier_hotel_id_a);
  if (row.supplier_b === supplier) ids.push(row.supplier_hotel_id_b);
  return ids;
}

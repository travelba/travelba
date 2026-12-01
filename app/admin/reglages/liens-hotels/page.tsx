import { HotelLinkReview, type HotelLinkReviewRow } from "@/components/admin/HotelLinkReview";
import { requireAdminPage } from "@/lib/crm/auth";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: "Liens d’hôtels" };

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

function supplierLabel(supplier: string) {
  return SUPPLIER_LABEL[supplier] || supplier;
}

export default async function HotelLinksPage() {
  const { staff } = await requireAdminPage();
  if (staff.role !== "admin") {
    return (
      <div>
        <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Liens d’hôtels</h2>
        <p className="mt-1 text-sm text-muted">Réservé aux administrateurs.</p>
      </div>
    );
  }

  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_hotel_links")
    .select("id, supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, match_score, match_method")
    .eq("status", "pending_review")
    .order("match_score", { ascending: false })
    .limit(100);

  if (error) {
    return (
      <div>
        <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Liens d’hôtels</h2>
        <p className="mt-1 text-sm text-muted">La liste n’est pas encore en place.</p>
      </div>
    );
  }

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
    <div>
      <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Liens d’hôtels</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Le même établissement chez deux fournisseurs. Confirmer relie les fiches. Refuser les laisse séparées.
        Les chambres restent chacune chez leur fournisseur, avec leur nom.
      </p>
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

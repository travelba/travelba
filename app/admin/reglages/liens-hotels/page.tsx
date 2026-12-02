import { HotelLinkReview, type HotelLinkReviewRow } from "@/components/admin/HotelLinkReview";
import { requireAdminPage } from "@/lib/crm/auth";
import { hotelLinkSearchVariants } from "@/lib/crm/hotel-links";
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

export default async function HotelLinksPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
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
  const { q = "" } = await searchParams;
  const query = q.trim();
  const [pending, auto] = await Promise.all([loadPending(db), loadAutoMatches(db, query)]);

  if (pending.error) {
    return (
      <div>
        <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Liens d’hôtels</h2>
        <p className="mt-1 text-sm text-muted">La liste n’est pas encore en place.</p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Liens d’hôtels</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Le même établissement chez deux fournisseurs. Les rapprochements automatiques relient déjà Little Emperors et
        Ratehawk. Confirmer un lien en attente relie les fiches. Refuser les laisse séparées. Les chambres restent
        chacune chez leur fournisseur, avec leur nom.
      </p>

      <h3 className="mt-8 text-sm font-semibold text-[var(--admin-navy)]">Rapprochements automatiques</h3>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {auto.total === 0
          ? "Aucun rapprochement automatique n’est encore posé."
          : `${auto.total} lien${auto.total > 1 ? "s" : ""} automatique${auto.total > 1 ? "s" : ""}. Cherchez un nom pour voir Little Emperors et Ratehawk côte à côte.`}
      </p>
      <form method="get" action="/admin/reglages/liens-hotels" role="search" className="mt-4 max-w-xl">
        <label className="block text-sm font-semibold text-[var(--admin-navy)]">
          Rechercher un hôtel
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Hôtel de Sers, Paris"
            aria-label="Rechercher un rapprochement automatique"
            autoComplete="off"
            className="admin-af-input mt-2 w-full text-sm"
          />
        </label>
        <button
          type="submit"
          className="mt-3 rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white"
        >
          Chercher
        </button>
      </form>
      {query ? <AutoLinkList query={query} rows={auto.rows} /> : null}

      <h3 className="mt-10 text-sm font-semibold text-[var(--admin-navy)]">En attente de revue</h3>
      <p className="mt-1 max-w-2xl text-sm text-muted">Les propositions moins sûres, à confirmer ou à refuser.</p>
      <HotelLinkReview rows={pending.rows} />
    </div>
  );
}

function AutoLinkList({ query, rows }: { query: string; rows: HotelLinkReviewRow[] }) {
  if (!rows.length) {
    return (
      <p className="mt-6 text-sm text-muted">Aucun rapprochement automatique pour « {query} ».</p>
    );
  }
  return (
    <ul className="mt-6 divide-y divide-[var(--border)] border-y border-[var(--border)]">
      {rows.map((row) => (
        <li key={row.id} className="grid gap-1 py-4 sm:grid-cols-2 sm:gap-6">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">{row.left}</p>
          <div>
            <p className="text-sm text-[var(--admin-navy)]">{row.right}</p>
            <p className="mt-1 text-xs text-muted">
              {row.method} · {row.score}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

async function loadPending(db: ReturnType<typeof createServiceClient>) {
  const { data, error } = await db
    .from("crm_hotel_links")
    .select("id, supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, match_score, match_method")
    .eq("status", "pending_review")
    .order("match_score", { ascending: false })
    .limit(100);

  if (error) return { error: true, rows: [] as HotelLinkReviewRow[] };
  const links = (data || []) as LinkRow[];
  const names = await loadNames(db, links);
  const rows: HotelLinkReviewRow[] = links.map((row) => presentLink(row, names));
  return { error: false, rows };
}

async function loadAutoMatches(db: ReturnType<typeof createServiceClient>, query: string) {
  const totalRes = await db.from("crm_hotel_links").select("id", { count: "exact", head: true }).eq("status", "auto");
  const total = totalRes.count || 0;
  const variants = hotelLinkSearchVariants(query);
  if (!variants.length) return { total, rows: [] as HotelLinkReviewRow[] };

  const orFilter = (fields: string[]) =>
    variants.flatMap((value) => fields.map((field) => `${field}.ilike.%${value}%`)).join(",");

  const [leRes, rhRes] = await Promise.all([
    db.from("crm_le_hotels").select("le_hotel_id, hotel_name, city").or(orFilter(["hotel_name", "city"])).limit(80),
    db.from("crm_ratehawk_hotels").select("hid, name, region_name").or(orFilter(["name", "region_name"])).limit(80),
  ]);

  const leIds = [...new Set((leRes.data || []).map((row) => String((row as { le_hotel_id: number }).le_hotel_id)))];
  const rhIds = [...new Set((rhRes.data || []).map((row) => String((row as { hid: number }).hid)))];
  if (!leIds.length && !rhIds.length) return { total, rows: [] as HotelLinkReviewRow[] };

  const filters: string[] = [];
  if (leIds.length) filters.push(`supplier_hotel_id_a.in.(${leIds.join(",")})`);
  if (rhIds.length) filters.push(`supplier_hotel_id_b.in.(${rhIds.join(",")})`);

  const { data } = await db
    .from("crm_hotel_links")
    .select("id, supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, match_score, match_method")
    .eq("status", "auto")
    .or(filters.join(","))
    .order("match_score", { ascending: false })
    .limit(50);

  const links = (data || []) as LinkRow[];
  const names = await loadNames(db, links);
  return { total, rows: links.map((row) => presentLink(row, names)) };
}

function presentLink(row: LinkRow, names: Map<string, string>): HotelLinkReviewRow {
  return {
    id: row.id,
    left: sideLabel(row.supplier_a, row.supplier_hotel_id_a, names),
    right: sideLabel(row.supplier_b, row.supplier_hotel_id_b, names),
    score: Number(row.match_score),
    method: METHOD_LABEL[row.match_method] || row.match_method,
  };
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

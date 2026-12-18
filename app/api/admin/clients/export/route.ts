import { NextResponse } from "next/server";
import { parseClientFilter, parseClientSort } from "@/lib/crm/admin-list";
import { requireStaff } from "@/lib/crm/auth";
import { clientsCsv, deadlinesCsv } from "@/lib/crm/client-list";
import { loadShapedClients } from "@/lib/crm/client-list-load";
import { customerFullName } from "@/lib/crm/types";
import { formatDateFr, isoDateInDays } from "@/lib/crm/money";
import { identityHolderLabel, loadIdentityDeadlines } from "@/lib/crm/identity-deadlines";
import { DOC_TYPE_LABELS } from "@/lib/crm/types";
import { whatsappActive } from "@/lib/crm/client-list";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const filter = parseClientFilter(url.searchParams.get("filtre") || undefined);
  const sort = parseClientSort(url.searchParams.get("tri") || undefined);
  try {
    if (filter === "echeance") {
      const today = isoDateInDays(0);
      const deadlines = await loadIdentityDeadlines(auth.supabase, today, isoDateInDays(90));
      const ids = [...new Set(deadlines.rows.map((row) => row.customer_id).filter(Boolean))];
      const { data: owners } = ids.length
        ? await auth.supabase.from("crm_customers").select("id, first_name, last_name, email, phone").in("id", ids)
        : { data: [] as { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null }[] };
      const byId = new Map(
        ((owners || []) as { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null }[]).map(
          (row) => [row.id, row]
        )
      );
      const csv = deadlinesCsv(
        deadlines.rows.map((row) => {
          const owner = byId.get(row.customer_id);
          const person = owner ? { first_name: owner.first_name || "", last_name: owner.last_name || "" } : null;
          const labels = DOC_TYPE_LABELS as Record<string, string>;
          return {
            client: person ? customerFullName(person) : "",
            piece: labels[row.doc_type] || row.doc_type,
            holder: identityHolderLabel(row, person ? customerFullName(person) : ""),
            expires: formatDateFr(row.expires_on),
            email: owner?.email || "",
            phone: owner?.phone || "",
          };
        })
      );
      return csvResponse(csv, "pieces-echeance.csv");
    }
    const shaped = await loadShapedClients(auth.supabase, { q, filter, sort });
    const balanceText = new Map<string, string>();
    for (const row of shaped.balances) {
      const current = balanceText.get(row.customer_id);
      const piece = `${row.currency || "EUR"} ${row.balance ?? ""}`.trim();
      balanceText.set(row.customer_id, current ? `${current} · ${piece}` : piece);
    }
    const csv = clientsCsv(
      shaped.rows.map((row) => ({
        name: customerFullName(row),
        email: row.email || "",
        phone: row.phone || "",
        company: row.company_name || "",
        balance: balanceText.get(row.id) || "",
        whatsapp: whatsappActive(row) ? "actif" : "",
        dossiers: shaped.dossierIds.has(row.id) ? "oui" : "aucun",
      }))
    );
    return csvResponse(csv, "clients.csv");
  } catch (error) {
    console.error("[clients/export]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Export impossible." }, { status: 500 });
  }
}

function csvResponse(csv: string, filename: string) {
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

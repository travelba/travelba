import Link from "next/link";
import { AccountPage } from "@/components/account/AccountPage";
import { openClientPreview } from "@/lib/crm/client-preview-open";
import { previewHidesMoney } from "@/lib/crm/client-preview";
import { CLIENT_MONEY_NOTICE } from "@/lib/crm/client-price-privacy";
import { customerFullName } from "@/lib/crm/types";
import { createServiceClient } from "@/lib/supabase/admin";

const SECTIONS = [
  { id: "vous", label: "Vous" },
  { id: "pieces", label: "Pièces" },
  { id: "voyageurs", label: "Voyageurs" },
  { id: "facturation", label: "Facturation" },
] as const;

export default async function ClientPreviewProfil({
  params,
}: {
  params: Promise<{ id: string; section?: string[] }>;
}) {
  const { id, section } = await params;
  const { customer, basePath } = await openClientPreview(id);
  const current = SECTIONS.some((item) => item.id === section?.[0]) ? section?.[0] || "vous" : "vous";
  const hide = previewHidesMoney(customer, customer.id, new Set());
  const admin = createServiceClient();
  const [{ data: companions }, { data: companies }] = await Promise.all([
    admin.from("crm_travel_companions").select("id, first_name, last_name").eq("customer_id", customer.id),
    hide
      ? Promise.resolve({ data: [] as { company_name?: string | null }[] })
      : admin.from("crm_billing_companies").select("company_name").eq("customer_id", customer.id).order("sort_order"),
  ]);

  return (
    <AccountPage motion="fade">
      <div className="space-y-4">
        <h1 className="font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">Mon compte</h1>
        <div className="flex flex-wrap gap-2">
          {SECTIONS.map((item) => (
            <Link
              key={item.id}
              href={item.id === "vous" ? `${basePath}/profil` : `${basePath}/profil/${item.id}`}
              aria-current={current === item.id ? "page" : undefined}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                current === item.id ? "bg-[var(--admin-navy)] text-white" : "bg-white text-[var(--admin-navy)]"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </div>
        {current === "vous" ? (
          <dl className="space-y-3 rounded-2xl bg-white p-4 text-sm">
            <Row label="Nom" value={customerFullName(customer)} />
            <Row label="E-mail" value={customer.email} />
            <Row label="Téléphone" value={customer.phone || "—"} />
            <Row label="Ville" value={customer.city || "—"} />
          </dl>
        ) : null}
        {current === "pieces" ? (
          <p className="rounded-2xl bg-white p-4 text-sm text-muted">
            Les pièces d’identité restent au coffre. Cet aperçu ne les ouvre pas et n’en montre pas le numéro.
          </p>
        ) : null}
        {current === "voyageurs" ? (
          <ul className="divide-y divide-[#e5e3dc] rounded-2xl bg-white px-4 text-sm">
            <li className="py-3 font-semibold text-[var(--admin-navy)]">{customerFullName(customer)}</li>
            {((companions || []) as { id: string; first_name?: string | null; last_name?: string | null }[]).map((person) => (
              <li key={person.id} className="py-3 text-[var(--admin-navy)]">
                {[person.first_name, person.last_name].filter(Boolean).join(" ") || "Voyageur"}
              </li>
            ))}
          </ul>
        ) : null}
        {current === "facturation" ? (
          hide ? (
            <p className="rounded-2xl bg-white p-4 text-sm text-[var(--admin-navy)]">{CLIENT_MONEY_NOTICE}</p>
          ) : (
            <ul className="divide-y divide-[#e5e3dc] rounded-2xl bg-white px-4 text-sm">
              {((companies || []) as { company_name?: string | null }[]).filter((row) => row.company_name).length ? (
                ((companies || []) as { company_name?: string | null }[])
                  .filter((row) => row.company_name)
                  .map((row) => (
                    <li key={row.company_name} className="py-3 text-[var(--admin-navy)]">
                      {row.company_name}
                    </li>
                  ))
              ) : (
                <li className="py-3 text-muted">Particulier</li>
              )}
            </ul>
          )
        ) : null}
        <p className="text-xs text-muted">Lecture seule. Le profil, le mot de passe et les pièces ne se modifient pas ici.</p>
      </div>
    </AccountPage>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="text-[var(--admin-navy)]">{value}</dd>
    </div>
  );
}

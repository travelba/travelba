import Link from "next/link";
import { PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { formatMoney } from "@/lib/crm/money";
import { listCompanyAccounts } from "@/lib/crm/company-account";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: "Sociétés" };

export default async function AdminCompaniesPage() {
  await requireStaffPage();
  let companies: Awaited<ReturnType<typeof listCompanyAccounts>> = [];
  try {
    companies = await listCompanyAccounts(createServiceClient());
  } catch {
    companies = [];
  }
  return (
    <div className="space-y-6">
      <PageTitle title="Sociétés" subtitle="Comptes société partagés, membres, famille et encours." />
      {companies.length ? (
        <ul className="divide-y divide-border rounded-2xl border border-[#e5e3dc] bg-white">
          {companies.map((company) => (
            <li key={company.id}>
              <Link
                href={`/admin/societes/${company.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-[var(--admin-navy)] hover:bg-[var(--admin-sky)]/40"
              >
                <span className="font-semibold">{company.legalName}</span>
                <span className="text-muted">
                  Encours {formatMoney(company.balance, company.currency)}
                  {company.ibanLast4 ? ` · ····${company.ibanLast4}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune société partagée n’est encore créée.</p>
      )}
    </div>
  );
}

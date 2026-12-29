import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/crm/ui";
import { TripPurposeBadge } from "@/components/crm/TripPurposeBadge";
import { requireStaffPage } from "@/lib/crm/auth";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { loadCompanyAccount } from "@/lib/crm/company-account";
import { loadCompanyStatement } from "@/lib/crm/company-statement";
import { CompanyStatement } from "@/components/admin/CompanyStatement";
import { GroupedInvoicePanel } from "@/components/admin/GroupedInvoicePanel";
import { createServiceClient } from "@/lib/supabase/admin";
import { isUuid } from "@/lib/crm/ids";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: isUuid(id) ? "Compte société" : "Sociétés" };
}

export default async function AdminCompanyAccountPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaffPage();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let account: Awaited<ReturnType<typeof loadCompanyAccount>> = null;
  let statement: Awaited<ReturnType<typeof loadCompanyStatement>> = null;
  try {
    const admin = createServiceClient();
    account = await loadCompanyAccount(admin, id);
    statement = account ? await loadCompanyStatement(admin, id) : null;
  } catch {
    account = null;
    statement = null;
  }
  if (!account) notFound();
  return (
    <div className="space-y-6">
      <PageTitle
        title={account.legalName}
        subtitle={account.siret ? `SIRET ${account.siret}` : "Compte société"}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[var(--admin-navy)]">
          Encours société {formatMoney(account.balance, account.currency)}
        </p>
        <GroupedInvoicePanel companyId={account.id} />
      </div>
      <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Membres</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {account.members.map((member) => (
            <li key={member.customerId} className="flex flex-wrap justify-between gap-2">
              <Link href={`/admin/clients/${member.customerId}`} className="font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
                {member.name}
              </Link>
              <span className="text-muted">
                {member.role}
                {member.left ? " · parti" : ""}
              </span>
            </li>
          ))}
          {!account.members.length ? <li className="text-muted">Aucun membre.</li> : null}
        </ul>
      </section>
      <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Famille</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {account.family.map((person) => (
            <li key={`${person.customerId}-${person.linkedTo}`} className="flex flex-wrap justify-between gap-2">
              <Link href={`/admin/clients/${person.customerId}`} className="font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
                {person.name}
              </Link>
              <span className="text-muted">Lié à {person.linkedTo}</span>
            </li>
          ))}
          {!account.family.length ? <li className="text-muted">Aucun compte familial lié.</li> : null}
        </ul>
      </section>
      {statement ? <CompanyStatement statement={statement} /> : null}
      {account.groups.map((group) => (
        <section key={group.key} className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">{group.label}</h2>
          <ul className="mt-3 divide-y divide-border text-sm">
            {group.bookings.map((booking) => (
              <li key={booking.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/admin/reservations/${booking.id}`} className="font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
                  {booking.reference} · {booking.title || "Séjour"}
                </Link>
                <span className="flex flex-wrap items-center gap-2 text-muted">
                  <TripPurposeBadge purpose={booking.trip_purpose} />
                  {booking.holder}
                  {booking.startDate ? ` · ${formatDateFr(booking.startDate)}` : ""}
                  {booking.archived ? " · Archivée" : ""}
                </span>
              </li>
            ))}
            {!group.bookings.length ? <li className="py-2 text-muted">Aucun dossier.</li> : null}
          </ul>
        </section>
      ))}
    </div>
  );
}

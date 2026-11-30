import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { formatMoney } from "@/lib/crm/money";
import type { SepaScheduleView } from "@/lib/crm/sepa-tranches";
import { sharedRoleLabel, type SharedCompanyPublic } from "@/lib/crm/shared-company";

/** Encours de la société partagée. Dépenses par membre, sans lien vers un carnet. */
export function SharedCompanyEncours({
  company,
  schedules = [],
}: {
  company: SharedCompanyPublic;
  schedules?: SepaScheduleView[];
}) {
  const currency = company.currency || "EUR";
  return (
    <section className="rounded-xl border border-[#e9e8e5]/60 bg-white p-4 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[#9c7c4e]">
        Encours société {company.legalName}
      </p>
      <p className="mt-2 font-display text-[1.75rem] font-bold tracking-tight text-[var(--admin-navy)]">
        {formatMoney(company.encours || 0, currency)}
      </p>
      <p className="mt-1 text-xs text-muted">
        {company.mandateLabel}
        {company.canManage && company.ibanLast4 ? ` · compte ····${company.ibanLast4}` : ""}. {company.teamNote}.
      </p>
      {schedules.length ? (
        <div className="mt-3">
          <SepaEcheancier schedules={schedules} />
        </div>
      ) : null}
      {company.members?.length ? (
        <ul className="mt-4 space-y-2 border-t border-[#e9e8e5] pt-3">
          {company.members.map((member) => (
            <li key={member.customerId} className="flex items-baseline justify-between gap-3 text-sm text-[var(--admin-navy)]">
              <span>
                {member.name}
                <span className="ml-2 text-xs text-muted">
                  {member.role ? sharedRoleLabel(member.role) : "Dépense"}
                  {member.left ? " · parti" : ""}
                </span>
              </span>
              <span className="font-semibold">{formatMoney(member.expenses, currency)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted">Aucune dépense société.</p>
      )}
    </section>
  );
}

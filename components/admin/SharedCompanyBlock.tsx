"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/crm/client-fetch";
import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { formatMoney } from "@/lib/crm/money";
import type { SepaScheduleView } from "@/lib/crm/sepa-tranches";
import { sharedRoleLabel, type SharedRole } from "@/lib/crm/shared-company";

export type SharedCompanyAdminView = {
  id: string;
  legalName: string;
  siret: string | null;
  ibanLast4: string | null;
  mandateLabel: string;
  encours: number;
  signedBalance?: number;
  currency: string;
  members: { customerId: string; name: string; role: SharedRole; left: boolean; expenses: number }[];
  schedules?: SepaScheduleView[];
};

export function SharedCompanyBlock({ companies }: { companies: SharedCompanyAdminView[] }) {
  if (!companies.length) return null;
  return (
    <div className="space-y-3">
      {companies.map((company) => (
        <CompanyCard key={company.id} company={company} />
      ))}
    </div>
  );
}

function CompanyCard({ company }: { company: SharedCompanyAdminView }) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState("");
  const [role, setRole] = useState<SharedRole>("membre");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await postJson<{ message?: string }>("/api/admin/societes/membres", body);
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "Enregistrement impossible.");
      return;
    }
    setMessage(result.data?.message || "Enregistré.");
    setCustomerId("");
    router.refresh();
  }

  function onAdd(event: FormEvent) {
    event.preventDefault();
    void send({ action: "ajouter", societe_id: company.id, client_id: customerId.trim(), role, confirmer: true });
  }

  return (
    <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Société partagée</p>
      <h2 className="mt-1 font-display text-xl font-bold text-[var(--admin-navy)]">
        <a href={`/admin/societes/${company.id}`} className="underline-offset-2 hover:underline">
          {company.legalName}
        </a>
      </h2>
      <p className="mt-1 text-sm text-[var(--admin-navy)]">
        Mandat {company.ibanLast4 ? `····${company.ibanLast4}` : "sans RIB"} · {company.mandateLabel}
      </p>
      <p className="mt-1 text-sm text-muted">
        Encours {formatMoney(company.signedBalance ?? -Math.abs(company.encours), company.currency)}
        {company.siret ? ` · SIRET ${company.siret}` : ""}
      </p>
      {company.schedules?.length ? (
        <div className="mt-3">
          <SepaEcheancier schedules={company.schedules} tone="admin" />
        </div>
      ) : null}
      <ul className="mt-3 space-y-2">
        {company.members.map((member) => (
          <li key={member.customerId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-[var(--admin-navy)]">
              {member.name}
              <span className="ml-2 text-xs text-muted">{sharedRoleLabel(member.role)}{member.left ? " · parti" : ""}</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="font-semibold">{formatMoney(member.expenses, company.currency)}</span>
              {member.left ? null : (
                <button
                  type="button"
                  disabled={busy}
                  className="text-xs font-semibold text-[#9e7e51]"
                  onClick={() => void send({ action: "depart", societe_id: company.id, client_id: member.customerId, confirmer: true })}
                >
                  Départ
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={onAdd} className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
          placeholder="Identifiant de la fiche"
          className="rounded-xl border border-[#e5e3dc] px-3 py-2 text-sm"
          spellCheck={false}
        />
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as SharedRole)}
          className="rounded-xl border border-[#e5e3dc] px-3 py-2 text-sm"
        >
          <option value="admin_payeur">Admin payeur</option>
          <option value="co_admin">Co-admin</option>
          <option value="membre">Membre</option>
        </select>
        <button type="submit" disabled={busy || !customerId.trim()} className="rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          Ajouter
        </button>
      </form>
      <p className="mt-2 text-xs text-muted">Le rattachement se fait par l’identifiant de fiche, pas par le nom.</p>
      {error ? <p className="mt-2 text-sm text-accent">{error}</p> : null}
      {message ? <p className="mt-2 text-sm text-[var(--admin-navy)]">{message}</p> : null}
    </section>
  );
}

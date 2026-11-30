"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { formatIbanInput, ibanError, normalizeIban } from "@/lib/crm/billing";
import { postJson } from "@/lib/crm/client-fetch";
import { TEAM_RIB_NOTE, type SharedCompanyPublic } from "@/lib/crm/shared-company";
import { Field, fieldControlClass } from "@/components/crm/fields";

export function SharedCompanyRib({ companies }: { companies: SharedCompanyPublic[] }) {
  if (!companies.length) return null;
  return (
    <div className="space-y-3">
      {companies.map((company) => (
        <SharedCompanyRibCard key={company.id} company={company} />
      ))}
    </div>
  );
}

function SharedCompanyRibCard({ company }: { company: SharedCompanyPublic }) {
  const router = useRouter();
  const [iban, setIban] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const hint = iban ? ibanError(normalizeIban(iban)) : null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!company.canManage || saving) return;
    setSaving(true);
    setError(null);
    const result = await postJson<{ last4?: string }>(`/api/client/societe/${company.id}/rib`, { iban: normalizeIban(iban) }, { method: "PATCH" });
    setSaving(false);
    if (!result.ok) {
      setError(result.error || "Le RIB n’a pas été enregistré.");
      return;
    }
    setIban("");
    router.refresh();
  }

  return (
    <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[#9c7c4e]">Société partagée</p>
      <h3 className="mt-1 font-display text-lg font-bold text-[var(--admin-navy)]">{company.legalName}</h3>
      <p className="mt-2 text-sm text-[var(--admin-navy)]">
        RIB {company.ibanLast4 ? `····${company.ibanLast4}` : "non enregistré"}, {TEAM_RIB_NOTE}.
      </p>
      <p className="mt-1 text-xs text-muted">
        {company.mandateLabel}. Ce compte ne sert pas à la part particulier.
      </p>
      {company.canManage ? (
        <form onSubmit={onSubmit} className="mt-4 space-y-3">
          <Field label="Nouveau RIB" hint="Compte français, 27 caractères. Remplace le RIB de toute l’équipe." error={hint}>
            <input
              value={iban}
              onChange={(event) => setIban(formatIbanInput(event.target.value))}
              autoComplete="off"
              spellCheck={false}
              className={fieldControlClass}
              placeholder="FR76 XXXX XXXX XXXX XXXX XXXX XXX"
            />
          </Field>
          {error ? <p className="text-sm text-accent">{error}</p> : null}
          <button
            type="submit"
            disabled={saving || !iban}
            className="rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Enregistrement…" : "Enregistrer le RIB"}
          </button>
        </form>
      ) : (
        <p className="mt-3 text-xs text-muted">Le RIB est modifié par un admin ou un co-admin de la société.</p>
      )}
    </section>
  );
}

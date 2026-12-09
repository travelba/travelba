"use client";

import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CrmBillingCompany, CrmCustomer } from "@/lib/crm/types";
import { resolveCountryCode } from "@/lib/crm/countries";
import { formatIbanInput, ibanError, normalizeIban } from "@/lib/crm/billing";
import { postJson } from "@/lib/crm/client-fetch";
import { Field, fieldControlClass } from "@/components/crm/fields";
import { BusyBar } from "@/components/crm/BusyBar";
import {
  billingCompaniesPayload,
  billingCompanyDrafts,
  BillingCompaniesTabs,
} from "@/components/crm/BillingCompaniesTabs";

export function BillingForm({
  customer,
  companies = [],
}: {
  customer: CrmCustomer;
  companies?: CrmBillingCompany[];
}) {
  const router = useRouter();
  const savingLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [iban, setIban] = useState(() => formatIbanInput(customer.iban || ""));
  const profileAddress = {
    country: resolveCountryCode(customer.country) || "FR",
    line: customer.address_line || "",
    postal: customer.postal_code || "",
    city: customer.city || "",
  };
  const [companyDrafts, setCompanyDrafts] = useState(() =>
    billingCompanyDrafts(companies, customer, profileAddress)
  );
  const ibanHint = ibanError(normalizeIban(iban));
  const hasBilling = Boolean(normalizeIban(iban) || companyDrafts.length);
  const [open, setOpen] = useState(hasBilling);
  const snapshot = JSON.stringify({ iban, companyDrafts });
  const [initial, setInitial] = useState(snapshot);
  /** La barre Enregistrer ne se fixe en bas que lorsqu’il y a quelque chose à enregistrer. */
  const dirty = snapshot !== initial;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingLock.current) return;
    const normalized = normalizeIban(iban);
    const err = ibanError(normalized);
    if (err) {
      setError(err);
      return;
    }
    savingLock.current = true;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const result = await postJson<{ billing_companies?: CrmBillingCompany[] }>(
        "/api/client/profile",
        {
          iban: normalized,
          billing_companies: billingCompaniesPayload(companyDrafts, profileAddress),
        },
        { method: "PATCH" }
      );
      if (!result.ok) {
        setError(result.error || "Impossible d’enregistrer la facturation. Réessayez ou écrivez à l’agence.");
        return;
      }
      if (Array.isArray(result.data?.billing_companies)) {
        const drafts = billingCompanyDrafts(result.data.billing_companies, customer, profileAddress);
        setCompanyDrafts(drafts);
        setInitial(JSON.stringify({ iban, companyDrafts: drafts }));
      } else {
        setInitial(snapshot);
      }
      setSaved(true);
      router.refresh();
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-2xl border border-[#e5e3dc] bg-white px-4 py-3 text-left text-sm font-semibold text-[var(--admin-navy)]"
      >
        Ajouter un IBAN ou une société
      </button>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field
        label="IBAN"
        hint="Compte français, 27 caractères. Il sert au prélèvement de l’encours société : enregistrez-le, puis lancez le prélèvement dans Transactions."
        error={ibanHint}
      >
        <input
          value={iban}
          onChange={(event) => setIban(formatIbanInput(event.target.value))}
          autoComplete="off"
          autoCapitalize="characters"
          inputMode="text"
          spellCheck={false}
          className={fieldControlClass}
          placeholder="FR76 XXXX XXXX XXXX XXXX XXXX XXX"
        />
      </Field>
      <BillingCompaniesTabs
        drafts={companyDrafts}
        onChange={setCompanyDrafts}
        profileAddress={profileAddress}
        confirmRemove
      />
      {error ? <p className="text-sm text-accent">{error}</p> : null}
      <div
        className={
          dirty
            ? "sticky bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-20 border-t border-[#e5e3dc] bg-[rgba(250,249,246,0.95)] py-3 backdrop-blur md:bottom-4"
            : "border-t border-[#e5e3dc] py-3"
        }
      >
        {saved ? <p className="mb-2 text-sm text-[var(--admin-navy)]">Enregistré.</p> : null}
        <BusyBar active={saving} label="Enregistrement…" />
        <button className="admin-af-btn w-full rounded-full px-5 py-2.5 text-sm" disabled={saving}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
      </div>
    </form>
  );
}

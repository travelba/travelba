"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import type { CrmCustomer, CrmTravelDocument } from "@/lib/crm/types";
import { resolveCountryCode } from "@/lib/crm/countries";
import { identityNationalityFromSources, nationalityFromIdentity } from "@/lib/crm/document-identity";
import { birthCaption, identityAppliedNotice, type ExtractedIdentity } from "@/lib/crm/identity";
import { postJson } from "@/lib/crm/client-fetch";
import { loyaltyFromCustomer, type LoyaltyMap } from "@/lib/crm/loyalty";
import { vaultDocumentsForPerson } from "@/lib/crm/trip-documents";
import {
  AddressFields,
  BirthDateField,
  CountrySelect,
  Field,
  fieldControlClass,
  OptionalSecondPhone,
  PhoneField,
  SexSelect,
} from "@/components/crm/fields";
import { PersonPassportCard } from "@/components/crm/PersonPassportCard";
import { BusyBar } from "@/components/crm/BusyBar";
import { LoyaltyFields } from "@/components/crm/LoyaltyFields";
import { SectionFold } from "@/components/crm/SectionFold";

export function ProfileForm({
  customer,
  documents,
}: {
  customer: CrmCustomer;
  documents: CrmTravelDocument[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [firstName, setFirstName] = useState(customer.first_name);
  const [lastName, setLastName] = useState(customer.last_name);
  const [usageName, setUsageName] = useState(customer.usage_name || "");
  const [birthDate, setBirthDate] = useState(customer.birth_date || "");
  const [sex, setSex] = useState(customer.sex || "");
  const [nationality, setNationality] = useState(
    identityNationalityFromSources(customer.nationality, vaultDocumentsForPerson(documents, null))
  );
  const [phone, setPhone] = useState(customer.phone || "");
  const [phoneSecondary, setPhoneSecondary] = useState(customer.phone_secondary || "");
  const [country, setCountry] = useState(resolveCountryCode(customer.country) || "FR");
  const [addressLine, setAddressLine] = useState(customer.address_line || "");
  const [postalCode, setPostalCode] = useState(customer.postal_code || "");
  const [city, setCity] = useState(customer.city || "");
  const [loyalty, setLoyalty] = useState<LoyaltyMap>(() => loyaltyFromCustomer(customer));
  const [nameWarn, setNameWarn] = useState<string | null>(null);
  const hasPassport = vaultDocumentsForPerson(documents, null).length > 0;
  const [openPhone, setOpenPhone] = useState(!customer.phone);
  const [openIdentity, setOpenIdentity] = useState(!customer.first_name && !hasPassport);
  const [openAddress, setOpenAddress] = useState(false);
  const [openLoyalty, setOpenLoyalty] = useState(false);
  const snapshot = JSON.stringify({
    firstName,
    lastName,
    usageName,
    birthDate,
    sex,
    nationality,
    phone,
    phoneSecondary,
    country,
    addressLine,
    postalCode,
    city,
    loyalty,
  });
  const [initial, setInitial] = useState(snapshot);
  /** La barre Enregistrer ne se fixe en bas que lorsqu’il y a quelque chose à enregistrer. */
  const dirty = snapshot !== initial;

  function applyIdentity(id: ExtractedIdentity) {
    // Appelé après « Confirmer » : la pièce est enregistrée et le profil suit.
    const warn = identityAppliedNotice({ first_name: firstName, last_name: lastName }, id);
    setNameWarn(warn);
    if (id.first_name) setFirstName(id.first_name);
    if (id.last_name) setLastName(id.last_name);
    setUsageName(id.usage_name || "");
    if (id.birth_date) setBirthDate(id.birth_date);
    if (id.sex) setSex(id.sex);
    const nationalityIso = nationalityFromIdentity(id);
    if (nationalityIso) setNationality(nationalityIso);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const result = await postJson(
        "/api/client/profile",
        {
          first_name: firstName,
          last_name: lastName,
          usage_name: usageName,
          birth_date: birthDate,
          sex,
          nationality,
          phone,
          phone_secondary: phoneSecondary,
          address_line: addressLine,
          postal_code: postalCode,
          city,
          country,
          loyalty,
          flying_blue: loyalty.flying_blue,
        },
        { method: "PATCH" }
      );
      if (!result.ok) {
        setError(result.error || "Impossible d’enregistrer votre fiche. Réessayez ou écrivez à l’agence.");
        return;
      }
      setSaved(true);
      setInitial(snapshot);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const identitySummary = [[firstName, lastName].filter(Boolean).join(" "), birthCaption(birthDate, sex)]
    .filter(Boolean)
    .join(" · ");
  const addressSummary = [addressLine, postalCode, city].filter(Boolean).join(", ");
  const loyaltyCount = Object.values(loyalty).filter(Boolean).length;

  return (
    <form onSubmit={onSubmit} className="rounded-xl border border-[#e3e2e0]/70 bg-white px-4">
      <SectionFold
        title="Identité"
        summary={identitySummary || "À compléter"}
        open={openIdentity}
        onToggle={() => setOpenIdentity((value) => !value)}
      >
        <Field label="Prénom(s)" hint="Tous les prénoms, dans l’ordre du passeport">
          <input
            autoComplete="given-name"
            spellCheck={false}
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            className={fieldControlClass}
            required
          />
        </Field>
        <Field label="Nom">
          <input
            autoComplete="family-name"
            spellCheck={false}
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
            className={fieldControlClass}
            required
          />
        </Field>
        <Field label="Nom d'usage" hint="S'il est imprimé sur le passeport ou la CNI (nom d'épouse, par exemple)">
          <input
            spellCheck={false}
            value={usageName}
            onChange={(event) => setUsageName(event.target.value)}
            className={fieldControlClass}
          />
        </Field>
        <BirthDateField label="Date de naissance" value={birthDate} onChange={setBirthDate} sex={sex} autoComplete="bday" />
        <Field label="Sexe">
          <SexSelect name="sex" value={sex} onChange={setSex} />
        </Field>
        <Field label="Nationalité">
          <CountrySelect name="nationality" value={nationality} onChange={setNationality} />
        </Field>
      </SectionFold>

      <div id="telephone">
      <SectionFold
        title="Téléphone"
        summary={phone || "À renseigner"}
        open={openPhone}
        onToggle={() => setOpenPhone((value) => !value)}
      >
        <PhoneField name="phone" value={phone} onChange={setPhone} required />
        <OptionalSecondPhone value={phoneSecondary} onChange={setPhoneSecondary} />
      </SectionFold>
      </div>

      <SectionFold
        title="Adresse"
        summary={addressSummary || "Ajouter"}
        open={openAddress}
        onToggle={() => setOpenAddress((value) => !value)}
      >
        <p className="text-sm text-muted">
          Domicile. L’adresse de facturation, si elle est différente, se modifie dans Facturation.
        </p>
        <AddressFields
          lineLabel="Adresse personnelle"
          country={country}
          onCountryChange={setCountry}
          line={addressLine}
          postal={postalCode}
          city={city}
          onLineChange={setAddressLine}
          onPostalChange={setPostalCode}
          onCityChange={setCity}
        />
      </SectionFold>

      <SectionFold
        title="Fidélité"
        summary={loyaltyCount ? `${loyaltyCount} programme${loyaltyCount > 1 ? "s" : ""}` : "Ajouter"}
        open={openLoyalty}
        onToggle={() => setOpenLoyalty((value) => !value)}
      >
        <LoyaltyFields values={loyalty} onChange={setLoyalty} onlyFilled />
      </SectionFold>

      <div className="border-t border-[#e5e3dc] py-3">
        <PersonPassportCard
          variant="client"
          documents={documents}
          person={{ first_name: firstName, last_name: lastName }}
          onIdentity={applyIdentity}
        />
      </div>
      {nameWarn ? (
        <p className="mb-3 rounded-xl bg-[var(--admin-peach)] px-3 py-2 text-sm text-[var(--admin-navy)]">
          {nameWarn}
        </p>
      ) : null}

      {error ? <p className="py-2 text-sm text-accent">{error}</p> : null}
      <div
        className={
          dirty
            ? "sticky bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-20 -mx-4 border-t border-[#e5e3dc] bg-[rgba(250,249,246,0.95)] px-4 py-3 backdrop-blur md:bottom-4"
            : "-mx-4 border-t border-[#e5e3dc] px-4 py-3"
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

"use client";

import { useState } from "react";
import { CustomerPickDialog } from "@/components/admin/CustomerPickDialog";
import { toCreditCompanyOption, type CreditCompany } from "@/lib/crm/shared-company-credit";
import type { PickableCustomer } from "@/lib/crm/customer-search";

const NILOS = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RBA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const companies: CreditCompany[] = [
  {
    id: NILOS,
    legalName: "Nilos Financial Services Ltd.",
    siret: null,
    members: [
      { customerId: "eytan", name: "Eytan Messika", role: "co_admin" },
      { customerId: "raphael", name: "Raphael Fettaya", role: "co_admin" },
    ],
  },
  {
    id: RBA,
    legalName: "RB&A",
    siret: "94051290800028",
    members: [
      { customerId: "ben", name: "Raphael Benillouche", role: "admin_payeur" },
      { customerId: "camille", name: "Camille Directrice", role: "co_admin" },
      { customerId: "noah", name: "Noah Directeur", role: "co_admin" },
    ],
  },
];

const people: PickableCustomer[] = [
  {
    id: "eytan",
    first_name: "Eytan",
    last_name: "Messika",
    company_name: "Nilos Financial Services Ltd.",
    email: "eytan@exemple.invalid",
    phone: null,
  },
  {
    id: "raphael",
    first_name: "Raphael",
    last_name: "Fettaya",
    company_name: "Nilos Financial Services Ltd.",
    email: "raphael@exemple.invalid",
    phone: null,
  },
];

/** Données de test. Aucun virement réel, aucune écriture. */
export function CreditCompanyPreview() {
  const [open, setOpen] = useState(true);
  const [picked, setPicked] = useState(NILOS);
  const options = companies.map(toCreditCompanyOption);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <p className="text-sm text-[#44474c]">
        Virement de test · Nilos Financial Services · 30/11/2026 · +4 200,00 €. RB&A est dans la liste des sociétés.
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-full bg-[#0b192c] px-4 py-2 text-sm font-semibold text-white"
      >
        Créditer un client
      </button>
      <CustomerPickDialog
        open={open}
        customers={people}
        companies={options}
        suggestedCompanyIds={[NILOS]}
        suggestedIds={["eytan", "raphael"]}
        selectedId={picked}
        title="Créditer un client"
        onSelectCompany={(company) => {
          setPicked(company.id);
          setOpen(false);
        }}
        onSelect={(customer) => {
          setPicked(customer.id);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

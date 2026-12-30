/**
 * Jeu de lecture pour l’aperçu des relevés. Montants et références lus en production,
 * sans e-mail, téléphone ni pièce d’identité. Aucune écriture.
 */
import { shapeClientLedger, type ClientLedgerBooking, type ClientLedgerView } from "./client-ledger";
import { mergeSharedCompanyLedger, splitViewerRows } from "./shared-company-ledger";
import type { SharedMember } from "./shared-company";
import type { CrmTransaction } from "./types";
import type { LedgerPartyTraveler } from "./ledger-travelers";

const NILOS = "43a19fc1-36ba-4814-87d1-38f507192514";
const RAPHAEL = "30c1eaff-a968-4e1e-9387-05450e90e024";
const EYTAN = "f41a588d-4c27-48fc-9506-0b24c2daffeb";
const BOUKRIS = "07b9dde3-de59-4b1a-88b7-03a6e23e98a6";

function tx(
  partial: Partial<CrmTransaction> & Pick<CrmTransaction, "id" | "customer_id" | "direction" | "kind" | "amount" | "occurred_on" | "label">
): CrmTransaction {
  return {
    booking_id: null,
    currency: "EUR",
    source: "manual",
    external_id: null,
    status: "posted",
    created_at: `${partial.occurred_on}T00:00:00Z`,
    updated_at: `${partial.occurred_on}T00:00:00Z`,
    ...partial,
  };
}

const nilosBookings: (ClientLedgerBooking & { company_id: string; trip_purpose: string | null })[] = [
  {
    id: "35dc838f-d9e2-46a7-9935-392a866d82ad",
    title: "Casablanca · Londres",
    destination: "Paris · Casablanca · Londres",
    reference: "TB-2026-0394",
    start_date: "2027-01-10",
    end_date: "2027-01-20",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: EYTAN,
    owner_name: "Eytan Benjamin Messika",
    status: "confirmed",
    company_id: NILOS,
  },
  {
    id: "20958336-f6a6-42e5-bdd2-c514b7282f23",
    title: "Lagos",
    destination: "Lagos",
    reference: "TB-2026-0212",
    start_date: "2026-12-16",
    end_date: "2026-12-21",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: RAPHAEL,
    owner_name: "Raphael Haim Fettaya",
    status: "confirmed",
    company_id: NILOS,
  },
  {
    id: "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab",
    title: "Lagos",
    destination: "Lagos",
    reference: "TB-2026-0211",
    start_date: "2026-12-16",
    end_date: "2026-12-21",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: RAPHAEL,
    owner_name: "Raphael Haim Fettaya",
    status: "confirmed",
    company_id: NILOS,
  },
  {
    id: "4fabc2da-368c-4087-9733-dfe4e6f1da85",
    title: "Singapour",
    destination: "Singapore · Singapore",
    reference: "TB-2026-0079",
    start_date: "2026-11-15",
    end_date: "2026-11-23",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: EYTAN,
    owner_name: "Eytan Benjamin Messika",
    status: "confirmed",
    company_id: NILOS,
  },
  {
    id: "2037d022-6564-4333-b5eb-eab7f4f542e3",
    title: "Frankfurt",
    destination: "Frankfurt",
    reference: "TB-2026-0077",
    start_date: "2026-10-28",
    end_date: "2026-10-30",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: RAPHAEL,
    owner_name: "Raphael Haim Fettaya",
    status: "confirmed",
    company_id: NILOS,
  },
  {
    id: "4724ea05-a274-4f12-8b76-3e7a30602a5c",
    title: "Strasbourg",
    destination: "Strasbourg",
    reference: "TB-2026-0087",
    start_date: "2026-10-16",
    end_date: "2026-10-18",
    visible_to_client: true,
    payer_kind: "company",
    trip_purpose: null,
    customer_id: EYTAN,
    owner_name: "Eytan Benjamin Messika",
    status: "confirmed",
    company_id: NILOS,
  },
];

const nilosTravelers: LedgerPartyTraveler[] = [
  { booking_id: "35dc838f-d9e2-46a7-9935-392a866d82ad", first_name: "Eytan Benjamin", last_name: "Messika" },
  { booking_id: "20958336-f6a6-42e5-bdd2-c514b7282f23", first_name: "Noémie", last_name: "BÉCACHE" },
  { booking_id: "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", first_name: "Raphael", last_name: "Fettaya" },
  { booking_id: "4fabc2da-368c-4087-9733-dfe4e6f1da85", first_name: "Eytan", last_name: "Messika" },
  { booking_id: "2037d022-6564-4333-b5eb-eab7f4f542e3", first_name: "Raphael", last_name: "Fettaya" },
  { booking_id: "4724ea05-a274-4f12-8b76-3e7a30602a5c", first_name: "Eytan", last_name: "Messika" },
];

function nilosLine(
  id: string,
  customerId: string,
  bookingId: string | null,
  direction: "debit" | "credit",
  amount: number,
  occurred: string,
  label: string,
  kind: CrmTransaction["kind"] = "booking"
): CrmTransaction {
  return tx({
    id,
    customer_id: customerId,
    booking_id: bookingId,
    direction,
    kind,
    amount,
    occurred_on: occurred,
    label,
    payer_kind: "company",
    company_id: NILOS,
    source: direction === "credit" ? "revolut" : "manual",
    external_id: bookingId ? `booking:${bookingId}:item:${id}` : null,
  });
}

const nilosRows: CrmTransaction[] = [
  nilosLine("n1", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 1490.74, "2026-12-29", "Vol · Paris → Casablanca — TB-2026-0394"),
  nilosLine("n2", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 422, "2026-12-29", "Train · Eurostar 9047 Paris Gare du Nord → Londres St Pancras — TB-2026-0394"),
  nilosLine("n3", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 1656, "2026-12-29", "Hôtel · art'otel London Hoxton — TB-2026-0394"),
  nilosLine("n4", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 100, "2026-12-29", "Dépense · Frais billetterie — TB-2026-0394"),
  nilosLine("n5", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 1935.77, "2026-12-29", "Vol · Tel Aviv → Paris — TB-2026-0394"),
  nilosLine("n6", EYTAN, "35dc838f-d9e2-46a7-9935-392a866d82ad", "debit", 1860, "2026-12-29", "Hôtel · Four Seasons Hotel Casablanca — TB-2026-0394"),
  nilosLine("n7", RAPHAEL, "20958336-f6a6-42e5-bdd2-c514b7282f23", "debit", 253.48, "2026-12-07", "Dépense · Evisa — TB-2026-0212"),
  nilosLine("n8", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 253.48, "2026-12-07", "Dépense · Evisa — TB-2026-0211"),
  nilosLine("n9", RAPHAEL, "20958336-f6a6-42e5-bdd2-c514b7282f23", "debit", 65, "2026-12-07", "Dépense · Frais d'agence — TB-2026-0212"),
  nilosLine("n10", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 65, "2026-12-07", "Dépense · Frais d'agence — TB-2026-0211"),
  nilosLine("n11", RAPHAEL, null, "credit", 11320.9, "2026-11-30", "Virement Revolut Nilos Financial Services Ltd · compte société", "transfer"),
  nilosLine("n12", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 1699.15, "2026-11-18", "Hôtel · Radisson Blu Anchorage Hotel — TB-2026-0211"),
  nilosLine("n13", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 15, "2026-11-18", "Dépense · Frais hôtel — TB-2026-0211"),
  tx({
    id: "n14",
    customer_id: RAPHAEL,
    booking_id: "20958336-f6a6-42e5-bdd2-c514b7282f23",
    direction: "debit",
    kind: "adjustment",
    amount: 219.55,
    occurred_on: "2026-11-17",
    label: "Commission d’agence",
    payer_kind: "company",
    company_id: NILOS,
    external_id: "booking:20958336-f6a6-42e5-bdd2-c514b7282f23:agency-commission",
  }),
  nilosLine("n15", RAPHAEL, "20958336-f6a6-42e5-bdd2-c514b7282f23", "debit", 1852, "2026-11-17", "Vol · Tel Aviv → Addis Abeba — TB-2026-0212"),
  nilosLine("n16", RAPHAEL, "20958336-f6a6-42e5-bdd2-c514b7282f23", "debit", 25, "2026-11-17", "Dépense · Frais de billeterie — TB-2026-0212"),
  nilosLine("n17", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 1852, "2026-11-17", "Vol · Tel Aviv → Addis Abeba — TB-2026-0211"),
  nilosLine("n18", RAPHAEL, "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab", "debit", 25, "2026-11-17", "Dépense · Frais de billeterie (1 billet) — TB-2026-0211"),
  nilosLine("n19", EYTAN, "4724ea05-a274-4f12-8b76-3e7a30602a5c", "debit", 10, "2026-10-15", "Dépense · Frais Billet — TB-2026-0087"),
  nilosLine("n20", EYTAN, "4724ea05-a274-4f12-8b76-3e7a30602a5c", "debit", 362, "2026-10-15", "Train · Train Paris Est · Strasbourg — TB-2026-0087"),
  nilosLine("n21", EYTAN, "4fabc2da-368c-4087-9733-dfe4e6f1da85", "debit", 1205.93, "2026-10-13", "Vol · Tel Aviv → Zurich — TB-2026-0079"),
  nilosLine("n22", EYTAN, "4fabc2da-368c-4087-9733-dfe4e6f1da85", "debit", 25, "2026-10-13", "Dépense · Frais de billeterie (1 billet) — TB-2026-0079"),
  nilosLine("n23", EYTAN, "4fabc2da-368c-4087-9733-dfe4e6f1da85", "debit", 1368, "2026-10-13", "Hôtel · Fairmont Singapore — TB-2026-0079"),
  nilosLine("n24", EYTAN, "4fabc2da-368c-4087-9733-dfe4e6f1da85", "debit", 1182, "2026-10-13", "Hôtel · Crowne Plaza Changi Airport by IHG — TB-2026-0079"),
  nilosLine("n25", RAPHAEL, "2037d022-6564-4333-b5eb-eab7f4f542e3", "debit", 276.2, "2026-10-13", "Vol · Tel Aviv → Francfort — TB-2026-0077"),
  nilosLine("n26", RAPHAEL, "2037d022-6564-4333-b5eb-eab7f4f542e3", "debit", 894.89, "2026-10-13", "Vol · Francfort → Tel Aviv — TB-2026-0077"),
  nilosLine("n27", RAPHAEL, "2037d022-6564-4333-b5eb-eab7f4f542e3", "debit", 331, "2026-10-13", "Hôtel · Le Méridien Frankfurt — TB-2026-0077"),
  nilosLine("n28", RAPHAEL, "2037d022-6564-4333-b5eb-eab7f4f542e3", "debit", 25, "2026-10-13", "Dépense · Frais de billeterie (1 billet) — TB-2026-0077"),
];

const nilosMembers: SharedMember[] = [
  { customerId: RAPHAEL, companyId: NILOS, role: "co_admin", name: "Raphael Haim Fettaya" },
  { customerId: EYTAN, companyId: NILOS, role: "co_admin", name: "Eytan Benjamin Messika" },
];

export function nilosStatementView(): ClientLedgerView {
  const split = splitViewerRows({ viewerId: RAPHAEL, companyId: NILOS, rows: nilosRows, bookings: nilosBookings });
  const companyView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: nilosBookings.map((booking) => booking.id),
    rows: split.companyRows,
    walletBalance: 0,
    currency: "EUR",
    bookings: nilosBookings,
    audience: "staff",
    viewerId: RAPHAEL,
    parties: { travelers: nilosTravelers },
  });
  const personalView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    rows: split.personalRows,
    walletBalance: 0,
    currency: "EUR",
    bookings: nilosBookings,
    audience: "staff",
    viewerId: RAPHAEL,
  });
  return mergeSharedCompanyLedger({
    companyId: NILOS,
    legalName: "Nilos Financial Services Ltd.",
    role: "co_admin",
    members: nilosMembers,
    lines: nilosRows,
    bookings: nilosBookings,
    companyView,
    personalView,
  });
}

const boukrisBookings: ClientLedgerBooking[] = [
  {
    id: "3e90ad9e-e193-43e1-ab99-1a161cc684fc",
    title: "Montpellier",
    destination: "Montpellier",
    reference: "TB-2026-0110",
    start_date: "2027-03-29",
    end_date: "2027-03-30",
    visible_to_client: true,
    status: "confirmed",
    customer_id: BOUKRIS,
  },
  {
    id: "43e6a47f-8362-4610-a4d9-119404bcf45e",
    title: "Hôtel Richer de Belleval",
    destination: "Montpellier",
    reference: "TB-2026-0390",
    start_date: "2027-03-28",
    end_date: "2027-03-29",
    visible_to_client: true,
    status: "confirmed",
    customer_id: BOUKRIS,
  },
  {
    id: "33132eb8-4701-407c-9931-60ba5488d4e4",
    title: "Mayakoba · Isla Holbox · Acapulco",
    destination: "Mayakoba",
    reference: "TB-2026-0075",
    start_date: "2026-12-15",
    end_date: "2026-12-29",
    visible_to_client: true,
    status: "confirmed",
    customer_id: BOUKRIS,
  },
  {
    id: "b8b6e9e7-da2b-4104-be72-a430e261c337",
    title: "Deauville",
    destination: "Deauville",
    reference: "TB-2026-0089",
    start_date: "2026-10-30",
    end_date: "2026-11-01",
    visible_to_client: true,
    status: "confirmed",
    customer_id: BOUKRIS,
  },
];

const boukrisTravelers: LedgerPartyTraveler[] = [
  { booking_id: "3e90ad9e-e193-43e1-ab99-1a161cc684fc", first_name: "Benjamin", last_name: "Boukris" },
  { booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", first_name: "Benjamin", last_name: "Boukris" },
  { booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", first_name: "Eden Béatrice Jacqueline", last_name: "Boukris" },
  { booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", first_name: "Victoria", last_name: "Boukris" },
  { booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", first_name: "Eliott", last_name: "Boukris" },
  { booking_id: "b8b6e9e7-da2b-4104-be72-a430e261c337", first_name: "Benjamin", last_name: "Boukris" },
];

export function boukrisStatementView(): ClientLedgerView {
  return shapeClientLedger({
    companyRole: null,
    travelerBookingIds: boukrisBookings.map((booking) => booking.id),
    walletBalance: -10995.86,
    currency: "EUR",
    audience: "staff",
    bookings: boukrisBookings,
    parties: { travelers: boukrisTravelers },
    rows: [
      tx({ id: "b1", customer_id: BOUKRIS, booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", direction: "debit", kind: "booking", amount: 1095.9, occurred_on: "2026-12-27", label: "Dépense · Séjour Banyan Tree Cabo Marqués (23 366,85 MXN) — TB-2026-0075", external_id: "booking:33132eb8-4701-407c-9931-60ba5488d4e4:expense:b1" }),
      tx({ id: "b2", customer_id: BOUKRIS, booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", direction: "debit", kind: "booking", amount: 1869.59, occurred_on: "2026-12-27", label: "Dépense · Extras Banyan Tree Cabo Marqués — TB-2026-0075", external_id: "booking:33132eb8-4701-407c-9931-60ba5488d4e4:expense:b2" }),
      tx({ id: "b3", customer_id: BOUKRIS, booking_id: "43e6a47f-8362-4610-a4d9-119404bcf45e", direction: "debit", kind: "booking", amount: 305, occurred_on: "2026-12-27", label: "Hôtel · Hôtel Richer de Belleval — TB-2026-0390", external_id: "booking:43e6a47f-8362-4610-a4d9-119404bcf45e:item:b3" }),
      tx({ id: "b4", customer_id: BOUKRIS, booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", direction: "debit", kind: "booking", amount: 2260.37, occurred_on: "2026-12-22", label: "Dépense · Extras Fairmont Mayakoba (48 402,97 MXN) — TB-2026-0075", external_id: "booking:33132eb8-4701-407c-9931-60ba5488d4e4:expense:b4" }),
      tx({ id: "b5", customer_id: BOUKRIS, booking_id: "33132eb8-4701-407c-9931-60ba5488d4e4", direction: "debit", kind: "booking", amount: 4700, occurred_on: "2026-11-27", label: "Hôtel · Fairmont Mayakoba — TB-2026-0075", external_id: "booking:33132eb8-4701-407c-9931-60ba5488d4e4:item:b5" }),
      tx({ id: "b6", customer_id: BOUKRIS, booking_id: "3e90ad9e-e193-43e1-ab99-1a161cc684fc", direction: "debit", kind: "booking", amount: 305, occurred_on: "2026-10-26", label: "Hôtel · Hôtel Richer de Belleval — TB-2026-0110", external_id: "booking:3e90ad9e-e193-43e1-ab99-1a161cc684fc:item:b6" }),
      tx({ id: "b7", customer_id: BOUKRIS, booking_id: "b8b6e9e7-da2b-4104-be72-a430e261c337", direction: "debit", kind: "booking", amount: 460, occurred_on: "2026-10-18", label: "Hôtel · You Hotel Deauville - Handwritten Collection — TB-2026-0089", external_id: "booking:b8b6e9e7-da2b-4104-be72-a430e261c337:item:b7" }),
    ],
  });
}

export const STATEMENT_PREVIEW_BALANCES = {
  nilos: -8148.29,
  boukris: -10995.86,
};

/** Types du formulaire « Joindre une pièce sans la lire ». La valeur part telle quelle. */
export const BOOKING_ATTACH_OPTIONS = [
  { value: "confirmation", label: "Confirmation" },
  { value: "facture", label: "Facture" },
  { value: "billet", label: "Billet" },
  { value: "voucher", label: "Voucher" },
  { value: "passeport", label: "Passeport" },
  { value: "carte d'embarquement", label: "Carte d’embarquement" },
  { value: "other", label: "Autre" },
] as const;

export type BookingAttachKind = (typeof BOOKING_ATTACH_OPTIONS)[number]["value"];

const STORED: Record<string, string> = {
  confirmation: "confirmation",
  confirmations: "confirmation",
  facture: "facture",
  factures: "facture",
  invoice: "facture",
  invoices: "facture",
  billet: "billet",
  billets: "billet",
  ticket: "billet",
  tickets: "billet",
  voucher: "voucher",
  vouchers: "voucher",
  passeport: "passeport",
  passeports: "passeport",
  passport: "passeport",
  passports: "passeport",
  autre: "other",
  other: "other",
  "carte d'embarquement": "carte d'embarquement",
};

const LABELS: Record<string, string> = {
  confirmation: "Confirmation",
  pdf: "Confirmation",
  image: "Confirmation",
  facture: "Facture",
  invoice: "Facture",
  billet: "Billet",
  ticket: "Billet",
  voucher: "Voucher",
  passeport: "Passeport",
  passport: "Passeport",
  other: "Autre",
  autre: "Autre",
  "carte d'embarquement": "Carte d’embarquement",
};

function kindKey(raw: string) {
  return raw.replace(/’/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Valeur enregistrée dans `crm_booking_documents.kind`. Vide → `other`. */
export function bookingDocumentKind(raw: string) {
  const value = raw.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!value) return "other";
  return STORED[kindKey(value)] || value;
}

/** Libellé français de la liste des pièces. Un type déjà français reste tel quel. */
export function bookingDocumentKindLabel(kind: string | null | undefined) {
  const value = String(kind || "").replace(/\s+/g, " ").trim();
  if (!value) return "Autre";
  return LABELS[kindKey(value)] || value;
}

/**
 * Billets de train, billets d’avion et cartes d’embarquement :
 * visibles au client dès le dépôt, sauf demande explicite de masquage.
 */

const TICKET_KINDS = new Set([
  "billet",
  "billets",
  "ticket",
  "tickets",
  "billet de train",
  "carte d'embarquement",
  "carte d’embarquement",
]);

const TICKET_FILE =
  /(?:^|[^a-z0-9])(?:billet|billets|e-?ticket|eticket|boarding|embarquement|sncf|tgv|ouigo|eurostar|gare)(?:[^a-z0-9]|$)/i;

function kindKey(raw: string | null | undefined) {
  return String(raw || "")
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function isTicketDocument(input: {
  kind?: string | null;
  fileName?: string | null;
  itemKind?: string | null;
}) {
  const kind = kindKey(input.kind);
  if (TICKET_KINDS.has(kind) || kind === "carte d'embarquement") return true;
  const item = kindKey(input.itemKind);
  if ((item === "rail" || item === "flight" || item === "train") && (kind === "pdf" || kind === "billet" || !kind)) {
    return TICKET_FILE.test(input.fileName || "") || kind === "pdf" || kind === "billet";
  }
  return TICKET_FILE.test(input.fileName || "");
}

/** true / false explicite gagne. Sinon un billet est visible, le reste reste masqué. */
export function documentVisibleOnDeposit(input: {
  kind?: string | null;
  fileName?: string | null;
  itemKind?: string | null;
  requested?: boolean | null;
}) {
  if (input.requested === false) return false;
  if (input.requested === true) return true;
  return isTicketDocument(input);
}

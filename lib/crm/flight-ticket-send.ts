/** PDF de carte d’embarquement, distinct d’un reçu de billet d’avion. */
export function isBoardingPassDocument(doc: { kind?: string | null; fileName?: string | null }) {
  const kind = (doc.kind || "").replace(/’/g, "'").toLowerCase();
  if (kind === "carte d'embarquement") return true;
  if (kind === "billet" || kind === "billet de train") return false;
  return /boarding|embarquement/i.test(doc.fileName || "");
}

const BOARDING_SENT = new Set(["sent", "delivered", "read", "queued"]);

/** La carte d’embarquement de ce vol a déjà été envoyée par WhatsApp. */
export function boardingPassAlreadySent(input: {
  itemId: string;
  flight?: string | null;
  documents: { id: string; itemId?: string | null; kind?: string | null; fileName?: string | null }[];
  messages: {
    status?: string | null;
    template_key?: string | null;
    body?: string | null;
    payload?: { document_id?: string; booking_item_id?: string } | null;
  }[];
}) {
  const passIds = new Set(
    input.documents.filter((doc) => isBoardingPassDocument(doc) && (!doc.itemId || doc.itemId === input.itemId)).map((doc) => doc.id)
  );
  const flight = (input.flight || "").replace(/\s+/g, "").toUpperCase();
  return input.messages.some((row) => {
    if (!BOARDING_SENT.has(String(row.status || ""))) return false;
    const template = row.template_key || "";
    if (template !== "carte_embarquement" && template !== "cartes_embarquement") return false;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : null;
    if (payload?.booking_item_id && payload.booking_item_id === input.itemId) return true;
    if (payload?.document_id && passIds.has(payload.document_id)) return true;
    const body = (row.body || "").replace(/\s+/g, "").toUpperCase();
    return Boolean(flight && body.includes(flight));
  });
}

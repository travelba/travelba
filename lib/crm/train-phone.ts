const E164 = /^\+[1-9]\d{7,14}$/;

/** Numéro de test, ou null s’il est vide. Invalide : erreur, on ne retombe pas sur le client. */
export function normalizeTrainTestPhone(value: string | null | undefined) {
  const compact = String(value || "").replace(/[\s.-]/g, "");
  if (!compact) return { ok: true as const, numero: null };
  if (!E164.test(compact)) return { ok: false as const, error: "Numéro de test invalide. Forme attendue : +33700000000." };
  return { ok: true as const, numero: compact };
}

/**
 * Destinataire d’un WhatsApp de cette demande.
 * Si telephone_test est posé, le téléphone de la fiche n’est jamais utilisé.
 */
export function trainWhatsappRecipient(input: { telephone_test?: string | null; customer_phone?: string | null }) {
  const raw = String(input.telephone_test || "").trim();
  if (raw) {
    const test = normalizeTrainTestPhone(raw);
    if (!test.ok || !test.numero) return { numero: "", test: true as const, erreur: test.ok ? "Numéro de test invalide." : test.error };
    return { numero: test.numero, test: true as const };
  }
  return { numero: String(input.customer_phone || "").trim(), test: false as const };
}

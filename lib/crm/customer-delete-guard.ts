/** Suppression d’une fiche vide : aucun dossier, aucun mouvement. */
export function customerDeleteBlockReason(input: { bookings: number; movements: number }) {
  const bookings = input.bookings > 0;
  const movements = input.movements > 0;
  if (bookings && movements) {
    return "Cette fiche a des dossiers et des mouvements financiers. Elle ne peut pas être supprimée.";
  }
  if (bookings) return "Cette fiche a des dossiers. Elle ne peut pas être supprimée.";
  if (movements) return "Cette fiche a des mouvements financiers. Elle ne peut pas être supprimée.";
  return null;
}

export function mergeTransferLines(counts: { dossiers: number; compagnons: number; mouvements: number; pieces: number }) {
  const line = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;
  return [
    line(counts.dossiers, "dossier", "dossiers"),
    line(counts.compagnons, "accompagnant", "accompagnants"),
    line(counts.mouvements, "mouvement financier", "mouvements financiers"),
    line(counts.pieces, "pièce d’identité", "pièces d’identité"),
  ];
}

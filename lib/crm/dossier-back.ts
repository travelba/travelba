/** Retour de l’en-tête d’un dossier : la fiche du titulaire, ou la liste s’il n’y a pas de client. */
export function dossierBackLink(input: {
  customerId?: string | null;
  /** Prénom et nom déjà affichés. Vide : le libellé reste « Client ». */
  name?: string | null;
}): { href: string; label: string } {
  const id = (input.customerId ?? "").trim();
  if (!id) return { href: "/admin/reservations", label: "← Dossiers" };
  const name = (input.name ?? "").replace(/\s+/g, " ").trim();
  return { href: `/admin/clients/${id}`, label: name ? `← ${name}` : "← Client" };
}

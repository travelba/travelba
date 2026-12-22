/**
 * Vrai seulement au passage Non visible → Visible.
 * Enregistrer le titre, ou renvoyer `visible_to_client` déjà vrai, ne compte pas.
 */
export function stayJustShown(prevVisible: boolean | null | undefined, body: Record<string, unknown>) {
  return (
    Object.prototype.hasOwnProperty.call(body, "visible_to_client") && Boolean(body.visible_to_client) && !prevVisible
  );
}

/**
 * Premier passage en Visible : les cartes encore cachées partent avec le séjour.
 * Un séjour déjà annoncé (message « sejour: ») ne rouvre pas celles cachées à la main.
 */
export function revealKeptHiddenOnShow(justShown: boolean, alreadyAnnounced: boolean) {
  return justShown && !alreadyAnnounced;
}

/**
 * Confirmer « Mettre à jour le carnet » : le panneau a listé les éléments encore cachés.
 * Un PATCH sans ce drapeau, même avec `visible_to_client` déjà vrai, ne compte pas.
 */
export function revealPendingOnPublish(body: Record<string, unknown>) {
  return body.reveal_pending === true && Boolean(body.visible_to_client);
}

/**
 * Ce que le PATCH de publication révèle.
 * `reveal_pending` : les cartes `client_hidden` et les pièces masquées listées par le panneau.
 * Sans ce drapeau, un séjour déjà Visible ne rouvre ni l’un ni l’autre.
 */
export function carnetPublishReveal(input: {
  justShown: boolean;
  alreadyAnnounced: boolean;
  revealPending: boolean;
}) {
  if (input.revealPending) {
    return { includeKeptHidden: true, revealDocuments: true };
  }
  return {
    includeKeptHidden: revealKeptHiddenOnShow(input.justShown, input.alreadyAnnounced),
    revealDocuments: input.justShown,
  };
}

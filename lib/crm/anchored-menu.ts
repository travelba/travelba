/** Largeur préférée du menu d’actions (`w-64`). */
export const ANCHORED_MENU_WIDTH = 256;

/** 8 px de chaque côté : le menu ne dépasse pas `calc(100vw - 16px)`. */
export const ANCHORED_MENU_GAP = 8;

export type AnchoredMenuRect = { top: number; right: number; bottom: number; left: number };

export type AnchoredMenuBox = { top: number; left: number; width: number; maxHeight: number };

/**
 * Place un menu sous son bouton, aligné à droite, puis le ramène dans la fenêtre.
 * Sur un téléphone le bouton « … » suit « Demande de train », à gauche de l’écran :
 * un `right-0` de 16 rem déborde alors par la gauche et le clip de la page coupe les libellés.
 */
export function placeAnchoredMenu(
  anchor: AnchoredMenuRect,
  viewport: { width: number; height: number },
  contentHeight = 0,
): AnchoredMenuBox {
  const gap = ANCHORED_MENU_GAP;
  const maxWidth = Math.max(0, viewport.width - gap * 2);
  const width = Math.min(ANCHORED_MENU_WIDTH, maxWidth);
  const minLeft = gap;
  const maxLeft = Math.max(gap, viewport.width - width - gap);
  let left = anchor.right - width;
  left = Math.min(Math.max(minLeft, left), maxLeft);

  const height = Math.max(0, contentHeight);
  const below = anchor.bottom + gap;
  const spaceBelow = Math.max(0, viewport.height - below - gap);
  const spaceAbove = Math.max(0, anchor.top - gap * 2);
  let top = below;
  if (height > 0 && height > spaceBelow && spaceAbove > spaceBelow) {
    top = Math.max(gap, anchor.top - gap - height);
  }
  if (top < gap) top = gap;
  const maxHeight = Math.max(0, viewport.height - top - gap);
  return { top, left, width, maxHeight };
}

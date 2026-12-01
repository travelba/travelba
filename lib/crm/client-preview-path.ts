/** En-tête de requête posé par le proxy. Le layout admin s’efface, la session ne change pas. */
export const CLIENT_PREVIEW_HEADER = "x-tba-client-preview";

/** `/admin/clients/{id}/apercu` et ses pages. Pas un jeton : l’identifiant de fiche déjà connu de l’agence. */
export function isClientPreviewPath(pathname: string) {
  const path = (pathname.split("?")[0] || "").replace(/\/+$/, "") || "/";
  return /^\/admin\/clients\/[^/]+\/apercu(?:\/|$)/.test(`${path}/`);
}

export function clientPreviewBasePath(customerId: string) {
  return `/admin/clients/${customerId}/apercu`;
}

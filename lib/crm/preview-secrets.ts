/** Preview Vercel : ne pas utiliser les secrets de production. */
export function isVercelPreview() {
  return process.env.VERCEL_ENV === "preview";
}

/** Projet Supabase de production. */
export const PRODUCTION_SUPABASE_REF = "fsmfozxgujskluxakeoq";

/** Projet Supabase de staging. Seule preview autorisée à garder la clé service. */
export const STAGING_SUPABASE_REF = "lnygnjbvuzgarseqfjlm";

export function supabaseProjectIsProduction(url: string | undefined | null) {
  return (url || "").includes(PRODUCTION_SUPABASE_REF);
}

export function supabaseProjectIsStaging(url: string | undefined | null) {
  return (url || "").includes(STAGING_SUPABASE_REF);
}

/** Chaîne vide sur une preview, même si la variable est encore présente. */
export function productionOnlySecret(value: string | undefined | null) {
  if (isVercelPreview()) return "";
  return (value ?? "").trim();
}

/**
 * Clé service. En production et en local, le même comportement que `productionOnlySecret` :
 * la clé est gardée. En preview, elle n’est gardée que si l’URL est le projet de staging.
 */
export function serviceRoleOnPreview(
  value: string | undefined | null,
  url: string | undefined | null = process.env.NEXT_PUBLIC_SUPABASE_URL
) {
  const key = (value ?? "").trim();
  if (!key) return "";
  if (!isVercelPreview()) return key;
  return supabaseProjectIsStaging(url) ? key : "";
}

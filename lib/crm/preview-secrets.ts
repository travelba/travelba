/** Preview Vercel : ne pas utiliser les secrets de production. */
export function isVercelPreview() {
  return process.env.VERCEL_ENV === "preview";
}

/** Projet Supabase de production. Une preview qui pointe ailleurs peut garder sa clé. */
export const PRODUCTION_SUPABASE_REF = "fsmfozxgujskluxakeoq";

export function supabaseProjectIsProduction(url: string | undefined | null) {
  return (url || "").includes(PRODUCTION_SUPABASE_REF);
}

/** Chaîne vide sur une preview, même si la variable est encore présente. */
export function productionOnlySecret(value: string | undefined | null) {
  if (isVercelPreview()) return "";
  return (value ?? "").trim();
}

/**
 * Clé service. Une preview qui pointe encore la production la perd.
 * Une preview qui pointe un autre projet (staging) la garde.
 */
export function serviceRoleOnPreview(
  value: string | undefined | null,
  url: string | undefined | null = process.env.NEXT_PUBLIC_SUPABASE_URL
) {
  const key = (value ?? "").trim();
  if (!key) return "";
  if (isVercelPreview() && supabaseProjectIsProduction(url)) return "";
  return key;
}

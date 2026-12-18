/** Réponse admin : un HTTP en échec ou un corps illisible n’est pas un succès. */

export async function readAdminJson<T>(
  response: Response,
  fallback = "La demande n’a pas abouti. Réessayez."
): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  const data = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!response.ok || data == null) {
    const message =
      data && typeof data === "object" && typeof data.error === "string" && data.error.trim()
        ? data.error.trim()
        : fallback;
    return { ok: false, error: message, status: response.status };
  }
  return { ok: true, data };
}

export function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

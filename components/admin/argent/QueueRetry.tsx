"use client";

/** Recharge la page. Un lien vers la même URL peut réutiliser le résultat déjà en erreur. */
export function QueueRetry() {
  return (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="admin-tap mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-[#9e7e51] underline"
    >
      Réessayer
    </button>
  );
}

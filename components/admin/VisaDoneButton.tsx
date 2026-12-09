"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { pushActionNotice } from "@/components/crm/ActionNotice";
import { visaTaskDoneOk } from "@/lib/crm/visa-task-done";

/** Marque la formalité faite sans quitter la page. Le bouton dit qu’il travaille. */
export function VisaDoneButton({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function done() {
    if (pending) return;
    setPending(true);
    try {
      const response = await fetch(`/api/admin/visa-tasks/${bookingId}/done`, {
        method: "POST",
        redirect: "manual",
      });
      if (!visaTaskDoneOk(response.status)) {
        pushActionNotice("error", "La formalité n’a pas pu être marquée faite.");
        return;
      }
      pushActionNotice("ok", "Formalité marquée faite.");
      router.refresh();
    } catch {
      pushActionNotice("error", "Connexion interrompue. Réessayez.");
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => void done()}
      className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--admin-navy)] px-4 text-sm font-semibold text-[var(--admin-navy)] disabled:opacity-50"
    >
      {pending ? "En cours…" : "Fait"}
    </button>
  );
}

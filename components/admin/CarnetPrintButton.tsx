"use client";

import { useLayoutEffect } from "react";

/** Retire le chrome agence le temps de cette page, puis imprime. */
export function CarnetPrintButton() {
  useLayoutEffect(() => {
    document.documentElement.classList.add("tb-carnet-print");
    return () => document.documentElement.classList.remove("tb-carnet-print");
  }, []);
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="carnet-print-actions admin-tap rounded-full bg-[var(--admin-navy)] px-5 py-2.5 text-sm font-semibold text-white"
    >
      Imprimer / Enregistrer en PDF
    </button>
  );
}

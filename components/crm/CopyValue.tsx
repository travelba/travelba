"use client";

import { useState } from "react";

/** Copie un IBAN ou une référence. Rien n’est envoyé. */
export function CopyValue({
  value,
  label = "Copier",
  ariaLabel,
  holdCard = false,
  compact = false,
}: {
  value: string;
  label?: string;
  ariaLabel?: string;
  /** Le clic ne déplie pas la carte (`summary`) qui entoure le bouton. */
  holdCard?: boolean;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function hold(event: { preventDefault: () => void; stopPropagation: () => void }) {
    event.preventDefault();
    event.stopPropagation();
    void copy();
  }

  return (
    <button
      type="button"
      aria-label={ariaLabel || (copied ? "Copié" : label)}
      onClickCapture={holdCard ? hold : undefined}
      onClick={holdCard ? undefined : () => void copy()}
      className={
        compact
          ? "inline-flex h-9 shrink-0 items-center rounded-full border border-[#e5e3dc] bg-white px-3 text-xs font-semibold text-[var(--admin-navy)]"
          : "inline-flex min-h-11 shrink-0 items-center rounded-full border border-[#e5e3dc] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
      }
    >
      {copied ? "Copié" : label}
    </button>
  );
}

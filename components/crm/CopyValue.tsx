"use client";

import { useState } from "react";

/** Copie un IBAN ou une référence. Rien n’est envoyé. */
export function CopyValue({ value, label = "Copier" }: { value: string; label?: string }) {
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

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[#e5e3dc] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
    >
      {copied ? "Copié" : label}
    </button>
  );
}

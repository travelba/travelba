"use client";

import { useState } from "react";
import { BusyBar } from "@/components/crm/BusyBar";
import { Icon } from "@/components/crm/icons";
import { statementFilenameFromDisposition, statementViewHref } from "@/lib/crm/statement-filename";
import { isMissingClientPhoneMessage } from "@/lib/crm/whatsapp-phone-copy";

type Audience = "client" | "staff";

function filenameFrom(header: string | null) {
  return statementFilenameFromDisposition(header);
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function StatementRequest({
  endpoint = null,
  audience = "client",
  detail = null,
  ficheHref = null,
}: {
  endpoint?: string | null;
  audience?: Audience;
  /** Précision sous le bouton. Vide : le texte du compte entier. */
  detail?: string | null;
  /** Fiche du client, ancre du téléphone. Affiché quand le numéro manque. */
  ficheHref?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"download" | "whatsapp" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tone, setTone] = useState<"ok" | "error">("ok");

  function show(message: string, next: "ok" | "error") {
    setNotice(message);
    setTone(next);
  }

  async function loadPdf() {
    if (!endpoint) return null;
    const response = await fetch(endpoint);
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !type.includes("pdf")) return null;
    const blob = await response.blob();
    return { blob, filename: filenameFrom(response.headers.get("content-disposition")) };
  }

  async function download() {
    if (!endpoint || busy) return;
    setBusy("download");
    setNotice(null);
    try {
      const file = await loadPdf();
      if (!file) {
        show("Le relevé n’a pas pu être préparé. Réessayez.", "error");
        return;
      }
      saveBlob(file.blob, file.filename);
      show("Relevé téléchargé.", "ok");
    } catch {
      show("Le relevé n’a pas pu être préparé. Réessayez.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function shareFile() {
    const file = await loadPdf();
    if (!file || typeof navigator === "undefined" || !navigator.share) return "unavailable" as const;
    const pdf = new File([file.blob], file.filename, { type: "application/pdf" });
    const payload = { files: [pdf], title: "Relevé de compte" };
    if (!navigator.canShare?.(payload)) return "unavailable" as const;
    try {
      await navigator.share(payload);
      return "shared" as const;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled" as const;
      return "unavailable" as const;
    }
  }

  async function sendWhatsapp() {
    if (!endpoint || busy) return;
    setBusy("whatsapp");
    setNotice(null);
    try {
      const response = await fetch(endpoint, { method: "POST" });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; message?: string } | null;
      if (response.ok && payload?.ok) {
        show(payload.message || "Relevé envoyé sur votre WhatsApp.", "ok");
        return;
      }
      if (audience === "client") {
        const shared = await shareFile();
        if (shared === "shared") {
          show("Le relevé est prêt à partir sur WhatsApp.", "ok");
          return;
        }
        if (shared === "cancelled") {
          show("Envoi annulé. Le relevé reste à télécharger.", "error");
          return;
        }
      }
      show(payload?.error || "WhatsApp n’a pas pu remettre le relevé. Téléchargez-le.", "error");
    } catch {
      show("WhatsApp n’a pas pu remettre le relevé. Téléchargez-le.", "error");
    } finally {
      setBusy(null);
    }
  }

  const viewHref = endpoint ? statementViewHref(endpoint) : "";

  return (
    <div className="mt-2">
      {viewHref ? (
        <a
          href={viewHref}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-2 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full border border-[#e5e3dc] bg-white text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--admin-navy)]"
        >
          <Icon name="description" className="h-[18px] w-[18px] text-[#9c7c4e]" />
          Voir le relevé
        </a>
      ) : null}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!endpoint) {
            show("Le relevé n’est pas disponible ici.", "error");
            return;
          }
          setOpen((value) => !value);
        }}
        className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full border border-[#e5e3dc] bg-white text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--admin-navy)]"
      >
        <Icon name="picture_as_pdf" className="h-[18px] w-[18px] text-[#9c7c4e]" />
        Demander un relevé
      </button>
      {open ? (
        <div className="mt-2 space-y-2 rounded-xl bg-[#faf9f6] px-3 py-3">
          <p className="text-[13px] text-muted">
            {detail ||
              (audience === "staff"
                ? "Le même relevé que dans l’espace du client."
                : "Le relevé reprend votre encours et les mouvements comptabilisés.")}
          </p>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void download()}
            className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-[var(--admin-navy)] text-[12px] font-semibold uppercase tracking-[0.06em] text-white disabled:opacity-60"
          >
            <Icon name="download" className="h-[18px] w-[18px]" />
            Télécharger le PDF
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void sendWhatsapp()}
            className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full border border-[#e5e3dc] bg-white text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--admin-navy)] disabled:opacity-60"
          >
            <Icon name="chat" className="h-[18px] w-[18px] text-[#9c7c4e]" />
            {audience === "staff" ? "Envoyer par WhatsApp" : "Recevoir sur WhatsApp"}
          </button>
          <BusyBar
            active={Boolean(busy)}
            label={busy === "whatsapp" ? "Envoi par WhatsApp…" : "Préparation du relevé…"}
          />
        </div>
      ) : null}
      {notice ? (
        <p role={tone === "error" ? "alert" : "status"} className="mt-2 text-[13px] font-medium text-[var(--admin-navy)]">
          {notice}
          {ficheHref && isMissingClientPhoneMessage(notice) ? (
            <>
              {" "}
              <a href={ficheHref} className="font-semibold underline underline-offset-2">
                {audience === "staff" ? "Ouvrir la fiche" : "Ouvrir Vous"}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

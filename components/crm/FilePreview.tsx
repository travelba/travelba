"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AddToAppleWallet } from "@/components/account/AddToAppleWallet";
import { useOfflineDocument } from "@/components/account/OfflineDocuments";
import { fileDownloadHref, fileInlineHref, fileThumbHref } from "@/lib/crm/file-href";
import { isPreviewImage, isPreviewPdf, type FilePreviewModel } from "@/lib/crm/preview-files";
import { siteConfig } from "@/lib/site";
import { Icon } from "@/components/crm/icons";
import { LockBadge } from "@/components/crm/PassportSeal";
import { ConfirmAction } from "@/components/crm/ConfirmAction";

type RemoveResult = void | string | null | undefined;

function whatsappHref(text: string) {
  return `https://wa.me/${siteConfig.whatsappNumber}?text=${encodeURIComponent(text)}`;
}

function accessOf(file: FilePreviewModel) {
  return file.partage ? { partage: file.partage } : undefined;
}

function openHref(file: FilePreviewModel) {
  if (file.href) return file.href;
  return file.path ? fileInlineHref(file.path, file.fileName, accessOf(file)) : "";
}

function saveHref(file: FilePreviewModel) {
  const href = openHref(file);
  if (!href || href === "#") return href;
  if (file.href) return href.includes("?") ? `${href}&download=1` : `${href}?download=1`;
  return file.path ? fileDownloadHref(file.path, file.fileName, accessOf(file)) : href;
}

/** Assez fort pour qu’un visage et une MRZ ne se lisent pas, en vignette comme en aperçu. */
const SEAL = "pointer-events-none scale-110 select-none blur-[64px]";

function FileThumb({ file }: { file: FilePreviewModel }) {
  const image = isPreviewImage(file.mimeType, file.fileName);
  const pdf = isPreviewPdf(file.mimeType, file.fileName);
  const inline = openHref(file);
  const [mode, setMode] = useState<"thumb" | "frame" | "icon">(
    !inline ? "icon" : file.href && pdf ? "frame" : image || pdf ? "thumb" : "icon"
  );
  const [ready, setReady] = useState(false);
  if (mode === "icon") {
    return (
      <Icon
        name={pdf ? "picture_as_pdf" : image ? "photo" : "draft"}
        className="h-12 w-12 text-[#C5A880]"
      />
    );
  }
  if (mode === "frame" && pdf) {
    return (
      <iframe
        title={`Première page de ${file.label}`}
        src={`${inline}#page=1&toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
        className={`h-full w-full border-0 bg-white ${file.sealed ? SEAL : "pointer-events-none"}`}
      />
    );
  }
  return (
    <>
      {ready ? null : (
        <Icon name={pdf ? "picture_as_pdf" : "photo"} className="h-12 w-12 text-[#C5A880]" />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- vignette servie par /api/files */}
      <img
        src={file.href ? inline : pdf || file.sealed ? fileThumbHref(file.path, accessOf(file)) : inline}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        draggable={false}
        className={`h-full w-full bg-white object-cover object-top ${ready ? "" : "absolute opacity-0"} ${file.sealed ? SEAL : ""}`}
        onLoad={() => setReady(true)}
        onError={() => setMode(pdf ? "frame" : "icon")}
      />
    </>
  );
}

export function FilePreviewTile({
  file,
  onRemove,
  removeQuestion,
  aside,
}: {
  file: FilePreviewModel;
  /** Renvoie une phrase d’erreur pour l’afficher sous le bouton. */
  onRemove?: () => RemoveResult | Promise<RemoveResult>;
  removeQuestion?: string;
  aside?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const cachedOffline = useOfflineDocument(file.id);
  const offline = Boolean(file.offline) || cachedOffline;
  const direct = Boolean(file.href) && !file.path;
  const pdfHref = file.href && file.href !== file.walletHref ? file.href : null;
  if (direct) {
    return (
      <div className="flex w-full items-center gap-2 rounded-2xl bg-[#f6f5f2] px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[var(--admin-navy)]">{file.label}</p>
          {offline ? <p className="text-[10px] font-semibold text-[#8c7352]">Disponible hors ligne</p> : null}
          {pdfHref ? (
            <a
              href={pdfHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 inline-block text-xs text-[#5c6570] underline decoration-[#c5c6cd] underline-offset-2"
            >
              Ouvrir le PDF
            </a>
          ) : null}
        </div>
        {file.walletHref ? <AddToAppleWallet href={file.walletHref} /> : null}
        {onRemove ? (
          <ConfirmAction
            size="sm"
            tone="danger"
            label="Retirer"
            confirmLabel="Retirer"
            ariaLabel={`Retirer ${file.label}`}
            question={removeQuestion || `${file.label} quitte le dossier et son fichier est supprimé.`}
            onConfirm={async () => {
              const result = await onRemove();
              return typeof result === "string" ? result : undefined;
            }}
          />
        ) : null}
        {aside}
      </div>
    );
  }
  return (
    <div className="flex w-28 shrink-0 flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-left"
        aria-label={file.sealed ? `Aperçu flouté de ${file.label}` : `Aperçu de ${file.label}`}
      >
        <span className="relative flex h-36 w-full items-center justify-center overflow-hidden rounded-2xl bg-[#0B192C] ring-1 ring-[#C5A880]/50">
          <FileThumb file={file} />
          {file.sealed ? (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <LockBadge />
            </span>
          ) : null}
        </span>
        <span className="mt-1.5 line-clamp-2 text-center text-xs font-semibold leading-snug text-[#0B192C]">
          {file.label}
        </span>
        {offline ? (
          <span className="block text-center text-[10px] font-semibold text-[#8c7352]">Disponible hors ligne</span>
        ) : null}
      </button>
      {onRemove ? (
        <ConfirmAction
          size="sm"
          tone="danger"
          label="Retirer"
          confirmLabel="Retirer"
          ariaLabel={`Retirer ${file.label}`}
          question={removeQuestion || `${file.label} quitte le dossier et son fichier est supprimé.`}
            onConfirm={async () => {
              const result = await onRemove();
              return typeof result === "string" ? result : undefined;
            }}
          />
        ) : null}
      {aside}
      {open ? <FilePreviewDialog file={file} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** Lien texte : la vignette s’ouvre au clic, sans l’afficher dans la liste. */
export function FilePreviewLink({
  file,
  label = "Voir",
}: {
  file: FilePreviewModel;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
        aria-label={`Aperçu de ${file.label}`}
      >
        {label}
      </button>
      {open ? <FilePreviewDialog file={file} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function FilePreviewGrid({
  files,
  onRemove,
  removeQuestion,
  aside,
}: {
  files: FilePreviewModel[];
  onRemove?: (file: FilePreviewModel) => RemoveResult | Promise<RemoveResult>;
  removeQuestion?: string | ((file: FilePreviewModel) => string);
  aside?: (file: FilePreviewModel) => ReactNode;
}) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-wrap gap-3">
      {files.map((file) => (
        <li key={file.id} className={file.href && !file.path ? "basis-full" : undefined}>
          <FilePreviewTile
            file={file}
            onRemove={onRemove ? () => onRemove(file) : undefined}
            removeQuestion={typeof removeQuestion === "function" ? removeQuestion(file) : removeQuestion}
            aside={aside ? aside(file) : undefined}
          />
        </li>
      ))}
    </ul>
  );
}

function FilePreviewDialog({
  file,
  onClose,
}: {
  file: FilePreviewModel;
  onClose: () => void;
}) {
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const image = isPreviewImage(file.mimeType, file.fileName);
  const pdf = isPreviewPdf(file.mimeType, file.fileName);
  const [localHref, setLocalHref] = useState<string | null>(null);
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine) return;
    let cancelled = false;
    let url = "";
    void import("@/lib/native/offline-docs").then(async (mod) => {
      const next = await mod.offlineObjectUrl(file.id, file.mimeType);
      if (cancelled || !next) return;
      url = next;
      setLocalHref(next);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.id, file.mimeType]);
  const href = localHref || openHref(file);
  const downloadHref = saveHref(file);
  const sealed = Boolean(file.sealed);
  const [raster, setRaster] = useState(sealed && (image || pdf));

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function share() {
    setSharing(true);
    setNotice(null);
    try {
      const response = await fetch(href);
      if (!response.ok) throw new Error("read");
      const blob = await response.blob();
      const shared = new File([blob], file.fileName || "document", {
        type: blob.type || file.mimeType || "application/octet-stream",
      });
      if (navigator.canShare?.({ files: [shared] })) {
        await navigator.share({ files: [shared], text: file.shareText, title: file.label });
        return;
      }
      window.open(whatsappHref(file.shareText), "_blank", "noopener,noreferrer");
      setNotice("WhatsApp s’ouvre avec le message. Joignez le fichier téléchargé si la pièce n’est pas attachée.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setNotice("Le partage n’a pas abouti. Téléchargez la pièce, puis envoyez-la sur WhatsApp.");
    } finally {
      setSharing(false);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0B192C]/55 p-3 sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#e5e3dc] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Aperçu</p>
            <h2 id={titleId} className="truncate font-display text-lg font-bold text-[#0B192C]">
              {file.label}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-[#0B192C]"
            aria-label="Fermer l’aperçu"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-auto bg-[#0B192C]/5 p-3">
          {raster ? (
            <div className="overflow-hidden rounded-2xl bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element -- aperçu flou, le fichier net passe par Télécharger */}
              <img
                src={fileThumbHref(file.path, accessOf(file))}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                draggable={false}
                className={`mx-auto max-h-[58vh] w-full object-contain ${SEAL}`}
                onError={() => setRaster(false)}
              />
            </div>
          ) : image ? (
            // eslint-disable-next-line @next/next/no-img-element -- aperçu servi par /api/files
            <img
              src={href}
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className={`mx-auto max-h-[58vh] w-full rounded-2xl object-contain ${sealed ? SEAL : ""}`}
            />
          ) : pdf ? (
            <iframe
              title={file.label}
              src={href}
              className={`h-[58vh] w-full rounded-2xl bg-white ${sealed ? SEAL : ""}`}
            />
          ) : (
            <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-2xl bg-[#0B192C] text-[#C5A880]">
              <Icon name="draft" className="h-14 w-14" />
              <p className="px-6 text-center text-sm text-white">
                Aperçu indisponible pour ce format. Vous pouvez le télécharger.
              </p>
            </div>
          )}
          {sealed ? (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <LockBadge size="lg" />
            </span>
          ) : null}
        </div>
        <div className="space-y-2 border-t border-[#e5e3dc] px-4 py-3">
          {notice ? <p className="text-sm text-[#0B192C]">{notice}</p> : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <a
              href={downloadHref}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-[#C5A880] text-sm font-semibold text-[#0B192C]"
            >
              <Icon name="download" className="h-4 w-4" />
              Télécharger
            </a>
            {file.partage ? null : (
            <button
              type="button"
              disabled={sharing}
              onClick={() => void share()}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[#0B192C] text-sm font-semibold text-[#C5A880] disabled:opacity-60"
            >
              <Icon name="share" className="h-4 w-4" />
              {sharing ? "Partage…" : "Partager sur WhatsApp"}
            </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

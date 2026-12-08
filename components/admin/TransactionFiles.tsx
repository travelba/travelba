"use client";

import { FilePreviewLink } from "@/components/crm/FilePreview";
import { fileDownloadHref } from "@/lib/crm/file-href";
import type { FilePreviewModel } from "@/lib/crm/preview-files";

function downloadHref(file: FilePreviewModel) {
  if (file.path) return fileDownloadHref(file.path, file.fileName);
  const href = file.href || "";
  if (!href) return "";
  return href.includes("?") ? `${href}&download=1` : `${href}?download=1`;
}

/** Aperçu et téléchargement d’un reçu ou d’un justificatif, mêmes fichiers que le dossier. */
export function TransactionFiles({ files }: { files: FilePreviewModel[] }) {
  if (!files.length) return null;
  return (
    <ul className="mt-2 space-y-1">
      {files.map((file) => {
        const href = downloadHref(file);
        return (
          <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="min-w-0 break-words font-medium text-[var(--admin-navy)]">{file.label}</span>
            <FilePreviewLink file={file} label="Aperçu" />
            {href ? (
              <a href={href} className="font-semibold text-[var(--admin-navy)] underline underline-offset-2">
                Télécharger
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

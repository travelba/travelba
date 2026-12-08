import { ledgerCardId } from "@/lib/crm/ledger-travelers";
import type { FilePreviewModel } from "@/lib/crm/preview-files";

/** Pièce lisible, rattachée à une écriture ou au dossier. */
export type LedgerDocument = {
  id: string;
  booking_item_id?: string | null;
  kind?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  storage_path?: string | null;
};

export type LedgerItemLink = {
  id: string;
  source_document_id?: string | null;
};

export type LedgerPieceLink = {
  transactionIds: string[];
  documentId?: string | null;
  label: string;
  href?: string | null;
};

export type LedgerReceipt = {
  path?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
};

const BOARDING = new Set(["carte d'embarquement", "carte d’embarquement"]);

function shareText(reference?: string | null) {
  const ref = (reference || "").trim();
  return ref
    ? `Bonjour, je vous transmets une pièce du dossier ${ref}.`
    : "Bonjour, je vous transmets une pièce du dossier.";
}

function isBoarding(kind?: string | null) {
  return BOARDING.has((kind || "").trim().toLowerCase());
}

function isInvoice(kind?: string | null) {
  const value = (kind || "").trim().toLowerCase();
  return value === "facture" || value === "invoice";
}

export function ledgerFileModel(
  file: { id: string; path?: string | null; href?: string | null; fileName?: string | null; mimeType?: string | null; label: string },
  reference?: string | null
): FilePreviewModel | null {
  const path = (file.path || "").trim();
  const href = (file.href || "").trim();
  if (!path && !href) return null;
  return {
    id: file.id,
    path,
    href: href || null,
    fileName: (file.fileName || "").trim() || "document",
    mimeType: file.mimeType || (path.toLowerCase().endsWith(".pdf") || href.toLowerCase().includes(".pdf") ? "application/pdf" : null),
    label: file.label,
    shareText: shareText(reference),
  };
}

function documentOnCard(doc: LedgerDocument, cardId: string, items: LedgerItemLink[]) {
  if (doc.booking_item_id === cardId) return true;
  return items.some((item) => item.id === cardId && item.source_document_id && item.source_document_id === doc.id);
}

/**
 * Pièces d’une écriture : reçu déposé, justificatif de la carte, facture MB3M.
 * Une carte d’embarquement n’est pas un justificatif d’argent.
 */
export function filesForLedgerTransaction(input: {
  transactionId: string;
  externalId?: string | null;
  receipt?: LedgerReceipt | null;
  documents?: LedgerDocument[];
  items?: LedgerItemLink[];
  pieces?: LedgerPieceLink[];
  reference?: string | null;
}): FilePreviewModel[] {
  const out: FilePreviewModel[] = [];
  const seen = new Set<string>();
  const push = (file: FilePreviewModel | null) => {
    if (!file) return;
    const key = file.path || file.href || file.id;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(file);
  };

  const receipt = input.receipt;
  if (receipt?.path) {
    push(
      ledgerFileModel(
        {
          id: `receipt:${input.transactionId}`,
          path: receipt.path,
          fileName: receipt.fileName || "recu",
          mimeType: receipt.mimeType,
          label: "Reçu",
        },
        input.reference
      )
    );
  }

  const cardId = ledgerCardId(input.externalId);
  if (cardId) {
    for (const doc of input.documents || []) {
      if (!documentOnCard(doc, cardId, input.items || [])) continue;
      if (isBoarding(doc.kind)) continue;
      push(
        ledgerFileModel(
          {
            id: doc.id,
            path: doc.storage_path,
            fileName: doc.file_name,
            mimeType: doc.mime_type,
            label: (doc.file_name || "").trim() || "Justificatif",
          },
          input.reference
        )
      );
    }
  }

  for (const piece of input.pieces || []) {
    if (!piece.transactionIds.includes(input.transactionId)) continue;
    const doc = (input.documents || []).find((row) => row.id === piece.documentId);
    push(
      ledgerFileModel(
        {
          id: piece.documentId || `piece:${input.transactionId}`,
          path: doc?.storage_path,
          href: piece.href,
          fileName: doc?.file_name || "facture.pdf",
          mimeType: doc?.mime_type || "application/pdf",
          label: piece.label,
        },
        input.reference
      )
    );
  }

  return out;
}

/** Factures du dossier qui ne sont sur aucune écriture. */
export function looseInvoiceFiles(input: {
  documents?: LedgerDocument[];
  usedIds: string[];
  reference?: string | null;
}): FilePreviewModel[] {
  const used = new Set(input.usedIds);
  const out: FilePreviewModel[] = [];
  for (const doc of input.documents || []) {
    if (used.has(doc.id) || doc.booking_item_id) continue;
    if (!isInvoice(doc.kind)) continue;
    const file = ledgerFileModel(
      {
        id: doc.id,
        path: doc.storage_path,
        fileName: doc.file_name,
        mimeType: doc.mime_type,
        label: (doc.file_name || "").trim() || "Facture",
      },
      input.reference
    );
    if (file) out.push(file);
  }
  return out;
}

export function ledgerSourceLabel(source: string | null | undefined) {
  switch ((source || "").trim()) {
    case "revolut":
      return "Revolut";
    case "stripe":
      return "Stripe";
    case "pliant":
      return "Pliant";
    case "manual":
      return "Saisie";
    default:
      return source?.trim() || "";
  }
}

/**
 * Aperçu « Voir comme le client ».
 * Décisions pures : qui peut ouvrir, ce qui est montré, ce qui est interdit.
 * Aucun cookie, aucun jeton, aucune session client.
 */

import { carnetVisible, clientVisibleItems } from "@/lib/crm/carnet";
import {
  clientMayReadBooking,
  collaboratorTripOwnerIds,
  filterClientLedgerRows,
  type ClientBookingScope,
} from "@/lib/crm/company-role";
import { mergeTripOwnerIds } from "@/lib/crm/company-peers";
import { hotelBookingEnabled, showHotelButton, type HotelAccessCustomer, type HotelButtonVisibility } from "@/lib/crm/hotel-access";
import { stayHidesPrices } from "@/lib/crm/client-price-privacy";
import type { CrmBookingItem, CrmTransaction } from "@/lib/crm/types";

export const CLIENT_PREVIEW_SUMMARY = "Aperçu de l’espace client, lecture seule.";

/** Une navigation dans l’aperçu ne réécrit pas le journal. */
export const CLIENT_PREVIEW_JOURNAL_WINDOW_MS = 2 * 60 * 1000;

export const PREVIEW_BLOCKED_ACTIONS = [
  "paiement",
  "validation",
  "reservation_hotel",
  "message",
  "opt_in",
  "profil",
  "vu",
] as const;

export type PreviewBlockedAction = (typeof PREVIEW_BLOCKED_ACTIONS)[number];

export type PreviewActor =
  | { kind: "anonymous" }
  | { kind: "client" }
  | { kind: "staff"; role: string };

/** Seul un administrateur de l’agence. Un agent, un client ou un visiteur est refusé. */
export function clientPreviewAllowed(actor: PreviewActor) {
  return actor.kind === "staff" && actor.role === "admin";
}

export function clientPreviewDenial(actor: PreviewActor) {
  if (clientPreviewAllowed(actor)) return null;
  if (actor.kind === "client") return "Réservé à l’agence.";
  if (actor.kind === "anonymous") return "Connexion agence requise.";
  return "Réservé aux administrateurs.";
}

/** L’aperçu ne porte aucune action du client. Lecture GET seulement. */
export function previewAllowsAction(_action: string) {
  return false;
}

export function previewRequestAllowed(method: string) {
  const verb = method.trim().toUpperCase();
  return verb === "GET" || verb === "HEAD";
}

export function previewOpenShouldJournal(
  recent: { summary?: string | null; at?: string | null }[],
  now = Date.now(),
  windowMs = CLIENT_PREVIEW_JOURNAL_WINDOW_MS
) {
  return !recent.some((row) => {
    if (row.summary !== CLIENT_PREVIEW_SUMMARY) return false;
    const at = Date.parse(row.at || "");
    return Number.isFinite(at) && now - at < windowMs && now - at >= 0;
  });
}

/** Titulaires dont les dossiers montrés s’ouvrent : soi et les jumeaux. Jamais un collaborateur. */
export function previewOwnerIds(selfId: string, twinIds: string[]) {
  return mergeTripOwnerIds(collaboratorTripOwnerIds({ id: selfId }), twinIds);
}

type PreviewBooking = {
  id: string;
  customer_id?: string | null;
  visible_to_client?: boolean | null;
  archived_at?: string | null;
};

/** Même garde que l’espace client : séjour montré, à lui, à un jumeau, ou un dossier où il voyage, avec une carte visible. */
export function previewStayListed(booking: PreviewBooking, items: CrmBookingItem[], scope: ClientBookingScope) {
  if (!clientMayReadBooking(booking, scope)) return false;
  return carnetVisible(
    { visible_to_client: booking.visible_to_client === true, archived_at: booking.archived_at },
    items
  );
}

export function previewVisibleStays<T extends PreviewBooking>(
  rows: { booking: T; items: CrmBookingItem[] }[],
  scope: ClientBookingScope
) {
  return rows.filter((row) => previewStayListed(row.booking, row.items, scope)).map((row) => row.booking);
}

/** Cartes montrées. Une carte cachée (`visible_to_client` faux) ne passe pas. */
export function previewShownCards<T extends { visible_to_client?: boolean | null }>(items: T[]) {
  return clientVisibleItems(items);
}

/** « Masquer prix et transactions » de la fiche qui consulte, et celle du titulaire du dossier. Un jumeau ne l’impose pas. */
export function previewHidesMoney(
  viewer: { hide_client_prices?: boolean | null } | null | undefined,
  ownerId: string | null | undefined,
  hiddenOwners: ReadonlySet<string>
) {
  return stayHidesPrices(viewer, ownerId, hiddenOwners);
}

/** Grand livre du client : le payeur voit les dépenses, le collaborateur seulement les siennes. */
export function previewLedgerRows(
  rows: CrmTransaction[],
  opts: { companyRole: "admin" | "member" | null | undefined; travelerBookingIds: string[] }
) {
  return filterClientLedgerRows(rows, opts);
}

/** Même bouton Hôtels que l’espace client. */
export function previewShowsHotels(customer: HotelAccessCustomer | null | undefined, visibility: HotelButtonVisibility) {
  return showHotelButton({ enabled: hotelBookingEnabled(customer), visibility });
}

/** Un lien de l’espace client reste dans l’aperçu. Une autre adresse ne passe pas. */
export function previewClientHref(basePath: string, href: string | null | undefined) {
  if (!href || !href.startsWith("/mon-compte")) return null;
  const rest = href.slice("/mon-compte".length);
  if (rest && !rest.startsWith("/") && !rest.startsWith("?")) return null;
  return `${basePath}${rest}`;
}

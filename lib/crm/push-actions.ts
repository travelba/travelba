import { pushTargetPath } from "@/lib/crm/native-portal";
import { PUSH_ACTIONS } from "@/lib/crm/push-payload";

/**
 * Écran ouvert par un geste sur une notification : le corps, ou un bouton de la catégorie.
 * Même table que mobile/www/shell.js (démarrage à froid).
 */
export function pushActionTarget(actionId: string | null | undefined, data: unknown): string | null {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const url = typeof row.url === "string" ? pushTargetPath(row.url) : null;
  const ticket = typeof row.ticketUrl === "string" ? pushTargetPath(row.ticketUrl) : null;
  switch (actionId) {
    case PUSH_ACTIONS.reply:
      return "/mon-compte/messages";
    case PUSH_ACTIONS.pay:
      return "/mon-compte/transactions";
    case PUSH_ACTIONS.ticket:
      return ticket || url;
    case "dismiss":
      return null;
    default:
      return url;
  }
}

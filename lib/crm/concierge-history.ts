/** Les 40 derniers messages, sans limite d’âge. */
export const CONVERSATION_HISTORY_LIMIT = 40;

export function conversationHistoryWindow() {
  return { limit: CONVERSATION_HISTORY_LIMIT, since: null as string | null };
}

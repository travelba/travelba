import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { currentMcpTool } from "@/lib/crm/mcp-tool";

export type CardWriteSource =
  | "admin"
  | "mcp"
  | "ingest"
  | "email"
  | "etapes"
  | "commit"
  | "little_emperors"
  | "ratehawk"
  | "hotel_direct"
  | "train"
  | "quote"
  | "duplicate";

export type CardWriteActor = {
  staffId?: string | null;
  source: CardWriteSource;
  tool?: string | null;
  path?: string | null;
};

function mcpActorLabel() {
  const access = currentMcpAccess();
  const tool = currentMcpTool();
  const parts = [`acteur ${access.actor}`];
  if (access.staff?.keyId) parts.push(`clé ${access.staff.keyId}`);
  if (access.staff?.name) parts.push(access.staff.name);
  if (tool) parts.push(`outil ${tool}`);
  return parts.join(" · ");
}

export function cardWriteActor(fallback: CardWriteActor): CardWriteActor {
  const tool = currentMcpTool();
  if (!tool) return fallback;
  const access = currentMcpAccess();
  return {
    staffId: access.staff?.id ?? fallback.staffId ?? null,
    source: "mcp",
    tool,
    path: "/api/mcp",
  };
}

export async function journalCardWrite(input: {
  bookingId: string;
  cardId: string;
  title: string;
  actor: CardWriteActor;
  gesture: "create" | "complete" | "force";
}) {
  const actor = cardWriteActor(input.actor);
  const who =
    actor.source === "mcp"
      ? mcpActorLabel()
      : actor.staffId
        ? `membre ${actor.staffId}`
        : "agence";
  const gesture =
    input.gesture === "complete"
      ? "Carte existante complétée"
      : input.gesture === "force"
        ? "Doublon de carte forcé"
        : "Carte créée";
  const title = input.title.trim() || "sans titre";
  await recordAgencyJournal({
    staffId: actor.staffId ?? null,
    action: input.gesture === "complete" ? "update" : "create",
    entityType: "card",
    entityId: input.cardId,
    summary: `${gesture} : ${title} · ${actor.source} · ${who}`.slice(0, 500),
    diff: {
      booking_id: input.bookingId,
      source: actor.source,
      tool: actor.tool || null,
      gesture: input.gesture,
    },
    path: actor.path || null,
  });
}

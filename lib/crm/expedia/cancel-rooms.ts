/** Une annulation par chambre. Le journal ne reprend ni l’URL, ni le jeton, ni un numéro de carte. */
export type ExpediaCancelCall = { ok: boolean; status: number; body?: unknown };

export type ExpediaCancelLog = {
  chambre: string;
  roomId: string;
  ok: boolean;
  statut: number;
  horodatage: string;
  annulationId: string | null;
  corps: string;
};

export async function cancelExpediaRooms(
  rooms: { chambre: string; href: string }[],
  cancel: (href: string) => Promise<ExpediaCancelCall>,
  now = () => new Date()
) {
  const chambres: ExpediaCancelLog[] = [];
  for (const room of rooms.slice(0, 8)) {
    const result = await cancel(room.href);
    const entry = expediaCancelLog({
      chambre: room.chambre,
      href: room.href,
      status: result.status,
      ok: result.ok,
      body: result.body,
      at: now(),
    });
    chambres.push(entry);
    console.info(
      "[expedia] annulation",
      JSON.stringify({
        horodatage: entry.horodatage,
        roomId: entry.roomId,
        statut: entry.statut,
        annulationId: entry.annulationId,
        corps: entry.corps,
      })
    );
  }
  return { chambres, toutes: chambres.length > 0 && chambres.every((row) => row.ok), journal: chambres };
}

export function expediaCancelLog(input: {
  chambre: string;
  href?: string;
  status: number;
  ok: boolean;
  body?: unknown;
  at?: Date;
}): ExpediaCancelLog {
  const roomId = (input.href && cancelLinkRoomId(input.href)) || input.chambre || "chambre";
  const scrubbed = scrubCancelBody(input.body);
  return {
    chambre: (input.chambre || roomId).slice(0, 80) || "chambre",
    roomId: roomId.slice(0, 80) || "chambre",
    ok: input.ok,
    statut: Number.isInteger(input.status) ? input.status : 0,
    horodatage: (input.at || new Date()).toISOString(),
    annulationId: cancelReference(scrubbed),
    corps: journalText(scrubbed),
  };
}

export function cancelLinkRoomId(href: string) {
  try {
    const url = new URL(href);
    const parts = url.pathname.split("/").filter(Boolean);
    const index = parts.indexOf("rooms");
    const id = index >= 0 ? parts[index + 1] || "" : "";
    if (!id || id.length > 80 || id.includes("token")) return null;
    return id;
  } catch {
    return null;
  }
}

function cancelReference(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  for (const key of ["cancellation_id", "itinerary_id", "id"]) {
    const item = row[key];
    if (typeof item !== "string" || !/^[A-Za-z0-9_-]{4,40}$/.test(item) || /^\d{13,19}$/.test(item)) continue;
    return item;
  }
  return null;
}

function journalText(value: unknown) {
  if (value == null) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.slice(0, 400);
}

function scrubCancelBody(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (typeof value === "string") {
    return value.replace(/([?&]token=)[^&\s"]+/gi, "$1***").replace(/\b\d{13,19}\b/g, "****");
  }
  if (Array.isArray(value)) return value.slice(0, 8).map((item) => scrubCancelBody(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/token|authorization|signature|api_?key|security_code|cvv|cvc|number|pan|card/i.test(key)) {
        out[key] = "***";
        continue;
      }
      out[key] = scrubCancelBody(item, depth + 1);
    }
    return out;
  }
  return value ?? null;
}

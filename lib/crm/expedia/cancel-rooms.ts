/** Une annulation par chambre. Le journal ne reprend ni l’URL ni le jeton. */
export async function cancelExpediaRooms(
  rooms: { chambre: string; href: string }[],
  cancel: (href: string) => Promise<{ ok: boolean; status: number }>
) {
  const chambres: { chambre: string; ok: boolean; statut: number }[] = [];
  for (const room of rooms.slice(0, 8)) {
    const result = await cancel(room.href);
    const entry = {
      chambre: room.chambre.slice(0, 80) || "chambre",
      ok: result.ok,
      statut: Number.isInteger(result.status) ? result.status : 0,
    };
    chambres.push(entry);
    console.info("[expedia] annulation", entry.chambre, entry.ok ? "ok" : "echec", entry.statut);
  }
  return { chambres, toutes: chambres.length > 0 && chambres.every((row) => row.ok) };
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

/** Occupation signée avec le tarif. 1 à 8 chambres, comme la recherche agence. */
export type ExpediaOccupancyRoom = { adults: number; children: number[] };

export function sanitizeExpediaOccupancy(value: unknown): ExpediaOccupancyRoom[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;
  const rooms: ExpediaOccupancyRoom[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const adults = (row as { adults?: unknown }).adults;
    if (typeof adults !== "number" || !Number.isInteger(adults) || adults < 1 || adults > 8) return null;
    const rawChildren = (row as { children?: unknown }).children;
    if (!Array.isArray(rawChildren) || rawChildren.length > 6) return null;
    const children: number[] = [];
    for (const child of rawChildren) {
      const age =
        typeof child === "number"
          ? child
          : child && typeof child === "object" && typeof (child as { age?: unknown }).age === "number"
            ? (child as { age: number }).age
            : Number.NaN;
      if (!Number.isInteger(age) || age < 0 || age > 17) return null;
      children.push(age);
    }
    rooms.push({ adults, children });
  }
  return rooms;
}

function cleanGuestName(value: unknown) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  if (!/^[\p{L}][\p{L}\s'.-]{0,39}$/u.test(text)) return "";
  return text;
}

/** Un prénom et un nom par chambre de l’occupation signée. */
export function guestsForExpediaBooking(
  occupancy: unknown,
  chambres: unknown
): { ok: true; rooms: { given_name: string; family_name: string }[] } | { ok: false; message: string } {
  const rooms = sanitizeExpediaOccupancy(occupancy) ?? [{ adults: 1, children: [] }];
  if (!Array.isArray(chambres) || chambres.length !== rooms.length) {
    return { ok: false, message: "Indiquez le prénom et le nom de chaque chambre." };
  }
  const guests: { given_name: string; family_name: string }[] = [];
  for (const row of chambres) {
    const record = row && typeof row === "object" ? (row as { prenom?: unknown; nom?: unknown }) : {};
    const given = cleanGuestName(record.prenom);
    const family = cleanGuestName(record.nom);
    if (!given || !family) return { ok: false, message: "Indiquez le prénom et le nom de chaque chambre." };
    guests.push({ given_name: given, family_name: family });
  }
  return { ok: true, rooms: guests };
}

function ageLabel(age: number) {
  return age <= 1 ? `${age} an` : `${age} ans`;
}

/** Résumé lu à la réservation et sur la confirmation. Les âges sont ceux de la recherche. */
export function expediaOccupancySummary(rooms: ExpediaOccupancyRoom[]): string {
  if (!rooms.length) return "";
  const head = rooms.length > 1 ? `${rooms.length} chambres` : "1 chambre";
  const parts = rooms.map((room, index) => {
    const adults = room.adults > 1 ? `${room.adults} adultes` : "1 adulte";
    if (!room.children.length) return `Chambre ${index + 1} : ${adults}`;
    const ages = room.children.map(ageLabel).join(", ");
    const child = room.children.length > 1 ? `${room.children.length} enfants (${ages})` : `1 enfant (${ages})`;
    return `Chambre ${index + 1} : ${adults}, ${child}`;
  });
  return `${head} · ${parts.join(" · ")}`;
}

/** L’e-mail reprend l’occupation dès qu’il y a un enfant ou plusieurs chambres. */
export function expediaOccupancyWorthShowing(rooms: ExpediaOccupancyRoom[]) {
  return rooms.length > 1 || rooms.some((room) => room.children.length > 0);
}

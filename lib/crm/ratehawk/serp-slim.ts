/**
 * La recherche région (Paris) renvoie des milliers d’hôtels, chacun avec tous ses tarifs.
 * On ne garde que les champs lus par l’écran, et les hôtels les moins chers, avant tout enrichissement.
 * Le JSON brut n’est pas recopié dans le journal : c’est lui qui faisait tomber l’instance.
 */

const RATE_KEYS = [
  "book_hash",
  "room_name",
  "meal",
  "meal_data",
  "payment_options",
  "commission_info",
  "cancellation_penalties",
  "rg_ext",
] as const;

const PAYMENT_KEYS = [
  "type",
  "amount",
  "currency_code",
  "show_amount",
  "show_currency_code",
  "is_need_credit_card_data",
  "is_need_cvc",
  "tax_data",
  "cancellation_penalties",
  "commission_info",
] as const;

/** Assez pour choisir un hôtel. La fiche (hotelpage) garde ensuite tous les tarifs. */
export const SERP_HOTEL_CAP = 48;

/**
 * Région et géo : les moins chers, sinon Paris fait tomber l’instance.
 * Une liste `serp/hotels` demande des hid précis (palaces compris) : on les garde tous.
 */
export function serpHotelCap(endpoint: string) {
  return endpoint.includes("/search/serp/hotels/") ? Number.POSITIVE_INFINITY : SERP_HOTEL_CAP;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function pick(row: Record<string, unknown>, keys: readonly string[]) {
  const next: Record<string, unknown> = {};
  for (const key of keys) {
    if (key in row) next[key] = row[key];
  }
  return next;
}

function firstImage(value: unknown): unknown {
  if (!Array.isArray(value) || !value.length) return value;
  return [value[0]];
}

function showAmount(rate: Record<string, unknown>) {
  const options = asRecord(rate.payment_options);
  const types = Array.isArray(options?.payment_types) ? options.payment_types : [];
  let best = Number.POSITIVE_INFINITY;
  for (const type of types) {
    const row = asRecord(type);
    const amount = Number(row?.show_amount ?? row?.amount);
    if (Number.isFinite(amount) && amount > 0 && amount < best) best = amount;
  }
  return best;
}

function slimRate(value: unknown) {
  const row = asRecord(value);
  if (!row || typeof row.book_hash !== "string") return value;
  const slim = pick(row, RATE_KEYS);
  const options = asRecord(slim.payment_options);
  if (options && Array.isArray(options.payment_types)) {
    slim.payment_options = {
      payment_types: options.payment_types.map((type) => {
        const payment = asRecord(type);
        return payment ? pick(payment, PAYMENT_KEYS) : type;
      }),
    };
  }
  return slim;
}

function slimHotel(value: unknown) {
  const row = asRecord(value);
  if (!row || typeof row.hid !== "number" || !Array.isArray(row.rates)) return value;
  const rates = row.rates.map(slimRate);
  rates.sort((left, right) => showAmount(asRecord(left) || {}) - showAmount(asRecord(right) || {}));
  return {
    hid: row.hid,
    id: row.id,
    name: row.name,
    region_id: row.region_id,
    images: firstImage(row.images),
    images_ext: firstImage(row.images_ext),
    rates: rates.slice(0, 2),
  };
}

/** Pendant JSON.parse : chaque tarif lourd est remplacé tout de suite, pour ne pas garder le corps entier. */
export function serpReviver(key: string, value: unknown): unknown {
  if (key === "rates" && Array.isArray(value)) return value.map(slimRate);
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const row = value as Record<string, unknown>;
  if (typeof row.book_hash === "string") return slimRate(row);
  if (typeof row.hid === "number" && Array.isArray(row.rates)) return slimHotel(row);
  return value;
}

export function serpHotelCount(data: unknown) {
  const root = asRecord(data);
  const hotels = Array.isArray(root?.hotels) ? root.hotels : Array.isArray(data) ? data : [];
  return hotels.length;
}

/**
 * Trie par le tarif le moins cher et ne garde que le haut de liste.
 * `total` est le nombre d’hôtels lus, avant la coupe.
 */
export function capSerpHotels(data: unknown, cap = SERP_HOTEL_CAP): { data: unknown; total: number } {
  const root = asRecord(data);
  const hotels = Array.isArray(root?.hotels) ? root.hotels : null;
  if (!hotels) return { data, total: Array.isArray(data) ? data.length : 0 };
  const ranked = hotels
    .map((hotel, index) => {
      const row = asRecord(hotel);
      const rates = Array.isArray(row?.rates) ? row.rates : [];
      const price = rates.reduce((best, rate) => Math.min(best, showAmount(asRecord(rate) || {})), Number.POSITIVE_INFINITY);
      return { hotel: slimHotel(hotel), price, index };
    })
    .sort((left, right) => left.price - right.price || left.index - right.index);
  const kept = ranked.slice(0, cap).map((row) => row.hotel);
  return { data: { ...root, hotels: kept }, total: hotels.length };
}

import type { RatehawkConfig } from "./config";
import { etgPost, type EtgCall } from "./client";
import {
  collectImageUrls,
  matchRoomGroup,
  mealLabel,
  partitionTaxes,
  penaltyLines,
  agentNetAmount,
  pickPaymentType,
  preferHotelImages,
  publicHotelName,
  shownPrice,
  type PaymentType,
  type RgExt,
  type RoomGroupStatic,
} from "./display";
import type { RoomGuests } from "./limits";

export type SearchInput = {
  checkin: string;
  checkout: string;
  residency: string;
  guests: RoomGuests[];
  currency: string;
  timeout: number;
};


export type ShownRate = {
  book_hash: string;
  room_name: string;
  meal_code: string;
  meal_label: string;
  payment_type: string;
  amount: string;
  currency_code: string;
  show_amount: string;
  show_currency_code: string;
  /** Net agent. Sert au tri et à la comparaison. `show_amount` reste le prix public recommandé. */
  net_amount: string;
  net_currency_code: string;
  commission_info?: PaymentType["commission_info"];
  /** Chiffres bruts du tarif retenu. Pas de secret. */
  prixBrut?: ReturnType<typeof ratePriceSnapshot>;
  sell_amount: string | null;
  needs_card: boolean;
  excluded_taxes: { name: string; label: string; amount: string; currency_code: string }[];
  taxes: { name: string; label: string; amount: string; currency_code: string; included: boolean }[];
  penalties: { text: string }[];
  free_cancellation_before: string | null;
  rg_ext: RgExt | null;
  room_images: string[];
  room_amenities: string[];
};

export type HotelCard = {
  hid: number;
  name: string;
  address: string | null;
  star_rating: number | null;
  region_id: number | null;
  rates: ShownRate[];
  images: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function guestBody(guests: RoomGuests[]) {
  return guests.map((room) => ({ adults: room.adults, children: room.children }));
}

export function searchBody(input: SearchInput, extra: Record<string, unknown>, language: string) {
  return {
    checkin: input.checkin,
    checkout: input.checkout,
    residency: input.residency,
    language,
    guests: guestBody(input.guests),
    currency: input.currency,
    timeout: input.timeout,
    ...extra,
  };
}

function paymentOf(rate: Record<string, unknown>, preferred: string): PaymentType | null {
  const options = asRecord(rate.payment_options);
  const types = Array.isArray(options?.payment_types) ? (options.payment_types as PaymentType[]) : [];
  const chosen = pickPaymentType(types, preferred);
  if (!chosen) return null;
  const fromRate = asRecord(rate.commission_info);
  const withCommission = fromRate && !chosen.commission_info ? { ...chosen, commission_info: fromRate as PaymentType["commission_info"] } : chosen;
  const penalties = asRecord(rate.cancellation_penalties);
  if (!penalties) return withCommission;
  const policies = Array.isArray(penalties.policies) ? penalties.policies : [];
  return {
    ...withCommission,
    cancellation_penalties: {
      policies: policies as NonNullable<PaymentType["cancellation_penalties"]>["policies"],
      free_cancellation_before: typeof penalties.free_cancellation_before === "string" ? penalties.free_cancellation_before : null,
    },
  };
}

/** Chiffres du tarif seulement. Pas de jeton, pas d’URL. */
export function ratePriceSnapshot(rate: Record<string, unknown>, payment: PaymentType | null) {
  const keep = (value: unknown, depth = 0): unknown => {
    if (depth > 4) return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (/^-?\d+(?:[.,]\d+)?$/.test(trimmed)) return trimmed;
      if (/^[A-Za-z]{3}$/.test(trimmed)) return trimmed;
      return undefined;
    }
    if (Array.isArray(value)) {
      return value.slice(0, 6).map((item) => keep(item, depth + 1)).filter((item) => item !== undefined);
    }
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (/hash|token|url|image|email|phone|card|secret|sign|guest|name|address/i.test(key)) continue;
        const next = keep(item, depth + 1);
        if (next !== undefined) out[key] = next;
      }
      return out;
    }
    return undefined;
  };
  return {
    amount: payment?.amount ?? null,
    show_amount: payment?.show_amount ?? null,
    currency_code: payment?.currency_code ?? null,
    show_currency_code: payment?.show_currency_code ?? null,
    commission_info: keep(payment?.commission_info) ?? null,
    recommended_price: keep((payment as { recommended_price?: unknown } | null)?.recommended_price) ?? null,
    vat_data: keep((payment as { vat_data?: unknown } | null)?.vat_data) ?? null,
    rate_commission_info: keep(rate.commission_info) ?? null,
    payment_keys: payment ? Object.keys(payment).filter((key) => !/hash|token|url/i.test(key)) : [],
  };
}

export function normalizeRate(
  rate: Record<string, unknown>,
  config: Pick<RatehawkConfig, "paymentType" | "marginPercent">,
  roomGroups: RoomGroupStatic[] = [],
  requireHash = true
): ShownRate | null {
  const hash = typeof rate.book_hash === "string" ? rate.book_hash : "";
  if (requireHash && !hash.startsWith("h-") && !hash.startsWith("p-")) return null;
  const payment = paymentOf(rate, config.paymentType);
  const net = agentNetAmount(payment);
  if (!payment?.amount || !payment.currency_code || !net) return null;
  const meal = mealLabel(typeof rate.meal_data === "object" && rate.meal_data && "value" in rate.meal_data ? String((rate.meal_data as { value?: string }).value || "") : String(rate.meal || ""));
  const taxes = partitionTaxes(asRecord(payment.tax_data)?.taxes);
  const price = shownPrice(payment, config.marginPercent);
  const rg = asRecord(rate.rg_ext) as RgExt | null;
  const group = matchRoomGroup(rg, roomGroups);
  const policies = payment.cancellation_penalties?.policies || [];
  const showCurrency = String(payment.show_currency_code || "");
  const chargeCurrency = String(payment.currency_code);
  const taxLine = (tax: (typeof taxes.excluded)[number], included: boolean) => ({
    name: tax.name,
    label: tax.label,
    amount: tax.amount,
    currency_code: tax.currency_code,
    included,
  });
  return {
    book_hash: hash,
    room_name: String(rate.room_name || "Chambre"),
    meal_code: meal.code,
    meal_label: meal.label,
    payment_type: "deposit",
    amount: String(payment.amount),
    currency_code: chargeCurrency,
    show_amount: String(payment.show_amount || ""),
    show_currency_code: showCurrency || chargeCurrency,
    net_amount: net.amount,
    net_currency_code: net.currency || chargeCurrency,
    commission_info: payment.commission_info,
    prixBrut: ratePriceSnapshot(rate, payment),
    sell_amount: price.sell == null ? null : price.sell.toFixed(2),
    needs_card: Boolean(payment.is_need_credit_card_data || payment.is_need_cvc),
    excluded_taxes: taxes.excluded.map((tax) => ({ name: tax.name, label: tax.label, amount: tax.amount, currency_code: tax.currency_code })),
    taxes: [...taxes.included.map((tax) => taxLine(tax, true)), ...taxes.excluded.map((tax) => taxLine(tax, false))],
    penalties: penaltyLines(
      policies,
      payment.cancellation_penalties?.free_cancellation_before,
      showCurrency || chargeCurrency,
      chargeCurrency
    ),
    free_cancellation_before: payment.cancellation_penalties?.free_cancellation_before || null,
    rg_ext: rg,
    room_images: collectImageUrls([group?.images, group?.images_ext], 4),
    room_amenities: group?.room_amenities || [],
  };
}

function lowest(rates: ShownRate[], count: number) {
  return [...rates].sort((a, b) => Number(a.net_amount || a.amount) - Number(b.net_amount || b.amount)).slice(0, count);
}

export function normalizeHotels(
  data: unknown,
  config: Pick<RatehawkConfig, "paymentType" | "marginPercent">,
  roomGroups: RoomGroupStatic[] = [],
  rateLimit = 2,
  requireHash = false
): HotelCard[] {
  const root = asRecord(data);
  const hotels = Array.isArray(root?.hotels)
    ? root.hotels
    : Array.isArray(data)
      ? data
      : root?.hid && root?.rates
        ? [root]
        : [];
  const cards: HotelCard[] = [];
  for (const hotel of hotels) {
    const row = asRecord(hotel);
    if (!row) continue;
    const hid = Number(row.hid);
    if (!Number.isInteger(hid)) continue;
    const rates = (Array.isArray(row.rates) ? row.rates : [])
      .map((rate) => normalizeRate(asRecord(rate) || {}, config, roomGroups, requireHash))
      .filter((rate): rate is ShownRate => Boolean(rate));
    const liveName = typeof row.name === "string" ? row.name : null;
    cards.push({
      hid,
      name: publicHotelName(null, liveName, hid),
      address: null,
      star_rating: null,
      region_id: row.region_id == null ? null : Number(row.region_id) || null,
      images: collectImageUrls(row.images_ext ?? row.images, 8),
      rates: lowest(rates, rateLimit),
    });
  }
  return cards;
}

export async function searchRegion(input: SearchInput, regionId: number, config: RatehawkConfig) {
  const call = await etgPost(
    "/api/b2b/v3/search/serp/region/",
    searchBody(input, { region_id: regionId }, config.language),
    (input.timeout + 5) * 1000,
    null,
    config
  );
  return { call, hotels: normalizeHotels(call.data, config, [], 2) };
}

export async function searchGeo(input: SearchInput, latitude: number, longitude: number, radius: number, config: RatehawkConfig, rateLimit = 2) {
  const call = await etgPost(
    "/api/b2b/v3/search/serp/geo/",
    searchBody(input, { latitude, longitude, radius }, config.language),
    (input.timeout + 5) * 1000,
    null,
    config
  );
  return { call, hotels: normalizeHotels(call.data, config, [], rateLimit) };
}

export async function searchHids(input: SearchInput, hids: number[], config: RatehawkConfig, rateLimit = 2) {
  const call = await etgPost(
    "/api/b2b/v3/search/serp/hotels/",
    searchBody(input, { hids }, config.language),
    (input.timeout + 5) * 1000,
    null,
    config
  );
  return { call, hotels: normalizeHotels(call.data, config, [], rateLimit) };
}

export async function hotelPage(input: SearchInput, hid: number, config: RatehawkConfig, roomGroups: RoomGroupStatic[] = []) {
  const call = await etgPost(
    "/api/b2b/v3/search/hp/",
    searchBody(input, { hid }, config.language),
    (input.timeout + 5) * 1000,
    null,
    config
  );
  const hotels = normalizeHotels(call.data, config, roomGroups, 200, true);
  return { call, hotel: hotels[0] || null };
}

function slimHpRates(data: unknown) {
  const root = asRecord(data);
  const hotels = Array.isArray(root?.hotels) ? root.hotels : [];
  const rows: Array<Record<string, unknown>> = [];
  for (const hotel of hotels) {
    const card = asRecord(hotel);
    const rates = Array.isArray(card?.rates) ? card.rates : [];
    for (const rateRow of rates) {
      const rate = asRecord(rateRow);
      if (!rate) continue;
      const payment = paymentOf(rate, "deposit");
      const meal = typeof rate.meal === "string" ? rate.meal : "";
      rows.push({
        chambre: typeof rate.room_name === "string" ? rate.room_name : "",
        repas: meal,
        amount: payment?.amount || null,
        show_amount: payment?.show_amount || null,
        currency_code: payment?.currency_code || null,
        show_currency_code: payment?.show_currency_code || null,
        amount_net: payment?.commission_info?.show?.amount_net || payment?.commission_info?.charge?.amount_net || null,
        paiement: payment?.type || null,
        remboursable: Boolean(payment?.cancellation_penalties?.free_cancellation_before),
      });
    }
  }
  rows.sort((left, right) => Number(left.amount || left.show_amount || 0) - Number(right.amount || right.show_amount || 0));
  return rows;
}

/** Lecture seule : compare les tarifs hotelpage selon résidence et devise. */
export async function probeHotelPage(hid: number, config: RatehawkConfig) {
  const guests = [{ adults: 2, children: [] }];
  const base = { checkin: "2027-01-08", checkout: "2027-01-09", language: config.language, guests, timeout: config.searchTimeoutSeconds, hid };
  const cases: Array<{ id: string; body: Record<string, unknown> }> = [
    { id: "fr-eur", body: { ...base, residency: "fr", currency: "EUR" } },
    { id: "gb-eur", body: { ...base, residency: "gb", currency: "EUR" } },
    { id: "us-eur", body: { ...base, residency: "us", currency: "EUR" } },
    { id: "fr-sans-devise", body: { ...base, residency: "fr" } },
  ];
  const out = [];
  for (const item of cases) {
    const call = await etgPost("/api/b2b/v3/search/hp/", item.body, (config.searchTimeoutSeconds + 5) * 1000, null, config);
    const rates = slimHpRates(call.data);
    out.push({
      id: item.id,
      http: call.httpStatus,
      erreur: call.error,
      nombre: rates.length,
      moinsCher: rates[0] || null,
      autour: rates.filter((rate) => /king|cour|1874|floor/i.test(`${rate.chambre} ${rate.amount}`)).slice(0, 8),
    });
  }
  return out;
}

export function callFailed(call: EtgCall) {
  return call.httpStatus === 0 || call.httpStatus >= 400 || (call.error != null && call.status !== "ok");
}

/** Huit hôtels dans la liste. La fiche hôtel, elle, garde tous ses tarifs. */
export const RATEHAWK_LIST_CAP = 8;
export const RATEHAWK_PHOTO_CAP = 3;

export type StoredHotelFacts = {
  hid: number;
  name?: string | null;
  address?: string | null;
  star_rating?: number | null;
  images?: unknown;
  images_ext?: unknown;
  room_groups?: RoomGroupStatic[];
};

export type SearchRateView = {
  hash: string;
  chambre: string;
  repas: string;
  net: string;
  vente: string | null;
  devise: string;
  debit: string;
  devise_debit: string;
  remboursable: boolean;
  annulation_gratuite_avant: string | null;
  paiement: string;
};

export type SearchHotelView = {
  nom: string;
  hid: number;
  etoiles: number | null;
  adresse: string | null;
  photos: string[];
  tarifs: SearchRateView[];
};

export function presentHotels(
  cards: HotelCard[],
  stored: StoredHotelFacts[] = [],
  hotelLimit = RATEHAWK_LIST_CAP
): { hotels: SearchHotelView[]; tronque: boolean } {
  const byHid = new Map(stored.map((row) => [row.hid, row]));
  return {
    tronque: cards.length > hotelLimit,
    hotels: cards.slice(0, hotelLimit).map((card) => {
      const facts = byHid.get(card.hid);
      const fromStore = facts ? preferHotelImages(facts.images, facts.images_ext, RATEHAWK_PHOTO_CAP) : [];
      const stars = facts?.star_rating;
      const address = typeof facts?.address === "string" ? facts.address.trim() : "";
      const storedName = typeof facts?.name === "string" ? facts.name.trim() : "";
      return {
        nom: publicHotelName(storedName, card.name, card.hid),
        hid: card.hid,
        etoiles: typeof stars === "number" && Number.isInteger(stars) && stars >= 0 && stars <= 5 ? stars : null,
        adresse: address || card.address,
        photos: fromStore.length ? fromStore : card.images.slice(0, RATEHAWK_PHOTO_CAP),
        tarifs: card.rates.map((rate) => ({
          hash: rate.book_hash,
          chambre: rate.room_name,
          repas: rate.meal_label,
          net: rate.net_amount || rate.amount,
          vente: rate.sell_amount,
          devise: rate.currency_code,
          debit: rate.amount,
          devise_debit: rate.currency_code,
          remboursable: Boolean(rate.free_cancellation_before),
          annulation_gratuite_avant: rate.free_cancellation_before,
          paiement: rate.payment_type,
        })),
      };
    }),
  };
}

/** La liste agence reprend le nom, l’adresse, les étoiles et la photo du contenu statique. */
export function withStoredFacts(cards: HotelCard[], stored: StoredHotelFacts[]): HotelCard[] {
  const byHid = new Map(stored.map((row) => [row.hid, row]));
  return cards.map((card) => {
    const facts = byHid.get(card.hid);
    const fromStore = facts ? preferHotelImages(facts.images, facts.images_ext, 1) : [];
    const stars = facts?.star_rating;
    const address = typeof facts?.address === "string" ? facts.address.trim() : "";
    return {
      ...card,
      name: publicHotelName(typeof facts?.name === "string" ? facts.name : null, card.name, card.hid),
      address: address || null,
      star_rating: typeof stars === "number" && Number.isInteger(stars) && stars >= 0 && stars <= 5 ? stars : null,
      images: fromStore.length ? fromStore : card.images.slice(0, 1),
    };
  });
}

export type CompletionChoice = { kind: "region"; id: number; nom: string } | { kind: "hotel"; hid: number; nom: string };

function foldName(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function scoreName(needle: string, name: string) {
  const folded = foldName(name);
  if (!needle || !folded) return 0;
  if (folded === needle) return 100;
  if (folded.startsWith(needle)) return 70;
  if (folded.includes(needle)) return 40;
  const stop = new Set(["hotel", "the", "le", "la", "de", "du", "des"]);
  const tokens = (value: string) =>
    foldName(value)
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2 && !stop.has(token));
  const wanted = tokens(needle);
  const seen = new Set(tokens(name));
  if (wanted.length < 2 || !seen.size) return 0;
  const shared = wanted.filter((token) => seen.has(token)).length;
  return shared / wanted.length >= 0.75 ? 55 : 0;
}

/** Ville d’abord. Un hôtel dont le nom ou le slug est exact passe devant une région approchante. */
export function pickCompletion(query: string, data: unknown): CompletionChoice | null {
  const root = asRecord(data);
  const needle = foldName(query);
  if (!needle) return null;
  const numeric = /^\d+$/.test(query.trim()) ? Number(query.trim()) : null;
  const scored: { score: number; choice: CompletionChoice }[] = [];
  for (const region of Array.isArray(root?.regions) ? root.regions : []) {
    const row = asRecord(region);
    if (!row) continue;
    const id = Number(row.id);
    if (!Number.isInteger(id) || id < 1) continue;
    const nom = String(row.name || "").trim();
    let score = scoreName(needle, nom);
    if (numeric != null && id === numeric) score = 120;
    if (score > 0 && String(row.type || "").toLowerCase() === "city") score += 10;
    if (score > 0) scored.push({ score, choice: { kind: "region", id, nom: nom || `Région ${id}` } });
  }
  for (const hotel of Array.isArray(root?.hotels) ? root.hotels : []) {
    const row = asRecord(hotel);
    if (!row) continue;
    const hid = Number(row.hid);
    if (!Number.isInteger(hid) || hid < 1) continue;
    const nom = String(row.name || "").trim();
    const slug = typeof row.id === "string" ? row.id.trim() : "";
    let score = Math.max(scoreName(needle, nom), scoreName(needle, slug));
    if (numeric != null && hid === numeric) score = 130;
    if (score > 0) scored.push({ score, choice: { kind: "hotel", hid, nom: nom || slug || `Hôtel ${hid}` } });
  }
  scored.sort((left, right) => right.score - left.score);
  return scored[0]?.choice ?? null;
}

export async function completeQuery(query: string, config: RatehawkConfig) {
  const call = await etgPost(
    "/api/b2b/v3/search/multicomplete/",
    { query: query.trim().slice(0, 80), language: config.language },
    10_000,
    null,
    config
  );
  return { call, choice: pickCompletion(query, call.data) };
}

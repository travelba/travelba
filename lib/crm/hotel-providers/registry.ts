import "server-only";

import { littleEmperorsConfigured } from "@/lib/crm/little-emperors";
import { expediaSearchEnabled, safeExpediaConfig } from "@/lib/crm/expedia/config";
import { ratehawkSearchEnabled } from "@/lib/crm/ratehawk/config";
import {
  expediaNotOpenBook,
  expediaNotOpenCancel,
  expediaNotOpenPriceCheck,
  littleEmperorsBook,
  littleEmperorsCancel,
  littleEmperorsPriceCheck,
} from "./outcomes";
import { searchExpediaCatalog } from "./expedia-search";
import { littleEmperorsRateProvider, type HotelRateProvider } from "./little-emperors-provider";
import { searchRatehawkRates } from "./ratehawk-search";
import type { HotelProvider } from "./types";

const LE_CAPABILITIES: HotelProvider["capabilities"] = {
  suggest: true,
  searchByHotel: true,
  searchByCity: true,
  priceCheck: true,
  bookApi: true,
  cancelApi: false,
  content: true,
  paymentModes: ["client_card_frame", "agency_vcc"],
};

const EXPEDIA_CAPABILITIES: HotelProvider["capabilities"] = {
  suggest: false,
  searchByHotel: true,
  searchByCity: true,
  priceCheck: false,
  bookApi: false,
  cancelApi: false,
  content: true,
  paymentModes: ["supplier_collect", "property_collect"],
};

const RATEHAWK_CAPABILITIES: HotelProvider["capabilities"] = {
  suggest: false,
  searchByHotel: true,
  searchByCity: true,
  priceCheck: false,
  bookApi: false,
  cancelApi: false,
  content: true,
  paymentModes: ["deposit"],
};

/** Recherche et réservation Little Emperors. Réserver renvoie les mêmes issues que le port actuel. */
export function littleEmperorsHotelProvider(): HotelProvider {
  return {
    id: "little_emperors",
    capabilities: LE_CAPABILITIES,
    configured: () => littleEmperorsConfigured(),
    priceCheck(input, nowIso) {
      return littleEmperorsPriceCheck(littleEmperorsConfigured(), input, nowIso);
    },
    book(input) {
      return littleEmperorsBook(littleEmperorsConfigured(), input);
    },
    cancel(input) {
      return littleEmperorsCancel(littleEmperorsConfigured(), input);
    },
  };
}

/**
 * Lecture seule. Tous les tarifs d’une recherche, tant que RATEHAWK_SEARCH_ENABLED vaut 1.
 * Réserver, vérifier le prix et annuler restent fermés : pas de pré-réservation.
 */
export function ratehawkHotelProvider(): HotelProvider & { search: typeof searchRatehawkRates } {
  return {
    id: "ratehawk",
    capabilities: RATEHAWK_CAPABILITIES,
    configured: () => ratehawkSearchEnabled(),
    priceCheck() {
      return expediaNotOpenPriceCheck();
    },
    book() {
      return expediaNotOpenBook();
    },
    cancel() {
      return expediaNotOpenCancel();
    },
    search: searchRatehawkRates,
  };
}

/**
 * Lecture seule. Les cinq profils Rapid sont lus par `search`.
 * Réserver, vérifier le prix et annuler restent fermés.
 */
export function expediaHotelProvider(): HotelProvider & { search: typeof searchExpediaCatalog } {
  return {
    id: "expedia",
    capabilities: EXPEDIA_CAPABILITIES,
    configured: () => expediaSearchEnabled() && Boolean(safeExpediaConfig()?.apiKey),
    search: searchExpediaCatalog,
    priceCheck() {
      return expediaNotOpenPriceCheck();
    },
    book() {
      return expediaNotOpenBook();
    },
    cancel() {
      return expediaNotOpenCancel();
    },
  };
}

/** Les trois adaptateurs, chacun seulement si son indicateur est ouvert. */
export function activeHotelProviders(): HotelProvider[] {
  const providers: HotelProvider[] = [];
  const little = littleEmperorsHotelProvider();
  if (little.configured()) providers.push(little);
  const expedia = expediaHotelProvider();
  if (expedia.configured()) providers.push(expedia);
  const ratehawk = ratehawkHotelProvider();
  if (ratehawk.configured()) providers.push(ratehawk);
  return providers;
}

/** Recherche de tous les tarifs Little Emperors. L’indicateur HOTEL_PROVIDER_LE_ENABLED la coupe. */
export function activeHotelRateProviders(): HotelRateProvider[] {
  const little = littleEmperorsRateProvider();
  return little.enabled() ? [little] : [];
}

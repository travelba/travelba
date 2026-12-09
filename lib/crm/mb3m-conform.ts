/**
 * Facture MB3M conforme au fichier agence. Le CRM ne crée aucun fournisseur.
 * Chaque ligne Standard part avec une activité et un uid du référentiel TBA.
 * L’uid de l’agence est refusé : sans ProviderId, MB3M comptait l’achat chez l’agence.
 * Ordre : nom déjà écrit, alias, héritage d’une prestation du même dossier,
 * défaut du type, puis Divers terrestre en dernier recours.
 * Le train (5) part avec la commission de 1 €. Le vol garde son activité et cette commission ;
 * `MB3M_FLIGHT_EURO_COMMISSION=0` le renvoie en activité 22, fournisseur = la compagnie.
 * Hôtel : Expedia, Little Emperors, Ratehawk ou CDS, sinon Hôtel Divers.
 * Club Med et les tour-opérateurs nommés : activité 11. Voiture : activité 8.
 * Transfert, chauffeur et greeter : fournisseur « Transfert ».
 */

import { formatAgencyFeePercent } from "@/lib/crm/agency-fee-rate";
import { readExpensePricing } from "@/lib/crm/expense-pricing";
import { agencyEmailHtml } from "@/lib/crm/email-html";
import { MB3M_PROVIDERS, type Mb3mCatalogProvider } from "@/lib/crm/mb3m-providers";
import {
  mb3mIsAgencyProviderId,
  mb3mIsVerifiedProviderId,
  mb3mVerifiedProviderId,
  mb3mVerifiedProviderInText,
  mb3mVerifiedProviderName,
} from "@/lib/crm/mb3m-verified-providers";
import { readMb3mActivityOverride } from "@/lib/crm/mb3m-activity";
import type { Mb3mAccountLine } from "@/lib/crm/mb3m-account";
import { formatMoney } from "@/lib/crm/money";
import { Mb3mError, mb3mFlightEuroCommissionEnabled, mb3mPrestationActivityId, type Mb3mLine } from "@/lib/crm/mb3m";
import { siteConfig } from "@/lib/site";

/** Activités du fichier MB3M. 14 (frais généraux) n’est jamais une ligne de facture. */
export const MB3M_ACTIVITY = {
  directTicket: 1001,
  ftiTicket: 34,
  air: 2,
  insurance: 3,
  cruise: 20,
  land: 22,
  rail: 5,
  overhead: 14,
  hotel: 7,
  car: 8,
  lowCost: 27,
  ferry: 9,
  tourOperator: 11,
} as const;

/** Activités de billetterie aérienne refusées par MB3M (-22) tant que CommissionId n’est pas accepté. */
export const MB3M_FLIGHT_ACTIVITIES = new Set<number>([
  MB3M_ACTIVITY.air,
  MB3M_ACTIVITY.directTicket,
  MB3M_ACTIVITY.lowCost,
]);

export const MB3M_FLIGHT_HOLD_MESSAGE = "billetterie en attente de la mise à jour API MB3M";

export const MB3M_SUPPLIER_ALERT_EMAIL = "marie@travelba.fr";

/**
 * Table de commission, prête pour l’API. Code activité 141 = aérien, 147 = achat direct et low cost.
 * Désactivée tant que les lignes de vol ne partent pas.
 */
export const MB3M_COMMISSIONS = {
  141: {
    activityIds: [MB3M_ACTIVITY.air],
    france: { id: 6, label: "France à 0%" },
    international: { id: 1, label: "International à 0%" },
  },
  147: {
    activityIds: [MB3M_ACTIVITY.directTicket, MB3M_ACTIVITY.lowCost],
    france: { id: 44, label: "France à 0%" },
    international: { id: 45, label: "International à 0%" },
  },
} as const;

export type Mb3mCommissionScope = "france" | "international";
export type Mb3mFeeCode = "401" | "12" | "13" | "4";

const LOW_COST_IATA = new Set([
  "U2", "EC", "DS", "FR", "RK", "RR", "VY", "TO", "HV", "W6", "W9", "W4", "V7", "DY", "D8", "DI",
  "PC", "XQ", "X3", "EW", "LS", "BY", "3O", "G9", "FZ",
]);

const TRANSAVIA_FRANCE = "11c9b85d-e7fd-4106-be84-5843083d8e81";

/** Noms de fournisseurs.txt qui n’ont pas de ligne exacte dans l’export MB3M. */
export const MB3M_ALLOWED_SUPPLIER_GAPS = [
  "Fram / Plein Vent",
  "Costa Croisières",
  "OUIGO",
  "Présence assurance",
] as const;

export type Mb3mConformItem = {
  id?: string | null;
  kind?: string | null;
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  details?: Record<string, unknown> | null;
};

export function mb3mFlightLinesEnabled() {
  return process.env.MB3M_FLIGHT_COMMISSION === "1";
}

export function foldMb3mName(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function pickProvider(list: Mb3mCatalogProvider[]) {
  const withAccount = list.filter((row) => row.account);
  return (withAccount.length ? withAccount : list)[0] || null;
}

export function mb3mProviderByName(name: string) {
  const key = foldMb3mName(name);
  if (!key) return null;
  const exact = MB3M_PROVIDERS.filter((row) => foldMb3mName(row.name) === key);
  return pickProvider(exact);
}

export function mb3mProviderById(id: string | null | undefined) {
  const key = (id || "").trim().toLowerCase();
  if (!key) return null;
  return MB3M_PROVIDERS.find((row) => row.id === key) || null;
}

/** Libellés de fournisseurs.txt sans correspondance exacte dans l’export. */
export function mb3mAllowedSupplierGaps(names: readonly string[] = MB3M_ALLOWED_SUPPLIER_GAPS) {
  return names.filter((name) => !mb3mProviderByName(name));
}

export function mb3mIsLowCostAirline(iata: string | null | undefined, name: string | null | undefined) {
  const code = (iata || "").trim().toUpperCase();
  if (code && LOW_COST_IATA.has(code)) return true;
  const folded = foldMb3mName(name);
  if (!folded) return false;
  return [
    "easyjet",
    "ryanair",
    "ryan air",
    "vueling",
    "transavia",
    "wizz",
    "volotea",
    "norwegian",
    "pegasus",
    "sun express",
    "jet2",
    "air arabia",
    "eurowings",
    "flydubai",
  ].some((needle) => folded.includes(needle));
}

export type Mb3mSaleChannel =
  | "amadeus"
  | "site"
  | "ouigo"
  | "trainline"
  | "little_emperors"
  | "expedia"
  | "ratehawk"
  | "cds"
  | "direct";

/**
 * Nom exact dans `mb3m-verified-providers.json` (export Fournisseur du compte TBA).
 * Uid lu dans cette table : 013428ca-a71c-4d2a-90a7-75c279281f82. Aucun fournisseur n’est créé.
 */
export const MB3M_HOTEL_DIVERS_PROVIDER_NAME = "Hôtel Divers";

/**
 * Noms cherchés pour une réservation Ratehawk. RATEHAWK est dans le référentiel TBA,
 * créé le 25/11/2026. L’Uid vient de mb3mVerifiedProviderId("Ratehawk").
 * La ligne ne part pas sur Hôtel Divers.
 */
export const MB3M_RATEHAWK_PROVIDER_NAMES = ["Ratehawk", "RATEHAWK", "Emerging Travel"] as const;

export const MB3M_RATEHAWK_PROVIDER_ID: string | null =
  MB3M_RATEHAWK_PROVIDER_NAMES.map((name) => mb3mVerifiedProviderId(name)).find((id): id is string => Boolean(id)) ?? null;

function detailText(details: Record<string, unknown> | null | undefined, key: string) {
  const value = details?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function mentionsRatehawk(value: string) {
  return /\bratehawk\b|\brate hawk\b|\bemerging travel\b/.test(value);
}

/** Canal de réservation. Amadeus est le défaut d’un vol ou d’un train sans mention de site. */
export function mb3mSaleChannel(item: Mb3mConformItem): Mb3mSaleChannel {
  const details = item.details || {};
  const explicit = foldMb3mName(
    [
      detailText(details, "sale_channel"),
      detailText(details, "booked_on"),
      detailText(details, "channel"),
      detailText(details, "source"),
      detailText(details, "source_family"),
    ]
      .filter(Boolean)
      .join(" ")
  );
  const blob = foldMb3mName(
    [item.supplier, item.title, explicit, detailText(details, "provider"), detailText(details, "airline")].filter(Boolean).join(" ")
  );
  if (/\blittle emperors\b|\ble hotel\b/.test(explicit) || details.le_hotel_id) return "little_emperors";
  if (explicit.includes("expedia")) return "expedia";
  if (/(^| )cds( |$)/.test(explicit) || blob.includes("cdsgroupe")) return "cds";
  if (explicit.includes("trainline") || blob.includes("trainline")) return "trainline";
  if ((explicit.includes("ouigo") || blob.includes("ouigo")) && !explicit.includes("amadeus") && !blob.includes("amadeus")) {
    return "ouigo";
  }
  if (explicit.includes("amadeus") || explicit.includes("gds")) return "amadeus";
  if (/\b(site|internet|web|compagnie)\b/.test(explicit)) return "site";
  if (item.kind === "hotel") {
    if (blob.includes("little emperor")) return "little_emperors";
    if (blob.includes("expedia")) return "expedia";
    if (mentionsRatehawk(explicit) || mentionsRatehawk(blob)) return "ratehawk";
    if (/(^| )cds( |$)/.test(blob)) return "cds";
    return "direct";
  }
  if (item.kind === "rail") {
    if (blob.includes("trainline")) return "trainline";
    if (blob.includes("ouigo") && !blob.includes("amadeus")) return "ouigo";
    return "amadeus";
  }
  if (item.kind === "flight" || item.kind === "low_cost") {
    if (item.kind === "low_cost") return "site";
    if (blob.includes("site internet") || blob.includes("site web")) return "site";
    return "amadeus";
  }
  return "direct";
}

export function mb3mChooseActivity(input: {
  kind?: string | null;
  channel?: string | null;
  airlineIata?: string | null;
  supplier?: string | null;
  title?: string | null;
}): number | null {
  const kind = (input.kind || "").trim();
  if (!kind || kind === "fee") return null;
  if (kind === "package" || kind === "stay") return MB3M_ACTIVITY.tourOperator;
  if (kind === "hotel") return MB3M_ACTIVITY.hotel;
  if (kind === "insurance") return MB3M_ACTIVITY.insurance;
  if (kind === "car") return MB3M_ACTIVITY.car;
  if (kind === "cruise") return MB3M_ACTIVITY.cruise;
  if (kind === "ferry" || kind === "maritime") return MB3M_ACTIVITY.ferry;
  if (kind === "rail") return MB3M_ACTIVITY.rail;
  if (kind === "low_cost") return MB3M_ACTIVITY.lowCost;
  if (kind === "flight") {
    const channel = input.channel || "amadeus";
    const onSite = channel === "site" || channel === "direct";
    if (onSite && mb3mIsLowCostAirline(input.airlineIata, input.supplier || input.title)) return MB3M_ACTIVITY.lowCost;
    if (onSite) return MB3M_ACTIVITY.directTicket;
    return MB3M_ACTIVITY.air;
  }
  if (["transfer", "activity", "chauffeur", "greeter", "accueil_vip", "visa", "checkin", "expense"].includes(kind)) {
    return MB3M_ACTIVITY.land;
  }
  return null;
}

function airlineIata(item: Mb3mConformItem) {
  const stored = detailText(item.details, "airline_iata").toUpperCase();
  if (/^[A-Z0-9]{2}$/.test(stored)) return stored;
  const flight = detailText(item.details, "flight_number").toUpperCase();
  const match = flight.match(/^([A-Z0-9]{2})\s*\d/);
  return match?.[1] || "";
}

function airlineName(item: Mb3mConformItem) {
  const named = detailText(item.details, "airline");
  const supplier = (item.supplier || "").trim();
  if (named) return named;
  if (supplier && !/^amadeus$/i.test(supplier)) return supplier;
  return (item.title || "").trim();
}

/** TRANSAVIA, jamais TRANSAVIA FRANCE, même si le libellé dit « Transavia France ». */
export function mb3mTransaviaProvider() {
  const rows = MB3M_PROVIDERS.filter((row) => foldMb3mName(row.name) === "transavia" && row.id !== TRANSAVIA_FRANCE);
  const picked = pickProvider(rows);
  if (!picked || picked.id === TRANSAVIA_FRANCE) return null;
  return picked;
}

export type Mb3mSupplierResolution =
  | { ok: true; provider: Mb3mCatalogProvider; genericLand: boolean }
  | { ok: false; reason: string; unknown?: string };

type SupplierSource = "nom" | "alias" | "heritage" | "defaut" | "divers";
type SupplierPick = { id: string; name: string; source: SupplierSource };

const TOUR_OPERATORS = new Set(
  ["club med", "fram", "tui france", "beachcomber holidays", "receptifs tourcom", "disneyland paris"].map((name) => foldMb3mName(name))
);

const RAIL_ALIASES: { re: RegExp; name: string }[] = [
  { re: /\bouigo\b/, name: "OUIGO HORS AMADEUS" },
  { re: /\beurostar\b|\bthalys\b/, name: "EUROSTAR HORS AMADEUS" },
  { re: /\btrainline\b/, name: "TRAINLINE HORS AMADEUS" },
  { re: /\bitalo\b|\btrenitalia\b|\bitaliarail\b|\bfrecciarossa\b/, name: "ITALIARAIL" },
  { re: /\bsncf\b|\btgv\b|\binoui\b|\blyria\b|\bintercites\b|\bter\b/, name: "SNCF" },
];

const NAME_ALIASES: { re: RegExp; name: string }[] = [
  { re: /\bclub med\b/, name: "CLUB MED" },
  { re: /\bfram\b/, name: "FRAM" },
  { re: /\btui france\b/, name: "TUI FRANCE" },
  { re: /\bbeachcomber\b/, name: "BEACHCOMBER HOLIDAYS" },
  { re: /\blittle emperors?\b/, name: "Little Emperors" },
  { re: /\brate ?hawk\b|\bemerging travel\b/, name: "RATEHAWK" },
  { re: /\bexpedia\b|\btaap\b|\beg trvl/, name: "Expedia" },
  { re: /\bcds groupe\b|\bcdsgroupe\b/, name: "CDS GROUPE" },
  { re: /\breceptifs\b|\btourcom\b/, name: "RECEPTIFS TOURCOM" },
  { re: /\bdisneyland\b/, name: "DISNEYLAND PARIS" },
  { re: /\bmsc croisieres\b/, name: "MSC CROISIERES" },
];

const INHERIT_STOP = new Set([
  "hotel",
  "sejour",
  "train",
  "vol",
  "vols",
  "transfert",
  "voiture",
  "activite",
  "location",
  "paris",
  "depense",
  "frais",
  "carte",
  "billet",
  "adulte",
  "reservation",
  "gare",
]);

function pickNamed(name: string, source: SupplierSource): SupplierPick | null {
  const id = mb3mVerifiedProviderId(name);
  const canonical = id ? mb3mVerifiedProviderName(id) : null;
  if (!id || !canonical || mb3mIsAgencyProviderId(id)) return null;
  if (foldMb3mName(canonical).includes("transavia") && foldMb3mName(canonical) !== "transavia") {
    return pickNamed("TRANSAVIA", source);
  }
  return { id, name: canonical, source };
}

function pickInText(text: string, source: SupplierSource): SupplierPick | null {
  const found = mb3mVerifiedProviderInText(text);
  if (!found) return null;
  return pickNamed(found.name, source);
}

function searchText(parts: Array<string | null | undefined>) {
  return parts.map((part) => (part || "").trim()).filter(Boolean).join(" ");
}

function aliasPick(text: string, kind: string): SupplierPick | null {
  const folded = foldMb3mName(text);
  if (!folded) return null;
  if (kind === "rail" || kind === "expense" || kind === "activity") {
    const rail = RAIL_ALIASES.find((row) => row.re.test(folded));
    if (rail) return pickNamed(rail.name, "alias");
  }
  if (kind === "flight" || kind === "low_cost") return null;
  const named = NAME_ALIASES.find((row) => row.re.test(folded));
  if (named) return pickNamed(named.name, "alias");
  const ground = kind === "transfer" || kind === "chauffeur" || kind === "greeter" || kind === "accueil_vip" || kind === "expense";
  if (ground && /\b(transfert|chauffeur|greeter)\b/.test(folded)) return pickNamed("Transfert", "alias");
  return null;
}

function namePick(input: {
  kind: string;
  supplier?: string | null;
  title?: string | null;
  label?: string | null;
  airlineIata?: string | null;
  airlineName?: string | null;
}): SupplierPick | null {
  const supplier = (input.supplier || "").trim();
  const exact = supplier ? pickNamed(supplier, "nom") : null;
  if (exact) return exact;
  if ((input.kind === "flight" || input.kind === "low_cost") && input.airlineIata) {
    const byCode = pickNamed(input.airlineIata, "nom");
    if (byCode) return byCode;
  }
  return pickInText(searchText([supplier, input.airlineName, input.title, input.label]), "nom");
}

function defaultPick(kind: string, channel: string, text: string): SupplierPick | null {
  const folded = foldMb3mName(text);
  if (kind === "hotel") {
    if (channel === "little_emperors") return pickNamed("Little Emperors", "defaut");
    if (channel === "expedia") return pickNamed("Expedia", "defaut");
    if (channel === "ratehawk") return pickNamed("RATEHAWK", "defaut");
    if (channel === "cds") return pickNamed("CDS GROUPE", "defaut");
    return pickNamed(MB3M_HOTEL_DIVERS_PROVIDER_NAME, "defaut");
  }
  if (kind === "car" && (channel === "expedia" || /\bexpedia\b|\btaap\b|\beg trvl/.test(folded))) {
    return pickNamed("Expedia", "defaut");
  }
  if (kind === "transfer" || kind === "chauffeur" || kind === "greeter" || kind === "accueil_vip") {
    return pickNamed("Transfert", "defaut");
  }
  return null;
}

function diversPick(): SupplierPick | null {
  return pickNamed("Divers terrestre", "divers");
}

type FolderLine = {
  kind: string;
  expense: boolean;
  supplier: string;
  title: string;
  label: string;
  channel: Mb3mSaleChannel;
  iata: string;
  airline: string;
  strong: SupplierPick | null;
  inherited: SupplierPick | null;
  fallback: SupplierPick | null;
};

function lineSearch(row: FolderLine) {
  return searchText([row.supplier, row.airline, row.title, row.label, row.channel]);
}

function strongPick(row: FolderLine) {
  return (
    namePick({
      kind: row.kind,
      supplier: row.supplier,
      title: row.title,
      label: row.label,
      airlineIata: row.iata,
      airlineName: row.airline,
    }) || aliasPick(lineSearch(row), row.kind)
  );
}

function resolvedPick(row: FolderLine) {
  return row.strong || row.inherited || row.fallback;
}

/** Nom, alias, héritage, défaut du type, puis Divers terrestre. */
function settleFolderLines(rows: FolderLine[]) {
  for (const row of rows) row.strong = strongPick(row);
  for (const row of rows) {
    if (row.strong || row.expense) continue;
    const key = foldMb3mName(row.title);
    if (!key) continue;
    const sister = rows.find((other) => other !== row && !other.expense && other.strong && foldMb3mName(other.title) === key);
    if (sister?.strong) row.inherited = { ...sister.strong, source: "heritage" };
  }
  for (const row of rows) {
    if (row.expense || resolvedPick(row)) continue;
    row.fallback = defaultPick(row.kind, row.channel, lineSearch(row));
  }
  for (const row of rows) {
    if (!row.expense || row.strong) continue;
    const text = foldMb3mName(searchText([row.supplier, row.title, row.label]));
    let best: { pick: SupplierPick; len: number } | null = null;
    for (const service of rows) {
      if (service.expense) continue;
      const pick = resolvedPick(service);
      if (!pick) continue;
      for (const word of foldMb3mName(service.title).split(" ")) {
        if (word.length < 4 || INHERIT_STOP.has(word) || !text.includes(word)) continue;
        if (!best || word.length > best.len) best = { pick, len: word.length };
      }
    }
    if (best) row.inherited = { ...best.pick, source: "heritage" };
  }
  for (const row of rows) {
    if (resolvedPick(row)) continue;
    row.fallback = defaultPick(row.kind, row.channel, lineSearch(row)) || diversPick();
  }
}

function chosenActivity(row: FolderLine, pick: SupplierPick): number | null {
  if (row.kind === "rail") return MB3M_ACTIVITY.rail;
  if (row.kind === "car") return MB3M_ACTIVITY.car;
  const tour = TOUR_OPERATORS.has(foldMb3mName(pick.name));
  if (tour && (row.kind === "hotel" || row.kind === "package")) return MB3M_ACTIVITY.tourOperator;
  if (row.kind === "hotel") return MB3M_ACTIVITY.hotel;
  const chosen = mb3mChooseActivity({
    kind: row.kind,
    channel: row.channel,
    airlineIata: row.iata,
    supplier: row.supplier || row.airline,
    title: row.title,
  });
  if (chosen == null) return null;
  if (MB3M_FLIGHT_ACTIVITIES.has(chosen) && !mb3mFlightLinesEnabled() && !mb3mFlightEuroCommissionEnabled()) {
    return MB3M_ACTIVITY.land;
  }
  return chosen;
}

function serviceKind(kind: string, title: string, label: string) {
  if (kind === "expense" || kind === "fee" || kind === "flight" || kind === "rail" || kind === "low_cost") return kind;
  const blob = foldMb3mName(`${title} ${label}`);
  if (blob.startsWith("voiture") || blob.includes("location de voiture")) return "car";
  return kind;
}

export function resolveMb3mSupplier(input: {
  kind?: string | null;
  activityId: number | null;
  channel?: Mb3mSaleChannel | null;
  supplier?: string | null;
  title?: string | null;
  airlineIata?: string | null;
  airlineName?: string | null;
}): Mb3mSupplierResolution {
  const kind = input.kind || "";
  const activity = input.activityId;
  if (kind === "fee" || activity == null) return { ok: false, reason: "La ligne n’est pas une prestation fournisseur." };
  if (activity === MB3M_ACTIVITY.overhead) {
    return { ok: false, reason: "Les frais généraux ne sont pas une ligne de facture." };
  }
  const row: FolderLine = {
    kind,
    expense: kind === "expense",
    supplier: (input.supplier || "").trim(),
    title: (input.title || "").trim(),
    label: (input.title || "").trim(),
    channel: input.channel || "direct",
    iata: input.airlineIata || "",
    airline: input.airlineName || "",
    strong: null,
    inherited: null,
    fallback: null,
  };
  settleFolderLines([row]);
  const pick = resolvedPick(row);
  if (!pick) return { ok: false, reason: "Fournisseur introuvable dans MB3M." };
  return { ok: true, provider: { id: pick.id, name: pick.name, account: true }, genericLand: pick.source === "divers" };
}

export function mb3mCommissionActivityCode(activityId: number | null | undefined): 141 | 147 | null {
  if (activityId === MB3M_ACTIVITY.air) return 141;
  if (activityId === MB3M_ACTIVITY.directTicket || activityId === MB3M_ACTIVITY.lowCost) return 147;
  return null;
}

/** Identifiant de commission à envoyer le jour où l’API l’accepte. Nul tant que les vols ne partent pas. */
export function mb3mCommissionId(activityId: number | null | undefined, scope: Mb3mCommissionScope = "international") {
  const code = mb3mCommissionActivityCode(activityId);
  if (!code) return null;
  return MB3M_COMMISSIONS[code][scope].id;
}

export function mb3mCommissionIdForSend(activityId: number | null | undefined, scope: Mb3mCommissionScope = "international") {
  if (!mb3mFlightLinesEnabled()) return null;
  return mb3mCommissionId(activityId, scope);
}

export function mb3mTicketRef(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

function ticketRefs(details: Record<string, unknown> | null | undefined) {
  const raw = details?.ticket_numbers ?? details?.tickets ?? details?.ticket_number ?? details?.e_ticket;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((value) => mb3mTicketRef(value)).filter((value): value is string => Boolean(value));
}

export function mb3mFeeCode(input: { label?: string | null; amount?: number | null; items?: Mb3mConformItem[] }): Mb3mFeeCode {
  const label = foldMb3mName(input.label);
  if ((input.amount != null && input.amount < 0) || /remise|reduction|discount/.test(label)) return "4";
  if (label.includes("billeterie") || label.includes("billetterie")) return "401";
  const kinds = new Set((input.items || []).map((item) => item.kind).filter(Boolean));
  kinds.delete("fee");
  kinds.delete("expense");
  if (kinds.size && [...kinds].every((kind) => kind === "hotel")) return "12";
  if (kinds.size && [...kinds].every((kind) => kind === "flight" || kind === "rail" || kind === "low_cost")) return "401";
  return "13";
}

export function mb3mFeeLabel(code: Mb3mFeeCode, fallback?: string | null) {
  if (code === "4") {
    const text = (fallback || "").trim();
    if (/^remise commerciale$/i.test(text)) return "Remise commerciale";
    return "Remise";
  }
  if (code === "401") return "Frais Agence Billetterie";
  if (code === "12") return "Frais agence";
  if (code === "13") return (fallback || "").trim().match(/tourisme/i) ? (fallback || "").trim() : "Frais Agence Tourisme";
  return (fallback || "").trim() || "Frais agence";
}

/**
 * Frais d’agence : complémentaire 12, libellé « Frais agence » avec le taux (« 10 % »).
 * Custom, LineType 4, fournisseur = l’agence. Le frais de billeterie reste en 401.
 * Une dépense dont le libellé contient « billetterie » part aussi en 401.
 * Un petit frais (quantité × prix, ou Carte SNCF, location de ski, frais de transfert, frais d’hôtel)
 * part en complémentaire 13, net = montant, sans marge. Toute autre dépense part en activité 22.
 */
export const MB3M_CLIENT_FEE_CODE: Mb3mFeeCode = "12";

/** « billetterie » ou « billeterie », sans casse ni accent. */
export function mb3mTicketingFeeLabel(value: string | null | undefined) {
  const folded = foldMb3mName(value);
  return folded.includes("billeterie") || folded.includes("billetterie");
}

/**
 * Petit frais d’agence : complémentaire 13.
 * Une quantité supérieure à 1 (10 × 4, 10 × 7), ou un libellé nommé
 * (Carte SNCF, location de ski, frais de transfert, frais d’hôtel).
 * Les 10 % restent en 12, la billeterie en 401.
 */
export function mb3mIsSmallAgencyFee(input: {
  label?: string | null;
  title?: string | null;
  details?: Record<string, unknown> | null;
  amount?: number | null;
}) {
  const text = foldMb3mName(`${input.title || ""} ${input.label || ""}`);
  if (/\bcarte sncf\b/.test(text)) return true;
  if (/\blocation(?: de)? ski\b/.test(text)) return true;
  if (/\bfrais(?: de)? transfert\b/.test(text)) return true;
  if (/\bfrais(?: d| de)? hotel\b/.test(text)) return true;
  return readExpensePricing(input.details || null, input.amount ?? null).quantity > 1;
}

export function mb3mSmallAgencyFeeLabel(name: string, reference?: string | null) {
  const clean = name
    .replace(EXPENSE_PREFIX, "")
    .replace(/^dépense\b\s*/i, "")
    .replace(LEDGER_DOSSIER_REF, "")
    .trim() || "Frais";
  const ref = (reference || "").trim();
  const label = ref ? `Frais agence · ${clean} — ${ref}` : `Frais agence · ${clean}`;
  return label.slice(0, 120);
}

const EXPENSE_PREFIX = /^dépense\s*[·•]\s*/i;
const LEDGER_DOSSIER_REF = /\s[—–-]\s*(TB-[\w-]+)\s*$/i;

export function isMb3mClientExpense(kind: string, label: string) {
  if (kind === "expense") return true;
  return EXPENSE_PREFIX.test(label.trim());
}

/** Débit Pliant déjà rattaché : identifiant de transaction, ou coût `source=pliant` sur la dépense. */
export type Mb3mPliantDebit = {
  source: string;
  sourceId?: string | null;
  bookingItemId?: string | null;
  /** Euros déjà convertis. Absent : le montant EUR de la dépense. */
  amountEur?: number | null;
  originalCurrency?: string | null;
};

const PLIANT_NOTE_PREFIX = "Pliant : ";

/** « Pliant : 1 245,00 € ». Espace insécable fine entre les milliers, virgule, deux décimales. */
export function mb3mPliantNote(euros: number) {
  const cents = Math.round(Math.abs(euros) * 100) / 100;
  const [whole, frac] = cents.toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  return `${PLIANT_NOTE_PREFIX}${grouped},${frac} €`;
}

export function isMb3mPliantNote(value: string | null | undefined) {
  return (value || "").trim().startsWith(PLIANT_NOTE_PREFIX);
}

function detailEuros(details: Record<string, unknown> | null | undefined, key: string) {
  const value = details?.[key];
  if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(",", "."));
    if (Number.isFinite(parsed)) return Math.abs(parsed);
  }
  return null;
}

/**
 * Note d’une dépense payée par carte Pliant. Null sinon.
 * Le débit en euros (coût converti, sinon `pliant_amount`) prime. Sans conversion, le montant EUR de la dépense.
 */
export function mb3mPliantExpenseNote(input: {
  itemId?: string | null;
  details?: Record<string, unknown> | null;
  expenseEuros: number;
  debits?: Mb3mPliantDebit[] | null;
}) {
  const rawId = input.details?.pliant_transaction_id;
  const transactionId = typeof rawId === "string" ? rawId.trim() : "";
  const linked = (input.debits || []).filter((row) => {
    if (row.source !== "pliant") return false;
    if (transactionId && row.sourceId && row.sourceId === transactionId) return true;
    return Boolean(input.itemId && row.bookingItemId && row.bookingItemId === input.itemId);
  });
  if (!transactionId && !linked.length) return null;
  const converted = linked
    .map((row) => (row.amountEur == null ? null : Number(row.amountEur)))
    .find((value) => value != null && Number.isFinite(value));
  const remembered = detailEuros(input.details, "pliant_amount");
  const expense = Number(input.expenseEuros);
  const euros =
    converted != null
      ? Math.abs(converted)
      : remembered != null
        ? remembered
        : Number.isFinite(expense)
          ? Math.abs(expense)
          : null;
  if (euros == null) return null;
  return mb3mPliantNote(euros);
}

function expenseType(input: { title?: string | null; ledgerLabel?: string | null }) {
  const ledger = (input.ledgerLabel || "").replace(/\s+/g, " ").trim();
  const titled = (input.title || "").replace(/\s+/g, " ").trim();
  const strip = (value: string) =>
    value.replace(EXPENSE_PREFIX, "").replace(/^dépense\b\s*/i, "").replace(LEDGER_DOSSIER_REF, "").trim();
  const fromTitle = strip(titled);
  const fromLedger = strip(ledger);
  return {
    type: (fromTitle && !/^dépense$/i.test(fromTitle) ? fromTitle : fromLedger) || "Dépense",
    reference: ledger.match(LEDGER_DOSSIER_REF)?.[1] || "",
  };
}

/** « Dépense · SEJOUR MONTAGNE — TB-2026-0028 ». Activité 22, pas le complémentaire 12. */
export function mb3mDossierExpenseLabel(input: {
  title?: string | null;
  ledgerLabel?: string | null;
  reference?: string | null;
}) {
  const picked = expenseType(input);
  const ref = ((input.reference || "").trim() || picked.reference).trim();
  const label = ref ? `Dépense · ${picked.type} — ${ref}` : `Dépense · ${picked.type}`;
  return label.slice(0, 120);
}

export function isMb3mAgencyCommissionLabel(label: string) {
  const fold = foldMb3mName(label);
  return fold === "commission d agence" || fold === "frais d agence";
}

/** « 10 % », « 7,5 % » ou « 5 % » dans le libellé. « 15 % » ne compte pas. */
export function mb3mLabeledAgencyPercent(label: string) {
  return /(?:^|[^\d])(?:10|7[,.]5|5)\s*%/.test(label);
}

export function mb3mIsAgencyFeeLabel(label: string) {
  return isMb3mAgencyCommissionLabel(label) || mb3mLabeledAgencyPercent(label);
}

/** « Frais agence 10 % · TB-2026-0028 ». Le taux réel (10 %, 7,5 % ou 5 %) est dans le libellé. */
export function mb3mAgencyFeeInvoiceLabel(input: { rate?: number | null; reference?: string | null } = {}) {
  const percent = formatAgencyFeePercent(input.rate ?? Number.NaN);
  const ref = (input.reference || "").trim();
  const label = ref ? `Frais agence ${percent} · ${ref}` : `Frais agence ${percent}`;
  return label.slice(0, 120);
}

/** Nom résolu, pour l’avertissement agence. Il n’est pas envoyé : la Note de ligne reste vide. */
function noteWithResolvedProvider(existing: string | null | undefined, name: string) {
  const clean = name.trim();
  if (!clean) return existing ?? null;
  const current = (existing || "").trim();
  if (!current) return `Fournisseur : ${clean}`;
  if (foldMb3mName(current).includes(foldMb3mName(clean))) return current;
  if (/^fournisseur :/i.test(current)) return `${current}, ${clean}`.slice(0, 250);
  return `Fournisseur : ${clean}`.slice(0, 250);
}

function bookingRef(item: Mb3mConformItem | null) {
  const ref = (item?.confirmation_ref || detailText(item?.details, "pnr") || "").trim();
  return ref.slice(0, 40);
}

function commissionScope(item: Mb3mConformItem | null): Mb3mCommissionScope {
  const scope = foldMb3mName(detailText(item?.details, "commission_scope") || detailText(item?.details, "fare_scope"));
  if (scope.includes("france") || scope === "domestic") return "france";
  return "international";
}

/** Activité 22, fournisseur DIVERS TERRESTRE déjà au référentiel. Aucun fournisseur n’est créé. */
function diversTerrestreLine(line: Mb3mAccountLine, item: Mb3mConformItem | null): Mb3mAccountLine {
  const named = mb3mProviderByName("DIVERS TERRESTRE");
  const providerName = named?.name || "DIVERS TERRESTRE";
  const providerId = mb3mVerifiedProviderId(providerName);
  return {
    ...line,
    activityId: MB3M_ACTIVITY.land,
    customCode: null,
    agencyProvider: false,
    providerId,
    providerName,
    note: providerId ? line.note : noteWithResolvedProvider(line.note, providerName),
    refPiece: bookingRef(item) || null,
    ticketRefs: [],
    refCommand: null,
    fareScope: commissionScope(item),
    held: false,
    rollup: false,
    supplierReason: named ? null : "Fournisseur introuvable dans MB3M.",
    supplierWarning: null,
    label: line.label,
  };
}

function agencyFeeLine(line: Mb3mAccountLine, reference: string | null | undefined, agencyFeeRate: number | null | undefined): Mb3mAccountLine {
  return {
    ...line,
    activityId: null,
    customCode: MB3M_CLIENT_FEE_CODE,
    agencyProvider: true,
    providerId: null,
    providerName: null,
    margin: null,
    note: null,
    held: false,
    rollup: false,
    supplierReason: null,
    supplierWarning: null,
    purchaseMissing: false,
    chargeKind: "fee",
    refPiece: null,
    refCommand: null,
    ticketRefs: [],
    label: mb3mAgencyFeeInvoiceLabel({ rate: agencyFeeRate, reference }),
  };
}

function ticketingFeeLine(line: Mb3mAccountLine): Mb3mAccountLine {
  return {
    ...line,
    activityId: null,
    customCode: "401",
    agencyProvider: true,
    providerId: null,
    providerName: null,
    margin: null,
    note: null,
    held: false,
    rollup: false,
    supplierReason: null,
    supplierWarning: null,
    purchaseMissing: false,
    chargeKind: "fee",
    refPiece: null,
    refCommand: null,
    ticketRefs: [],
    label: mb3mFeeLabel("401", line.label),
  };
}

function discountFeeLine(line: Mb3mAccountLine): Mb3mAccountLine {
  return {
    ...line,
    activityId: null,
    customCode: "4",
    agencyProvider: true,
    providerId: null,
    margin: null,
    note: null,
    held: false,
    rollup: false,
    supplierReason: null,
    purchaseMissing: false,
    label: mb3mFeeLabel("4", line.label),
  };
}

/** Complémentaire 13 : net = montant, sans marge, fournisseur = l’agence. */
function tourismFeeLine(line: Mb3mAccountLine, name: string, reference?: string | null): Mb3mAccountLine {
  return {
    ...line,
    activityId: null,
    customCode: "13",
    agencyProvider: true,
    providerId: null,
    providerName: null,
    margin: null,
    note: null,
    held: false,
    rollup: false,
    supplierReason: null,
    supplierWarning: null,
    purchaseMissing: false,
    chargeKind: "fee",
    refPiece: null,
    refCommand: null,
    ticketRefs: [],
    label: mb3mSmallAgencyFeeLabel(name, reference),
  };
}

function lineRef(kind: string, activityId: number, item: Mb3mConformItem | null, tickets: string[]) {
  if (kind === "rail" || activityId === MB3M_ACTIVITY.rail) return bookingRef(item) || null;
  if (kind === "flight" || kind === "low_cost") return tickets[0] || bookingRef(item) || null;
  if (
    kind === "hotel" ||
    kind === "car" ||
    kind === "transfer" ||
    kind === "chauffeur" ||
    kind === "greeter" ||
    activityId === MB3M_ACTIVITY.hotel ||
    activityId === MB3M_ACTIVITY.land ||
    activityId === MB3M_ACTIVITY.tourOperator
  ) {
    return bookingRef(item) || null;
  }
  return tickets[0] || bookingRef(item) || null;
}

/** Pose l’activité, le fournisseur et la garde billetterie sur les lignes du grand livre. */
export function conformMb3mAccountLines(
  lines: Mb3mAccountLine[],
  items: Mb3mConformItem[],
  reference?: string | null,
  debits?: Mb3mPliantDebit[] | null,
  agencyFeeRate?: number | null
): Mb3mAccountLine[] {
  const byId = new Map(items.flatMap((item) => (item.id ? [[item.id, item] as const] : [])));
  const slots = lines.map((line) => {
    const item = line.itemId ? byId.get(line.itemId) || null : null;
    const rawKind = item?.kind || line.chargeKind || "";
    if (!item && (line.rollup || rawKind === "package" || rawKind === "stay")) {
      return { line, done: diversTerrestreLine(line, null) };
    }
    const feeLike = rawKind === "fee" || line.chargeKind === "fee";
    const ticketingFee = mb3mTicketingFeeLabel(line.label) || mb3mTicketingFeeLabel(item?.title);
    const discountFee =
      (line.amount != null && line.amount < 0) || /remise|reduction|discount/.test(foldMb3mName(line.label));
    if ((feeLike || isMb3mClientExpense(rawKind, line.label)) && ticketingFee) {
      return { line, done: ticketingFeeLine(line) };
    }
    if (feeLike && mb3mIsAgencyFeeLabel(line.label) && !ticketingFee) {
      return { line, done: agencyFeeLine(line, reference, agencyFeeRate) };
    }
    if (feeLike && discountFee) return { line, done: discountFeeLine(line) };
    const smallFee = mb3mIsSmallAgencyFee({
      label: line.label,
      title: item?.title,
      details: item?.details,
      amount: line.amount,
    });
    if ((feeLike || isMb3mClientExpense(rawKind, line.label)) && smallFee && !ticketingFee) {
      return { line, done: tourismFeeLine(line, item?.title || line.label, reference) };
    }
    if (item && readMb3mActivityOverride(item.details) === "land") {
      return { line, done: diversTerrestreLine(line, item) };
    }
    const expense = feeLike || isMb3mClientExpense(rawKind, line.label);
    const kind = expense ? "expense" : serviceKind(rawKind, item?.title || "", line.label);
    const channel = item ? mb3mSaleChannel(item) : kind === "flight" ? "amadeus" : kind === "rail" ? "amadeus" : "direct";
    const folder: FolderLine = {
      kind,
      expense,
      supplier: (item?.supplier || "").trim(),
      title: (item?.title || "").trim(),
      label: line.label,
      channel,
      iata: item ? airlineIata(item) : "",
      airline: item ? airlineName(item) : "",
      strong: null,
      inherited: null,
      fallback: null,
    };
    return { line, item, folder };
  });
  settleFolderLines(slots.flatMap((slot) => (slot.folder ? [slot.folder] : [])));
  return slots.map((slot) => {
    if (slot.done) return slot.done;
    const folder = slot.folder;
    const item = slot.item || null;
    const line = slot.line;
    if (!folder) return line;
    const pick = resolvedPick(folder);
    const activityId = pick ? chosenActivity(folder, pick) : null;
    if (!pick || activityId == null) {
      return { ...line, activityId: null, held: false, rollup: false, supplierReason: "Activité MB3M inconnue.", providerId: null };
    }
    const tickets = ticketRefs(item?.details);
    const flight = folder.kind === "flight" || folder.kind === "low_cost" || MB3M_FLIGHT_ACTIVITIES.has(activityId);
    if (folder.expense) {
      return {
        ...line,
        activityId,
        customCode: null,
        agencyProvider: false,
        providerId: pick.id,
        providerName: pick.name,
        note: mb3mPliantExpenseNote({
          itemId: item?.id || line.itemId,
          details: item?.details,
          expenseEuros: line.amount,
          debits,
        }),
        held: false,
        rollup: false,
        supplierReason: null,
        supplierWarning: null,
        chargeKind: "expense",
        refPiece: bookingRef(item) || null,
        refCommand: null,
        ticketRefs: [],
        fareScope: commissionScope(item),
        label: mb3mDossierExpenseLabel({
          title: item?.title,
          ledgerLabel: line.label,
          reference,
        }),
      };
    }
    return {
      ...line,
      activityId,
      providerId: pick.id,
      providerName: pick.name,
      supplierWarning: null,
      note: line.note,
      refPiece: lineRef(folder.kind, activityId, item, tickets),
      ticketRefs: tickets,
      refCommand: flight ? bookingRef(item) || null : null,
      fareScope: commissionScope(item),
      held: false,
      rollup: false,
      supplierReason: null,
      label: line.label,
      customCode: null,
      agencyProvider: false,
    };
  });
}

export function mb3mSupplierBlock(lines: Mb3mAccountLine[]) {
  const reasons = lines.filter((line) => line.supplierReason && !line.rollup).map((line) => line.supplierReason || "");
  return [...new Set(reasons.filter(Boolean))].join(" ") || null;
}

/** Ligne Standard : activité, uid du référentiel, et pas l’agence. Les frais 401, 12, 13 et 4 restent à l’agence. */
export function mb3mStandardGuardReason(line: Mb3mAccountLine): string | null {
  if (line.held || line.rollup || line.agencyProvider || line.customCode) return null;
  const label = (line.label || "sans libellé").trim();
  if (line.activityId == null) return `Ligne « ${label} » sans activité MB3M.`;
  if (line.purchaseMissing) {
    return `Ligne « ${label} » : prix d'achat manquant. Renseignez le prix d'achat (supplier_net_eur), ou pointez un débit Pliant.`;
  }
  if (mb3mIsAgencyProviderId(line.providerId)) return `Ligne « ${label} » : le fournisseur ne peut pas être l’agence.`;
  if (!mb3mIsVerifiedProviderId(line.providerId)) return `Ligne « ${label} » sans fournisseur MB3M.`;
  return null;
}

export function mb3mSendableLines(lines: Mb3mAccountLine[]) {
  return lines.filter((line) => mb3mDropReason(line) == null);
}

export type Mb3mDroppedLine = {
  dossier: string;
  libelle: string;
  montant: number;
  raison: string;
};

export type Mb3mSendCheck = {
  totalCrm: number;
  totalEnvoye: number;
  ecart: number;
  lignes: Mb3mDroppedLine[];
  /** L’écart n’est pas la somme des lignes listées : l’envoi est refusé. */
  bloque: boolean;
  /** Des lignes ne partent pas, et leur somme explique l’écart. L’envoi attend la confirmation. */
  confirmation: boolean;
  message: string | null;
};

function cents(value: number) {
  return Math.round(value * 100) / 100;
}

export function mb3mDropReason(line: Mb3mAccountLine): string | null {
  if (line.held) return MB3M_FLIGHT_HOLD_MESSAGE;
  if (line.rollup) return "Ligne sans prestation détaillée.";
  const guard = mb3mStandardGuardReason(line);
  if (guard) return guard;
  if (line.supplierReason) return line.supplierReason;
  if (line.activityId != null || line.customCode || line.agencyProvider) return null;
  return "Activité MB3M inconnue.";
}

function guardRefusal(raison: string) {
  return raison.startsWith("Ligne «");
}

export function mb3mDroppedLines(lines: Mb3mAccountLine[], dossier: string): Mb3mDroppedLine[] {
  return lines.flatMap((line) => {
    const raison = mb3mDropReason(line);
    if (!raison) return [];
    return [{ dossier, libelle: line.label, montant: cents(line.amount), raison }];
  });
}

function droppedDetail(lignes: Mb3mDroppedLine[]) {
  return lignes
    .map((line) => {
      const place = line.dossier ? `${line.dossier} · ` : "";
      return `${place}${line.libelle} · ${formatMoney(line.montant, "EUR")} · ${line.raison}`;
    })
    .join(" ");
}

function sendFigures(lines: Mb3mAccountLine[], lignes: Mb3mDroppedLine[]): Mb3mSendCheck {
  const totalCrm = cents(lines.reduce((sum, line) => sum + line.amount, 0));
  const totalEnvoye = cents(mb3mSendableLines(lines).reduce((sum, line) => sum + line.amount, 0));
  const explique = cents(lignes.reduce((sum, line) => sum + line.montant, 0));
  const ecart = cents(totalCrm - totalEnvoye);
  const inexplique = cents(ecart - explique);
  const refus = lignes.filter((line) => guardRefusal(line.raison));
  const bloque = refus.length > 0 || Math.abs(inexplique) > 0.005;
  const confirmation = !bloque && lignes.length > 0;
  const detail = droppedDetail(lignes);
  const message = refus.length
    ? ["Envoi refusé.", ...refus.map((line) => line.raison)].join(" ")
    : bloque
    ? [
        `Envoi bloqué. Le total envoyé (${formatMoney(totalEnvoye, "EUR")}) diffère du total CRM (${formatMoney(totalCrm, "EUR")}).`,
        `Écart : ${formatMoney(ecart, "EUR")}.`,
        `Écart inexpliqué : ${formatMoney(inexplique, "EUR")}.`,
        detail ? `Détail : ${detail}` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : confirmation
      ? [
          `Ces lignes ne seront pas envoyées. Le total MB3M sera ${formatMoney(totalEnvoye, "EUR")} au lieu de ${formatMoney(totalCrm, "EUR")}.`,
          detail ? `Détail : ${detail}` : "",
        ]
          .filter(Boolean)
          .join(" ")
      : null;
  return { totalCrm, totalEnvoye, ecart, lignes, bloque, confirmation, message };
}

/** Totaux du dossier. Une ligne absente de l’envoi est listée, avec son montant et sa raison. */
export function mb3mSendCheck(lines: Mb3mAccountLine[], dossier = ""): Mb3mSendCheck {
  return sendFigures(lines, mb3mDroppedLines(lines, dossier));
}

export function mb3mGroupedSendCheck(groups: { reference: string; lines: Mb3mAccountLine[] }[]): Mb3mSendCheck {
  const lignes = groups.flatMap((group) => mb3mDroppedLines(group.lines, group.reference));
  return sendFigures(
    groups.flatMap((group) => group.lines),
    lignes
  );
}

export class Mb3mSendBlocked extends Mb3mError {
  readonly check: Mb3mSendCheck;
  constructor(check: Mb3mSendCheck) {
    super(check.message || "Le total envoyé diffère du total CRM.", 0);
    this.name = "Mb3mSendBlocked";
    this.check = check;
  }
}

export function assertMb3mSend(check: Mb3mSendCheck, acceptDropped: boolean) {
  if (check.bloque || (check.confirmation && !acceptDropped)) throw new Mb3mSendBlocked(check);
  return check;
}

/** Le total des lignes SOAP (net + marge) doit égaler le total des lignes envoyables. */
export function mb3mSoapAmountGap(
  account: Mb3mAccountLine[],
  soap: { netPriceTotal?: number | null; marginUnit?: number | null }[]
) {
  const wanted = cents(mb3mSendableLines(account).reduce((sum, line) => sum + line.amount, 0));
  const sent = cents(soap.reduce((sum, line) => sum + (Number(line.netPriceTotal) || 0) + (Number(line.marginUnit) || 0), 0));
  return cents(wanted - sent);
}

export function assertMb3mSoapTotal(
  account: Mb3mAccountLine[],
  soap: { netPriceTotal?: number | null; marginUnit?: number | null }[],
  dossier = ""
) {
  const gap = mb3mSoapAmountGap(account, soap);
  if (Math.abs(gap) <= 0.005) return;
  const totalCrm = cents(account.reduce((sum, line) => sum + line.amount, 0));
  const totalEnvoye = cents(soap.reduce((sum, line) => sum + (Number(line.netPriceTotal) || 0) + (Number(line.marginUnit) || 0), 0));
  const lignes = mb3mDroppedLines(account, dossier);
  const detail = droppedDetail(lignes);
  throw new Mb3mSendBlocked({
    totalCrm,
    totalEnvoye,
    ecart: cents(totalCrm - totalEnvoye),
    lignes,
    bloque: true,
    confirmation: false,
    message: [
      `Envoi bloqué. Le total envoyé (${formatMoney(totalEnvoye, "EUR")}) diffère du total CRM (${formatMoney(totalCrm, "EUR")}).`,
      `Écart : ${formatMoney(cents(totalCrm - totalEnvoye), "EUR")}.`,
      `Écart inexpliqué : ${formatMoney(gap, "EUR")}.`,
      detail ? `Détail : ${detail}` : "",
    ]
      .filter(Boolean)
      .join(" "),
  });
}

export function mb3mInvoiceNotice(lines: Mb3mAccountLine[]) {
  return lines.some((line) => line.held) ? MB3M_FLIGHT_HOLD_MESSAGE : null;
}

/** Fournisseurs absents du catalogue MB3M : avertissement, la facture n’est pas bloquée. */
export function mb3mSupplierWarnings(lines: Mb3mAccountLine[]) {
  const reasons = lines.filter((line) => line.supplierWarning && !line.rollup).map((line) => line.supplierWarning || "");
  const unique = [...new Set(reasons.filter(Boolean))];
  if (!unique.length) return null;
  const held = lines.some((line) => line.supplierWarning && line.held);
  const sent = lines.some((line) => line.supplierWarning && !line.held);
  const tail = [
    sent ? "Sans ProviderId : aucun fournisseur n’est créé, et la ligne ne porte pas de note." : "",
    held && !sent ? "La ligne est retenue : rien n’est envoyé à MB3M pour elle." : "",
  ].filter(Boolean);
  return [...unique, ...tail].join(" ");
}

export function mb3mInvoiceRefCommand(dossierRef: string, lines: Mb3mLine[]) {
  const commands = [...new Set(lines.map((line) => (line.refCommand || "").trim()).filter(Boolean))];
  if (commands.length === 1 && lines.some((line) => line.activityId != null && MB3M_FLIGHT_ACTIVITIES.has(line.activityId))) {
    return commands[0];
  }
  return dossierRef;
}

/** Ligne SOAP. Les frais d’agence sont Custom, sans marge. Les vols partent avec la commission fixe de 1 €, sans CommissionId, seulement si le drapeau est ouvert. Le train et le maritime partent toujours en 22. */
export function mb3mConformInvoiceLine(line: Mb3mAccountLine, minNet: number): Mb3mLine {
  if (line.customCode) {
    const amount = Math.round(line.amount * 100) / 100;
    const keepLabel = line.label.startsWith("Frais agence");
    return {
      label: keepLabel ? line.label : mb3mFeeLabel(line.customCode, line.label),
      quantity: 1,
      netPriceUnit: amount,
      netPriceTotal: amount,
      type: "Custom",
      customType: { complementary: line.customCode, lineType: 4 },
      providerRole: "agency",
      marginUnit: null,
      note:
        line.customCode === MB3M_CLIENT_FEE_CODE && isMb3mPliantNote(line.note) ? (line.note || "").trim() : null,
    };
  }
  void minNet;
  const raw = line.margin == null || !Number.isFinite(line.margin) ? null : line.margin;
  const net = raw == null ? line.amount : Math.round((line.amount - raw) * 100) / 100;
  return {
    label: line.label,
    quantity: 1,
    netPriceUnit: net,
    netPriceTotal: net,
    activityId: mb3mPrestationActivityId(line.activityId),
    type: "Standard",
    marginUnit: raw,
    note: isMb3mPliantNote(line.note) ? (line.note || "").trim() : null,
    providerId: line.providerId ?? null,
    providerRole: "supplier",
    refPiece: line.refPiece ?? null,
    refCommand: line.refCommand ?? null,
    commissionId: mb3mCommissionIdForSend(line.activityId, line.fareScope || "international"),
  };
}

/** Une ligne par billet (10 chiffres) quand la billetterie part. Le dernier centime reste sur la dernière ligne. */
export function mb3mSoapLines(lines: Mb3mAccountLine[], minNet: number): Mb3mLine[] {
  return mb3mSendableLines(lines).flatMap((line) => {
    const tickets = line.ticketRefs || [];
    const base = mb3mConformInvoiceLine(line, minNet);
    if (!mb3mFlightLinesEnabled() || tickets.length < 2 || line.activityId == null || !MB3M_FLIGHT_ACTIVITIES.has(line.activityId)) {
      return [base];
    }
    const count = tickets.length;
    return tickets.map((ticket, index) => {
      const share = (value: number) => {
        const cents = Math.round(value * 100);
        const part = Math.trunc(cents / count);
        const extra = index === count - 1 ? cents - part * count : 0;
        return (part + extra) / 100;
      };
      const net = share(base.netPriceUnit);
      const margin = base.marginUnit == null ? null : share(base.marginUnit);
      return { ...base, refPiece: ticket, netPriceUnit: net, netPriceTotal: net, marginUnit: margin };
    });
  });
}

export function mb3mSupplierAlertMail(input: { reference: string; bookingId: string; reason: string }) {
  const reference = input.reference.trim() || "dossier";
  const reason = input.reason.replace(/\s+/g, " ").trim().slice(0, 500);
  const href = `${siteConfig.url}/admin/reservations/${input.bookingId}`;
  const subject = `MB3M · fournisseur introuvable · ${reference}`.slice(0, 140);
  const intro = `La facture du dossier ${reference} n’a pas été créée : un fournisseur manque dans MB3M.`;
  const safeReason = reason.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = agencyEmailHtml({
    title: "Fournisseur MB3M",
    preheader: intro,
    bodyHtml: `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;color:#0B192C">${intro}</p><p style="margin:0;font-size:15px;line-height:1.5;color:#0B192C">${safeReason}</p>`,
    ctaLabel: "Ouvrir le dossier",
    ctaHref: href,
    footnote: "Aucun fournisseur n’a été créé dans MB3M.",
  });
  const text = [subject, intro, reason, href, "Aucun fournisseur n’a été créé dans MB3M."].join("\n");
  return { to: MB3M_SUPPLIER_ALERT_EMAIL, subject, html, text };
}

export function mb3mAccountSyncCanSend(lines: Mb3mAccountLine[]) {
  const sendable = lines.filter((line) => !line.held && !line.rollup);
  if (!sendable.length) return false;
  return sendable.every(
    (line) => line.agencyProvider || Boolean(line.providerId) || (Boolean(line.providerName) && !line.supplierReason)
  );
}

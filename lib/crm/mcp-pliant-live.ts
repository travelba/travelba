import { currentMcpAccess } from "./mcp-auth";
import { McpWriteError } from "./mcp-write";
import { parseEurosToCents } from "./hotel-arrival";
import {
  pliantCardLive,
  pliantGeneralTransactionLimit,
  pliantHolderId,
  pliantHolderName,
  pliantLimitFrequency,
  type PliantCardLive,
  type PliantLimitFrequency,
} from "./pliant-tx";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_CAP = 50;

export type PliantDossierLink = {
  pliant_card_id: string;
  dossier_id: string;
  reference: string | null;
};

export type PliantLiveCard = PliantCardLive & {
  hors_dossier: boolean;
  dossier_id: string | null;
  reference: string | null;
};

export type PliantLiveEffects = {
  configured?: () => boolean;
  directory?: () => Promise<{ cards: unknown[]; holders: unknown[] }>;
  read?: (cardId: string) => Promise<unknown>;
  links?: (cardIds: string[]) => Promise<PliantDossierLink[]>;
  changeLimit?: (
    cardId: string,
    input: {
      limitCents: number;
      transactionLimitCents: number;
      currency: string;
      frequency: PliantLimitFrequency;
      count: number | null;
    }
  ) => Promise<unknown>;
  remember?: (cardId: string, limitCents: number, transactionLimitCents: number, currency: string) => Promise<void>;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function confirmed(input: Record<string, unknown>) {
  if (input.confirmer === true) return true;
  if (input.confirmer == null || input.confirmer === false) return false;
  throw new McpWriteError("confirmer est vrai ou faux.");
}

function eurosOf(value: unknown) {
  const raw = typeof value === "number" ? String(value) : text(value);
  const cents = parseEurosToCents(raw);
  if (cents == null || cents <= 0) throw new McpWriteError("Indiquez un plafond en euros.");
  return { raw, cents };
}

function last4Of(value: unknown) {
  const raw = text(value).replace(/\D/g, "");
  if (!raw) return "";
  if (!/^\d{4}$/.test(raw)) throw new McpWriteError("Indiquez les quatre derniers chiffres.");
  return raw;
}

function cardKey(input: Record<string, unknown>) {
  return text(input.pliant_card_id) || text(input.carte_id);
}

function assertPliantAccess() {
  const access = currentMcpAccess();
  if (access.cards === true || access.cards_create === true || access.cards_read === true) return;
  throw new McpWriteError("Cet assistant n’est pas autorisé à lire une carte.");
}

function liveEffects(): Required<PliantLiveEffects> {
  return {
    configured: () => true,
    directory: async () => {
      const { fetchPliantCardDirectory, pliantConfigured } = await import("./pliant");
      if (!pliantConfigured()) throw new McpWriteError("Pliant n’est pas branché.");
      return fetchPliantCardDirectory();
    },
    read: async (cardId) => {
      const { pliantConfigured, readPliantCardRecord } = await import("./pliant");
      if (!pliantConfigured()) throw new McpWriteError("Pliant n’est pas branché.");
      return readPliantCardRecord(cardId);
    },
    links: (cardIds) => loadDossierLinks(cardIds),
    changeLimit: async (cardId, input) => {
      const { pliantConfigured, setPliantGeneralCardLimit } = await import("./pliant");
      if (!pliantConfigured()) throw new McpWriteError("Pliant n’est pas branché.");
      return setPliantGeneralCardLimit(cardId, {
        limit: { value: input.limitCents, currency: input.currency },
        transactionLimit: { value: input.transactionLimitCents, currency: input.currency },
        frequency: input.frequency,
        count: input.count,
      });
    },
    remember: async (cardId, limitCents, transactionLimitCents, currency) => {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const admin = createServiceClient();
      const { data } = await admin.from("crm_pliant_cards").select("pliant_card_id, booking_id").eq("pliant_card_id", cardId).maybeSingle();
      const row = data as { pliant_card_id?: string; booking_id?: string | null } | null;
      if (!row?.pliant_card_id || row.booking_id) return;
      const { rememberPliantCard } = await import("./pliant-card-run");
      await rememberPliantCard(admin, {
        pliant_card_id: cardId,
        limit_cents: limitCents,
        currency,
        limit_manual: true,
        transaction_limit_cents: transactionLimitCents,
      });
    },
  };
}

function mergeEffects(effects?: PliantLiveEffects): Required<PliantLiveEffects> {
  const live = liveEffects();
  return {
    configured: effects?.configured ?? live.configured,
    directory: effects?.directory ?? live.directory,
    read: effects?.read ?? live.read,
    links: effects?.links ?? live.links,
    changeLimit: effects?.changeLimit ?? live.changeLimit,
    remember: effects?.remember ?? live.remember,
  };
}

async function loadDossierLinks(cardIds: string[]): Promise<PliantDossierLink[]> {
  const ids = [...new Set(cardIds.filter(Boolean))];
  if (!ids.length) return [];
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const admin = createServiceClient();
  const links: { pliant_card_id: string; booking_id: string }[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const slice = ids.slice(index, index + 100);
    const [bookingCards, registry, arrivals] = await Promise.all([
      admin.from("crm_booking_cards").select("pliant_card_id, booking_id").in("pliant_card_id", slice),
      admin.from("crm_pliant_cards").select("pliant_card_id, booking_id").in("pliant_card_id", slice).not("booking_id", "is", null),
      admin.from("crm_hotel_arrivals").select("pliant_card_id, booking_id").in("pliant_card_id", slice),
    ]);
    for (const row of [
      ...((bookingCards.data || []) as { pliant_card_id?: string | null; booking_id?: string | null }[]),
      ...((registry.data || []) as { pliant_card_id?: string | null; booking_id?: string | null }[]),
      ...((arrivals.data || []) as { pliant_card_id?: string | null; booking_id?: string | null }[]),
    ]) {
      if (row.pliant_card_id && row.booking_id) links.push({ pliant_card_id: row.pliant_card_id, booking_id: row.booking_id });
    }
  }
  const bookingIds = [...new Set(links.map((row) => row.booking_id))];
  const references = new Map<string, string | null>();
  for (let index = 0; index < bookingIds.length; index += 100) {
    const { data } = await admin.from("crm_bookings").select("id, reference").in("id", bookingIds.slice(index, index + 100));
    for (const row of (data || []) as { id: string; reference: string | null }[]) references.set(row.id, row.reference);
  }
  const seen = new Set<string>();
  const out: PliantDossierLink[] = [];
  for (const link of links) {
    if (seen.has(link.pliant_card_id)) continue;
    seen.add(link.pliant_card_id);
    out.push({
      pliant_card_id: link.pliant_card_id,
      dossier_id: link.booking_id,
      reference: references.get(link.booking_id) || null,
    });
  }
  return out;
}

function holderMap(holders: unknown[]) {
  const map = new Map<string, string>();
  for (const holder of holders) {
    const id = pliantHolderId(holder);
    const name = pliantHolderName(holder);
    if (id && name) map.set(id, name);
  }
  return map;
}

function withDossier(card: PliantCardLive, links: Map<string, PliantDossierLink>): PliantLiveCard {
  const link = card.pliant_card_id ? links.get(card.pliant_card_id) : undefined;
  return {
    ...card,
    hors_dossier: !link,
    dossier_id: link?.dossier_id || null,
    reference: link?.reference || null,
  };
}

function matchesFilters(card: PliantLiveCard, input: Record<string, unknown>) {
  const last4 = last4Of(input.last4);
  const label = text(input.label).toLocaleLowerCase("fr");
  const status = text(input.statut).toUpperCase();
  const id = cardKey(input);
  if (id && card.pliant_card_id !== id) return false;
  if (last4 && card.fin !== last4) return false;
  if (label && !(card.libelle || "").toLocaleLowerCase("fr").includes(label)) return false;
  if (status && (card.statut || "").toUpperCase() !== status) return false;
  return true;
}

async function hydrateCard(
  raw: unknown,
  holders: Map<string, string>,
  effects: Required<PliantLiveEffects>
): Promise<PliantCardLive> {
  const face = pliantCardLive(raw);
  const id = face.pliant_card_id;
  let detail = raw;
  if (id) {
    try {
      detail = await effects.read(id);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message.startsWith("Pliant") || message.includes("branché")) throw err instanceof McpWriteError ? err : new McpWriteError(message || "Pliant n’a pas renvoyé la carte.");
      throw new McpWriteError("Pliant n’a pas renvoyé la carte.");
    }
  }
  const parsed = pliantCardLive(detail);
  const live = pliantCardLive(detail, holders.get(parsed.cardholder_id || "") || face.titulaire);
  if (!live.pliant_card_id) live.pliant_card_id = id;
  if (!live.libelle) live.libelle = face.libelle;
  if (!live.fin) live.fin = face.fin;
  if (!live.statut) live.statut = face.statut;
  return live;
}

async function cardsFromDirectory(input: Record<string, unknown>, effects: Required<PliantLiveEffects>) {
  const id = cardKey(input);
  const directory = await effects.directory();
  const holders = holderMap(directory.holders);
  if (id && UUID.test(id) && !text(input.last4) && !text(input.label) && !text(input.statut)) {
    const listed = directory.cards.find((card) => pliantCardLive(card).pliant_card_id === id) || { cardId: id };
    const live = await hydrateCard(listed, holders, effects);
    if (!live.pliant_card_id) live.pliant_card_id = id;
    return { cards: [live], truncated: false };
  }
  const filtered = directory.cards.filter((card) => {
    const face = pliantCardLive(card, holders.get(pliantCardLive(card).cardholder_id || ""));
    return matchesFilters({ ...face, hors_dossier: true, dossier_id: null, reference: null }, input);
  });
  const hydrated: PliantCardLive[] = [];
  for (const raw of filtered.slice(0, LIST_CAP)) {
    hydrated.push(await hydrateCard(raw, holders, effects));
  }
  return { cards: hydrated, truncated: filtered.length > LIST_CAP };
}

async function attachLinks(cards: PliantCardLive[], effects: Required<PliantLiveEffects>) {
  const ids = cards.map((card) => card.pliant_card_id).filter((id): id is string => Boolean(id));
  const links = new Map((await effects.links(ids)).map((row) => [row.pliant_card_id, row]));
  return cards.map((card) => withDossier(card, links));
}

function publicCard(card: PliantLiveCard) {
  const { cardholder_id: _holder, ...rest } = card;
  return rest;
}

/** Liste ou lit les cartes Pliant en direct. Aucun numéro complet. */
export async function listerCartesPliant(input: Record<string, unknown>, effects?: PliantLiveEffects) {
  assertPliantAccess();
  const ops = mergeEffects(effects);
  if (ops.configured() === false) throw new McpWriteError("Pliant n’est pas branché.");
  let listed: { cards: PliantCardLive[]; truncated: boolean };
  try {
    listed = await cardsFromDirectory(input, ops);
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    const message = err instanceof Error ? err.message : "";
    throw new McpWriteError(message.startsWith("Pliant") ? message : "Pliant n’a pas renvoyé les cartes.");
  }
  const linked = await attachLinks(listed.cards, ops);
  const filtered = linked.filter((card) => matchesFilters(card, input));
  if (cardKey(input) && !filtered.length) throw new McpWriteError("Carte introuvable.");
  return {
    cartes: filtered.map(publicCard),
    nombre: filtered.length,
    tronque: listed.truncated,
  };
}

async function resolveGeneralCard(input: Record<string, unknown>, effects: Required<PliantLiveEffects>) {
  const id = cardKey(input);
  const last4 = last4Of(input.last4);
  if (!id && !last4) throw new McpWriteError("Indiquez carte_id, pliant_card_id ou last4.");
  const listed = await listerCartesPliant(
    {
      ...(id ? { carte_id: id } : {}),
      ...(last4 ? { last4 } : {}),
    },
    effects
  );
  const cards = listed.cartes;
  if (!cards.length) throw new McpWriteError("Carte introuvable.");
  if (cards.length > 1) {
    const names = cards.map((card) => `${card.libelle || "carte"} ••••${card.fin || "????"}`).join(", ");
    throw new McpWriteError(`Plusieurs cartes : ${names}. Indiquez carte_id.`);
  }
  return cards[0];
}

function previewGeneral(card: Omit<PliantLiveCard, "cardholder_id">, nextCents: number, nextTransaction: number) {
  return {
    envoye: false,
    ecrit: false,
    apercu: true,
    verifie: false,
    action: "plafond" as const,
    hors_dossier: card.hors_dossier,
    dossier_id: card.dossier_id,
    reference: card.reference,
    pliant_card_id: card.pliant_card_id,
    carte_id: card.pliant_card_id,
    libelle: card.libelle,
    fin: card.fin,
    titulaire: card.titulaire,
    statut: card.statut,
    plafond_euros: card.plafond_euros,
    plafond_nouveau: nextCents / 100,
    montant_transaction: card.montant_transaction_euros,
    montant_transaction_nouveau: nextTransaction / 100,
    consomme_euros: card.consomme_euros,
    disponible_euros: card.disponible_euros,
    devise: card.devise || "EUR",
    periode: card.periode,
    periode_fin: card.periode_fin,
    renouvellement: card.renouvellement,
  };
}

/** Change le plafond d’une carte hors dossier. La période lue n’est pas changée. */
export async function modifierPlafondPliantHorsDossier(input: Record<string, unknown>, effects?: PliantLiveEffects) {
  assertPliantAccess();
  const ops = mergeEffects(effects);
  const card = await resolveGeneralCard(input, ops);
  if (!card.hors_dossier) {
    throw new McpWriteError("Cette carte est rattachée à un dossier. Indiquez le dossier.");
  }
  const status = (card.statut || "").toUpperCase();
  if (status.startsWith("TERMINATED")) throw new McpWriteError("Cette carte est déjà supprimée.");
  const frequency = pliantLimitFrequency(card.periode);
  if (!frequency) throw new McpWriteError("Pliant n’a pas indiqué la période du plafond.");
  if (card.plafond_centimes == null) throw new McpWriteError("Pliant n’a pas renvoyé le plafond actuel.");
  const euros = eurosOf(input.plafond);
  const nextTransaction = pliantGeneralTransactionLimit(card.plafond_centimes, card.montant_transaction_centimes, euros.cents);
  const body = previewGeneral(card, euros.cents, nextTransaction);
  if (!confirmed(input)) return body;
  const currency = card.devise || "EUR";
  try {
    await ops.changeLimit(card.pliant_card_id || "", {
      limitCents: euros.cents,
      transactionLimitCents: nextTransaction,
      currency,
      frequency,
      count: card.max_transactions,
    });
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    const message = err instanceof Error ? err.message : "";
    const clear = message.startsWith("Pliant") || message.startsWith("Le plafond est chez Pliant");
    throw new McpWriteError(clear ? message : "Pliant n’a pas modifié le plafond.");
  }
  let verified: PliantLiveCard;
  try {
    const detail = await ops.read(card.pliant_card_id || "");
    const live = pliantCardLive(detail, card.titulaire);
    verified = { ...card, ...live, hors_dossier: true, dossier_id: null, reference: null };
  } catch (err) {
    if (err instanceof McpWriteError) throw err;
    throw new McpWriteError("Pliant n’a pas confirmé le nouveau plafond.");
  }
  if (verified.plafond_centimes !== euros.cents || verified.montant_transaction_centimes !== nextTransaction || verified.periode !== frequency) {
    throw new McpWriteError(
      `Pliant n’a pas appliqué le nouveau plafond. Plafond relu : ${verified.plafond_euros ?? "illisible"} €. Période relue : ${verified.periode || "illisible"}.`
    );
  }
  try {
    await ops.remember(card.pliant_card_id || "", euros.cents, nextTransaction, currency);
  } catch {
    // Le plafond est chez Pliant. Le registre hors dossier n’est pas obligatoire.
  }
  return {
    ...body,
    envoye: true,
    ecrit: true,
    apercu: false,
    plafond_euros: verified.plafond_euros,
    montant_transaction: verified.montant_transaction_euros,
    consomme_euros: verified.consomme_euros,
    disponible_euros: verified.disponible_euros,
    periode: verified.periode,
    statut: verified.statut,
    verifie: true,
  };
}

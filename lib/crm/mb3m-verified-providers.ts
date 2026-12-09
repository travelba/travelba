/**
 * Seule source des ProviderId envoyés à MB3M.
 * La table est `mb3m-verified-providers.json` : export Fournisseur du compte TBA
 * (Thomas Bolon), ContactId = Uid API, Name. 237 fournisseurs, plus RATEHAWK créé le 25/11/2026.
 * L’ancien export `mb3m-providers.ts` ne fournit aucun Uid. Aucun fournisseur n’est créé.
 * Un code IATA (AF) retrouve le nom de la compagnie dans cette table.
 */
import { MB3M_AIRLINE_PROVIDERS, MB3M_PROVIDERS } from "@/lib/crm/mb3m-providers";
import providers from "@/lib/crm/mb3m-verified-providers.json";

export type Mb3mVerifiedProvider = { id: string; name: string; account: boolean };

export const MB3M_VERIFIED_PROVIDERS: readonly Mb3mVerifiedProvider[] = providers;

function foldVerifiedName(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const idByFoldedName = new Map<string, string>();
for (const row of MB3M_VERIFIED_PROVIDERS) {
  const key = foldVerifiedName(row.name);
  const current = idByFoldedName.get(key);
  if (!current || row.account) idByFoldedName.set(key, row.id);
}

const oldNameById = new Map(MB3M_PROVIDERS.map((row) => [row.id, row.name]));
/** Code IATA → Uid TBA, quand le nom de la compagnie est dans le référentiel. */
const idByIata = new Map<string, string>();
for (const [iata, oldId] of Object.entries(MB3M_AIRLINE_PROVIDERS)) {
  const name = oldNameById.get(oldId);
  const id = name ? idByFoldedName.get(foldVerifiedName(name)) : undefined;
  if (id) idByIata.set(iata.toLowerCase(), id);
}

/** Uid du référentiel TBA, ou null. Nom sans casse ni accent, ou code IATA. Un homonyme avec compte comptable l’emporte. */
export function mb3mVerifiedProviderId(name: string | null | undefined) {
  const key = foldVerifiedName(name);
  if (!key) return null;
  const named = idByFoldedName.get(key);
  if (named) return named;
  if (/^[a-z0-9]{2}$/.test(key)) return idByIata.get(key) ?? null;
  return null;
}

/** Travel Business Agency. MB3M la pose quand `<ProviderId>` manque. Interdite sur une ligne Standard. */
export const MB3M_AGENCY_PROVIDER_ID = "ba3e9d2d-c2a5-4872-b5d2-99e74b483831";

const verifiedIds = new Set(MB3M_VERIFIED_PROVIDERS.map((row) => row.id.toLowerCase()));
const nameById = new Map(MB3M_VERIFIED_PROVIDERS.map((row) => [row.id.toLowerCase(), row.name]));

/** Banques, cartes et regroupements : pas un fournisseur de prestation. */
const EXCLUDED_FOLDED = new Set([
  "pliant",
  "revolut",
  "bnp",
  "banque qonto",
  "groupement bsp",
  "travel business agency",
  "trip",
]);

/** Seaux génériques : seulement si le champ fournisseur est exactement ce nom, pas dans un libellé. */
const GENERIC_FOLDED = new Set(["divers terrestre", "hotel divers", "transfert"]);

function excludedFolded(name: string) {
  return EXCLUDED_FOLDED.has(name) || name.startsWith("banque ");
}

export function mb3mIsVerifiedProviderId(id: string | null | undefined) {
  const key = (id || "").trim().toLowerCase();
  return Boolean(key && verifiedIds.has(key));
}

export function mb3mVerifiedProviderName(id: string | null | undefined) {
  return nameById.get((id || "").trim().toLowerCase()) || null;
}

export function mb3mIsAgencyProviderId(id: string | null | undefined) {
  return (id || "").trim().toLowerCase() === MB3M_AGENCY_PROVIDER_ID;
}

function providerHit(id: string) {
  const name = nameById.get(id.toLowerCase());
  if (!name || excludedFolded(foldVerifiedName(name))) return null;
  return { id, name };
}

/**
 * Nom du référentiel contenu dans le texte (mot entier, le plus long).
 * Un nom tronqué du catalogue (« THAI AIRWAYS INTERNATION ») couvre la suite du mot.
 * Un libellé plus court (« EL AL ») couvre le fournisseur qui commence par ce libellé, s’il n’y en a qu’un.
 */
export function mb3mVerifiedProviderInText(text: string | null | undefined) {
  const folded = foldVerifiedName(text);
  if (!folded) return null;
  const padded = ` ${folded} `;
  const best = { id: "", name: "", len: 0 };
  const consider = (id: string, len: number) => {
    const hit = providerHit(id);
    if (!hit || len <= best.len) return;
    best.id = hit.id;
    best.name = hit.name;
    best.len = len;
  };
  for (const row of MB3M_VERIFIED_PROVIDERS) {
    const key = foldVerifiedName(row.name);
    if (key.length < 4 || excludedFolded(key) || GENERIC_FOLDED.has(key)) continue;
    const needle = ` ${key}`;
    let from = 0;
    while (from < padded.length) {
      const at = padded.indexOf(needle, from);
      if (at < 0) break;
      const next = padded[at + needle.length] ?? " ";
      if (next === " " || (key.length >= 12 && /[a-z0-9]/.test(next))) {
        consider(row.id, key.length);
        break;
      }
      from = at + needle.length;
    }
  }
  const words = folded.split(" ").filter(Boolean);
  for (let size = 2; size <= Math.min(6, words.length); size += 1) {
    for (let index = 0; index + size <= words.length; index += 1) {
      const phrase = words.slice(index, index + size).join(" ");
      if (phrase.length < 5) continue;
      const hits = MB3M_VERIFIED_PROVIDERS.filter((row) => {
        const key = foldVerifiedName(row.name);
        return !excludedFolded(key) && !GENERIC_FOLDED.has(key) && key.startsWith(`${phrase} `);
      });
      if (hits.length === 1) consider(hits[0].id, phrase.length);
    }
  }
  return best.len > 0 ? { id: best.id, name: best.name } : null;
}

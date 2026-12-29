import type { SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { isIsoDate } from "@/lib/crm/admin-schemas";
import { resolveNationality } from "@/lib/crm/countries";
import { customerEmailError, normalizeCustomerEmail } from "@/lib/crm/customer-email";
import { emptyToNull, greetingGivenName } from "@/lib/crm/identity";
import { loyaltyProgramKey, mergeLoyaltyEntries, type LoyaltyKey, type LoyaltyMap } from "@/lib/crm/loyalty";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { storedCompanionPhone } from "@/lib/crm/trip-share";
import { enforcePassportArchive } from "@/lib/crm/passport-archive";
import { insertTravelDocument } from "@/lib/crm/travel-document-write";
import {
  companionAttachPlan,
  renameTravelerOnCard,
  travelerPartyKey,
  type AttachCompanion,
} from "@/lib/crm/traveler-identity";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TravelerUpdateScope = {
  /** Le voyageur doit appartenir à ce client. */
  customerId?: string | null;
  /** Séjours autorisés. Absent : tous les séjours du client. */
  bookingIds?: string[] | null;
  /** Le concierge n’écrit ni date de naissance, ni passeport, ni MRZ. */
  concierge?: boolean;
};

type Admin = SupabaseClient;

function client(admin?: Admin) {
  if (admin) return admin;
  if (typeof globalThis.WebSocket !== "function") {
    globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
  }
  return createServiceClient();
}

function uuid(value: unknown, label: string) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(id)) throw new McpWriteError(`${label} invalide.`);
  return id;
}

function optionalId(value: unknown, label: string) {
  if (value == null || value === "") return "";
  return uuid(value, label);
}

function optionalText(value: unknown, label: string, max: number) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new McpWriteError(`${label} invalide.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new McpWriteError(`${label} : ${max} caractères maximum.`);
  return trimmed;
}

function phoneOf(value: unknown) {
  if (value == null || value === "") return null;
  const stored = storedCompanionPhone(value);
  if (!stored.ok || !stored.phone) throw new McpWriteError("Téléphone invalide.");
  return stored.phone;
}

function emailOf(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new McpWriteError("E-mail invalide.");
  const email = normalizeCustomerEmail(value);
  const error = customerEmailError(email);
  if (error) throw new McpWriteError(error);
  return email;
}

function birthOf(value: unknown, label = "Date de naissance") {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !isIsoDate(value.trim())) {
    throw new McpWriteError(`${label} : AAAA-MM-JJ.`);
  }
  return value.trim();
}

function sexOf(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new McpWriteError("Sexe invalide (M, F ou X).");
  const key = value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\./g, "");
  if (!key) return null;
  if (["m", "h", "homme", "monsieur", "mr"].includes(key)) return "M";
  if (["f", "femme", "madame", "mme"].includes(key)) return "F";
  if (["x", "autre"].includes(key)) return "X";
  throw new McpWriteError("Sexe invalide (M, F ou X).");
}

function programOf(value: unknown): LoyaltyKey | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new McpWriteError("Programme inconnu.");
  const found = loyaltyProgramKey(value);
  if (!found) throw new McpWriteError("Programme inconnu.");
  return found;
}

type TravelerRow = {
  id: string;
  booking_id: string;
  companion_id: string | null;
  is_account_holder: boolean;
  first_name: string | null;
  last_name: string | null;
};

type PersonRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  usage_name?: string | null;
  phone?: string | null;
  email?: string | null;
  birth_date?: string | null;
  sex?: string | null;
  nationality?: string | null;
  relationship?: string | null;
  loyalty?: LoyaltyMap | null;
  flying_blue?: string | null;
};

const TRAVELER_BASE = "id, booking_id, companion_id, is_account_holder, first_name, last_name";
const TRAVELER_EXTRA = "usage_name, birth_date, place_of_birth, sex, nationality";
const IDENTITY_COLUMNS = ["usage_name", "birth_date", "place_of_birth", "sex", "nationality"];

type StayTraveler = TravelerRow & {
  usage_name?: string | null;
  birth_date?: string | null;
  place_of_birth?: string | null;
  sex?: string | null;
  nationality?: string | null;
};

type PassportBrief = {
  id: string;
  companion_id: string | null;
  traveler_id: string | null;
  booking_id: string | null;
  issuing_country: string | null;
};

/**
 * Met à jour le voyageur déjà sur le dossier, par `voyageur_id`
 * (`crm_booking_travelers.id`). Un voyageur sans compagnon se corrige ici :
 * prénoms, nom, naissance, lieu, sexe, nationalité, passeport. Les cartes
 * du séjour suivent. Le téléphone et la naissance du titulaire restent sur
 * sa fiche. L’e-mail d’un accompagnateur est un contact : il n’ouvre pas de
 * compte. L’e-mail du titulaire ne change pas ici. Le numéro de passeport
 * n’est pas renvoyé.
 */
export async function updateVoyageur(input: Record<string, unknown>, admin?: Admin, scope?: TravelerUpdateScope) {
  const voyageurId = uuid(input.voyageur_id, "Voyageur");
  const dossierId = optionalId(input.dossier_id, "Dossier");
  const reference = optionalText(input.reference, "Référence", 80);
  const phone = phoneOf(input.telephone);
  const email = emailOf(input.email);
  const concierge = scope?.concierge === true;
  const birth = concierge ? null : birthOf(input.date_naissance);
  const sex = sexOf(input.sexe ?? input.civilite);
  const nationality = concierge || input.nationalite == null || input.nationalite === "" ? null : nationalityOf(input.nationalite);
  const prenoms = optionalText(input.prenoms, "Prénoms", 120);
  const nom = optionalText(input.nom, "Nom", 80);
  const usage = optionalText(input.nom_usage, "Nom d’usage", 80);
  const place = concierge ? null : optionalText(input.lieu_naissance, "Lieu de naissance", 120);
  const relationship = optionalText(input.lien, "Lien", 40);
  const program = programOf(input.programme);
  const loyaltyNumber = optionalText(input.numero_fidelite, "Numéro de fidélité", 40);
  const booklet = concierge ? null : passportFields(input);
  const askedCompanion = optionalId(input.compagnon_id, "Compagnon");
  const nouveau = input.nouveau === true;
  const detacher = input.detacher_titulaire === true;
  const rattacher = !detacher && (input.rattacher_fiche === true || nouveau || Boolean(askedCompanion));
  if (program && !loyaltyNumber) throw new McpWriteError("Indiquez le numéro du programme.");
  if (!program && loyaltyNumber) throw new McpWriteError("Indiquez le programme.");
  const ficheFields = [phone, email, relationship, program].some(Boolean);
  const touched = [phone, email, birth, sex, nationality, prenoms, nom, usage, place, relationship, program, booklet, rattacher, detacher].some(
    Boolean
  );
  if (!touched) throw new McpWriteError("Indiquez ce qu’il faut modifier.");

  const db = client(admin);
  const loaded = await loadTraveler(db, voyageurId);
  const traveler = loaded.row;
  const { data: bookingRow, error: bookingError } = await db
    .from("crm_bookings")
    .select("id, reference, customer_id")
    .eq("id", traveler.booking_id)
    .maybeSingle();
  if (bookingError || !bookingRow) throw new McpWriteError("Ce voyageur n’est pas sur le dossier.");
  const booking = bookingRow as { id: string; reference: string; customer_id: string };
  if (dossierId && booking.id !== dossierId) throw new McpWriteError("Ce voyageur n’est pas sur ce dossier.");
  if (reference && booking.reference !== reference) throw new McpWriteError("Ce voyageur n’est pas sur ce dossier.");
  if (scope?.customerId && booking.customer_id !== scope.customerId) {
    throw new McpWriteError("Ce voyageur n’est pas sur le dossier de ce client.");
  }
  if (scope?.bookingIds && !scope.bookingIds.includes(booking.id)) {
    throw new McpWriteError("Ce voyageur n’est pas sur le dossier de ce client.");
  }

  const holder = traveler.is_account_holder;
  if (detacher && !holder) throw new McpWriteError("Ce voyageur n’est pas le titulaire du dossier.");
  if (detacher && !askedCompanion) throw new McpWriteError("Indiquez le compagnon qui reprend cette ligne.");
  if (holder && !detacher && email) {
    throw new McpWriteError("L’e-mail du titulaire se modifie avec mettre_a_jour_client.");
  }
  if (holder && rattacher) throw new McpWriteError("Le titulaire est déjà sur la fiche.");

  const detachedCompanion = detacher ? await loadCompanion(db, askedCompanion, booking.customer_id) : null;
  if (detacher && !detachedCompanion) throw new McpWriteError("Ce compagnon n’est pas sur la fiche du client.");

  const person = detacher
    ? detachedCompanion
    : holder
      ? await loadHolder(db, booking.customer_id)
      : traveler.companion_id
        ? await loadCompanion(db, traveler.companion_id, booking.customer_id)
        : stayPerson(traveler);
  if (!person) throw new McpWriteError("Ce voyageur n’est pas sur la fiche du client.");
  const onFiche = holder || Boolean(traveler.companion_id);
  if (!onFiche && ficheFields && !rattacher) {
    throw new McpWriteError(
      "Ce voyageur n’est pas sur la fiche du client. rattacher_fiche true pour y ajouter le téléphone, l’e-mail ou la fidélité."
    );
  }

  const beforeName = { first_name: traveler.first_name, last_name: traveler.last_name };
  const before = {
    telephone: emptyToNull(person.phone),
    email: emptyToNull(person.email),
    date_naissance: emptyToNull(person.birth_date || traveler.birth_date),
  };
  const patch: Record<string, unknown> = {};
  const champs: string[] = [];
  if (phone && phone !== before.telephone) {
    patch.phone = phone;
    champs.push("telephone");
  } else if (phone) champs.push("telephone");
  if (email && email !== before.email) {
    patch.email = email;
    champs.push("email");
  } else if (email) champs.push("email");
  if (birth && birth !== before.date_naissance) {
    patch.birth_date = birth;
    champs.push("date_naissance");
  } else if (birth) champs.push("date_naissance");
  if (sex) {
    patch.sex = sex;
    champs.push("sexe");
  }
  if (nationality) {
    patch.nationality = nationality;
    champs.push("nationalite");
  }
  if (prenoms) {
    patch.first_name = prenoms;
    champs.push("prenoms");
  }
  if (nom) {
    patch.last_name = nom;
    champs.push("nom");
  }
  if (usage) {
    patch.usage_name = usage;
    champs.push("nom_usage");
  }
  if (place) champs.push("lieu_naissance");
  if ((!holder || detacher) && relationship) {
    patch.relationship = relationship;
    champs.push("lien");
  }
  if (program && loyaltyNumber) {
    const loyalty = mergeLoyaltyEntries(
      { loyalty: person.loyalty, flying_blue: person.flying_blue },
      [{ key: program, number: loyaltyNumber }]
    );
    patch.loyalty = loyalty;
    if (holder && program === "flying_blue") patch.flying_blue = loyalty.flying_blue;
    champs.push("fidelite");
  }

  const nextFirst = prenoms || person.first_name || traveler.first_name;
  const nextLast = nom || person.last_name || traveler.last_name;
  let wrote = false;
  if (onFiche && Object.keys(patch).length && !detacher) {
    const table = holder ? "crm_customers" : "crm_travel_companions";
    const { error } = await db.from(table).update(patch).eq("id", person.id);
    if (error) throw new McpWriteError("Voyageur non modifié.");
    wrote = true;
  }
  if (detacher && detachedCompanion && Object.keys(patch).length) {
    const { error } = await db.from("crm_travel_companions").update(patch).eq("id", detachedCompanion.id).eq("customer_id", booking.customer_id);
    if (error) throw new McpWriteError("Voyageur non modifié.");
    wrote = true;
  }
  const stayPatch = stayIdentityPatch(patch, place, loaded.identityColumns);
  const linkPatch: Record<string, unknown> = detacher
    ? { companion_id: askedCompanion, is_account_holder: false }
    : {};
  if (prenoms || nom || Object.keys(stayPatch).length || detacher) {
    const namePatch: Record<string, unknown> = {};
    if (prenoms) namePatch.first_name = prenoms;
    if (nom) namePatch.last_name = nom;
    const saved = await writeTraveler(db, traveler.id, { ...namePatch, ...stayPatch, ...linkPatch }, loaded.identityColumns);
    wrote = wrote || saved;
  }

  const passportTraveler = detacher
    ? { ...traveler, companion_id: askedCompanion, is_account_holder: false }
    : traveler;
  const passports = await loadPassports(db, booking.customer_id);
  const mine = passports.filter((row) => passportBelongs(row, passportTraveler, holder && !detacher));
  let passportWrote = await syncPassports(db, {
    customerId: booking.customer_id,
    traveler: passportTraveler,
    holder: holder && !detacher,
    mine,
    prenoms,
    nom,
    usage,
    birth,
    sex,
    nationality,
    place,
    booklet,
  });
  if (passportWrote) {
    await enforcePassportArchive(
      db,
      booking.customer_id,
      holder && !detacher ? null : passportTraveler.companion_id
    );
  }
  if (
    !loaded.identityColumns &&
    !passportWrote &&
    !mine.length &&
    !booklet &&
    (birth || sex || nationality || place || usage)
  ) {
    await insertTravelDocument(db, {
      customerId: booking.customer_id,
      companionId: holder && !detacher ? null : passportTraveler.companion_id,
      bookingId: traveler.booking_id,
      travelerId: traveler.id,
      docType: "passport",
      placeOfBirth: place,
      first_name: prenoms || traveler.first_name,
      last_name: nom || traveler.last_name,
      usage_name: usage || traveler.usage_name,
      birth_date: birth || traveler.birth_date,
      nationality,
      sex: sex === "M" || sex === "F" || sex === "X" ? sex : null,
      formalities: false,
      replacePrevious: false,
    });
    passportWrote = true;
  }
  if (passportWrote) {
    wrote = true;
    champs.push("passeport");
  }

  const afterName = { first_name: nextFirst, last_name: nextLast };
  let cartes = 0;
  if (prenoms || nom) {
    cartes = await rewriteCards(db, booking.id, beforeName, afterName, travelerPartyKey(traveler));
    if (cartes) wrote = true;
  }

  let compagnonId = detacher ? askedCompanion : holder ? null : traveler.companion_id;
  let rattache = Boolean(compagnonId);
  let deja = false;
  let aConfirmer = false;
  let titulairePossible = false;
  let compagnons: AttachPlanCompanions = [];
  const pendingFiche = !onFiche && ficheFields ? fichePending(phone, email, relationship, program) : [];
  if (rattacher && !holder) {
    if (traveler.companion_id) {
      deja = true;
      rattache = true;
      champs.push("rattacher_fiche");
    } else {
      const household = await loadHousehold(db, booking.customer_id);
      const plan = companionAttachPlan({
        person: {
          first_name: nextFirst,
          last_name: nextLast,
          usage_name: usage || person.usage_name || traveler.usage_name,
          birth_date: birth || person.birth_date || traveler.birth_date,
        },
        holder: household.holder,
        companions: household.companions,
        compagnonId: askedCompanion,
        nouveau,
      });
      if (plan.action === "missing") throw new McpWriteError("Ce compagnon n’est pas sur la fiche du client.");
      if (plan.action === "ask") {
        aConfirmer = true;
        titulairePossible = plan.titulaire;
        compagnons = plan.compagnons;
        champs.push("rattacher_fiche");
      } else {
        const created = plan.action === "create";
        if (created && (!(nextFirst || "").trim() || !(nextLast || "").trim())) {
          throw new McpWriteError("Prénoms et nom requis.");
        }
        const linkedId = created
          ? await insertCompanion(db, booking.customer_id, {
              first_name: (nextFirst || "").trim(),
              last_name: (nextLast || "").trim(),
              usage_name: usage || emptyToNull(person.usage_name) || emptyToNull(traveler.usage_name),
              birth_date: birth || emptyToNull(person.birth_date) || emptyToNull(traveler.birth_date),
              sex: sex || emptyToNull(person.sex) || emptyToNull(traveler.sex),
              nationality: nationality || emptyToNull(person.nationality) || emptyToNull(traveler.nationality),
              phone: phone || emptyToNull(person.phone),
              email,
              relationship,
              loyalty: patch.loyalty,
            })
          : plan.companionId;
        if (!created && Object.keys(fichePatch(patch)).length) {
          const { error } = await db
            .from("crm_travel_companions")
            .update(fichePatch(patch))
            .eq("id", linkedId)
            .eq("customer_id", booking.customer_id);
          if (error) throw new McpWriteError("Voyageur non modifié.");
        }
        const { error: linkError } = await db
          .from("crm_booking_travelers")
          .update({ companion_id: linkedId })
          .eq("id", traveler.id);
        if (linkError) throw new McpWriteError("Voyageur non modifié.");
        await linkDocuments(db, booking.customer_id, traveler.id, linkedId);
        compagnonId = linkedId;
        rattache = true;
        wrote = true;
        champs.push("rattacher_fiche");
      }
    }
  }

  const first = greetingGivenName(nextFirst) || (nextFirst || "").trim();
  const last = (nextLast || "").trim();
  return {
    voyageur_id: traveler.id,
    compagnon_id: compagnonId,
    titulaire: holder && !detacher,
    ...(detacher ? { detache: true, fiche_titulaire: false } : {}),
    client_id: booking.customer_id,
    dossier_id: booking.id,
    reference: booking.reference,
    prenom: first,
    nom: last,
    telephone: phone || before.telephone,
    email: holder ? null : email || before.email,
    date_naissance: birth || before.date_naissance,
    ...(place ? { lieu_naissance: place } : {}),
    ...(sex ? { sexe: sex } : {}),
    ...(nationality ? { nationalite: nationality } : {}),
    champs: [...new Set(champs)],
    avant: before,
    cartes,
    ...(passportWrote ? { passeport: true } : {}),
    ...(rattacher ? { rattache, deja, a_confirmer: aConfirmer } : {}),
    ...(aConfirmer ? { compagnons, titulaire_possible: titulairePossible } : {}),
    ...(pendingFiche.length && aConfirmer ? { en_attente: pendingFiche } : {}),
    ecrit: wrote,
    notifie: false,
  };
}

type AttachPlanCompanions = { compagnon_id: string; prenom: string; nom: string; date_naissance: string | null }[];

function fichePending(phone: string | null, email: string | null, relationship: string | null, program: string | null) {
  const pending: string[] = [];
  if (phone) pending.push("telephone");
  if (email) pending.push("email");
  if (relationship) pending.push("lien");
  if (program) pending.push("fidelite");
  return pending;
}

function fichePatch(patch: Record<string, unknown>) {
  const next: Record<string, unknown> = {};
  for (const key of ["phone", "email", "relationship", "loyalty"]) {
    if (key in patch) next[key] = patch[key];
  }
  return next;
}

function stayPerson(traveler: StayTraveler): PersonRow {
  return {
    id: traveler.id,
    first_name: traveler.first_name,
    last_name: traveler.last_name,
    usage_name: traveler.usage_name,
    birth_date: traveler.birth_date,
    sex: traveler.sex,
    nationality: traveler.nationality,
  };
}

function stayIdentityPatch(patch: Record<string, unknown>, place: string | null, identityColumns: boolean) {
  if (!identityColumns) return {};
  const next: Record<string, unknown> = {};
  for (const key of ["usage_name", "birth_date", "sex", "nationality"] as const) {
    if (key in patch) next[key] = patch[key];
  }
  if (place) next.place_of_birth = place;
  return next;
}

function passportFields(input: Record<string, unknown>) {
  const pays = input.pays_passeport == null || input.pays_passeport === "" ? null : nationalityOf(input.pays_passeport);
  const numero = optionalText(input.numero, "Numéro de passeport", 40);
  const delivrance = input.delivrance == null || input.delivrance === "" ? null : birthOf(input.delivrance, "Date de délivrance");
  const expiration = input.expiration == null || input.expiration === "" ? null : birthOf(input.expiration, "Date d’expiration");
  if (!pays && !numero && !delivrance && !expiration) return null;
  return { pays, numero, delivrance, expiration };
}

function missingIdentity(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return IDENTITY_COLUMNS.some((column) => missingDbColumn(error, column));
}

async function loadTraveler(db: Admin, id: string) {
  const full = await db.from("crm_booking_travelers").select(`${TRAVELER_BASE}, ${TRAVELER_EXTRA}`).eq("id", id).maybeSingle();
  if (full.error && missingIdentity(full.error)) {
    const plain = await db.from("crm_booking_travelers").select(TRAVELER_BASE).eq("id", id).maybeSingle();
    if (plain.error || !plain.data) throw new McpWriteError("Ce voyageur n’est pas sur le dossier.");
    return { row: plain.data as StayTraveler, identityColumns: false };
  }
  if (full.error || !full.data) throw new McpWriteError("Ce voyageur n’est pas sur le dossier.");
  return { row: full.data as StayTraveler, identityColumns: true };
}

async function writeTraveler(db: Admin, id: string, patch: Record<string, unknown>, identityColumns: boolean) {
  const keys = Object.keys(patch);
  if (!keys.length) return false;
  const first = await db.from("crm_booking_travelers").update(patch).eq("id", id);
  if (!first.error) return true;
  if (!identityColumns || !missingIdentity(first.error)) throw new McpWriteError("Voyageur non modifié.");
  const names: Record<string, unknown> = {};
  if ("first_name" in patch) names.first_name = patch.first_name;
  if ("last_name" in patch) names.last_name = patch.last_name;
  if (!Object.keys(names).length) return false;
  const second = await db.from("crm_booking_travelers").update(names).eq("id", id);
  if (second.error) throw new McpWriteError("Voyageur non modifié.");
  return true;
}

async function loadPassports(db: Admin, customerId: string) {
  const { data, error } = await db
    .from("crm_travel_documents")
    .select("id, companion_id, traveler_id, booking_id, doc_type, issuing_country, archived_at")
    .eq("customer_id", customerId)
    .eq("doc_type", "passport")
    .limit(80);
  let rows = data;
  if (error && /archived_at/i.test(error.message || "")) {
    const retry = await db
      .from("crm_travel_documents")
      .select("id, companion_id, traveler_id, booking_id, doc_type, issuing_country")
      .eq("customer_id", customerId)
      .eq("doc_type", "passport")
      .limit(80);
    if (retry.error) throw new McpWriteError("Passeport non enregistré.");
    rows = retry.data as typeof rows;
  } else if (error) {
    throw new McpWriteError("Passeport non enregistré.");
  }
  return ((rows || []) as (PassportBrief & { doc_type?: string; archived_at?: string | null })[])
    .filter((row) => !row.archived_at)
    .map((row) => ({
      id: row.id,
      companion_id: row.companion_id,
      traveler_id: row.traveler_id,
      booking_id: row.booking_id,
      issuing_country: row.issuing_country,
    }));
}

function passportBelongs(row: PassportBrief, traveler: StayTraveler, holder: boolean) {
  if (row.traveler_id === traveler.id) return true;
  if (holder) return !row.companion_id && !row.traveler_id;
  if (traveler.companion_id) return row.companion_id === traveler.companion_id;
  return false;
}

async function syncPassports(
  db: Admin,
  input: {
    customerId: string;
    traveler: StayTraveler;
    holder: boolean;
    mine: PassportBrief[];
    prenoms: string | null;
    nom: string | null;
    usage: string | null;
    birth: string | null;
    sex: string | null;
    nationality: string | null;
    place: string | null;
    booklet: { pays: string | null; numero: string | null; delivrance: string | null; expiration: string | null } | null;
  }
) {
  const shared: Record<string, unknown> = {};
  if (input.prenoms) shared.first_name = input.prenoms;
  if (input.nom) shared.last_name = input.nom;
  if (input.usage) shared.usage_name = input.usage;
  if (input.birth) shared.birth_date = input.birth;
  if (input.sex) shared.sex = input.sex;
  if (input.place) shared.place_of_birth = input.place;
  const countries = new Set(input.mine.map((row) => (row.issuing_country || "").toUpperCase()).filter(Boolean));
  const specific = Boolean(input.booklet?.numero || input.booklet?.delivrance || input.booklet?.expiration);
  if (specific && !input.booklet?.pays && countries.size > 1) {
    throw new McpWriteError("Plusieurs passeports. Indiquez pays_passeport.");
  }
  let wrote = false;
  if (Object.keys(shared).length) {
    for (const row of input.mine) {
      const { error } = await db.from("crm_travel_documents").update(shared).eq("id", row.id).eq("customer_id", input.customerId);
      if (error) throw new McpWriteError("Passeport non enregistré.");
      wrote = true;
    }
  }
  if (!input.booklet && !input.nationality) return wrote;
  const country = input.booklet?.pays || null;
  const chosen = country
    ? input.mine.filter((row) => (row.issuing_country || "").toUpperCase() === country)
    : input.mine.length === 1
      ? input.mine
      : [];
  const nationalityOnBooklet = input.nationality && (!country || input.nationality === country) ? input.nationality : null;
  if (input.booklet && chosen.length) {
    const bookletPatch: Record<string, unknown> = {};
    if (input.booklet.numero) bookletPatch.number = input.booklet.numero;
    if (input.booklet.delivrance) bookletPatch.issued_on = input.booklet.delivrance;
    if (input.booklet.expiration) bookletPatch.expires_on = input.booklet.expiration;
    if (nationalityOnBooklet) bookletPatch.nationality = nationalityOnBooklet;
    if (Object.keys(bookletPatch).length) {
      for (const row of chosen) {
        const { error } = await db.from("crm_travel_documents").update(bookletPatch).eq("id", row.id).eq("customer_id", input.customerId);
        if (error) throw new McpWriteError("Passeport non enregistré.");
      }
      wrote = true;
    }
    return wrote;
  }
  if (input.booklet && !chosen.length) {
    await insertTravelDocument(db, {
      customerId: input.customerId,
      companionId: input.holder ? null : input.traveler.companion_id,
      bookingId: input.traveler.booking_id,
      travelerId: input.traveler.id,
      docType: "passport",
      number: input.booklet.numero,
      issuingCountry: country,
      issuedOn: input.booklet.delivrance,
      expiresOn: input.booklet.expiration,
      placeOfBirth: input.place,
      first_name: input.prenoms || input.traveler.first_name,
      last_name: input.nom || input.traveler.last_name,
      usage_name: input.usage || input.traveler.usage_name,
      birth_date: input.birth || input.traveler.birth_date,
      nationality: nationalityOnBooklet,
      sex: input.sex === "M" || input.sex === "F" || input.sex === "X" ? input.sex : null,
      formalities: false,
      replacePrevious: false,
    });
    return true;
  }
  if (input.nationality && chosen.length === 1) {
    const { error } = await db
      .from("crm_travel_documents")
      .update({ nationality: input.nationality })
      .eq("id", chosen[0].id)
      .eq("customer_id", input.customerId);
    if (error) throw new McpWriteError("Passeport non enregistré.");
    wrote = true;
  }
  return wrote;
}

async function rewriteCards(
  db: Admin,
  bookingId: string,
  before: { first_name: string | null; last_name: string | null },
  after: { first_name: string | null; last_name: string | null },
  matchKey: string
) {
  const { data, error } = await db.from("crm_booking_items").select("id, details").eq("booking_id", bookingId);
  if (error) throw new McpWriteError("Carte non mise à jour.");
  let count = 0;
  for (const row of (data || []) as { id: string; details: Record<string, unknown> | null }[]) {
    const details = row.details && typeof row.details === "object" ? row.details : {};
    const next = renameTravelerOnCard(details, before, after, matchKey);
    if (!next) continue;
    const { error: updateError } = await db.from("crm_booking_items").update({ details: next }).eq("id", row.id);
    if (updateError) throw new McpWriteError("Carte non mise à jour.");
    count += 1;
  }
  return count;
}

async function loadHousehold(db: Admin, customerId: string) {
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("first_name, last_name, usage_name, birth_date")
    .eq("id", customerId)
    .maybeSingle();
  if (customerError || !customer) throw new McpWriteError("Client introuvable.");
  const { data, error } = await db
    .from("crm_travel_companions")
    .select("id, first_name, last_name, usage_name, birth_date")
    .eq("customer_id", customerId);
  if (error) throw new McpWriteError("Voyageur non modifié.");
  const holder = customer as { first_name: string | null; last_name: string | null; usage_name?: string | null; birth_date?: string | null };
  return {
    holder,
    companions: ((data || []) as AttachCompanion[]).map((row) => row),
  };
}

async function insertCompanion(db: Admin, customerId: string, fields: Record<string, unknown>) {
  const payload = {
    customer_id: customerId,
    first_name: fields.first_name,
    last_name: fields.last_name,
    usage_name: fields.usage_name || null,
    birth_date: fields.birth_date || null,
    sex: fields.sex || null,
    nationality: fields.nationality || null,
    phone: fields.phone || null,
    email: fields.email || null,
    relationship: fields.relationship || null,
    ...(fields.loyalty ? { loyalty: fields.loyalty } : {}),
  };
  const first = await db.from("crm_travel_companions").insert(payload).select("id").single();
  if (!first.error && first.data) return String((first.data as { id: string }).id);
  if (first.error && (missingDbColumn(first.error, "email") || missingDbColumn(first.error, "loyalty"))) {
    const { email: _email, loyalty: _loyalty, ...rest } = payload;
    const second = await db.from("crm_travel_companions").insert(rest).select("id").single();
    if (second.error || !second.data) throw new McpWriteError("Voyageur non modifié.");
    return String((second.data as { id: string }).id);
  }
  throw new McpWriteError("Voyageur non modifié.");
}

async function linkDocuments(db: Admin, customerId: string, travelerId: string, companionId: string) {
  const { data, error } = await db
    .from("crm_travel_documents")
    .select("id, traveler_id, companion_id")
    .eq("customer_id", customerId)
    .limit(80);
  if (error) throw new McpWriteError("Voyageur non modifié.");
  for (const row of (data || []) as { id: string; traveler_id: string | null; companion_id: string | null }[]) {
    if (row.traveler_id !== travelerId || row.companion_id) continue;
    const { error: updateError } = await db
      .from("crm_travel_documents")
      .update({ companion_id: companionId })
      .eq("id", row.id)
      .eq("customer_id", customerId);
    if (updateError) throw new McpWriteError("Voyageur non modifié.");
  }
}

function nationalityOf(value: unknown) {
  if (typeof value !== "string") throw new McpWriteError("Nationalité invalide.");
  const code = resolveNationality(value);
  if (!code) throw new McpWriteError("Nationalité inconnue.");
  return code;
}

async function loadHolder(db: Admin, customerId: string) {
  const { data, error } = await db
    .from("crm_customers")
    .select("id, first_name, last_name, usage_name, phone, birth_date, sex, nationality, loyalty, flying_blue")
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data) return null;
  return data as PersonRow;
}

async function loadCompanion(db: Admin, companionId: string | null, customerId: string) {
  if (!companionId) return null;
  const withEmail = await db
    .from("crm_travel_companions")
    .select("id, first_name, last_name, usage_name, phone, email, birth_date, sex, nationality, relationship, loyalty")
    .eq("id", companionId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (!withEmail.error && withEmail.data) return withEmail.data as PersonRow;
  const plain = await db
    .from("crm_travel_companions")
    .select("id, first_name, last_name, usage_name, phone, birth_date, sex, nationality, relationship, loyalty")
    .eq("id", companionId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (plain.error || !plain.data) return null;
  return plain.data as PersonRow;
}

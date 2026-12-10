import { clearConfirmedReview, confirmedHotel, isGenericReviewReason, missingDocumentReason } from "./confirmed-reading";
import { shortStayDay, shortStayRange } from "./staff-stay";
import { fold, foldLetters } from "./text";

/** Posé quand une carte vient d’un devis mélangé à des confirmations. */
export const QUOTE_REVIEW_REASON = "Issue d’un devis, pas d’une confirmation.";

/** Confirmation hôtel encore provisoire (TENTATIVE). */
export const TENTATIVE_REVIEW_REASON = "Réservation provisoire (tentative).";

/** Toute carte née d’un mail, quand aucune raison plus précise n’est déjà écrite. */
export const MAIL_REVIEW_PHRASE = "À vérifier avant de montrer au client.";

/** Complément web d’un hôtel absent du document du client. */
export const HOTEL_WEB_PHRASE = "Infos hôtel trouvées par recherche web";

export const HOTEL_GAP_PHRASE =
  "Le document cite plusieurs confirmations d’hôtel distinctes, et il manque des cartes. À vérifier avant de montrer au client.";

export const RAIL_YEAR_PHRASE = "L’année du départ n’est pas imprimée.";

export type ReviewStep = {
  kind?: string | null;
  title?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  confirmation_ref?: string | null;
  details?: Record<string, unknown> | null;
};

export type ReviewField = {
  key: string;
  label: string;
  value: string | null;
  alternative: string | null;
  value_label: string | null;
  alternative_label: string | null;
};

export type ReviewSource = {
  kind: "fichier" | "email" | "web";
  file: string | null;
  page: number | null;
  excerpt: string | null;
  url: string | null;
  urls: string[];
};

export type ReviewFinding = {
  code: string;
  reason: string;
  fields: ReviewField[];
  source: ReviewSource | null;
  action: string;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function normPhrase(value: string) {
  return fold(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function foldedReason(value: string) {
  return fold(value).replace(/[^a-z0-9]+/g, " ").trim();
}

function samePhrase(value: string, expected: string) {
  return Boolean(normPhrase(value) && normPhrase(value) === normPhrase(expected));
}

function isIataReason(reason: string) {
  const folded = foldLetters(reason);
  return folded.includes("iata") && folded.includes("imprim");
}

function sentence(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function samePlace(a: string, b: string) {
  const left = normPhrase(a);
  const right = normPhrase(b);
  return Boolean(left && right && left === right);
}

function httpsUrl(value: unknown) {
  const url = text(value);
  if (!/^https:\/\//i.test(url)) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function clip(value: string, max = 400) {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trim()}…`;
}

function field(
  key: string,
  label: string,
  value: string | null,
  alternative: string | null = null,
  labels?: { value?: string | null; alternative?: string | null }
): ReviewField | null {
  const read = value ? clip(value) : null;
  const other = alternative ? clip(alternative) : null;
  if (!label.trim() || (!read && !other)) return null;
  if (read && other && normPhrase(read) === normPhrase(other)) {
    return { key, label, value: read, alternative: null, value_label: null, alternative_label: null };
  }
  return {
    key,
    label,
    value: read,
    alternative: other,
    value_label: labels?.value ? labels.value : null,
    alternative_label: other && labels?.alternative ? labels.alternative : null,
  };
}

function sourceOf(input: {
  kind: ReviewSource["kind"];
  file?: string | null;
  page?: number | null;
  excerpt?: string | null;
  urls?: string[];
}): ReviewSource | null {
  const file = text(input.file) || null;
  const page = typeof input.page === "number" && Number.isInteger(input.page) && input.page > 0 ? input.page : null;
  const excerpt = text(input.excerpt) ? clip(text(input.excerpt)) : null;
  const urls = [...new Set((input.urls || []).map(httpsUrl).filter(Boolean))].slice(0, 8);
  if (!file && !page && !excerpt && !urls.length) return null;
  return {
    kind: input.kind,
    file,
    page,
    excerpt,
    url: urls[0] || null,
    urls,
  };
}

function fileKind(name: string): ReviewSource["kind"] {
  const folded = fold(name);
  if (!folded || folded.includes("corps-email") || folded.endsWith(".txt") || folded.endsWith(".eml")) return "email";
  return "fichier";
}

function fileName(details: Record<string, unknown>) {
  return text(details.source_file_name);
}

function finding(input: {
  code: string;
  reason: string;
  fields?: Array<ReviewField | null>;
  source?: ReviewSource | null;
  action: string;
}): ReviewFinding | null {
  const reason = sentence(input.reason);
  if (reason.length < 8 || !/[a-zà-ÿ]/i.test(reason)) return null;
  return {
    code: input.code,
    reason,
    fields: (input.fields || []).filter((row): row is ReviewField => Boolean(row)),
    source: input.source || null,
    action: sentence(input.action),
  };
}

function fileSource(details: Record<string, unknown>, extra?: { page?: number | null; excerpt?: string | null }) {
  const file = fileName(details);
  return sourceOf({
    kind: file ? fileKind(file) : "fichier",
    file,
    page: extra?.page,
    excerpt: extra?.excerpt,
  });
}

function actionInFile(verb: string, details: Record<string, unknown>) {
  const file = fileName(details);
  return file ? `${verb} dans « ${file} »` : verb;
}

/** Phrase déjà écrite à l’extraction. Une valeur vide ou trop courte ne compte pas. */
export function storedReviewReason(details: Record<string, unknown> | null | undefined) {
  const reason = text(details?.review_reason);
  if (reason.length < 8 || !/[a-zà-ÿ]/i.test(reason)) return "";
  return sentence(reason);
}

function stepName(item: ReviewStep) {
  const details = item.details || {};
  const title = text(item.title);
  if (item.kind === "hotel") {
    return text(details.hotel_name) || title || text(details.city) || "Hôtel";
  }
  if (item.kind === "flight" || item.kind === "rail") {
    const from = text(details.city_from);
    const to = text(details.city_to);
    if (from && to) return `${from} → ${to}`;
    return title || "Trajet";
  }
  return title || "Étape";
}

/** Nom de l’étape et ses dates, pour le bandeau. */
export function reviewStepLabel(item: ReviewStep) {
  const name = stepName(item);
  const when =
    item.kind === "hotel" || item.kind === "car"
      ? shortStayRange(item.start_at, item.end_at)
      : shortStayDay(item.start_at);
  return when ? `${name}, ${when}` : name;
}

function optionFileLine(file: string) {
  return `Le fichier « ${file} » est une option, pas une confirmation.`;
}

function hotelNameLines(item: ReviewStep) {
  if (item.kind !== "hotel") return [];
  const details = item.details || {};
  const hotel = text(details.hotel_name);
  const city = text(details.city);
  const title = text(item.title);
  const name = hotel || title;
  if (city && samePlace(name, city)) {
    return [
      hotel
        ? `Le nom lu est la ville (${city}), pas l’établissement.`
        : `Le nom de l’hôtel n’a pas été lu : la carte porte la ville (${city}).`,
    ];
  }
  if (!hotel) return ["Le nom de l’hôtel n’a pas été lu."];
  return [];
}

function parseField(value: unknown): ReviewField | null {
  const row = record(value);
  if (!row) return null;
  return field(text(row.key) || "champ", text(row.label), text(row.value) || null, text(row.alternative) || null, {
    value: text(row.value_label) || null,
    alternative: text(row.alternative_label) || null,
  });
}

function parseSource(value: unknown): ReviewSource | null {
  const row = record(value);
  if (!row) return null;
  const kind = row.kind === "email" || row.kind === "web" || row.kind === "fichier" ? row.kind : "fichier";
  const urls = Array.isArray(row.urls) ? row.urls : row.url ? [row.url] : [];
  return sourceOf({
    kind,
    file: text(row.file) || null,
    page: typeof row.page === "number" ? row.page : null,
    excerpt: text(row.excerpt) || null,
    urls: urls.map((entry) => text(entry)),
  });
}

export function parseReviewFindings(value: unknown): ReviewFinding[] {
  if (!Array.isArray(value)) return [];
  const out: ReviewFinding[] = [];
  for (const entry of value) {
    const row = record(entry);
    if (!row) continue;
    const built = finding({
      code: text(row.code) || "doute",
      reason: text(row.reason),
      fields: Array.isArray(row.fields) ? row.fields.map(parseField) : [],
      source: parseSource(row.source),
      action: text(row.action) || "Relire la carte.",
    });
    if (built) out.push(built);
  }
  return out;
}

function slotText(value: unknown) {
  const row = record(value);
  if (!row) return "";
  return [text(row.phone), text(row.email)].filter(Boolean).join(" · ");
}

function contactText(details: Record<string, unknown>, role: string) {
  const people = details.hotel_contacts;
  if (!Array.isArray(people)) return "";
  for (const person of people) {
    const row = record(person);
    if (!row) continue;
    const type = fold(text(row.type));
    const matches =
      (role === "reception" && (type.includes("reception") || type.includes("réception"))) ||
      (role === "reservations" && type.includes("reserv")) ||
      (role === "concierge" && type.includes("concierge"));
    if (!matches) continue;
    const line = [text(row.phone), text(row.email)].filter(Boolean).join(" · ");
    if (line) return line;
  }
  return "";
}

const WEB_FIELD_LABEL: Record<string, string> = {
  address: "Adresse",
  website: "Site",
  description: "Description",
  check_in_time: "Heure d’arrivée",
  check_out_time: "Heure de départ",
  reception: "Réception",
  reservations: "Réservations",
  concierge: "Conciergerie",
  photos: "Photos",
};

function webField(key: string, webValue: string, cardValue: string) {
  return field(key, WEB_FIELD_LABEL[key] || key, webValue || null, cardValue && normPhrase(cardValue) !== normPhrase(webValue) ? cardValue : null, {
    value: "Recherche web",
    alternative: "Sur la carte",
  });
}

/** Champs réellement présents dans `web_facts`, comparés à la carte. */
export function hotelWebFieldsFromStored(details: Record<string, unknown>, only?: string[]) {
  const facts = record(details.web_facts);
  if (!facts) return [];
  const wanted = only ? new Set(only) : null;
  const fields: Array<ReviewField | null> = [];
  const plain: Array<[string, unknown, unknown]> = [
    ["address", facts.address, details.address],
    ["website", facts.website, details.website],
    ["description", facts.description, details.description],
    ["check_in_time", facts.check_in_time, details.check_in_time],
    ["check_out_time", facts.check_out_time, details.check_out_time],
  ];
  for (const [key, web, card] of plain) {
    if (wanted && !wanted.has(key)) continue;
    const webText = text(web);
    if (!webText) continue;
    fields.push(webField(key, webText, text(card)));
  }
  for (const role of ["reception", "reservations", "concierge"] as const) {
    if (wanted && !wanted.has(role)) continue;
    const webText = slotText(facts[role]);
    if (!webText) continue;
    fields.push(webField(role, webText, contactText(details, role)));
  }
  if (!wanted || wanted.has("photos")) {
    const photos = Array.isArray(facts.photos) ? facts.photos.filter(Boolean).length : 0;
    if (photos) fields.push(field("photos", "Photos", `${photos} photo${photos > 1 ? "s" : ""}`));
  }
  return fields.filter((row): row is ReviewField => Boolean(row));
}

function webUrls(details: Record<string, unknown>) {
  const facts = record(details.web_facts);
  const fromFacts = Array.isArray(facts?.sources) ? facts.sources : [];
  const stored = Array.isArray(details.web_sources) ? details.web_sources : [];
  return [...fromFacts, ...stored].map((entry) => text(entry));
}

function hotelWebFinding(details: Record<string, unknown>, reason: string): ReviewFinding | null {
  const fields = hotelWebFieldsFromStored(details);
  const urls = webUrls(details);
  const labels = fields.map((row) => row.label.toLowerCase());
  const host = hostOf(httpsUrl(urls[0] || ""));
  const where = host ? ` sur ${host}` : urls.length ? " sur les pages enregistrées" : "";
  const action = labels.length
    ? `Vérifier ${labels.join(", ")}${where}`
    : "Vérifier les informations ajoutées par la recherche web";
  return finding({
    code: "hotel_web",
    reason: fields.length
      ? `${sentence(reason)} Ces valeurs sont celles de la recherche enregistrée. Un écart avec la carte est indiqué quand les deux textes diffèrent.`
      : reason,
    fields,
    source: sourceOf({ kind: "web", file: fileName(details) || null, urls }),
    action,
  });
}

function mailFinding(details: Record<string, unknown>): ReviewFinding | null {
  const file = fileName(details);
  return finding({
    code: "mail",
    reason: "Toute carte créée depuis un e-mail reste à vérifier, avant de la montrer au client.",
    fields: [],
    source: fileSource(details),
    action: file
      ? `Vérifier cette carte dans « ${file} »`
      : "Vérifier cette carte : elle vient d’un e-mail, sans nom de fichier enregistré",
  });
}

function iataFinding(item: ReviewStep, reason: string): ReviewFinding | null {
  const details = item.details || {};
  const fields = [
    text(details.from)
      ? field("from", "Code de départ", text(details.from))
      : field("from", "Code de départ", text(details.city_from) || null, null, {
          value: "Ville lue, le code n’est pas stocké",
        }),
    text(details.to)
      ? field("to", "Code d’arrivée", text(details.to))
      : field("to", "Code d’arrivée", text(details.city_to) || null, null, {
          value: "Ville lue, le code n’est pas stocké",
        }),
  ];
  return finding({
    code: "iata",
    reason,
    fields,
    source: fileSource(details),
    action: actionInFile("Vérifier les codes aéroport", details),
  });
}

function duplicateFinding(item: ReviewStep, reason: string): ReviewFinding | null {
  const details = item.details || {};
  const duplicate = record(details.ticket_duplicate);
  const current = text(details.pnr) || text(item.confirmation_ref);
  const incoming = text(duplicate?.pnr);
  return finding({
    code: "doublon",
    reason,
    fields: [
      field("pnr", "PNR", current || null, incoming && normPhrase(incoming) !== normPhrase(current) ? incoming : null, {
        value: "Déjà sur la carte",
        alternative: "Nouveau billet",
      }),
    ],
    source: fileSource(details),
    action: actionInFile("Vérifier les billets", details),
  });
}

function inferFindings(item: ReviewStep): ReviewFinding[] {
  const details = item.details || {};
  const reason = storedReviewReason(details);
  const file = fileName(details);

  if (reason && /doublon de billets/i.test(reason)) {
    const row = duplicateFinding(item, reason);
    return row ? [row] : [];
  }
  if (reason && isIataReason(reason)) {
    const row = iataFinding(item, reason);
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, RAIL_YEAR_PHRASE)) {
    const row = finding({
      code: "annee",
      reason,
      fields: [field("date", "Date de départ", text(item.start_at).slice(0, 10) || null)],
      source: fileSource(details),
      action: actionInFile("Vérifier l’année du départ", details),
    });
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, HOTEL_WEB_PHRASE)) {
    const row = hotelWebFinding(details, reason);
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, QUOTE_REVIEW_REASON)) {
    const row = finding({
      code: "devis",
      reason,
      source: fileSource(details),
      action: actionInFile("Vérifier qu’une confirmation existe, pas seulement ce devis", details),
    });
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, TENTATIVE_REVIEW_REASON)) {
    const row = finding({
      code: "provisoire",
      reason,
      source: fileSource(details),
      action: actionInFile("Vérifier le statut de la réservation", details),
    });
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, HOTEL_GAP_PHRASE)) {
    const row = finding({
      code: "confirmations",
      reason,
      source: fileSource(details),
      action: actionInFile("Vérifier le nombre de confirmations d’hôtel", details),
    });
    return row ? [row] : [];
  }
  if (reason && samePhrase(reason, MAIL_REVIEW_PHRASE)) {
    const row = mailFinding(details);
    return row ? [row] : [];
  }
  if (reason) {
    const row = finding({
      code: "enregistre",
      reason,
      source: fileSource(details),
      action: file
        ? `Vérifier cette carte dans « ${file} »`
        : "Relire la carte. Le doute enregistré ne cite pas de champ",
    });
    return row ? [row] : [];
  }

  const lines: ReviewFinding[] = [];
  if (file && /\b(?:option|devis)\b/i.test(file)) {
    const row = finding({
      code: "option",
      reason: optionFileLine(file),
      source: fileSource(details),
      action: `Vérifier que « ${file} » est une confirmation`,
    });
    if (row) lines.push(row);
  }
  for (const line of hotelNameLines(item)) {
    const row = finding({
      code: "nom_hotel",
      reason: line,
      fields: [field("hotel_name", "Nom de l’hôtel", text(details.hotel_name) || text(item.title) || null)],
      source: fileSource(details),
      action: actionInFile("Vérifier le nom de l’établissement", details),
    });
    if (row) lines.push(row);
  }
  if (!lines.length) {
    const row = finding({
      code: "sans_precision",
      reason: "La lecture est marquée douteuse, sans préciser le champ.",
      source: fileSource(details),
      action: file
        ? `Ouvrir « ${file} » et relire la carte`
        : "Relire la carte. Aucun champ ni aucune source n’a été enregistré",
    });
    if (row) lines.push(row);
  }
  return lines;
}

/**
 * Ce qui est douteux sur une carte marquée `needs_review`.
 * Les doutes enregistrés (`review_findings`) gagnent. Sinon on relit la raison et les champs réellement stockés.
 */
export function explainReview(item: ReviewStep): ReviewFinding[] {
  const details = item.details || {};
  if (details.needs_review !== true) return [];
  if (clearConfirmedReview(item).cleared) return [];
  const stored = parseReviewFindings(details.review_findings);
  const storedReason = storedReviewReason(details);
  const mailOnly = Boolean(storedReason && isGenericReviewReason(storedReason) && !foldedReason(storedReason).includes("recherche web"));
  if (!stored.length && mailOnly) {
    const gap = missingDocumentReason(item);
    const row = gap
      ? finding({
          code: "manque",
          reason: gap,
          source: fileSource(details),
          action: actionInFile("Vérifier le billet ou la confirmation", details),
        })
      : null;
    if (row) return [row];
  }
  if (stored.length) return stored;
  return inferFindings(item);
}

/** Phrase courte pour la carte. La phrase enregistrée gagne. */
export function reviewDoubts(item: ReviewStep): string[] {
  const details = item.details || {};
  if (details.needs_review !== true) return [];
  if (clearConfirmedReview(item).cleared) return [];
  const stored = storedReviewReason(details);
  if (stored && isGenericReviewReason(stored) && !foldedReason(stored).includes("recherche web")) {
    const gap = missingDocumentReason(item);
    if (gap) return [gap.endsWith(".") ? gap : `${gap}.`];
  }
  if (stored) return [stored];
  const lines: string[] = [];
  const file = fileName(details);
  if (file && /\b(?:option|devis)\b/i.test(file)) lines.push(optionFileLine(file));
  lines.push(...hotelNameLines(item));
  if (!lines.length) lines.push("La lecture est marquée douteuse, sans préciser le champ.");
  return lines;
}

/** La carte porte encore `needs_review` ou une raison de relecture. */
export function hasReviewMark(details: Record<string, unknown> | null | undefined) {
  if (!details) return false;
  if (details.needs_review === true) return true;
  return typeof details.review_reason === "string" && details.review_reason.trim().length > 0;
}

export function eraseReviewMark(details: Record<string, unknown>) {
  delete details.needs_review;
  delete details.review_reason;
  delete details.review_findings;
}

/** Retire le marqueur. Les autres champs de `details` restent. */
export function withoutReviewMark(details: Record<string, unknown> | null | undefined) {
  const next = { ...(details || {}) };
  eraseReviewMark(next);
  return next;
}

/**
 * Pose l’alerte seulement si `reason` est une phrase lisible (au moins 8 caractères, une lettre).
 * Une raison vide ou trop courte ne crée rien.
 */
export function openReadableReview(details: Record<string, unknown>, reason: string) {
  const trimmed = reason.trim();
  if (!storedReviewReason({ review_reason: trimmed })) return false;
  details.needs_review = true;
  if (!storedReviewReason(details)) details.review_reason = trimmed;
  return true;
}

/** Vrai quand l’alerte a une phrase lisible, sur la carte ou dans un doute déjà structuré. */
export function reviewAlertHasReason(details: Record<string, unknown> | null | undefined) {
  if (!details || details.needs_review !== true) return false;
  if (storedReviewReason(details)) return true;
  return parseReviewFindings(details.review_findings).some((row) => storedReviewReason({ review_reason: row.reason }));
}

/** Écrit le doute structuré s’il n’est pas déjà là. Sans phrase lisible, l’alerte n’est pas créée. */
export function snapshotReview<T extends ReviewStep>(item: T): T {
  const details = { ...(item.details || {}) };
  if (details.needs_review !== true) return item;
  if (!reviewAlertHasReason(details)) {
    delete details.needs_review;
    delete details.review_reason;
    delete details.review_findings;
    return { ...item, details };
  }
  if (parseReviewFindings(details.review_findings).length) return item;
  const findings = inferFindings({ ...item, details });
  if (!findings.length) return item;
  return { ...item, details: { ...details, review_findings: findings } };
}

export function upsertReviewFinding(current: unknown, row: ReviewFinding) {
  return [...parseReviewFindings(current).filter((item) => item.code !== row.code), row];
}

/**
 * Enregistre les champs qu’une recherche web vient de remplir (ils étaient vides).
 * Ne cite que ces champs, avec la valeur écrite.
 */
export function rememberHotelWebReview(
  details: Record<string, unknown>,
  filled: { key: string; value: string }[],
  urls: string[],
  card?: { confirmation_ref?: string | null; start_at?: string | null; title?: string | null }
) {
  const fields = filled
    .map((row) =>
      field(row.key, WEB_FIELD_LABEL[row.key] || row.key, row.value, null, { value: "Recherche web" })
    )
    .filter((row): row is ReviewField => Boolean(row));
  const labels = fields.map((row) => row.label.toLowerCase());
  const host = hostOf(httpsUrl(urls[0] || ""));
  const where = host ? ` sur ${host}` : urls.some((url) => httpsUrl(url)) ? " sur les pages enregistrées" : "";
  const built = finding({
    code: "hotel_web",
    reason: "Ces champs étaient vides sur le document. La recherche web les a remplis.",
    fields,
    source: sourceOf({ kind: "web", file: fileName(details) || null, urls }),
    action: labels.length ? `Vérifier ${labels.join(", ")}${where}` : "Vérifier les informations ajoutées par la recherche web",
  });
  if (!built) return details;
  if (
    confirmedHotel({
      kind: "hotel",
      title: card?.title || text(details.hotel_name),
      confirmation_ref: card?.confirmation_ref || text(details.confirmation_ref),
      start_at: card?.start_at,
      details,
    })
  ) {
    const cleared = clearConfirmedReview({
      kind: "hotel",
      title: card?.title || text(details.hotel_name),
      confirmation_ref: card?.confirmation_ref || text(details.confirmation_ref),
      start_at: card?.start_at,
      details,
    });
    return cleared.cleared ? cleared.item.details || details : details;
  }
  if (!openReadableReview(details, text(details.review_reason) || HOTEL_WEB_PHRASE)) return details;
  details.review_findings = upsertReviewFinding(details.review_findings, built);
  return details;
}

/**
 * Doute posé par le modèle : seulement les champs, la page et l’extrait qu’il a renvoyés.
 * `needs_review` faux : ces clés sont retirées, rien n’est ajouté.
 */
export function absorbModelReview(details: Record<string, unknown>, fileNameHint?: string | null) {
  const next = { ...details };
  const fields = Array.isArray(next.review_fields) ? next.review_fields : [];
  const page = typeof next.review_page === "number" ? next.review_page : null;
  const excerpt = text(next.review_excerpt);
  delete next.review_fields;
  delete next.review_page;
  delete next.review_excerpt;
  if (next.needs_review !== true) return next;
  if (parseReviewFindings(next.review_findings).length) return next;
  const parsed = fields
    .map((entry) => {
      const row = record(entry);
      if (!row) return null;
      return field(text(row.champ) || "champ", text(row.champ), text(row.valeur) || null, text(row.alternative) || null, {
        value: "Valeur lue",
        alternative: "Autre valeur",
      });
    })
    .filter((row): row is ReviewField => Boolean(row));
  const reason = storedReviewReason(next);
  const labels = parsed.map((row) => row.label);
  const built = finding({
    code: "lecture",
    reason: reason || (labels.length ? `La lecture signale : ${labels.join(", ")}.` : "La lecture est marquée douteuse, sans préciser le champ."),
    fields: parsed,
    source: sourceOf({
      kind: fileKind(text(next.source_file_name) || text(fileNameHint)),
      file: text(next.source_file_name) || text(fileNameHint) || null,
      page,
      excerpt: excerpt || null,
    }),
    action: labels.length
      ? actionInFile(`Vérifier ${labels.join(", ")}`, { ...next, source_file_name: text(next.source_file_name) || text(fileNameHint) })
      : actionInFile("Vérifier cette carte", { ...next, source_file_name: text(next.source_file_name) || text(fileNameHint) }),
  });
  if (built) next.review_findings = [built];
  return next;
}

/** Phrase de l’Historique du dossier : une carte, ou plusieurs. */
export function verifiedJournalSummary(titles: string[]) {
  const names = titles.map((title) => title.trim()).filter(Boolean);
  if (names.length <= 1) return `Carte vérifiée : ${names[0] || "Étape"}.`;
  return `Cartes vérifiées : ${names.join(", ")}.`;
}

/** Résumé affiché sur la carte, à partir des doutes expliqués. */
export function reviewHeadline(item: ReviewStep) {
  return explainReview(item)
    .map((row) => row.reason)
    .join(" ");
}

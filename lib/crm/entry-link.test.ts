import assert from "node:assert/strict";
import test from "node:test";
import {
  ENTRY_CODE_LENGTH,
  MAX_ENTRY_OPENS,
  entryCode,
  entryCodeFromLink,
  entryButtonSuffix,
  entryCoverAllowed,
  entryLinkExpiresAt,
  WHATSAPP_ENTRY_TTL_MS,
  entryLinkTtlMs,
  entryLinkUrl,
  entryOpenRequested,
  entryOptInFromLink,
  entryReopenDecision,
  isMissingColumnError,
  isPreviewBot,
  hasAuthSessionCookie,
  entryInstantHtml,
  shouldOpenFromGet,
  entryDestination,
  entryDoorForPath,
  entryKeepsCurrentSession,
  entryReplacementOtpType,
  entryPreviewHtml,
  entryRequestOrigin,
  ENTRY_DOOR_PARTNER,
  isLinkCrawler,
  referenceFromNextPath,
  safeNextPath,
  shouldServePreview,
  stayPreviewCopy,
  storedEntryEmail,
  isEntryChannel,
} from "./entry-link";

test("le code tient en huit signes", () => {
  const code = entryCode();
  assert.equal(code.length, ENTRY_CODE_LENGTH);
  assert.match(code, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
});

test("l’adresse publique est courte", () => {
  assert.equal(entryLinkUrl("https://travelba.fr/", "K7MQ2PX4"), "https://travelba.fr/e/c/K7MQ2PX4");
  assert.equal(entryButtonSuffix("K7MQ2PX4"), "c/K7MQ2PX4");
  assert.equal("https://travelba.fr/e/c/K7MQ2PX4".length < 40, true);
  assert.equal(entryCodeFromLink("https://travelba.fr/e/c/K7MQ2PX4"), "K7MQ2PX4");
  assert.equal(entryCodeFromLink("https://travelba.fr/e/K7MQ2PX4"), "K7MQ2PX4");
  assert.equal(entryCodeFromLink("https://travelba.fr/auth/callback?token_hash=secret"), null);
});

const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const WHATSAPP_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WAiOS/25.30.74";
const WHATSAPP_ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP4A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 WA4A/2.25.30.76";

test("WhatsApp reçoit le titre sans consommer le jeton", () => {
  assert.equal(isLinkCrawler("WhatsApp/2.23"), true);
  assert.equal(isLinkCrawler("facebookexternalhit/1.1"), true);
  assert.equal(shouldServePreview("WhatsApp/2.23.20.72 A", null), true);
  assert.equal(shouldServePreview("Mozilla/5.0", "?1", { mode: "navigate", dest: "document" }), true);
  assert.equal(entryOpenRequested("?ouvrir=1"), true);
  assert.equal(entryOpenRequested(""), false);
  assert.equal(isPreviewBot("WhatsApp/2.23.20.72 A"), true);
  assert.equal(isPreviewBot("Mozilla/5.0 (iPhone) Mobile WhatsApp/24.1"), false);
  assert.equal(
    shouldOpenFromGet({
      search: "",
      userAgent: "WhatsApp/2.23.20.72 A",
      secFetchUser: "?1",
      secFetchDest: "document",
      purpose: null,
    }),
    false
  );
  assert.equal(
    shouldOpenFromGet({
      search: "?ouvrir=1",
      userAgent: "WhatsApp/2.23.20.72 A",
      secFetchUser: null,
      secFetchDest: null,
      purpose: null,
    }),
    false
  );
  assert.equal(
    shouldOpenFromGet({
      search: "",
      userAgent: SAFARI_IPHONE,
      secFetchUser: "?1",
      secFetchDest: "document",
      purpose: null,
    }),
    true
  );
  // Navigateur intégré de WhatsApp : l’appui ne consomme pas le jeton, la porte de sortie répond.
  assert.equal(
    shouldOpenFromGet({
      search: "",
      userAgent: WHATSAPP_IPHONE,
      secFetchUser: "?1",
      secFetchDest: "document",
      purpose: null,
    }),
    false
  );
  assert.equal(
    shouldOpenFromGet({
      search: "",
      userAgent: WHATSAPP_ANDROID,
      secFetchUser: "?1",
      secFetchDest: "document",
      purpose: null,
    }),
    false
  );
  // « Continuer ici » ou le script de la porte humaine : `?ouvrir=1` ouvre, même dans WhatsApp.
  assert.equal(
    shouldOpenFromGet({
      search: "?ouvrir=1",
      userAgent: WHATSAPP_IPHONE,
      secFetchUser: null,
      secFetchDest: null,
      purpose: null,
    }),
    true
  );
  assert.equal(
    shouldOpenFromGet({
      search: "?ouvrir=1",
      userAgent: "Mozilla/5.0 (iPhone) Mobile",
      secFetchUser: null,
      secFetchDest: null,
      purpose: null,
    }),
    true
  );
  assert.equal(
    shouldOpenFromGet({
      search: "",
      userAgent: "Mozilla/5.0",
      secFetchUser: "?1",
      secFetchDest: "document",
      purpose: "prefetch",
    }),
    false
  );
  assert.equal(
    stayPreviewCopy({ origin: "https://travelba.fr", reference: "TB-2026-0004", place: "Avoriaz", hasCover: true }).image,
    null
  );
  const stay = stayPreviewCopy({
    origin: "https://travelba.fr",
    reference: "TB-2026-0004",
    place: "Avoriaz",
    hasCover: true,
    entryCode: "K7MQ2PX4",
  });
  assert.equal(stay.title, "Séjour à Avoriaz");
  assert.equal(stay.description, "Réservation TB-2026-0004 · Travel Business Agency");
  // Le code du lien, jamais le code de partage /v/ : l’aperçu ne doit pas donner le lien public.
  assert.equal(stay.image, "https://travelba.fr/api/covers/sejour/TB-2026-0004?e=K7MQ2PX4");
  assert.equal(stay.image?.includes("partage"), false);
  assert.equal(referenceFromNextPath("/mon-compte/reservations/TB-2026-0004"), "TB-2026-0004");
  assert.equal(referenceFromNextPath("/mon-compte"), null);
  const html = entryPreviewHtml("https://travelba.fr", "K7MQ2PX4", stay);
  assert.match(html, /<title>Séjour à Avoriaz<\/title>/);
  assert.match(html, /og:title" content="Séjour à Avoriaz"/);
  assert.match(html, /og:description" content="Réservation TB-2026-0004 · Travel Business Agency"/);
  assert.match(html, /og:url" content="https:\/\/travelba\.fr\/e\/c\/K7MQ2PX4"/);
  assert.match(html, /og:image" content="https:\/\/travelba\.fr\/api\/covers\/sejour\/TB-2026-0004\?e=K7MQ2PX4"/);
  assert.match(html, /og:image:width" content="1200"/);
  assert.match(html, /og:image:height" content="630"/);
  assert.match(html, /favicon\.ico/);
  assert.match(html, /icon\.png" type="image\/png" sizes="512x512"/);
  assert.match(html, /apple-touch-icon" href="https:\/\/travelba\.fr\/apple-touch-icon\.png"/);
  assert.equal(/\/og(-square)?(-v2)?\.png/.test(html), false);
  assert.equal(html.includes("og-concierge"), false);
  assert.equal(html.includes("tba-mark"), false);
  assert.match(html, /method="post"/);
  assert.match(html, /name="ouvrir"/);
  assert.match(html, /value="1"/);
  assert.match(html, /<script>location\.replace\(location\.pathname\+"\?ouvrir=1"\)<\/script>/);
  assert.equal(html.includes("forms[0].submit"), false);
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /<img src="https:\/\/travelba\.fr\/api\/covers\/sejour\/TB-2026-0004\?e=K7MQ2PX4"/);
  assert.match(html, /class="door photo"/);
  assert.match(html, /<p class="lead">Réservation TB-2026-0004<\/p>/);
  assert.equal(html.includes("http-equiv"), false);
  assert.equal(/location\.replace\("https?:/.test(html), false);
  assert.equal(html.includes("/connexion"), false);
  assert.equal(html.includes("noindex"), false);
  assert.equal(html.includes("token"), false);
  assert.equal(html.includes("hashed"), false);
  const bare = entryPreviewHtml("https://travelba.fr", "K7MQ2PX4");
  assert.match(bare, /<title>Le Concierge<\/title>/);
  assert.match(bare, /og:title" content="Le Concierge"/);
  assert.match(bare, /og:description" content="Votre espace personnel vous attend\."/);
  assert.match(bare, /og:image" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(bare, /og:image:secure_url" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(bare, /og:image:type" content="image\/png"/);
  assert.match(bare, /og:image:width" content="1200"/);
  assert.match(bare, /og:image:height" content="630"/);
  assert.match(bare, /og:image" content="https:\/\/travelba\.fr\/og-square-v2\.png"/);
  assert.match(bare, /og:image:width" content="600"/);
  assert.match(bare, /og:image:height" content="600"/);
  assert.match(bare, /twitter:image" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(bare, /icon\.png" type="image\/png" sizes="512x512"/);
  assert.match(bare, /apple-touch-icon\.png" type="image\/png" sizes="180x180"/);
  assert.equal(bare.includes("og-concierge"), false);
  assert.equal(bare.includes("tba-mark"), false);
  assert.equal(/IATA|APST/.test(bare), false);
  assert.equal(bare.includes("TB-"), false);
  assert.match(bare, /favicon\.ico/);
  const upgraded = entryPreviewHtml("http://travelba.fr", "K7MQ2PX4");
  assert.match(upgraded, /og:image" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(upgraded, /og:image:secure_url" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(upgraded, /icon\.png" type="image\/png" sizes="512x512"/);
  const local = entryPreviewHtml("http://localhost:3000", "K7MQ2PX4");
  assert.match(local, /og:image" content="http:\/\/localhost:3000\/og-v2\.png"/);
  assert.equal(local.includes("og:image:secure_url"), false);
  const noCover = entryPreviewHtml(
    "https://travelba.fr",
    "K7MQ2PX4",
    stayPreviewCopy({
      origin: "https://travelba.fr",
      reference: "TB-2026-0004",
      place: "Avoriaz",
      hasCover: false,
    })
  );
  assert.match(noCover, /Séjour à Avoriaz/);
  assert.match(noCover, /og:image" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(noCover, /og:image:width" content="1200"/);
  assert.match(noCover, /og:image:height" content="630"/);
  assert.equal(noCover.includes("/api/covers"), false);
  assert.equal(noCover.includes("<img"), false);
  assert.match(noCover, /class="door plain"/);
  assert.match(bare, /class="door plain"/);
  assert.match(bare, /Votre espace personnel vous attend/);
});

test("la porte humaine n’attend ni le dossier ni la photo", () => {
  assert.equal(hasAuthSessionCookie(["sb-fsmfozxgujskluxakeoq-auth-token"]), true);
  assert.equal(hasAuthSessionCookie(["sb-fsmfozxgujskluxakeoq-auth-token.0"]), true);
  assert.equal(hasAuthSessionCookie(["sb-fsmfozxgujskluxakeoq-auth-token-code-verifier"]), false);
  assert.equal(hasAuthSessionCookie(["tb_desk"]), false);
  const html = entryInstantHtml("https://travelba.fr", "K7MQ2PX4");
  assert.match(html, /<title>Le Concierge<\/title>/);
  assert.match(html, /Ouvrir mon espace/);
  assert.match(html, /method="post"/);
  assert.match(html, /name="ouvrir"/);
  assert.match(html, /<script>location\.replace\(location\.pathname\+"\?ouvrir=1"\)<\/script>/);
  assert.equal(html.includes("<img"), false);
  assert.equal(html.includes("/api/covers"), false);
  assert.match(html, /og:title" content="Le Concierge"/);
  assert.match(html, /og:description" content="Votre espace personnel vous attend\."/);
  assert.match(html, /og:image" content="https:\/\/travelba\.fr\/og-v2\.png"/);
  assert.match(html, /og:image:width" content="1200"/);
  assert.match(html, /og:image:height" content="630"/);
  assert.equal(html.includes("token"), false);
  assert.equal(html.includes("hashed"), false);
  assert.equal(/location\.replace\("https?:/.test(html), false);
});

test("le chemin de retour reste interne", () => {
  assert.equal(safeNextPath("/mon-compte"), "/mon-compte");
  assert.equal(safeNextPath("https://evil.example"), "/mon-compte");
  assert.equal(safeNextPath("//evil.example"), "/mon-compte");
  assert.equal(safeNextPath("/\\evil.example"), "/mon-compte");
  assert.equal(safeNextPath("/%5Cevil.example"), "/mon-compte");
});

test("l’e-mail du lien est celui du titulaire, et l’entrée n’ouvre pas la connexion", () => {
  assert.equal(storedEntryEmail("  Benjamin@Travelba.fr "), "benjamin@travelba.fr");
  assert.equal(storedEntryEmail("pas une adresse"), null);
  assert.equal(storedEntryEmail("a@\nb.fr"), null);
  assert.equal(
    entryDestination({
      nextPath: "/mon-compte/reservations/TB-2026-0028",
      otpType: "magiclink",
      staff: false,
      mustSetPassword: false,
    }),
    "/mon-compte/reservations/TB-2026-0028"
  );
  assert.equal(
    entryDestination({
      nextPath: "/connexion?error=auth",
      otpType: "magiclink",
      staff: false,
      mustSetPassword: false,
    }),
    "/mon-compte"
  );
  assert.equal(
    entryDestination({
      nextPath: "/mon-compte",
      otpType: "invite",
      staff: false,
      mustSetPassword: false,
    }),
    "/connexion/mot-de-passe"
  );
  assert.equal(
    entryDestination({
      nextPath: "/admin/little-emperors",
      otpType: "invite",
      staff: true,
      mustSetPassword: true,
    }),
    "/connexion/mot-de-passe"
  );
  assert.equal(
    entryDestination({
      nextPath: "/connexion/mot-de-passe",
      otpType: "recovery",
      staff: true,
      mustSetPassword: false,
    }),
    "/connexion/mot-de-passe?nouveau=1"
  );
  assert.equal(
    entryDestination({
      nextPath: "/mon-compte",
      otpType: "recovery",
      staff: false,
      mustSetPassword: false,
    }),
    "/connexion/mot-de-passe?nouveau=1"
  );
  assert.equal(entryKeepsCurrentSession("magiclink", "session"), true);
  assert.equal(entryKeepsCurrentSession("invite", "session"), true);
  assert.equal(entryKeepsCurrentSession("recovery", "session"), false);
  assert.equal(entryKeepsCurrentSession("recovery", "open"), false);
  assert.equal(entryReplacementOtpType("recovery"), "recovery");
  assert.equal(entryReplacementOtpType("invite"), "magiclink");
  assert.equal(entryReplacementOtpType("magiclink"), "magiclink");
  const held = entryPreviewHtml("https://travelba.fr", "K7MQ2PX4", null, false);
  assert.equal(held.includes("<script"), false);
  assert.equal(held.includes("Ouvrir mon espace"), false);
  assert.equal(held.includes("Demandez-en un nouveau"), false);
  assert.match(held, /Ce lien ne s'ouvre plus/);
  assert.match(held, /method="post" action="https:\/\/travelba\.fr\/api\/auth\/lien-neuf"/);
  assert.match(held, /name="origine" value="entree"/);
  assert.match(held, /name="code" value="K7MQ2PX4"/);
  assert.match(held, /Recevoir un nouveau lien/);
  assert.match(held, /<a class="login" href="https:\/\/travelba\.fr\/connexion">Se connecter<\/a>/);
  assert.equal(held.includes("IATA"), false);
  assert.equal(held.includes("APST"), false);
  const partner = entryPreviewHtml("https://review.vercel.app", "K7MQ2PX4", null, true, ENTRY_DOOR_PARTNER);
  assert.equal(entryDoorForPath("/admin/little-emperors"), ENTRY_DOOR_PARTNER);
  assert.equal(entryDoorForPath("/mon-compte"), entryDoorForPath(null));
  assert.match(partner, /<html lang="en">/);
  assert.match(partner, /<title>Little Emperors<\/title>/);
  assert.match(partner, /Set your password/);
  assert.match(partner, /og:locale" content="en_GB"/);
  assert.equal(partner.includes("Ouvrir mon espace"), false);
  assert.equal(/\/og(-square)?(-v2)?\.png/.test(partner), false);
  assert.equal(partner.includes("Le Concierge"), false);
  assert.equal(partner.includes("Votre espace"), false);
  assert.equal(/[àâäéèêëïîôùûüçœ]/i.test(partner), false);
  const partnerHeld = entryPreviewHtml("https://review.vercel.app", "K7MQ2PX4", null, false, ENTRY_DOOR_PARTNER);
  assert.match(partnerHeld, /This link no longer opens/);
  assert.match(partnerHeld, /href="https:\/\/review\.vercel\.app\/admin\/login\?espace=myler"/);
  assert.equal(partnerHeld.includes("/connexion"), false);
  const previewHost = new Request("https://travelba.fr/e/c/K7MQ2PX4", {
    headers: {
      "x-forwarded-host": "travelba-git-cursor-myler-staging-review-025e-travelba.vercel.app",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(
    entryRequestOrigin(previewHost, "https://travelba.fr"),
    "https://travelba-git-cursor-myler-staging-review-025e-travelba.vercel.app"
  );
  const otherHost = new Request("https://travelba.fr/e/c/K7MQ2PX4", {
    headers: { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
  });
  assert.equal(entryRequestOrigin(otherHost, "https://travelba.fr"), "https://travelba.fr");
});

test("le lien court vit 24 h en magique, 30 jours en invitation, réinitialisation ou WhatsApp", () => {
  const hour = 60 * 60 * 1000;
  assert.equal(entryLinkTtlMs("magiclink"), 24 * hour);
  assert.equal(entryLinkTtlMs("magiclink", "email"), 24 * hour);
  assert.equal(entryLinkTtlMs("magiclink", "whatsapp"), WHATSAPP_ENTRY_TTL_MS);
  assert.equal(entryLinkTtlMs("invite", "whatsapp"), 30 * 24 * hour);
  assert.equal(entryLinkTtlMs("invite"), 30 * 24 * hour);
  assert.equal(entryLinkTtlMs("recovery"), 30 * 24 * hour);
  assert.equal(entryLinkTtlMs(null), 24 * hour);
  assert.equal(entryLinkTtlMs("signup"), 24 * hour);
  assert.equal(WHATSAPP_ENTRY_TTL_MS, 30 * 24 * hour);
});

test("une ligne sans expires_at expire 30 jours après sa création", () => {
  const created = "2026-10-01T10:00:00.000Z";
  assert.equal(
    entryLinkExpiresAt({ expires_at: null, created_at: created }).toISOString(),
    "2026-10-31T10:00:00.000Z"
  );
  assert.equal(
    entryLinkExpiresAt({ expires_at: "2026-10-02T10:00:00.000Z", created_at: created }).toISOString(),
    "2026-10-02T10:00:00.000Z"
  );
  assert.equal(entryLinkExpiresAt({}).getTime(), 0);
  const whatsappCreated = "2026-11-26T08:00:00.000Z";
  const stamped = "2026-11-27T08:00:00.000Z";
  assert.equal(
    entryLinkExpiresAt({ channel: "whatsapp", created_at: whatsappCreated, expires_at: stamped }).toISOString(),
    "2026-12-26T08:00:00.000Z"
  );
  assert.equal(
    entryLinkExpiresAt({ channel: "email", created_at: whatsappCreated, expires_at: stamped }).toISOString(),
    stamped
  );
  const afterDay = new Date("2026-11-28T08:00:00.000Z");
  const whatsappExpiry = entryLinkExpiresAt({ channel: "whatsapp", created_at: whatsappCreated, expires_at: stamped });
  assert.equal(
    entryReopenDecision({
      now: afterDay,
      expiresAt: whatsappExpiry,
      revokedAt: null,
      openCount: 1,
      hasSession: false,
      tokenValid: false,
    }),
    "regenerate"
  );
  assert.equal(
    entryReopenDecision({
      now: afterDay,
      expiresAt: whatsappExpiry,
      revokedAt: null,
      openCount: 2,
      hasSession: true,
      tokenValid: false,
    }),
    "session"
  );
  assert.equal(
    entryReopenDecision({
      now: new Date("2026-12-27T08:00:00.000Z"),
      expiresAt: whatsappExpiry,
      revokedAt: null,
      openCount: 0,
      hasSession: false,
      tokenValid: true,
    }),
    "refuse"
  );
});

const NOW = new Date("2026-10-04T12:00:00.000Z");
const LATER = new Date("2026-10-05T12:00:00.000Z");
const EARLIER = new Date("2026-10-04T11:59:00.000Z");
const fresh = { now: NOW, expiresAt: LATER, revokedAt: null, openCount: 0, hasSession: false };

test("une session déjà ouverte passe sans consommer le lien, sauf s’il est révoqué", () => {
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, tokenValid: true }), "session");
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, tokenValid: false }), "session");
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, openCount: 9, tokenValid: false }), "session");
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, expiresAt: EARLIER, tokenValid: false }), "session");
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, revokedAt: NOW, tokenValid: true }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, hasSession: true, revokedAt: NOW.toISOString(), tokenValid: false }), "refuse");
});

test("un lien révoqué, expiré ou ouvert cinq fois ne s’ouvre plus, même avec un jeton valable", () => {
  assert.equal(entryReopenDecision({ ...fresh, revokedAt: NOW, tokenValid: true }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, expiresAt: EARLIER, tokenValid: true }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, openCount: MAX_ENTRY_OPENS, tokenValid: true }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, openCount: MAX_ENTRY_OPENS, tokenValid: false }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, openCount: MAX_ENTRY_OPENS - 1, tokenValid: true }), "open");
  assert.equal(entryReopenDecision({ ...fresh, openCount: null, tokenValid: true }), "open");
});

test("un jeton consommé est régénéré tant que le lien est dans son délai, même longtemps après le premier usage", () => {
  assert.equal(entryReopenDecision({ ...fresh, tokenValid: false }), "regenerate");
  // Scanner d’e-mail à 10 h, vrai client à 12 h : le jeton Supabase a servi, le lien court reste bon.
  assert.equal(entryReopenDecision({ ...fresh, openCount: 1, tokenValid: false }), "regenerate");
  assert.equal(entryReopenDecision({ ...fresh, openCount: MAX_ENTRY_OPENS - 1, tokenValid: false }), "regenerate");
  assert.equal(entryReopenDecision({ ...fresh, expiresAt: EARLIER, tokenValid: false }), "refuse");
  assert.equal(entryReopenDecision({ ...fresh, expiresAt: NOW, tokenValid: false }), "regenerate");
});

test("un lien WhatsApp ouvert par un client vaut opt-in, pas un lien e-mail ni un collègue", () => {
  assert.equal(entryOptInFromLink({ channel: "whatsapp", staff: false }), true);
  assert.equal(entryOptInFromLink({ channel: "whatsapp", staff: true }), false);
  assert.equal(entryOptInFromLink({ channel: "email", staff: false }), false);
  assert.equal(entryOptInFromLink({ channel: null, staff: false }), false);
});

test("la couverture ne se sert qu’à un lien vivant, « Votre séjour », sur sa référence", () => {
  const link = {
    revoked_at: null,
    expires_at: LATER.toISOString(),
    created_at: EARLIER.toISOString(),
    show_cover: true,
    next_path: "/mon-compte/reservations/TB-2026-0004",
  };
  assert.equal(entryCoverAllowed({ link, reference: "TB-2026-0004", now: NOW }), true);
  assert.equal(entryCoverAllowed({ link, reference: "TB-2026-0005", now: NOW }), false);
  assert.equal(entryCoverAllowed({ link: { ...link, show_cover: false }, reference: "TB-2026-0004", now: NOW }), false);
  assert.equal(entryCoverAllowed({ link: { ...link, revoked_at: NOW.toISOString() }, reference: "TB-2026-0004", now: NOW }), false);
  assert.equal(entryCoverAllowed({ link: { ...link, expires_at: EARLIER.toISOString() }, reference: "TB-2026-0004", now: NOW }), false);
  assert.equal(entryCoverAllowed({ link: { ...link, next_path: "/mon-compte" }, reference: "TB-2026-0004", now: NOW }), false);
  assert.equal(entryCoverAllowed({ link: null, reference: "TB-2026-0004", now: NOW }), false);
  const legacy = { ...link, expires_at: null, created_at: "2026-10-01T00:00:00.000Z" };
  assert.equal(entryCoverAllowed({ link: legacy, reference: "TB-2026-0004", now: NOW }), true);
});

test("une colonne absente se reconnaît au code ou au message", () => {
  assert.equal(isMissingColumnError({ code: "42703", message: "column does not exist" }, "expires_at"), true);
  assert.equal(isMissingColumnError({ code: "PGRST204", message: "" }, "expires_at"), true);
  assert.equal(
    isMissingColumnError({ code: null, message: "Could not find the 'expires_at' column" }, "expires_at"),
    true
  );
  assert.equal(isMissingColumnError({ code: "23505", message: "duplicate key" }, "expires_at"), false);
  assert.equal(isMissingColumnError(null, "expires_at"), false);
});

test("desk is an entry channel, other strings are not", () => {
  assert.equal(isEntryChannel("desk"), true);
  assert.equal(isEntryChannel("email"), true);
  assert.equal(isEntryChannel("whatsapp"), true);
  assert.equal(isEntryChannel("sms"), false);
  assert.equal(isEntryChannel(null), false);
});

import { createHash, randomBytes } from "node:crypto";
import { siteConfig } from "../site";
import { accessLoginEmailVariable } from "./login-email";
import { greetingForWhatsapp, CONCIERGE_SIGNATURE, type WhatsappSendResult } from "./whatsapp";

export { accessLoginEmailVariable, loginEmailFromSearch } from "./login-email";

/**
 * Nom Twilio du modèle. `acces_client` a été refusé par Meta et ne se réutilise pas.
 * Le SID reste sous la variable `TWILIO_CONTENT_ACCES_CLIENT`.
 */
export const ACCESS_TEMPLATE_KEY = "espace_client_lien";
export const ACCESS_TEMPLATE_ENV = "TWILIO_CONTENT_ACCES_CLIENT";
export const ACCESS_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Ouvertures réussies au plus, comme le lien court. Une session déjà ouverte ne compte pas. */
export const MAX_ACCESS_OPENS = 5;
export const ACCESS_HOME_PATH = "/mon-compte";
export const ACCESS_HOTELS_PATH = "/mon-compte/hotels";

/** Seules ces pages peuvent s’ouvrir après le jeton. */
export function accessNextPath(value: string | null | undefined) {
  const path = (value || "").split("?")[0];
  if (path === ACCESS_HOTELS_PATH) return ACCESS_HOTELS_PATH;
  return ACCESS_HOME_PATH;
}
export const ACCESS_TOKEN_BYTES = 32;

/** 32 octets en base64url : 43 caractères, sans padding. */
export const EXAMPLE_ACCESS_TOKEN = "exempleAcces30joursExempleAcces30joursExXXX";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const TEMPLATE_BODY = [
  "Bonjour {{1}},",
  "",
  "Comme demandé, voici le lien vers votre espace client Travel BA, où retrouver vos voyages et documents. Ce lien personnel reste valable 30 jours.",
  "",
  CONCIERGE_SIGNATURE,
].join("\n");

export function isAccessToken(value: string) {
  return TOKEN_RE.test(value);
}

/** Jeton aléatoire. Il ne doit ni être écrit en base, ni partir dans un journal. */
export function createAccessToken() {
  return randomBytes(ACCESS_TOKEN_BYTES).toString("base64url");
}

/** Empreinte SHA-256 hex. Seule valeur conservée. */
export function hashAccessToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function accessExpiresAt(now: Date) {
  return new Date(now.getTime() + ACCESS_LINK_TTL_MS);
}

export function accessOtpType(mustSetPassword: boolean): "magiclink" | "recovery" {
  return mustSetPassword ? "recovery" : "magiclink";
}

export type AccessGate = "preview" | "busy" | "same" | "open" | "refuse";

/**
 * Aperçu WhatsApp : on ne consomme pas le jeton.
 * Une session du même compte passe avant l’expiration et le plafond.
 * Un jeton révoqué est refusé, même avec une session.
 * Sinon plusieurs ouvertures, dans les 30 jours, tant que le plafond n’est pas atteint.
 * `openCount` absent : le plafond n’est pas encore en base, on n’enferme pas le lien.
 */
export function accessLinkGate(input: {
  tokenOk: boolean;
  alive: boolean;
  revoked?: boolean;
  openCount?: number | null;
  openRequested: boolean;
  previewBot: boolean;
  sessionEmail: string | null | undefined;
  accountEmail: string | null | undefined;
}): AccessGate {
  const revoked = input.revoked === true;
  const over = typeof input.openCount === "number" && input.openCount >= MAX_ACCESS_OPENS;
  const reusable = input.tokenOk && input.alive && !revoked && !over;
  if (!input.openRequested || input.previewBot) return reusable ? "preview" : "refuse";
  if (!input.tokenOk || revoked) return "refuse";
  const session = (input.sessionEmail || "").trim().toLowerCase();
  const account = (input.accountEmail || "").trim().toLowerCase();
  if (session && account && session !== account) return "busy";
  if (session && account && session === account) return "same";
  if (!input.alive || over) return "refuse";
  return "open";
}

/** Ni révoqué, ni expiré. Une ouverture déjà faite ne ferme pas le jeton. */
export function accessRowAlive(row: { expires_at: string; revoked_at: string | null; used_at?: string | null } | null, now: Date) {
  if (!row) return false;
  if (row.revoked_at) return false;
  const expires = Date.parse(row.expires_at);
  return Number.isFinite(expires) && expires > now.getTime();
}

function cleanName(firstName: string | null | undefined) {
  return (greetingForWhatsapp(firstName) || "").replace(/[\r\n]+/g, " ").trim().slice(0, 40);
}

/** {{1}} prénom, {{2}} jeton du bouton. Pas d’URL dans le corps. L’e-mail reste requis, il n’entre pas dans le message. */
export function accessContentVariables(firstName: string | null | undefined, email: string, token: string) {
  if (!isAccessToken(token)) return null;
  if (!accessLoginEmailVariable(email)) return null;
  const name = cleanName(firstName);
  if (/https?:|travelba\.fr|\/acces|\/connexion|mot de passe/i.test(name)) return null;
  return { "1": name || " ", "2": token };
}

/** Texte du journal. Le jeton et les adresses n’y entrent pas. */
export function accessTemplatePreview(firstName: string | null | undefined) {
  const text = TEMPLATE_BODY.replace("{{1}}", cleanName(firstName) || "");
  if (/\{\{\d+\}\}/.test(text)) return null;
  return text.replace("Bonjour ,", "Bonjour,");
}

export function accessContentDrafts() {
  return [
    {
      template: ACCESS_TEMPLATE_KEY,
      env: ACCESS_TEMPLATE_ENV,
      friendlyName: ACCESS_TEMPLATE_KEY,
      create: {
        friendly_name: ACCESS_TEMPLATE_KEY,
        language: "fr" as const,
        variables: {
          "1": "Camille",
          "2": EXAMPLE_ACCESS_TOKEN,
        },
        types: {
          "twilio/call-to-action": {
            body: TEMPLATE_BODY,
            actions: [
              {
                type: "URL" as const,
                title: "Ouvrir mon espace",
                url: `${siteConfig.url}/acces/{{2}}`,
              },
            ],
          },
        },
      },
    },
  ];
}

/** Retire le jeton, l’adresse et le téléphone d’un accusé Twilio avant de l’écrire. */
export function accessSafeDetail(detail: string | undefined, secret?: string | null) {
  let text = detail || "";
  if (secret) text = text.split(secret).join("");
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\/acces\/[A-Za-z0-9_-]+/g, "")
    .replace(/[A-Za-z0-9_-]{43}/g, "")
    .replace(/\+?\d{8,}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export function accessPreviewMarkup() {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Le Concierge</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#faf9f6;color:#0b192c">
<main style="max-width:420px;margin:12vh auto;padding:0 20px">
<h1 style="font-size:22px;margin:0 0 12px">Votre espace</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Ce lien est personnel et reste valable 30 jours. Vous pouvez l’ouvrir plusieurs fois. Il ouvre votre espace, ou la page pour choisir votre mot de passe.</p>
<p style="margin:0"><a id="ouvrir" href="" style="display:inline-block;background:#0b192c;color:#faf9f6;text-decoration:none;border-radius:999px;padding:12px 18px;font-weight:700">Ouvrir mon espace</a></p>
</main>
<script>
document.getElementById("ouvrir").addEventListener("click", function (event) {
  event.preventDefault();
  var url = new URL(location.href);
  url.searchParams.set("ouvrir", "1");
  location.assign(url.toString());
});
</script>
</body>
</html>`;
}

function escapeAccessHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Lien mort. Le bouton poste le jeton déjà présent dans l’adresse : aucun script, le robot ne l’envoie pas. */
export function accessDeadMarkup(token?: string | null) {
  const renew =
    token && isAccessToken(token)
      ? `<form method="post" action="/api/auth/lien-neuf" style="margin:0 0 16px">
<input type="hidden" name="origine" value="acces">
<input type="hidden" name="jeton" value="${escapeAccessHtml(token)}">
<button type="submit" style="display:inline-block;background:#0b192c;color:#f3ede2;border:0;border-radius:999px;padding:12px 18px;font-weight:700;font-size:15px">Recevoir un nouveau lien</button>
</form>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Il part par e-mail, vers l'adresse de votre espace.</p>`
      : "";
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Le Concierge</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#faf9f6;color:#0b192c">
<main style="max-width:420px;margin:12vh auto;padding:0 20px">
<h1 style="font-size:22px;margin:0 0 12px">Ce lien ne s’ouvre plus</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Il a expiré, il a atteint sa limite d’ouvertures, ou il a été révoqué.</p>
${renew}
<p style="margin:0"><a href="/connexion" style="color:#0b192c;font-weight:700">Se connecter</a></p>
</main>
</body>
</html>`;
}

export function accessBusyMarkup() {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Le Concierge</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#faf9f6;color:#0b192c">
<main style="max-width:420px;margin:12vh auto;padding:0 20px">
<h1 style="font-size:22px;margin:0 0 12px">Une session est déjà ouverte ici</h1>
<p style="font-size:15px;line-height:1.5;margin:0">Ce navigateur est connecté à un autre compte. Ouvrez le lien dans une fenêtre privée ou sur le téléphone du client. Le lien reste valable.</p>
</main>
</body>
</html>`;
}

export type AccessJournalRow = {
  customer_id: string;
  body: string;
  status: "queued" | "sent" | "failed";
  error: string | null;
  phone: string | null;
  author_staff_id: string | null;
  twilio_sid: string | null;
  payload: { actor: string } | null;
};

export type AccessDeliverResult =
  | { ok: true; sid: string; statut: "sent"; message: string }
  | { ok: false; code: "variables" | "insert" | "journal" | "rejected"; statut: "failed"; message: string };

export async function deliverAccessResend(
  input: {
    customerId: string;
    email: string;
    firstName: string | null | undefined;
    phone: string | null;
    token: string;
    staffId: string | null;
    actor: string;
    nextPath?: string;
    body?: string | null;
    variables?: Record<string, string> | null;
    failSummary?: string;
    okSummary?: string;
  },
  deps: {
    insertToken: (row: {
      customerId: string;
      tokenHash: string;
      expiresAt: string;
      staffId: string | null;
      nextPath: string;
    }) => Promise<boolean>;
    revokeHash: (tokenHash: string) => Promise<void>;
    send: (variables: Record<string, string>) => Promise<WhatsappSendResult>;
    remember: (row: AccessJournalRow) => Promise<boolean>;
    audit: (summary: string) => Promise<void>;
    now?: Date;
  }
): Promise<AccessDeliverResult> {
  const now = deps.now ?? new Date();
  const variables = input.variables === undefined ? accessContentVariables(input.firstName, input.email, input.token) : input.variables;
  const body = input.body === undefined ? accessTemplatePreview(input.firstName) : input.body;
  const actor = input.actor.replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "l’agence";
  const failSummary = input.failSummary || `Échec du renvoi des accès par WhatsApp (${actor}).`;
  const okSummary = input.okSummary || `Accès renvoyés par WhatsApp (${actor}).`;
  if (!variables || !body) {
    await deps.audit(failSummary);
    return { ok: false, code: "variables", statut: "failed", message: "Ce message ne peut pas partir par WhatsApp." };
  }
  const tokenHash = hashAccessToken(input.token);
  const inserted = await deps.insertToken({
    customerId: input.customerId,
    tokenHash,
    expiresAt: accessExpiresAt(now).toISOString(),
    staffId: input.staffId,
    nextPath: accessNextPath(input.nextPath),
  });
  if (!inserted) {
    await deps.audit(failSummary);
    return { ok: false, code: "insert", statut: "failed", message: "Le lien n’a pas pu être préparé. Rien n’a été envoyé." };
  }
  const base = {
    customer_id: input.customerId,
    body,
    phone: input.phone,
    author_staff_id: input.staffId,
    payload: input.staffId ? null : { actor },
  };
  const queued = await deps.remember({ ...base, status: "queued", error: null, twilio_sid: null });
  if (!queued) {
    await deps.revokeHash(tokenHash);
    await deps.audit(failSummary);
    return { ok: false, code: "journal", statut: "failed", message: "L’envoi n’a pas pu être enregistré. Rien n’a été envoyé." };
  }
  const sent = await deps.send(variables);
  if (!sent.ok) {
    await deps.revokeHash(tokenHash);
    const error = accessSafeDetail(sent.detail, input.token) || sent.reason;
    await deps.remember({ ...base, status: "failed", error, twilio_sid: null });
    await deps.audit(failSummary);
    return { ok: false, code: "rejected", statut: "failed", message: "WhatsApp n’a pas pu remettre le message. Réessayez." };
  }
  await deps.remember({ ...base, status: "sent", error: null, twilio_sid: sent.sid });
  await deps.audit(okSummary);
  return { ok: true, sid: sent.sid, statut: "sent", message: okSummary };
}

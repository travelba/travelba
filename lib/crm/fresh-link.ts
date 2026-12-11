import { isEntryCode } from "./entry-code";
import { isAccessToken } from "./access-resend";

export const FRESH_LINK_PATH = "/api/auth/lien-neuf";

export type FreshKind = "entree" | "acces";

const PAGE = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0B192C">
<title>Le Concierge</title>
</head>
<body style="margin:0;min-height:100vh;background:#0B192C;color:#F3EDE2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<main style="max-width:420px;margin:0 auto;padding:18vh 22px 40px">
<p style="margin:0 0 14px;font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#C5A880">Travel Business Agency</p>
<h1 style="margin:0;font-family:Georgia,Palatino,serif;font-size:32px;font-weight:500">Nouveau lien</h1>
<p style="margin:14px 0 0;font-size:16px;line-height:1.5;color:#E4D5BE">__BODY__</p>
<p style="margin:22px 0 0"><a href="/connexion" style="color:#C5A880;font-weight:700">Se connecter</a></p>
</main>
</body>
</html>`;

function page(body: string) {
  return PAGE.replace("__BODY__", body);
}

/** Même phrase que le lien ait été reconnu ou non : on ne confirme pas le compte. */
export function freshLinkSentHtml() {
  return page("Si ce lien correspond à un espace, un nouveau lien part par e-mail vers l'adresse enregistrée.");
}

export function freshLinkLimitedHtml() {
  return page("Trop de demandes. Réessayez dans quelques minutes, ou connectez-vous.");
}

export function freshLinkFailedHtml() {
  return page("Le nouveau lien n'a pas pu partir. Réessayez dans un instant, ou connectez-vous.");
}

export function readFreshLinkFields(fields: {
  origine?: string | null;
  code?: string | null;
  jeton?: string | null;
}): { kind: FreshKind; secret: string } | null {
  if (fields.origine === "entree") {
    const code = (fields.code || "").trim().toUpperCase();
    if (!isEntryCode(code)) return null;
    return { kind: "entree", secret: code };
  }
  if (fields.origine === "acces") {
    const token = (fields.jeton || "").trim();
    if (!isAccessToken(token)) return null;
    return { kind: "acces", secret: token };
  }
  return null;
}

/**
 * Envoie un lien magique par e-mail au compte du lien mort.
 * Le robot d’aperçu, un formulaire vide ou une limite ne déclenchent aucun envoi.
 * La page ne contient ni l’adresse, ni le jeton, ni le nouveau lien.
 */
export async function fulfillFreshLink(
  input: {
    kind: FreshKind | null;
    secret: string;
    previewBot: boolean;
    limited: boolean;
    blocked: boolean;
  },
  deps: {
    resolveEmail: (kind: FreshKind, secret: string) => Promise<string | null>;
    sendEmail: (email: string) => Promise<boolean>;
  }
): Promise<{ status: number; html: string; sent: boolean }> {
  if (input.limited) return { status: 429, html: freshLinkLimitedHtml(), sent: false };
  if (input.previewBot || input.blocked || !input.kind || !input.secret) {
    return { status: 200, html: freshLinkSentHtml(), sent: false };
  }
  const email = await deps.resolveEmail(input.kind, input.secret);
  if (!email) return { status: 200, html: freshLinkSentHtml(), sent: false };
  const sent = await deps.sendEmail(email);
  if (!sent) return { status: 200, html: freshLinkFailedHtml(), sent: false };
  return { status: 200, html: freshLinkSentHtml(), sent: true };
}

/** Compte coupé par l’agence (`banned_until` ou collègue inactif). */
export function disabledAccountMessage(lang: "fr" | "en" = "fr") {
  return lang === "en"
    ? "This account is disabled. Contact an administrator."
    : "Ce compte est désactivé. Contactez un administrateur.";
}

/** `auth.users.banned_until` encore dans le futur. Une date passée ou vide ne compte pas. */
export function isBannedUntil(value: string | null | undefined, now = Date.now()) {
  if (!value) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && time > now;
}

export function isUserBannedError(error: { code?: string | null; message?: string | null } | null | undefined) {
  if (!error) return false;
  if (error.code === "user_banned") return true;
  return /user is banned/i.test(error.message || "");
}

/**
 * Message à montrer à la place du formulaire.
 * `staffActive` null : pas un collègue. false : accès coupé. true : collègue actif.
 */
export function passwordAccessMessage(input: {
  bannedUntil: string | null | undefined;
  staffActive: boolean | null;
  lang?: "fr" | "en";
  now?: number;
}) {
  if (isBannedUntil(input.bannedUntil, input.now)) return disabledAccountMessage(input.lang);
  if (input.staffActive === false) return disabledAccountMessage(input.lang);
  return null;
}

/** Page servie quand le lien de récupération tombe sur un compte désactivé. Aucun jeton. */
export function accountDisabledPageHtml() {
  const message = disabledAccountMessage("fr");
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Compte désactivé</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#faf9f6;color:#0b192c">
<main style="max-width:420px;margin:12vh auto;padding:0 20px">
<h1 style="font-size:20px;margin:0 0 12px">Compte désactivé</h1>
<p style="font-size:15px;line-height:1.5;margin:0">${message}</p>
</main>
</body>
</html>`;
}

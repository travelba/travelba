import { siteConfig } from "@/lib/site";

const NAVY = "#0B192C";
const GOLD = "#C5A880";
const CREAM = "#FAF9F6";
const MUTED = "#5C6570";
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Adresse absolue d’un bouton d’e-mail.
 * Un chemin relatif (`/admin/…`) n’a pas de site dans Gmail ni Apple Mail : le clic n’ouvre rien.
 * `javascript:` et les adresses sans http(s) ne deviennent pas un bouton.
 */
export function absoluteMailHref(href: string | null | undefined, origin = siteConfig.url) {
  const raw = (href || "").trim();
  if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return null;
  const base = (origin || siteConfig.url).trim().replace(/\/$/, "") || siteConfig.url;
  try {
    const url = /^https?:\/\//i.test(raw)
      ? new URL(raw)
      : raw.startsWith("/") && !raw.startsWith("//")
        ? new URL(raw, `${base}/`)
        : null;
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Bouton cliquable dans Gmail (web et mobile) et Apple Mail.
 * Le fond et le padding sont sur le lien (`inline-block`), pas sur une cellule
 * en `display:block`. Une carte en `overflow:hidden` avale le clic : le bouton
 * s’affiche, rien ne s’ouvre.
 */
function mailButton(label: string, href: string) {
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:24px auto 0;">
              <tr>
                <td align="center" bgcolor="${NAVY}" style="background:${NAVY};border-radius:12px;">
                  <a href="${href}" target="_blank" style="display:inline-block;padding:16px 22px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:${GOLD};text-decoration:none;background:${NAVY};border-radius:12px;">${label}</a>
                </td>
              </tr>
            </table>`;
}

/** E-mail transactionnel — Sovereign Horizon (pas le rouge Aura). */
export function agencyEmailHtml(opts: {
  title: string;
  bodyHtml: string;
  /** Absent quand il ne faut pas proposer d’action (visa ou ESTA déjà valable). */
  ctaLabel?: string;
  ctaHref?: string;
  footnote?: string;
  preheader?: string;
  lang?: "fr" | "en";
}) {
  const title = escapeHtml(opts.title);
  const ctaLabel = opts.ctaLabel ? escapeHtml(opts.ctaLabel) : "";
  const href = absoluteMailHref(opts.ctaHref);
  const cta = ctaLabel && href ? mailButton(ctaLabel, escapeHtml(href)) : "";
  const logo = escapeHtml(`${siteConfig.url}${siteConfig.logoSrc}`);
  const preheader = escapeHtml(opts.preheader || opts.title);
  const phone = escapeHtml(siteConfig.phoneDisplay);
  const email = escapeHtml(siteConfig.contactEmail);
  const address = escapeHtml(siteConfig.address.full);
  const name = escapeHtml(siteConfig.name);
  const footnote = opts.footnote
    ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:${MUTED};font-family:${FONT}">${opts.footnote}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="${opts.lang === "en" ? "en" : "fr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="format-detection" content="telephone=no,address=no,email=no">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:${CREAM};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:16px;">
        <tr>
          <td style="background:${NAVY};padding:22px 28px;border-radius:16px 16px 0 0;">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="width:64px;height:64px;line-height:0;font-size:0;" valign="middle">
                  <img src="${logo}" width="64" height="64" alt="TBA" style="display:block;width:64px;height:64px;border:0;" />
                </td>
                <td valign="middle" style="padding-left:12px;font-family:${FONT};font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${GOLD};">Travel Business Agency</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 28px 28px;color:${NAVY};font-family:${FONT};">
            <h1 style="margin:0 0 16px;font-family:${FONT};font-size:24px;line-height:1.25;font-weight:700;color:${NAVY};">${title}</h1>
            ${opts.bodyHtml}
            ${cta}
            ${footnote}
          </td>
        </tr>
        <tr>
          <td style="padding:18px 28px 22px;border-top:1px solid ${GOLD};border-radius:0 0 16px 16px;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};">
            <p style="margin:0;color:${MUTED};">${name}</p>
            <p style="margin:0;color:${MUTED};">${address}</p>
            <p style="margin:0;">
              <a href="tel:+${siteConfig.whatsappNumber}" style="color:${MUTED};text-decoration:none;">${phone}</a>
              <span style="color:${MUTED};"> · </span>
              <a href="mailto:${email}" style="color:${MUTED};text-decoration:none;">${email}</a>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export { escapeHtml };

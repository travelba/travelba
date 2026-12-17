/** Lien de paiement : le jeton ne sort ni dans un journal ni dans un log. */

const PAY_WORD = /pay|payment|checkout|invoice|secure|adyen|stripe|worldpay|pci|reglement|paiement|authoriz/i;

export function paymentHost(url: string) {
  try {
    return new URL(url).hostname.replace(/\.$/, "").toLowerCase();
  } catch {
    return "";
  }
}

export function isCmiPaymentHost(url: string) {
  const host = paymentHost(unwrapTrackingUrl(url));
  return host === "cmi.co.ma" || host.endsWith(".cmi.co.ma");
}

export function isAccorPaymentHost(url: string) {
  const host = paymentHost(url);
  return (
    host === "link.all.com" ||
    host.endsWith(".link.all.com") ||
    host === "hera.accor.com" ||
    host.endsWith(".hera.accor.com")
  );
}

/** Connexion du portail conseillers, sans jeton. Ce n’est pas une page de paiement. */
export function isHeraAdvisorLoginUrl(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/\.$/, "").toLowerCase();
    if (host !== "hera.accor.com" && !host.endsWith(".hera.accor.com")) return false;
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return path === "/login" && !parsed.search;
  } catch {
    return false;
  }
}

/** Enveloppe EdgePilot ou Proofpoint : on garde le lien https intérieur. */
export function unwrapTrackingUrl(url: string) {
  let current = url.trim();
  for (let hop = 0; hop < 4; hop += 1) {
    const next = unwrapTrackingOnce(current);
    if (!next || next === current) return current;
    current = next;
  }
  return current;
}

function unwrapTrackingOnce(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/\.$/, "").toLowerCase();
    if (host === "link.edgepilot.com" || host.endsWith(".edgepilot.com")) {
      const inner = parsed.searchParams.get("u");
      if (inner && /^https:\/\//i.test(inner)) return inner;
    }
    if (host === "urldefense.com" || host.endsWith(".urldefense.com")) {
      const match = parsed.pathname.match(/__+(https?:\/+.+?)__+/i);
      if (!match) return null;
      const fixed = match[1].replace(/^(https?):\/(?!\/)/i, "$1://");
      if (/^https?:\/\//i.test(fixed)) return fixed;
    }
    return null;
  } catch {
    return null;
  }
}

/** Lien de paiement ou d’autorisation. Le site vitrine de l’hôtel ne compte pas. Un lien Accor (link.all.com) compte. */
export function isPaymentUrl(url: string) {
  const target = unwrapTrackingUrl(url);
  if (isHeraAdvisorLoginUrl(target)) return false;
  if (isAccorPaymentHost(target)) return true;
  return PAY_WORD.test(target);
}

/** Hôte seulement. Le chemin et la requête, qui portent le jeton, disparaissent. */
export function redactPaymentUrl(url: string) {
  const host = paymentHost(url);
  if (!host) return "https://…";
  const protocol = url.trim().toLowerCase().startsWith("http:") ? "http:" : "https:";
  return `${protocol}//${host}/…`;
}

/** Masque chaque lien de paiement présent dans un texte. Le reste de la phrase reste. */
export function redactPaymentUrlsInText(text: string) {
  return text.replace(/https?:\/\/[^\s<>"')\]]+/gi, (raw) => {
    const url = raw.replace(/[.,;]+$/, "");
    if (!isPaymentUrl(url)) return raw;
    return redactPaymentUrl(url) + raw.slice(url.length);
  });
}

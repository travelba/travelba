/** Lien de paiement : le jeton ne sort ni dans un journal ni dans un log. */

const PAY_WORD = /pay|payment|checkout|invoice|secure|adyen|stripe|worldpay|pci|reglement|paiement|authoriz/i;

export function paymentHost(url: string) {
  try {
    return new URL(url).hostname.replace(/\.$/, "").toLowerCase();
  } catch {
    return "";
  }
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

/** Lien de paiement ou d’autorisation. Le site vitrine de l’hôtel ne compte pas. Un lien Accor (link.all.com) compte. */
export function isPaymentUrl(url: string) {
  if (isAccorPaymentHost(url)) return true;
  return PAY_WORD.test(url);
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

/** Pages locales. Aucun prestataire n’est contacté. */

const FIELDS = `
  <form method="post">
    <input autocomplete="cc-number" name="number" />
    <input autocomplete="cc-exp" name="expiry" />
    <input autocomplete="cc-csc" name="cvc" />
    <button type="submit">Payer</button>
  </form>
`;

export function stripeCheckoutHtml(amount: string) {
  return `<main data-checkout="stripe"><h1>Paiement</h1><p>Total ${amount}</p>${FIELDS}</main>`;
}

export function adyenCheckoutHtml(amount: string) {
  return `<main data-checkout="adyen"><p class="adyen-checkout__amount">${amount}</p>${FIELDS}</main>`;
}

export function worldpayCheckoutHtml(amount: string) {
  return `<main data-checkout="worldpay"><p>Amount due ${amount}</p>${FIELDS}</main>`;
}

/** Page Accor simulée (link.all.com). Aucun appel au vrai site. */
export function accorLinkHtml(amount: string) {
  return `<main data-checkout="accor"><p>Sofitel Marrakech Palais Imperial</p><p>Amount due ${amount}</p>${FIELDS}</main>`;
}

export function threeDsHtml() {
  return `<main><h1>3D Secure</h1><p>Authentication required</p>${FIELDS}</main>`;
}

export function paidHtml() {
  return `<main><p>Thank you for your payment</p><p>731,90 EUR</p></main>`;
}

/** Page Accor simulée (hera.accor.com) : cookies, titulaire, iframes du prestataire. */
export function heraAccorHtml(amount: string, action = "/hera-result") {
  return `<!doctype html><form method="post" action="${action}">
    <button type="button" id="onetrust-accept-btn-handler">Tout accepter</button>
    <p>Sofitel Marrakech Palais Imperial</p>
    <p>Montant à payer ${amount}</p>
    <label>Titulaire <input autocomplete="cc-name" name="holder" /></label>
    <iframe name="card-number" title="Iframe for card number" src="/psp/numero"></iframe>
    <iframe name="expiry-date" title="Iframe for expiry date" src="/psp/expiration"></iframe>
    <iframe name="security-code" title="Iframe for security code" src="/psp/cvc"></iframe>
    <button type="submit">Payer</button>
  </form>`;
}

export function heraFrameHtml(role: "numero" | "expiration" | "cvc") {
  const auto = role === "numero" ? "cc-number" : role === "expiration" ? "cc-exp" : "cc-csc";
  return `<!doctype html><input autocomplete="${auto}" />`;
}

export function heraPaidHtml() {
  return `<main><p>Thank you for your payment</p><p>663,00 EUR</p></main>`;
}

export function heraDeclinedHtml() {
  return `<main><p>Paiement refusé</p><p>663,00 EUR</p></main>`;
}

export function heraChallengeHtml(resolve: boolean) {
  const script = resolve
    ? `<script>setTimeout(() => { document.body.innerText = "Thank you for your payment"; }, 1200);</script>`
    : "";
  return `<main><h1>3D Secure</h1><p>Authentication required</p>${script}</main>`;
}

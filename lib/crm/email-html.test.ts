import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { absoluteMailHref, agencyEmailHtml } from "./email-html";

describe("agencyEmailHtml", () => {
  const html = agencyEmailHtml({
    title: "Votre espace est prêt",
    bodyHtml: "<p>Bonjour Simon,</p>",
    ctaLabel: "Accéder à mon espace",
    ctaHref: "https://travelba.fr/auth/callback?token_hash=abc",
    footnote: "Si vous n’êtes pas à l’origine de cette invitation, ignorez cet e-mail.",
    preheader: "Définissez votre mot de passe",
  });

  it("uses the message as the title, not the TBA acronym", () => {
    assert.match(html, /<h1[^>]*>Votre espace est prêt<\/h1>/);
    assert.doesNotMatch(html, /<h1[^>]*>TBA<\/h1>/);
  });

  it("keeps the wordmark in the navy band", () => {
    assert.match(html, /background:#0B192C/);
    assert.match(html, /Travel Business Agency/);
  });

  it("uses the circular TBA mark, not a square monogram", () => {
    assert.match(html, /src="https:\/\/travelba\.fr\/brand\/logo-tba\.png"/);
    assert.doesNotMatch(html, /border-radius:8px[^>]*>TBA</);
  });

  it("omits the button when there is nothing to propose", () => {
    const quiet = agencyEmailHtml({
      title: "Votre ESTA",
      bodyHtml: "<p>Votre ESTA est valable jusqu’au 29/08/2027.</p>",
    });
    assert.doesNotMatch(quiet, /Faire l’ESTA/);
    assert.match(quiet, /valable jusqu’au 29\/08\/2027/);
  });

  it("forces muted color on phone and email", () => {
    assert.match(html, /href="tel:\+33756841315"[^>]*color:#5C6570/);
    assert.match(html, /href="mailto:contact@travelba\.fr"[^>]*color:#5C6570/);
  });

  it("includes a hidden preheader and the address", () => {
    assert.match(html, /display:none/);
    assert.match(html, /Levallois-Perret/);
  });

  it("ouvre le bouton : lien https, inline-block, carte sans overflow", () => {
    assert.match(
      html,
      /<a href="https:\/\/travelba\.fr\/auth\/callback\?token_hash=abc" target="_blank" style="display:inline-block;/
    );
    assert.doesNotMatch(html, /display:block;padding:16px/);
    const card = html.slice(html.indexOf('width="560"'));
    assert.doesNotMatch(card, /overflow:\s*hidden/);
  });

  it("rend absolu un chemin d’admin, et n’émet pas un bouton javascript", () => {
    const opened = agencyEmailHtml({
      title: "Dossier",
      bodyHtml: "<p>Un message est arrivé.</p>",
      ctaLabel: "Ouvrir le dossier",
      ctaHref: "/admin/boite?onglet=whatsapp&filtre=non-lus",
    });
    assert.match(opened, /href="https:\/\/travelba\.fr\/admin\/boite\?onglet=whatsapp&amp;filtre=non-lus"/);
    const dead = agencyEmailHtml({
      title: "Dossier",
      bodyHtml: "<p>Rien.</p>",
      ctaLabel: "Ouvrir",
      ctaHref: "javascript:void(0)",
    });
    assert.doesNotMatch(dead, /javascript:/);
    assert.doesNotMatch(dead, /Ouvrir/);
    assert.equal(absoluteMailHref("//evil.example"), null);
    assert.equal(absoluteMailHref(""), null);
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StatementRequest } from "../../components/account/StatementRequest";
import { clientStatementScope } from "./statement-access";
import { statementPdfResponse } from "./statement-send";
import { statementViewHref, statementWantsView } from "./statement-filename";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("voir le relevé ouvre le même PDF dans l’onglet, sans envoi", () => {
  const account = renderToStaticMarkup(
    createElement(StatementRequest, { endpoint: "/api/client/ledger/releve", audience: "client" })
  );
  assert.match(account, /Voir le relevé/);
  assert.match(account, /href="\/api\/client\/ledger\/releve\?voir=1"/);
  assert.match(account, /target="_blank"/);
  assert.match(account, /Demander un relevé/);
  assert.equal(/method="post"/i.test(account), false);

  const dossier = renderToStaticMarkup(
    createElement(StatementRequest, {
      endpoint: "/api/admin/bookings/4fecbf41-8979-4127-8f01-7d7abd8ae72c/releve",
      audience: "staff",
    })
  );
  assert.match(dossier, /href="\/api\/admin\/bookings\/4fecbf41-8979-4127-8f01-7d7abd8ae72c\/releve\?voir=1"/);
  assert.equal(statementViewHref("https://evil.example/releve"), "");
  assert.equal(statementWantsView("https://travelba.fr/api/client/ledger/releve?voir=1"), true);
  assert.equal(statementWantsView("https://travelba.fr/api/client/ledger/releve"), false);
});

test("un client ne reçoit que son relevé, même s’il demande un autre compte", () => {
  const foreign = clientStatementScope(
    CLIENT,
    `https://travelba.fr/api/client/ledger/releve?voir=1&customer_id=${OTHER}`
  );
  assert.equal(foreign.refused, true);
  assert.equal(foreign.customerId, CLIENT);

  const own = clientStatementScope(CLIENT, `https://travelba.fr/api/client/ledger/releve?voir=1&booking_id=${OTHER}`);
  assert.equal(own.refused, false);
  assert.equal(own.customerId, CLIENT);

  const route = readFileSync(new URL("../../app/api/client/ledger/releve/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireCustomer/);
  assert.match(route, /clientStatementScope\(auth\.customer\.id, request\.url\)/);
  assert.match(route, /scope\.refused/);
  assert.match(route, /statementPdf\(auth, \{ reconcile: !voir \}\)/);
  assert.equal(/searchParams\.get\("customer_id"\)/.test(route), false);

  const booking = readFileSync(new URL("../../app/api/admin/bookings/[id]/releve/route.ts", import.meta.url), "utf8");
  assert.match(booking, /requireStaff/);
  assert.match(booking, /reconcile: !voir/);
  const account = readFileSync(new URL("../../app/api/admin/clients/[id]/releve/route.ts", import.meta.url), "utf8");
  assert.match(account, /reconcile: !voir/);
});

test("l’aperçu s’affiche dans l’onglet, le téléchargement reste une pièce jointe", () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  const inline = statementPdfResponse(pdf, "Relevé du dossier TB-2026-0055.pdf", { inline: true });
  const file = statementPdfResponse(pdf, "Relevé du dossier TB-2026-0055.pdf");
  assert.match(inline.headers.get("content-disposition") || "", /^inline;/);
  assert.match(file.headers.get("content-disposition") || "", /^attachment;/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { adminSignupEmailHtml } from "./signup-mail";
import { buildClientLeCancelMail } from "./le-client-cancel";
import { buildConciergeAlert } from "./whatsapp-alert";
import { buildServiceRequestMail } from "./service-request-mail";
import { buildVisaDeskMail } from "./visa-desk-mail";
import { estaAgencyMail } from "./esta-mail";
import { mb3mSupplierAlertMail } from "./mb3m-conform";
import { renderColleagueAccessEmail } from "./staff-directory";
import { ukEtaAgencyMail } from "./uk-eta-mail";

const BOOKING = "d2483cfd-0db6-4175-8bf6-a6ebc0cf003b";

function openButton(html: string) {
  const match = html.match(/<a href="(https:\/\/[^"]+)" target="_blank" style="display:inline-block;/);
  assert.ok(match, "bouton Ouvrir sans lien https cliquable");
  assert.doesNotMatch(html.slice(html.indexOf('width="560"')), /overflow:\s*hidden/);
  return match[1].replace(/&amp;/g, "&");
}

test("chaque avis avec un bouton Ouvrir porte une adresse absolue", () => {
  const service = buildServiceRequestMail({
    to: "contact@travelba.fr",
    reference: "TB-2026-0042",
    bookingId: BOOKING,
    holderName: "Ada Martin",
    amount: 0,
    reason: "validated",
    now: new Date("2026-12-01T10:00:00Z"),
    item: { kind: "checkin", title: "Enregistrement", details: { passengers: 1 } },
    items: [],
  });
  const visa = buildVisaDeskMail({
    reference: "TB-2026-0042",
    bookingId: BOOKING,
    kind: "fini",
    text: "Le parcours est terminé.",
    to: "contact@travelba.fr",
  });
  const esta = estaAgencyMail({
    subject: "ESTA",
    text: "À relire.",
    intro: "À relire.",
    href: `https://travelba.fr/admin/reservations/${BOOKING}`,
  });
  const uk = ukEtaAgencyMail({
    subject: "ETA",
    text: "À relire.",
    intro: "À relire.",
    href: `https://travelba.fr/admin/reservations/${BOOKING}`,
  });
  const cancel = buildClientLeCancelMail({
    to: "contact@travelba.fr",
    reference: "TB-2026-0042",
    bookingId: BOOKING,
    holderName: "Ada Martin",
    hotelName: "Hôtel",
    stayLabel: "12–14 mars",
    untilLabel: "10 mars",
    cardUpdated: true,
  });
  const mb3m = mb3mSupplierAlertMail({ reference: "TB-2026-0042", bookingId: BOOKING, reason: "Fournisseur absent." });
  const fiche = buildConciergeAlert({
    kind: "change",
    body: "Le vol a changé.",
    customerId: "33333333-3333-4333-8333-333333333333",
    bookingId: BOOKING,
    phone: null,
    to: "contact@travelba.fr",
  });
  const file = buildConciergeAlert({
    kind: "change",
    body: "Numéro inconnu.",
    customerId: null,
    bookingId: null,
    phone: null,
    to: "contact@travelba.fr",
  });
  const signup = adminSignupEmailHtml({ name: "Ada Martin", href: "/admin/inscriptions/demande-1" });
  const access = renderColleagueAccessEmail("Benjamin Martin", "https://travelba.fr/e/c/ABCD2345", "agent");

  const hrefs = [
    service && openButton(service.html),
    visa && openButton(visa.html),
    openButton(esta.html),
    openButton(uk.html),
    cancel && openButton(cancel.html),
    openButton(mb3m.html),
    fiche && openButton(fiche.html),
    file && openButton(file.html),
    openButton(signup.html),
    openButton(access),
  ];
  assert.deepEqual(
    hrefs.map((href) => href?.split("?")[0]),
    [
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      `https://travelba.fr/admin/reservations/${BOOKING}`,
      "https://travelba.fr/admin/clients/33333333-3333-4333-8333-333333333333",
      "https://travelba.fr/admin/boite",
      "https://travelba.fr/admin/inscriptions/demande-1",
      "https://travelba.fr/e/c/ABCD2345",
    ]
  );
  assert.equal(file && openButton(file.html), "https://travelba.fr/admin/boite?onglet=whatsapp");
  assert.match(service?.html || "", /Ouvrir le dossier/);
  assert.match(fiche?.html || "", /Ouvrir la fiche/);
  assert.match(file?.html || "", /Ouvrir la file/);
  assert.match(signup.html, /Ouvrir la demande/);
  assert.match(access, /Ouvrir l’espace agence/);
});

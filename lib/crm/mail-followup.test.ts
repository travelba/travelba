import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UnansweredMails } from "../../components/admin/UnansweredMails";
import { hotelMailSubjectKey } from "./hotel-desk";
import {
  UNANSWERED_AFTER_MS,
  followUpBody,
  followUpCountLabel,
  followUpLanguage,
  followUpExcerpt,
  followUpHref,
  followUpMarks,
  followUpRefused,
  isUnanswered,
} from "./mail-followup";

const SENT = Date.parse("2026-10-20T08:00:00.000Z");

test("la relance cite le message, sans carte ni signature", () => {
  const body = followUpBody({
    body: "Bonjour,\n\nPourriez-vous confirmer la chambre ?\nCarte 4242 4242 4242 4242\n\nBien à vous,\n\nTravel Business Agency",
    sentAt: "2026-10-20T08:00:00.000Z",
  });
  assert.match(body, /Nous nous permettons de revenir vers vous/);
  assert.match(body, /20 oct\. 2026/);
  assert.match(body, /« Bonjour, Pourriez-vous confirmer la chambre \? »/);
  assert.equal(body.includes("4242"), false);
  assert.equal(body.includes("Carte"), false);
  assert.match(body, /Bien à vous,\n\nTravel Business Agency$/);
  assert.equal(followUpExcerpt(""), "");
  assert.equal(followUpLanguage({ body, fallback: "en" }), "fr");
});

test("une relance anglaise reste en anglais, date et formule comprises", () => {
  const quoted = [
    "Dear team,",
    "",
    "Benjamin Boukris, one of our VIP clients, will be staying at Fairmont Mayakoba.",
    "The gross amount of the reservation is 4 200 USD.",
    "Could you please send us the payment link?",
    "",
    "With our thanks,",
    "",
    "Travel Business Agency",
  ].join("\n");
  const body = followUpBody({ body: quoted, sentAt: "2026-12-08T10:00:00.000Z", lang: "fr" });
  assert.match(body, /^Hello,/);
  assert.match(body, /our message of 8 December 2026, which has remained unanswered/);
  assert.match(body, /« Dear team, Benjamin Boukris, one of our VIP clients, will be staying at Fairmont Mayakoba\./);
  assert.match(body, /Could you please send us the payment link\? »/);
  assert.match(body, /We remain at your disposal for any further detail\./);
  assert.match(body, /Best regards,\n\nTravel Business Agency$/);
  assert.equal((body.match(/Travel Business Agency/g) || []).length, 1);
  assert.doesNotMatch(body, /Bonjour|Nous nous permettons|Nous restons|Bien à vous|déc\./);
});

test("sans indice dans le message, la langue du courrier type tranche", () => {
  const english = followUpBody({ body: "OK", sentAt: "2026-12-08T10:00:00.000Z", lang: "en" });
  assert.match(english, /^Hello,/);
  assert.match(english, /8 December 2026/);
  assert.match(english, /Best regards,/);
  const french = followUpBody({ body: "OK", sentAt: "2026-12-08T10:00:00.000Z", lang: "fr" });
  assert.match(french, /^Bonjour,/);
  assert.match(french, /8 déc\. 2026/);
  assert.match(french, /Bien à vous,/);
  assert.match(followUpBody({ body: "OK", sentAt: "2026-12-08T10:00:00.000Z" }), /^Bonjour,/);
});

test("le post-scriptum anglais ne fait pas basculer une lettre française", () => {
  const body = followUpBody({
    body: [
      "Chère équipe,",
      "",
      "Camille Martin, qui compte parmi nos clients VIP, séjournera à Le Bristol.",
      "",
      "Pourriez-vous nous envoyer le lien de paiement ?",
      "",
      "Avec nos remerciements,",
      "",
      "Travel Business Agency",
      "",
      "PS: We are a myLER, please send us the gross payment link",
    ].join("\n"),
    sentAt: "2026-10-20T08:00:00.000Z",
    lang: "en",
  });
  assert.match(body, /^Bonjour,/);
  assert.match(body, /20 oct\. 2026/);
  assert.match(body, /Bien à vous,/);
  assert.doesNotMatch(body, /^Hello,/m);
});

test("sans réponse après 48 h, pas avant, pas si l’hôtel a répondu", () => {
  const base = { status: "sent", sentAt: "2026-10-20T08:00:00.000Z", hasReply: false };
  assert.equal(isUnanswered({ ...base, nowMs: SENT + UNANSWERED_AFTER_MS - 1 }), false);
  assert.equal(isUnanswered({ ...base, nowMs: SENT + UNANSWERED_AFTER_MS }), true);
  assert.equal(isUnanswered({ ...base, hasReply: true, nowMs: SENT + UNANSWERED_AFTER_MS }), false);
  assert.equal(isUnanswered({ ...base, status: "draft", nowMs: SENT + UNANSWERED_AFTER_MS }), false);
  assert.equal(
    isUnanswered({
      status: "follow_up",
      sentAt: "2026-10-01T08:00:00.000Z",
      lastFollowUpAt: "2026-10-24T08:00:00.000Z",
      hasReply: false,
      nowMs: Date.parse("2026-10-25T08:00:00.000Z"),
    }),
    false
  );
});

test("le compteur et le lien de relance", () => {
  assert.equal(followUpCountLabel(0), null);
  assert.equal(followUpCountLabel(1), "1 relance");
  assert.equal(followUpCountLabel(2), "2 relances");
  assert.equal(
    followUpHref("booking-1", "item-1", "req-1"),
    "/admin/reservations/booking-1?hotel=item-1&relance=req-1"
  );
});

test("la page des e-mails montre Relancer sans l’envoyer", () => {
  const html = renderToStaticMarkup(
    createElement(UnansweredMails, {
      rows: [
        {
          id: "req-1",
          href: "/admin/reservations/booking-1?hotel=item-1&relance=req-1",
          title: "Le Bristol · TBA-1",
          subject: "Lien de paiement — Le Bristol",
          kind: "Lien de paiement",
          sentAt: "2026-10-20T08:00:00.000Z",
          followUps: 2,
        },
      ],
    })
  );
  assert.match(html, /Sans réponse/);
  assert.match(html, /Relancer/);
  assert.match(html, /2 relances/);
  assert.match(html, /href="\/admin\/reservations\/booking-1\?hotel=item-1&amp;relance=req-1"/);
  assert.equal(html.includes("action"), false);
});

test("une absence ne ferme pas le fil, une réponse oui", () => {
  const now = Date.parse("2026-10-26T12:00:00.000Z");
  const key = hotelMailSubjectKey("Lien de paiement — Le Bristol — HB-9");
  const open = followUpMarks(
    [
      { id: "out-1", at: "2026-10-20T08:00:00.000Z", direction: "out", subjectKey: key, countsAsReply: false },
      { id: "away", at: "2026-10-21T08:00:00.000Z", direction: "in", subjectKey: key, countsAsReply: false },
      { id: "out-2", at: "2026-10-22T08:00:00.000Z", direction: "out", subjectKey: key, countsAsReply: false },
    ],
    now
  );
  assert.equal(open.get("out-1"), undefined);
  assert.equal(open.get("out-2")?.followUps, 1);
  assert.equal(open.get("out-2")?.unanswered, true);

  const closed = followUpMarks(
    [
      { id: "out-1", at: "2026-10-20T08:00:00.000Z", direction: "out", subjectKey: key, countsAsReply: false },
      { id: "in-1", at: "2026-10-21T08:00:00.000Z", direction: "in", subjectKey: key, countsAsReply: true },
    ],
    now
  );
  assert.equal(closed.size, 0);
});

test("une réponse ancienne ne ferme pas la relance du dernier message", () => {
  const key = hotelMailSubjectKey("Samuel Chocron - Transfer - Sofitel Agadir Thalassa Sea & Spa - 28 October 2026 - QSXDDQSP");
  const turns = [
    { id: "out-1", at: "2026-10-25T19:52:35.000Z", direction: "out" as const, subjectKey: key, countsAsReply: false },
    { id: "in-1", at: "2026-10-26T14:56:24.000Z", direction: "in" as const, subjectKey: key, countsAsReply: true },
    { id: "out-2", at: "2026-10-26T16:48:41.000Z", direction: "out" as const, subjectKey: key, countsAsReply: false },
  ];
  const marks = followUpMarks(turns, Date.parse("2026-10-27T08:00:00.000Z"));
  assert.equal(marks.get("out-1"), undefined);
  assert.equal(marks.has("out-2"), true);
  assert.equal(
    followUpRefused({ status: "replied", sentAt: "2026-10-25T19:52:35.000Z", repliedAt: "2026-10-26T14:56:24.000Z", turns }),
    null
  );
  const quoted = followUpBody({
    body: "Bonjour,\n\nNous faisons suite à votre message.\nNous avons besoin de deux sièges bébé ; pouvez vous me confirmer le prix ?\n2 adultes, 1 enfants, 2 sièges bébé",
    sentAt: "2026-10-26T16:48:41.000Z",
  });
  assert.match(quoted, /deux sièges bébé/);
  assert.match(quoted, /confirmer le prix/);
  assert.match(quoted, /2 adultes, 1 enfants, 2 sièges bébé/);

  const answered = [
    ...turns,
    { id: "in-2", at: "2026-10-26T18:00:00.000Z", direction: "in" as const, subjectKey: key, countsAsReply: true },
  ];
  assert.equal(followUpMarks(answered, Date.parse("2026-10-27T08:00:00.000Z")).size, 0);
  assert.equal(
    followUpRefused({ status: "replied", sentAt: "2026-10-25T19:52:35.000Z", repliedAt: "2026-10-26T18:00:00.000Z", turns: answered }),
    "L’hôtel a déjà répondu."
  );
});

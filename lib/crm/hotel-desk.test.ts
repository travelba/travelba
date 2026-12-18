import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { HotelThread } from "../../components/admin/HotelThread";
import { PrecheckPack } from "../../components/admin/PrecheckPack";
import { cardLinkNote } from "./card-link";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  containsCardNumber,
  HOTEL_DESK_FROM,
  gmailAfterDate,
  gmailSubjectClause,
  followUpSubject,
  hotelMailSubjectKey,
  hotelReplyForDesk,
  hotelReplyLink,
  hotelConfirmationTokens,
  hotelLooseSearchQueries,
  hotelReplySearchQueries,
  hotelReplySubjectKey,
  hotelSendTooSoon,
  type HotelReplyCue,
  deskNeedsAttention,
  alignHotelMailSubject,
  applyHotelSalutation,
  companionNames,
  confirmationGuestNames,
  hotelLetterParty,
  hotelMailShownLetter,
  hotelSignatoryName,
  requestsForHotelCard,
  signHotelLetter,
  hotelOutboundText,
  bookedViaLittleEmperors,
  hotelDeskDraft,
  ensureHotelMailIdentity,
  ensureHotelMailSubject,
  hotelIdentitySeed,
  deskRoster,
  hotelDeskRecipients,
  mergeDeskContacts,
  hotelDeskSuggested,
  hotelMailPieceMatches,
  hotelLetterCaption,
  hotelStayChecklist,
  hotelStayContext,
  hotelThread,
  hotelTripChecklist,
  keepAgencyDraft,
  knownHotelRecipients,
  hotelSendDefaults,
  hotelSendPeople,
  nextDeskMark,
  nextLetterStatus,
  outboundHotelLetter,
  precheckCardChoice,
  precheckGuaranteeStored,
  withoutCardLinkParagraph,
  replyMatchesHotel,
  replyMatchesRequest,
  subjectsToFollow,
  appendSentSubject,
  classifyHotelMail,
  isAutomaticHotelMail,
  isLoyaltyHotelSender,
  transferCues,
} from "./hotel-desk";
import { GROSS_PAYMENT_LINK_PS, paymentUrlFromText } from "./hotel-arrival";
import { HOTEL_DESK_KINDS, type CrmBookingItem, type CrmHotelMessage, type CrmHotelRequest, type CrmHotelThreadMessage } from "./types";

function hotel(patch: Partial<CrmBookingItem> = {}): CrmBookingItem {
  return {
    id: "item-hotel",
    booking_id: "b1",
    kind: "hotel",
    title: "Le Bristol",
    supplier: "",
    confirmation_ref: "HB-9",
    start_at: "2026-11-04",
    end_at: "2026-11-08",
    amount: 2400,
    include_in_ledger: false,
    sort_order: 0,
    details: { hotel_name: "Le Bristol", country: "France", email: "reservations@bristol.test" },
    visible_to_client: false,
    source_document_id: null,
    created_at: "",
    updated_at: "",
    ...patch,
  };
}

const base = {
  items: [] as CrmBookingItem[],
  reference: "TBA-1",
  guest: "Camille Martin",
  currency: "EUR",
  holidays: [] as string[],
};

test("lien et full credit non proposés pour Expedia", () => {
  assert.equal(hotelDeskSuggested("payment_link", "expedia"), false);
  assert.equal(hotelDeskSuggested("full_credit", "expedia"), false);
  assert.equal(hotelDeskSuggested("upgrade", "expedia"), true);
  assert.equal(hotelDeskSuggested("payment_link", "direct"), true);
  assert.equal(hotelDeskSuggested("other", "direct"), false);
  assert.equal(hotelDeskSuggested("other", "expedia"), false);
});

test("le lien de paiement cite le brut Little Emperors, pas le prix de vente", () => {
  const item = hotel({ amount: 315, supplier: "Little Emperors", details: { hotel_name: "Le Bristol", country: "France", email: "reservations@bristol.test", source_family: "little_emperors" } });
  const link = hotelDeskDraft({
    ...base,
    kind: "payment_link",
    item,
    printedAmount: { cents: 21578, currency: "EUR" },
  });
  assert.match(link.body, /215,78 EUR/);
  assert.match(link.body, /montant brut de la réservation, tel qu'indiqué sur la confirmation, est de 215,78 EUR/);
  assert.match(link.body, /lien de paiement brut pour ce montant brut de 215,78 EUR/);
  assert.match(link.body, /please send us the gross payment link for this booking$/);
  assert.doesNotMatch(link.body, /315/);
  const quiet = hotelDeskDraft({ ...base, kind: "payment_link", item });
  assert.doesNotMatch(quiet.body, /montant/);
  assert.doesNotMatch(quiet.body, /315/);
  assert.match(quiet.body, /lien de paiement brut de cette réservation/);
  assert.match(quiet.body, /please send us the gross payment link for this booking$/);
});

test("une réservation directe ne cite pas myLER, une référence Little Emperors si", () => {
  const synxis = hotel({
    confirmation_ref: "8472910",
    supplier: "SynXis",
    details: {
      hotel_name: "Dolce by Wyndham Versailles",
      city: "Versailles",
      country: "France",
      email: "reservations@dolcehotelversailles.com",
      le_hotel_id: 4401,
    },
  });
  const direct = hotelDeskDraft({ ...base, kind: "payment_link", item: synxis });
  assert.match(direct.body, /lien de paiement brut/);
  assert.doesNotMatch(direct.body, /myLER/);
  assert.doesNotMatch(direct.body, /Little Emperors/);
  assert.equal(bookedViaLittleEmperors(synxis), false);
  assert.equal(
    bookedViaLittleEmperors({
      supplier: "Little Emperors",
      details: { source_family: "little_emperors", arrival_channel: "direct", le_hotel_id: 15 },
    }),
    false
  );
  const le = hotel({
    confirmation_ref: "64570SH046795",
    supplier: "SynXis",
    details: { hotel_name: "Dolce by Wyndham Versailles", country: "France", le_hotel_id: 4401 },
  });
  const via = hotelDeskDraft({ ...base, kind: "payment_link", item: le });
  assert.match(via.body, /please send us the gross payment link for this booking$/);
  assert.equal(bookedViaLittleEmperors(le), true);
  const family = hotel({
    supplier: "Little Emperors",
    details: { hotel_name: "Le Bristol", country: "France", source_family: "little_emperors" },
  });
  assert.equal(bookedViaLittleEmperors(family), true);
});

test("brouillon français : lien, full credit sans numéro, tous les contacts", () => {
  const link = hotelDeskDraft({ ...base, kind: "payment_link", item: hotel() });
  assert.match(link.subject, /Camille Martin/);
  assert.match(link.subject, /HB-9/);
  assert.match(link.body, /clients VIP/);
  assert.match(link.body, /lien de paiement/);
  assert.match(link.body, /Camille Martin/);
  assert.match(link.body, /HB-9/);
  assert.equal(link.dueOn, "2026-11-02");
  assert.equal(link.status, "waiting");
  const credit = hotelDeskDraft({ ...base, kind: "full_credit", item: hotel() });
  assert.match(credit.body, /500 € par nuit/);
  assert.match(credit.body, /déjà réglé/);
  assert.equal(containsCardNumber(credit.body), false);
  const people = hotelDeskRecipients(
    {
      name: "Le Bristol",
      address: "",
      city: "",
      country: "France",
      phone: "",
      email: "reservations@bristol.test",
      website: "",
      people: [
        { type: "Concierge", first_name: "", last_name: "", email: "concierge@bristol.test", phone: "" },
        { type: "Reservations", first_name: "", last_name: "", email: "reservations@bristol.test", phone: "" },
      ],
    },
    "concierge"
  );
  assert.deepEqual(people, ["reservations@bristol.test", "concierge@bristol.test"]);
  const roster = deskRoster({
    name: "Le Bristol",
    address: "",
    city: "",
    country: "France",
    phone: "",
    email: "reservations@bristol.test",
    website: "",
    people: [
      { type: "Concierge", first_name: "", last_name: "", email: "concierge@bristol.test", phone: "" },
      { type: "Directrice", first_name: "Claire", last_name: "Martin", email: "claire@bristol.test", phone: "" },
      { type: "Réservations", first_name: "C.", last_name: "Martin", email: "claire@bristol.test", phone: "" },
    ],
  });
  assert.deepEqual(roster, [
    { email: "reservations@bristol.test", firstName: "", lastName: "", role: "" },
    { email: "concierge@bristol.test", firstName: "", lastName: "", role: "Concierge" },
    { email: "claire@bristol.test", firstName: "Claire", lastName: "Martin", role: "Directrice" },
  ]);
  assert.equal(
    mergeDeskContacts([{ email: "claire@bristol.test", type: "Directrice" }], [
      { email: "claire@bristol.test", firstName: "Claire", lastName: "Martin", role: "Directrice" },
      { email: "nouveau@bristol.test", firstName: "Paul", lastName: "Bernard", role: "Directeur" },
    ]).length,
    2
  );
});

test("anglais hors de France, transfert repris sur les vols", () => {
  const item = hotel({
    details: { hotel_name: "The Leela", country: "India", email: "stay@leela.test" },
  });
  const upgrade = hotelDeskDraft({ ...base, kind: "upgrade", item });
  assert.match(upgrade.body, /^Dear team,/);
  assert.match(upgrade.body, /one of our VIP clients/);
  assert.match(upgrade.body, /welcome note/);
  assert.match(upgrade.body, /Travel Business Agency$/);
  assert.doesNotMatch(upgrade.body, /Benjamin/);
  assert.match(upgrade.subject, /^Camille Martin — Arrival — The Leela/);
  assert.equal(upgrade.lang, "en");
  const flights: CrmBookingItem[] = [
    {
      ...hotel(),
      id: "in",
      kind: "flight",
      title: "Aller",
      start_at: "2026-11-04T09:40:00",
      end_at: "2026-11-04T18:00:00",
      details: { flight_number: "AF192", from: "CDG", to: "BOM" },
    },
    {
      ...hotel(),
      id: "out",
      kind: "flight",
      title: "Retour",
      start_at: "2026-11-08T22:10:00",
      details: { flight_number: "AF193", from: "BOM", to: "CDG" },
    },
  ];
  const cues = transferCues(flights, item, "fr");
  assert.match(cues.arrival, /AF192/);
  assert.match(cues.departure, /AF193/);
  const transfer = hotelDeskDraft({ ...base, kind: "transfer", item: hotel(), items: flights });
  assert.match(transfer.body, /AF192/);
  assert.doesNotMatch(transfer.body, /à préciser/);
});

test("l'accueil nomme la personne, la chambre, le vol et signe Benjamin", () => {
  const item = hotel({
    details: {
      hotel_name: "Le Bristol",
      country: "France",
      rooms: [{ room: "Deluxe" }],
      included: ["Petit-déjeuner offert"],
      hotel_contacts: [
        { type: "Réservations", first_name: "Alexandra", last_name: "Rossi", email: "alexandra@bristol.test" },
      ],
    },
  });
  const flights: CrmBookingItem[] = [
    {
      ...hotel(),
      id: "in",
      kind: "flight",
      title: "Aller",
      start_at: "2026-11-04T09:40:00",
      end_at: "2026-11-04T18:00:00",
      details: { flight_number: "AF192", from: "CDG", to: "CDG" },
    },
  ];
  const upgrade = hotelDeskDraft({
    ...base,
    kind: "upgrade",
    item,
    items: flights,
    companions: ["Julien Martin"],
  });
  assert.match(upgrade.body, /^Bonjour Alexandra Rossi,/);
  assert.match(upgrade.body, /Camille Martin, qui compte parmi nos clients VIP, séjournera à Le Bristol le 4 novembre 2026/);
  assert.match(upgrade.body, /en chambre Deluxe/);
  assert.match(upgrade.body, /avec Julien Martin/);
  assert.match(upgrade.body, /18h00/);
  assert.doesNotMatch(upgrade.body, /09h40/);
  assert.match(upgrade.body, /mot de bienvenue/);
  assert.match(upgrade.body, /Petit-déjeuner offert/);
  assert.match(upgrade.body, /\nTravel Business Agency$/);
  assert.doesNotMatch(upgrade.body, /Benjamin/);
  assert.match(upgrade.subject, /^Camille Martin — Accueil — Le Bristol — 4 novembre 2026 — HB-9$/);
  const plain = hotelDeskDraft({ ...base, kind: "upgrade", item: hotel() });
  assert.match(plain.body, /^Chère équipe,/);
  assert.doesNotMatch(plain.body, /en chambre/);
  assert.doesNotMatch(plain.body, /Petit-déjeuner/);
  const swapped = applyHotelSalutation(
    plain.body,
    "fr",
    [
      { email: "claire@bristol.test", firstName: "Claire", lastName: "Martin", role: "Directrice" },
      { email: "desk@bristol.test", firstName: "Paul", lastName: "Bernard", role: "Concierge" },
    ],
    ["claire@bristol.test"]
  );
  assert.match(swapped, /^Bonjour Claire Martin,/);
  const kept = applyHotelSalutation("Madame,\n\nLa chambre est prête.", "fr", [], ["claire@bristol.test"]);
  assert.match(kept, /^Madame,/);
  assert.deepEqual(companionNames([{ first_name: "Camille", last_name: "Martin" }, { first_name: "Julien", last_name: "Martin" }, { first_name: "Adulte", last_name: "2" }], "Camille Martin"), ["Julien Martin"]);
  const followUp = hotelDeskDraft({ ...base, kind: "upgrade", item: hotel(), relance: true });
  assert.match(followUp.body, /n'ayant pas encore eu le plaisir de votre retour/);
  assert.doesNotMatch(followUp.body, /Travel Business Agency\.\n/);
  assert.match(followUp.subject, /^Relance — Camille Martin — Accueil/);
  const other = hotelDeskDraft({ ...base, kind: "other", item: hotel() });
  assert.equal(other.status, "skipped");
  assert.match(other.subject, /^Camille Martin — Autre demande — Le Bristol — 4 novembre 2026 — HB-9$/);
  assert.match(other.body, /^Chère équipe,/);
  assert.match(other.body, /Camille Martin, qui compte parmi nos clients VIP/);
  assert.match(other.body, /confirmation HB-9/);
  assert.match(other.body, /demande suivante/);
  assert.match(other.body, /\n…\n/);
  assert.match(other.body, /Travel Business Agency$/);
  assert.doesNotMatch(other.body, /^Guest:/m);
  const otherEn = hotelDeskDraft({
    ...base,
    kind: "other",
    item: hotel({ details: { hotel_name: "The NoMad Hotel, London", country: "United Kingdom", email: "reservations.london@thenomadhotel.com" } }),
  });
  assert.equal(otherEn.lang, "en");
  assert.match(otherEn.subject, /Other request/);
  assert.match(otherEn.body, /^Dear team,/);
  assert.match(otherEn.body, /following request/);
});

test("le brouillon signe du prénom, l’envoi garde le texte édité", () => {
  const named = hotelDeskDraft({ ...base, kind: "upgrade", item: hotel(), signatory: "Camille Rossi" });
  assert.match(named.body, /Camille\nTravel Business Agency$/);
  assert.doesNotMatch(named.body, /Rossi/);
  const swapped = signHotelLetter(named.body, "Jean-Pierre Martin");
  assert.match(swapped, /Jean-Pierre\nTravel Business Agency$/);
  assert.doesNotMatch(swapped, /Camille\nTravel Business Agency/);
  const kept = signHotelLetter("Chère équipe,\n\nBien à vous,\nTravel Business Agency", "Camille Rossi");
  assert.equal(kept, "Chère équipe,\n\nBien à vous,\nTravel Business Agency");
  assert.equal(hotelSignatoryName("  Benjamin Boukris "), "Benjamin");
  assert.equal(hotelSignatoryName(""), "");

  const edited = [
    "Hello,",
    "",
    "Benjamin Boukris, confirmation HB-9. Please send the payment link.",
    "",
    "Best regards,",
    "",
    "Travel Business Agency",
  ].join("\n");
  assert.equal(hotelOutboundText(edited), edited);
  assert.match(signHotelLetter(edited, "Benjamin Boukris"), /Benjamin\nTravel Business Agency$/);
  assert.doesNotMatch(hotelOutboundText(edited), /Benjamin\nTravel Business Agency/);

  const renamed = edited.replace("Best regards,\n\nTravel Business Agency", "Best regards,\n\nCamille\nTravel Business Agency");
  assert.equal(hotelOutboundText(renamed), renamed);
  assert.match(signHotelLetter(renamed, "Benjamin Boukris"), /Benjamin\nTravel Business Agency$/);
  assert.doesNotMatch(hotelOutboundText(renamed), /Benjamin\nTravel Business Agency/);

  const unsigned = edited.replace("\n\nBest regards,\n\nTravel Business Agency", "");
  assert.equal(hotelOutboundText(`  ${unsigned}\r\n`), unsigned);
  assert.equal(hotelOutboundText(unsigned).includes("Travel Business Agency"), false);

  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  assert.match(src, /hotelOutboundText\(input\.body\)/);
  assert.doesNotMatch(src, /signHotelLetter/);
  assert.doesNotMatch(src, /ensureHotelMailIdentity/);
  const desk = readFileSync(join(process.cwd(), "components/admin/HotelDesk.tsx"), "utf8");
  assert.match(desk, /row\?\.edited \? saluted : signHotelLetter/);
  assert.match(desk, /followUpLanguage\(\{ body: relanceTurn\.body/);
});

test("une modification agence n'est pas écrasée", () => {
  const fresh = { subject: "Nouveau", body: "Modèle", recipients: ["a@hotel.test"] };
  const kept = keepAgencyDraft(
    { edited: true, status: "draft", subject: "Le mien", body: "Mon texte", recipients: ["desk@hotel.test"] },
    fresh
  );
  assert.equal(kept.subject, "Le mien");
  assert.equal(kept.body, "Mon texte");
  const refreshed = keepAgencyDraft(
    { edited: false, status: "waiting", subject: "Ancien", body: "Ancien", recipients: ["a@hotel.test"] },
    fresh
  );
  assert.equal(refreshed.subject, "Nouveau");
});

test("échéance, relance et réponse", () => {
  assert.equal(deskNeedsAttention({ status: "waiting", due_on: "2026-11-02" }, "2026-11-02"), true);
  assert.equal(deskNeedsAttention({ status: "waiting", due_on: "2026-11-02" }, "2026-11-01"), false);
  const sent = Date.parse("2026-11-02T08:00:00.000Z");
  assert.equal(
    nextDeskMark({
      status: "sent",
      dueOn: "2026-11-02",
      parisToday: "2026-11-02",
      sentAtMs: sent,
      followUpCount: 0,
      lastFollowUpAtMs: null,
      nowMs: sent + 60_000,
      holidays: [],
    }),
    null
  );
  assert.equal(
    nextDeskMark({
      status: "sent",
      dueOn: "2026-11-02",
      parisToday: "2026-11-02",
      sentAtMs: sent,
      followUpCount: 0,
      lastFollowUpAtMs: null,
      nowMs: sent + 4 * 60 * 60 * 1000,
      holidays: [],
    }),
    "follow_up"
  );
  assert.equal(
    replyMatchesHotel({
      from: "Reservations <reservations@bristol.test>",
      receivedAtMs: sent + 1000,
      sentAtMs: sent,
      hotelEmails: ["reservations@bristol.test"],
    }),
    true
  );
  assert.equal(
    replyMatchesHotel({
      from: "other@hotel.test",
      receivedAtMs: sent + 1000,
      sentAtMs: sent,
      hotelEmails: ["reservations@bristol.test"],
    }),
    false
  );
});

test("chaque courrier est envoyé, pas besoin, ou encore ouvert", () => {
  const row = (kind: CrmHotelRequest["kind"], status: CrmHotelRequest["status"], item = "h1") => ({
    booking_item_id: item,
    kind,
    status,
  });
  const stay = hotelStayChecklist("h1", [
    row("payment_link", "waiting"),
    row("upgrade", "sent"),
    row("precheckin", "skipped"),
    row("full_credit", "draft"),
    row("transfer", "replied"),
    row("concierge", "follow_up"),
  ]);
  assert.equal(stay.complete, false);
  assert.deepEqual(stay.openTitles, ["Lien de paiement", "Note de la maison"]);
  assert.equal(stay.summary, "Il reste Lien de paiement et Note de la maison");
  assert.equal(stay.lines.find((line) => line.kind === "precheckin")?.caption, "Pas besoin");
  assert.equal(stay.lines.find((line) => line.kind === "refund")?.caption, "Pas besoin");
  assert.equal(stay.lines.find((line) => line.kind === "refund")?.mark, "unneeded");
  assert.equal(stay.openTitles.includes("Demande de remboursement"), false);
  assert.equal(stay.lines.find((line) => line.kind === "concierge")?.caption, "Envoyé · à relancer");
  assert.equal(stay.lines.find((line) => line.kind === "transfer")?.mark, "sent");
  assert.equal(hotelLetterCaption("waiting"), "À faire");
  const done = hotelStayChecklist("h1", [row("payment_link", "sent"), row("upgrade", "skipped")]);
  assert.equal(done.complete, true);
  assert.equal(done.summary, "Courriers réglés");
  const relance = hotelStayChecklist("h1", [row("payment_link", "follow_up")]);
  assert.equal(relance.complete, true);
  assert.match(relance.summary, /relancer/);
  const trip = hotelTripChecklist([
    row("payment_link", "waiting", "h1"),
    row("upgrade", "sent", "h1"),
    row("payment_link", "sent", "h2"),
    row("upgrade", "skipped", "h2"),
  ]);
  assert.equal(trip.openCount, 1);
  assert.deepEqual(trip.openStays.map((item) => item.itemId), ["h1"]);
  assert.equal(trip.stays.find((item) => item.itemId === "h2")?.complete, true);
});

test("la réponse hôtel reste dans le dossier, sans numéro de carte", () => {
  assert.equal(HOTEL_DESK_FROM, "contact@travelba.fr");
  const kept = hotelReplyForDesk("Bonjour,\nLe lien de paiement est prêt.\nBien à vous");
  assert.match(kept, /lien de paiement/);
  const stripped = hotelReplyForDesk(
    [
      "Le lien :",
      "https://pay.hotel.test/abc",
      "Numéro de réservation : MH-240",
      "Numéro : 4242 4242 4242 4242",
      "Cryptogramme : 123",
      "Merci.",
    ].join("\n")
  );
  assert.match(stripped, /pay.hotel.test/);
  assert.match(stripped, /MH-240/);
  assert.match(stripped, /Merci/);
  assert.equal(containsCardNumber(stripped), false);
  assert.equal(stripped.includes("4242"), false);
  assert.equal(stripped.toLowerCase().includes("cryptogramme"), false);
});

test("une autre boîte de l'hôtel répond au bon courrier", () => {
  const sent = Date.parse("2026-09-30T16:00:00Z");
  const subject = "Payment link — Le Bristol — HB-9";
  assert.equal(
    replyMatchesRequest({
      from: "Front desk <desk@bristol.test>",
      subject: "Re: Payment link — Le Bristol — HB-9",
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    true
  );
  assert.equal(
    replyMatchesRequest({
      from: "desk@bristol.test",
      subject: "Re: Follow-up — Payment link — Le Bristol — HB-9",
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: "Follow-up — Payment link — Le Bristol — HB-9",
    }),
    true
  );
  assert.equal(hotelMailSubjectKey("Re: Fwd: Relance — Lien de paiement — Le Bristol — HB-9"), "lien de paiement - le bristol - hb-9");
  assert.equal(
    replyMatchesRequest({
      from: "desk@bristol.test",
      subject: "Re: Payment link - Le Bristol - HB-9",
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    true
  );
  assert.equal(
    replyMatchesRequest({
      from: "desk@bristol.test",
      subject: "Re: VIP welcome — Le Bristol — HB-9",
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    false
  );
  assert.equal(
    replyMatchesRequest({
      from: "Travel Business Agency <contact@travelba.fr>",
      subject: "Re: Payment link — Le Bristol — HB-9",
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    false
  );
  assert.equal(
    replyMatchesRequest({
      from: "agent@travelba.fr",
      subject,
      receivedAtMs: sent + 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    false
  );
  const created = sent - 5 * 60 * 60 * 1000;
  const relance = sent + 5 * 60 * 60 * 1000;
  assert.equal(
    replyMatchesRequest({
      from: "desk@bristol.test",
      subject,
      receivedAtMs: sent + 60_000,
      sentAtMs: relance,
      createdAtMs: created,
      followUpCount: 1,
      requestSubject: subject,
    }),
    true
  );
  assert.equal(
    replyMatchesRequest({
      from: "desk@bristol.test",
      subject,
      receivedAtMs: sent - 60_000,
      sentAtMs: sent,
      requestSubject: subject,
    }),
    false
  );
});

test("la réponse garde le lien d'autorisation et retire la citation", () => {
  const body = [
    "Dear team,",
    "",
    "The link is ready:",
    "https://www.hotel.test",
    "https://secure.hotel.test/authorizations/stay-1",
    "",
    "On Tue, 30 Sep 2026, Travel Business Agency <contact@travelba.fr> wrote:",
    "> Could you please send us the payment link",
    "> Numéro : 4242 4242 4242 4242",
  ].join("\n");
  const kept = hotelReplyForDesk(body);
  assert.match(kept, /authorizations\/stay-1/);
  assert.match(kept, /www\.hotel\.test/);
  assert.equal(kept.includes("payment link"), false);
  assert.equal(kept.includes("4242"), false);
  assert.equal(hotelReplyLink(kept), "https://secure.hotel.test/authorizations/stay-1");
  assert.equal(paymentUrlFromText("https://www.hotel.test\nhttps://secure.hotel.test/authorizations/stay-1"), "https://secure.hotel.test/authorizations/stay-1");
  assert.equal(hotelReplyLink("See https://www.hotel.test"), null);
  const french = hotelReplyForDesk(
    ["Le lien est prêt.", "Le mar. 30 sept. 2026, l'hôtel a écrit :", "> Merci de renvoyer le courrier."].join("\n")
  );
  assert.match(french, /lien est prêt/);
  assert.equal(french.includes("renvoyer"), false);
  assert.equal(gmailAfterDate(Date.parse("2026-09-30T16:00:00Z")), "2026/09/29");
  assert.equal(gmailSubjectClause("Follow-up — Payment link — Le Bristol — HB-9"), 'subject:"Payment link — Le Bristol — HB-9"');
  const queries = hotelReplySearchQueries({
    subject: "Payment link — Le Bristol — HB-9",
    emails: ["Reservations <reservations@bristol.test>", "not an email"],
    after: "2026/09/29",
  });
  assert.match(queries[0] || "", /subject:"Payment link — Le Bristol — HB-9"/);
  assert.match(queries[1] || "", /from:reservations@bristol\.test/);
  assert.equal((queries[1] || "").includes("not"), false);
});

test("la carte n'entre pas dans le brouillon : un lien remplace la pièce jointe", () => {
  assert.equal(containsCardNumber("4242 4242 4242 4242"), true);
  assert.equal(
    containsCardNumber("Elad Taieb — Arrival — Park Hyatt Abu Dhabi Hotel & Villas — 25 December 2026 — 73609453147400"),
    false
  );
  assert.equal(containsCardNumber("confirmation 73609453147400"), false);
  const url = "https://travelba.fr/k/ABCDEFGH2345";
  const note = cardLinkNote({ choice: "pliant", lang: "fr", url, expiresAt: new Date("2026-10-12T22:00:00Z") });
  const stored = "Les documents d'identité sont joints.";
  assert.equal(containsCardNumber(stored), false);
  assert.equal(containsCardNumber(outboundHotelLetter(stored, note)), false);
  assert.ok(note.includes(url));
  assert.equal(/jointe/.test(note), false);
  assert.match(cardLinkNote({ choice: "client", lang: "fr", url, expiresAt: new Date() }), /pas encaisser/);
  assert.equal(note.includes("4242"), false);
});

test("le pré-check-in n’ajoute la carte que si la garantie est demandée", () => {
  assert.equal(precheckCardChoice({}), null);
  assert.equal(precheckCardChoice({ carteGarantie: false, carte: "pliant" }), null);
  assert.equal(precheckCardChoice({ carteGarantie: true }), "pliant");
  assert.equal(precheckCardChoice({ carte: "pliant" }), "pliant");
  assert.equal(precheckGuaranteeStored(null), false);
  assert.equal(precheckGuaranteeStored({ card_choice: "pliant" }), false);
  assert.equal(precheckGuaranteeStored({ precheck_carte_garantie: true }), true);

  const item = hotel({ details: { hotel_name: "Le Bristol", country: "France", email: "reservations@bristol.test" } });
  const letter = hotelDeskDraft({
    kind: "precheckin",
    item,
    items: [],
    reference: "TB-2026-0100",
    guest: "David Berda",
    currency: "EUR",
    holidays: [],
  });
  assert.equal(letter.cardChoice, null);
  assert.equal(/carte/i.test(letter.body), false);
  assert.match(letter.body, /pièce jointe/);

  const withNote = outboundHotelLetter(letter.body, cardLinkNote({ choice: "pliant", lang: "fr", url: "https://travelba.fr/k/ABCDEFGH2345", expiresAt: new Date("2026-10-12T22:00:00Z") }));
  assert.match(withNote, /lien sécurisé/);
  const stripped = withoutCardLinkParagraph(withNote);
  assert.equal(/lien sécurisé|carte/i.test(stripped), false);
  assert.match(stripped, /pièce jointe/);
});

test("la case de garantie est décochée et masque la carte", () => {
  const party = [
    {
      id: "t1",
      name: "David Berda",
      pieces: [{ id: "p1", label: "Passeport" as const, path: "customers/x/p.pdf", fileName: "passeport.pdf" }],
    },
  ];
  const off = renderToStaticMarkup(
    createElement(PrecheckPack, {
      bookingId: "b1",
      itemId: "item-hotel",
      party,
      selectedIds: ["p1"],
      last4: "4242",
      holder: "David Berda",
      hotel: "Le Bristol",
      disabled: false,
      generating: false,
      guarantee: false,
      onToggle: () => {},
      onGuarantee: () => {},
      onGenerate: () => {},
    })
  );
  assert.match(off, /David Berda/);
  assert.match(off, /Mettre une carte de crédit en garantie/);
  assert.equal(off.includes("lien sécurisé"), false);
  assert.equal(off.includes(">Voir<"), false);
  assert.equal(guaranteeBox(off).includes("checked"), false);

  const on = renderToStaticMarkup(
    createElement(PrecheckPack, {
      bookingId: "b1",
      itemId: "item-hotel",
      party,
      selectedIds: ["p1"],
      last4: "4242",
      holder: "David Berda",
      hotel: "Le Bristol",
      disabled: false,
      generating: false,
      guarantee: true,
      onToggle: () => {},
      onGuarantee: () => {},
      onGenerate: () => {},
    })
  );
  assert.match(on, /lien sécurisé/);
  assert.match(on, /3 ouvertures/);
  assert.match(on, />Voir</);
  assert.match(guaranteeBox(on), /checked/);
});

function guaranteeBox(html: string) {
  const at = html.indexOf('aria-label="Mettre une carte de crédit en garantie"');
  return html.slice(html.lastIndexOf("<input", at), html.indexOf(">", at));
}

test("une réponse d'hôtel qui cite le courrier perd le lien carte", () => {
  const reply = "Bien reçu, merci.\nhttps://travelba.fr/k/ABCDEFGH2345\nCordialement";
  const shown = hotelReplyForDesk(reply);
  assert.equal(shown.includes("/k/ABCDEFGH2345"), false);
  assert.match(shown, /lien carte sécurisé/);
});

function letter(patch: Partial<CrmHotelRequest> = {}): CrmHotelRequest {
  return {
    id: "req-1",
    booking_id: "b1",
    booking_item_id: "item-hotel",
    kind: "payment_link",
    status: "sent",
    recipients: ["reservations@bristol.test"],
    subject: "Lien de paiement — Le Bristol — HB-9",
    body: "Pourriez-vous envoyer le lien de paiement ?",
    edited: true,
    card_choice: null,
    attach_passports: false,
    due_on: null,
    sent_at: "2026-09-28T08:00:00.000Z",
    follow_up_count: 0,
    last_follow_up_at: null,
    replied_at: "2026-09-28T14:00:00.000Z",
    reply_from: "Front desk <desk@bristol.test>",
    reply_subject: "Re: Lien de paiement — Le Bristol — HB-9",
    reply_body: "Le lien est prêt.\nhttps://secure.hotel.test/authorizations/stay-1",
    reply_message_id: "gmail-1",
    created_at: "2026-09-28T07:00:00.000Z",
    updated_at: "2026-09-28T14:00:00.000Z",
    ...patch,
  };
}

function note(patch: Partial<CrmHotelMessage> = {}): CrmHotelMessage {
  return {
    id: "msg-1",
    booking_id: "b1",
    booking_item_id: "item-hotel",
    subject: "Le Bristol — HB-9 — 4 novembre 2026",
    body: "La chambre avec vue est-elle possible ?",
    recipients: ["reservations@bristol.test"],
    sent_at: "2026-09-29T09:00:00.000Z",
    reply_from: "",
    reply_subject: "",
    reply_body: "",
    reply_message_id: null,
    replied_at: null,
    created_at: "2026-09-29T09:00:00.000Z",
    updated_at: "2026-09-29T09:00:00.000Z",
    ...patch,
  };
}

test("chaque envoi porte le voyageur et la réservation, une relance garde son objet", () => {
  const bare = "Chère équipe,\n\nPouvez-vous confirmer la chambre ?\n\nBien à vous,\nTravel Business Agency";
  const stamped = ensureHotelMailIdentity(bare, { lang: "fr", guest: "Camille Martin", ref: "HB-9" });
  assert.match(stamped, /Voyageur : Camille Martin/);
  assert.match(stamped, /Réservation : HB-9/);
  assert.ok(stamped.indexOf("Voyageur") < stamped.indexOf("Bien à vous"));
  const already = ensureHotelMailIdentity(
    "Notre client Camille Martin séjourne à l'hôtel (confirmation HB-9).",
    { lang: "fr", guest: "Camille Martin", ref: "HB-9" }
  );
  assert.equal(already.includes("Voyageur"), false);
  assert.match(hotelIdentitySeed({ lang: "en", guest: "Camille Martin", ref: "HB-9" }), /Guest: Camille Martin/);
});

test("deux chambres : le courrier cite le voyageur de la carte, pas le client du dossier", () => {
  const travelers = [
    { id: "t-camille", booking_id: "b1", first_name: "Camille", last_name: "Martin", is_account_holder: true, companion_id: null },
    { id: "t-ines", booking_id: "b1", first_name: "Inès", last_name: "Morel", is_account_holder: false, companion_id: "c-ines" },
    { id: "t-jules", booking_id: "b1", first_name: "Jules", last_name: "Martin", is_account_holder: false, companion_id: "c-jules" },
  ];
  const suite = hotel({
    id: "suite",
    confirmation_ref: "SUITE1",
    start_at: "2027-01-16",
    end_at: "2027-01-19",
    details: {
      hotel_name: "SO/ Sotogrande",
      country: "Spain",
      email: "reservations@so.test",
      guests: "2 Adults",
      rooms: [{ room: "SO Suite", guests: "2 Adults", confirmation_ref: "SUITE1" }],
    },
  });
  const cosy = hotel({
    id: "cosy",
    confirmation_ref: "COSY2",
    start_at: "2027-01-17",
    end_at: "2027-01-19",
    details: {
      hotel_name: "SO/ Sotogrande",
      country: "Spain",
      email: "reservations@so.test",
      guests: "1",
      rooms: [{ type: "SO Cosy", guests: "Inès Morel", party_keys: ["companion:c-ines"] }],
    },
  });
  assert.deepEqual(confirmationGuestNames(suite.details, travelers), []);
  assert.deepEqual(confirmationGuestNames(cosy.details, travelers), ["Inès Morel"]);
  const unnamed = hotelLetterParty({ item: suite, travelers, holder: { first_name: "Camille", last_name: "Martin" } });
  assert.equal(unnamed.fromCard, false);
  assert.equal(unnamed.guest, "Camille Martin");
  assert.deepEqual(unnamed.companions, ["Inès Morel", "Jules Martin"]);
  const named = hotelLetterParty({ item: cosy, travelers, holder: { first_name: "Camille", last_name: "Martin" } });
  assert.equal(named.fromCard, true);
  assert.equal(named.guest, "Inès Morel");
  assert.deepEqual(named.companions, []);
  const shared = hotel({
    ...cosy,
    details: {
      ...cosy.details,
      rooms: [{ type: "SO Cosy", guests: "Inès Morel, Jules Martin", party_keys: ["companion:c-ines", "companion:c-jules"] }],
    },
  });
  const both = hotelLetterParty({ item: shared, travelers });
  assert.equal(both.guest, "Inès Morel, Jules Martin");
  for (const kind of HOTEL_DESK_KINDS) {
    const letter = hotelDeskDraft({ ...base, kind, item: cosy, items: [], guest: named.guest, companions: named.companions });
    assert.match(letter.subject, /Inès Morel/, kind);
    assert.doesNotMatch(letter.subject, /Camille/, kind);
    assert.doesNotMatch(letter.subject, /Jules/, kind);
    assert.match(letter.body, /Inès Morel/, kind);
    assert.doesNotMatch(letter.body, /Camille/, kind);
    assert.doesNotMatch(letter.body, /Jules/, kind);
    assert.match(letter.body, /Travel Business Agency/, kind);
    assert.doesNotMatch(letter.body, /myLER/, kind);
  }
  const pair = hotelDeskDraft({ ...base, kind: "upgrade", item: shared, guest: both.guest, companions: both.companions });
  assert.match(pair.subject, /Inès Morel, Jules Martin/);
  assert.match(pair.body, /Inès Morel, Jules Martin/);
  assert.doesNotMatch(pair.subject, /Camille/);
  assert.doesNotMatch(pair.body, /with Inès Morel/);
  const le = hotel({
    ...cosy,
    supplier: "Little Emperors",
    details: { ...cosy.details, source_family: "little_emperors" },
  });
  const link = hotelDeskDraft({ ...base, kind: "payment_link", item: le, guest: named.guest, companions: [] });
  assert.match(link.subject, /^Inès Morel — Payment link —/);
  assert.match(link.body, /Inès Morel, one of our VIP clients/);
  assert.match(link.body, /gross payment link/);
  assert.match(link.body, new RegExp(`${GROSS_PAYMENT_LINK_PS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  assert.match(link.body, /Travel Business Agency/);
  const stored = "Camille Martin — Inès Morel — Payment link — SO/ Sotogrande — 17 January 2027 — COSY2";
  const aligned = alignHotelMailSubject(stored, { guest: "Inès Morel", ref: "COSY2", foreign: "Camille Martin" });
  assert.equal(aligned, "Inès Morel — Payment link — SO/ Sotogrande — 17 January 2027 — COSY2");
  const shown = hotelMailShownLetter({
    edited: true,
    storedSubject: stored,
    storedBody: "Dear team,\n\nInès Morel, one of our VIP clients, will be staying.\n\nWith our thanks,\n\nTravel Business Agency",
    composedSubject: link.subject,
    composedBody: link.body,
    guest: "Inès Morel",
    ref: "COSY2",
    foreign: "Camille Martin",
  });
  assert.equal(shown.objet, aligned);
  assert.match(shown.corps, /Inès Morel, one of our VIP clients/);
  assert.doesNotMatch(shown.objet, /Camille/);
  assert.doesNotMatch(shown.corps, /Camille/);
  const requests = [
    { booking_item_id: "suite", kind: "payment_link" },
    { booking_item_id: "cosy", kind: "payment_link" },
    { booking_item_id: "suite", kind: "upgrade" },
    { booking_item_id: "cosy", kind: "transfer" },
  ];
  const opened = requestsForHotelCard("cosy", requests);
  assert.deepEqual(
    opened.map((row) => row.kind),
    ["payment_link", "transfer"]
  );
  assert.equal(opened.every((row) => row.booking_item_id === "cosy"), true);
});

test("l’objet d’une relance déjà préfixée Re: n’est pas réécrit", () => {
  assert.equal(ensureHotelMailSubject("Re: Lien de paiement — Le Bristol — HB-9", { guest: "Camille Martin", ref: "HB-9" }), "Re: Lien de paiement — Le Bristol — HB-9");
  assert.equal(ensureHotelMailSubject("La chambre", { guest: "Camille Martin", ref: "HB-9" }), "Camille Martin — La chambre — HB-9");
  const stayNamed = hotelStayContext(hotel({ confirmation_ref: "" }), { guest: "Camille Martin", reference: "TBA-1" });
  assert.match(stayNamed.subject, /Camille Martin/);
  assert.match(stayNamed.subject, /TBA-1/);
});

test("le fil montre le séjour, les envois et les réponses, sans liste de contacts", () => {
  const stay = hotelStayContext(hotel());
  assert.match(stay.hotel, /Bristol/);
  assert.match(stay.subtitle, /novembre/);
  assert.match(stay.subtitle, /HB-9/);
  assert.match(stay.subject, /Bristol/);
  assert.equal(stay.subject.includes("@"), false);
  const turns = hotelThread({
    item: hotel(),
    requests: [
      letter(),
      letter({ id: "draft", status: "draft", sent_at: null, reply_body: "", replied_at: null, reply_message_id: null }),
    ],
    messages: [note()],
    attached: [
      {
        id: "gmail-1",
        subject: "Re: Lien de paiement — Le Bristol — HB-9",
        from_email: "desk@bristol.test",
        received_at: "2026-09-28T14:00:00.000Z",
        body_text: "Le lien est prêt.",
        extract: { items: [{ kind: "hotel", title: "Le Bristol", confirmation_ref: "HB-9" }] },
      },
      {
        id: "confirm-1",
        subject: "Confirmation Le Bristol",
        from_email: "stay@little.test",
        received_at: "2026-09-01T10:00:00.000Z",
        body_text: "Votre séjour est confirmé.",
        extract: { items: [{ kind: "hotel", details: { hotel_name: "Le Bristol" }, confirmation_ref: "HB-9" }] },
      },
      {
        id: "ticket-1",
        subject: "Billet Camille",
        from_email: "tickets@airline.test",
        received_at: "2026-09-02T10:00:00.000Z",
        body_text: "E-ticket",
        extract: { items: [{ kind: "flight", title: "CDG → FCO" }] },
      },
    ],
  });
  assert.deepEqual(
    turns.map((turn) => turn.label),
    ["Confirmation", "Lien de paiement", "Réponse", "Message"]
  );
  assert.equal(turns[0]?.speaker, "Le Bristol");
  assert.equal(turns[1]?.speaker, "L'agence");
  assert.equal(turns[2]?.speaker, "Le Bristol");
  assert.match(turns[2]?.body || "", /authorizations/);
  assert.equal(turns[2]?.link, "https://secure.hotel.test/authorizations/stay-1");
  assert.equal(turns.some((turn) => turn.id === "mail:gmail-1"), false);
  assert.equal(turns.some((turn) => turn.id === "mail:ticket-1"), false);
  assert.equal(JSON.stringify(turns).includes("@"), false);
  assert.equal(JSON.stringify(turns).includes("desk@"), false);
  assert.deepEqual(knownHotelRecipients(hotel(), [letter()]), ["reservations@bristol.test"]);
});

test("l'envoi coche les adresses prévues et montre les autres contacts", () => {
  const item = hotel({
    details: {
      hotel_name: "Le Bristol",
      country: "France",
      email: "reservations@bristol.test",
      hotel_contacts: [
        { type: "Concierge", first_name: "", last_name: "", email: "concierge@bristol.test" },
        { type: "Directrice", first_name: "Claire", last_name: "Martin", email: "claire@bristol.test" },
      ],
    },
  });
  const requests = [{ booking_item_id: item.id, recipients: ["Reservations@bristol.test"] }];
  const people = hotelSendPeople(item, requests, [
    { booking_item_id: item.id, recipients: ["nouveau@bristol.test"] },
    { booking_item_id: "autre-sejour", recipients: ["ailleurs@hotel.test"] },
  ]);
  assert.deepEqual(
    people.map((person) => person.email),
    ["reservations@bristol.test", "concierge@bristol.test", "claire@bristol.test", "nouveau@bristol.test"]
  );
  assert.equal(people.find((person) => person.email === "claire@bristol.test")?.role, "Directrice");
  assert.deepEqual(hotelSendDefaults(item, requests), ["reservations@bristol.test"]);
  assert.deepEqual(hotelSendDefaults(hotel(), []), ["reservations@bristol.test"]);
});

test("une confirmation Milano rejoint l'hôtel Milan, un mail écarté non", () => {
  const item = hotel({
    confirmation_ref: "",
    details: { hotel_name: "Hotel Milano", city: "Milan", country: "Italy" },
  });
  const mail = {
    id: "milano",
    subject: "Booking",
    from_email: "stay@little.test",
    extract: { items: [{ kind: "hotel", title: "Milano", details: { hotel_name: "Milano" } }] },
  };
  assert.equal(hotelMailPieceMatches(item, mail), true);
  assert.equal(hotelMailPieceMatches(item, { ...mail, from_email: "contact@travelba.fr" }), false);
  assert.equal(
    hotelMailPieceMatches(item, { ...mail, warnings: [{ file: "staff", message: "écarté" }] }),
    false
  );
  assert.equal(hotelMailPieceMatches(hotel(), { id: "other", extract: { items: [{ kind: "hotel", title: "Aman Tokyo" }] } }), false);
});

test("un envoi sans réponse se relance, une réponse retire le bouton", () => {
  const item = hotel();
  const now = Date.parse("2026-10-26T12:00:00.000Z");
  const open = hotelThread({
    item,
    requests: [
      letter({
        status: "sent",
        sent_at: "2026-10-20T08:00:00.000Z",
        replied_at: null,
        reply_body: "",
        reply_subject: "",
        follow_up_count: 0,
      }),
    ],
    messages: [],
    attached: [],
    nowMs: now,
  });
  const sent = open.find((turn) => turn.direction === "out");
  assert.equal(sent?.relance?.unanswered, true);
  assert.equal(sent?.relance?.followUps, 0);
  assert.equal(sent?.relance?.requestId, "req-1");
  assert.equal(JSON.stringify(open).includes("@"), false);

  const chased = hotelThread({
    item,
    requests: [letter({ status: "sent", sent_at: "2026-10-20T08:00:00.000Z", replied_at: null, reply_body: "", reply_subject: "" })],
    messages: [],
    attached: [],
    thread: [
      threadMessage({
        id: "first",
        gmail_message_id: "crm-first",
        direction: "out",
        source: "crm",
        counts_as_reply: false,
        request_id: "req-1",
        subject: "Lien de paiement — Le Bristol — HB-9",
        body: "Pourriez-vous envoyer le lien ?",
        received_at: "2026-10-20T08:00:00.000Z",
        link: null,
      }),
      threadMessage({
        id: "again",
        gmail_message_id: "crm-again",
        direction: "out",
        source: "crm",
        counts_as_reply: false,
        request_id: "req-1",
        subject: "Re: Lien de paiement — Le Bristol — HB-9",
        subject_key: "lien de paiement - le bristol - hb-9",
        body: "Nous revenons vers vous.",
        received_at: "2026-10-22T08:00:00.000Z",
        link: null,
      }),
    ],
    nowMs: now,
  });
  const latest = chased.filter((turn) => turn.direction === "out").at(-1);
  assert.equal(latest?.relance?.followUps, 1);
  assert.equal(chased.filter((turn) => turn.relance).length, 1);
  const html = renderToStaticMarkup(
    createElement(HotelThread, {
      item,
      requests: [
        letter({
          status: "sent",
          sent_at: "2026-10-20T08:00:00.000Z",
          replied_at: null,
          reply_body: "",
          reply_subject: "",
        }),
      ],
      messages: [],
      attached: [],
      onRelance() {},
    })
  );
  assert.match(html, /Relancer/);
  assert.match(html, /Sans réponse/);
  assert.equal(html.includes("Envoyer"), false);

  const answered = hotelThread({
    item,
    requests: [letter()],
    messages: [],
    attached: [],
    nowMs: now,
  });
  assert.equal(answered.some((turn) => turn.relance), false);
  const inbound = answered.find((turn) => turn.direction === "in");
  assert.equal(inbound?.reply?.requestId, "req-1");
  assert.equal(inbound?.reply?.threadId, null);
  assert.equal(JSON.stringify(answered).includes("@"), false);

  const htmlReply = renderToStaticMarkup(
    createElement(HotelThread, {
      item,
      requests: [letter()],
      messages: [],
      attached: [],
      thread: [threadMessage({ id: "thread-sof", gmail_message_id: "gmail-sof" })],
      onReply() {},
      onRelance() {},
    })
  );
  assert.match(htmlReply, /Répondre/);
  assert.match(htmlReply, /min-h-11/);
  assert.equal(htmlReply.includes("Envoyer"), false);
  assert.equal(htmlReply.includes("@"), false);
});

test("la relance regarde le dernier message, pas une réponse plus ancienne", () => {
  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  const start = src.indexOf("export async function sendHotelFollowUp");
  const end = src.indexOf("export async function sendHotelReply");
  const fn = src.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(fn, /followUpRefused/);
  assert.match(fn, /loadFollowUpTurns/);
  assert.match(fn, /addressWithAppearedContacts/);
  assert.match(src, /includeAppearedContacts/);
  assert.match(src, /source: "thread"/);
  assert.doesNotMatch(fn, /status === "replied" \|\| row\.replied_at/);
  assert.doesNotMatch(fn, /if \(message\.replied_at\)/);
  const mirrorStart = src.indexOf("async function mirrorThreadReplies");
  const mirrorEnd = src.indexOf("export async function loadHotelThread");
  const mirror = src.slice(mirrorStart, mirrorEnd);
  assert.match(mirror, /supplierAnsweredLatest/);
  assert.match(mirror, /status: "sent"/);
  const thread = readFileSync(join(process.cwd(), "components/admin/HotelThread.tsx"), "utf8");
  assert.match(thread, /Relancer/);
});

test("répondre réutilise l’envoi et relie ce message", () => {
  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  const start = src.indexOf("export async function sendHotelReply");
  const end = src.indexOf("/** Garde le premier envoi");
  const fn = src.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(fn, /deliverHotelMail/);
  assert.match(fn, /replyThreadingHeaders/);
  assert.match(fn, /readMessageThreading/);
  assert.match(src, /chooseThreadingHeaders/);
  assert.match(src, /gmailMailboxSubjects/);
  assert.match(fn, /addressWithAppearedContacts/);
  assert.doesNotMatch(fn, /follow_up_count/);
  const form = readFileSync(join(process.cwd(), "components/admin/HotelFollowUp.tsx"), "utf8");
  assert.match(form, /action: "relance"[\s\S]*cc: copied/);
  const desk = readFileSync(join(process.cwd(), "components/admin/HotelDesk.tsx"), "utf8");
  assert.match(desk, /threadPartyAddresses/);
  assert.match(desk, /ccRecipients=\{relanceParties\.cc\}/);
  const thread = readFileSync(join(process.cwd(), "components/admin/HotelThread.tsx"), "utf8");
  assert.match(thread, /Répondre/);
  assert.doesNotMatch(thread, /md:hidden|hidden md:|sm:hidden/);
});

test("écrire à l'hôtel n'ajoute pas d'étape et coche les destinataires à l'envoi", () => {
  const root = join(process.cwd(), "lib/crm/hotel-desk-run.ts");
  const src = readFileSync(root, "utf8");
  const start = src.indexOf("export async function sendHotelMessage");
  const end = src.indexOf("async function loadRequest");
  const fn = src.slice(start, end);
  assert.match(fn, /deliverHotelMail/);
  assert.match(fn, /crm_hotel_messages/);
  assert.match(fn, /input\.recipients/);
  assert.doesNotMatch(fn, /crm_booking_items/);
  const desk = readFileSync(join(process.cwd(), "components/admin/HotelDesk.tsx"), "utf8");
  assert.match(desk, /HotelMailTo/);
  assert.ok(desk.indexOf("<HotelMailTo") < desk.search(/\n\s*Objet\n/), "destinataires avant l’objet");
  assert.doesNotMatch(desk, /RecipientRoster/);
  const thread = readFileSync(join(process.cwd(), "components/admin/HotelThread.tsx"), "utf8");
  assert.match(thread, /Avec l’hôtel/);
  assert.doesNotMatch(thread, /HotelMailTo/);
  assert.doesNotMatch(thread, /send-message/);
  assert.match(desk, /Autre demande|other/);
  const carnet = readFileSync(join(process.cwd(), "components/account/CarnetItinerary.tsx"), "utf8");
  assert.doesNotMatch(carnet, /HotelMailTo/);
});

test("le titre parti ignore Re, R, AW et la relance", () => {
  assert.equal(followUpSubject("Lien de paiement — Le Bristol — HB-9"), "Re: Lien de paiement — Le Bristol — HB-9");
  assert.equal(followUpSubject("Re: Lien de paiement — Le Bristol — HB-9"), "Re: Lien de paiement — Le Bristol — HB-9");
  assert.equal(followUpSubject("Relance : Lien de paiement — Le Bristol — HB-9"), "Re: Lien de paiement — Le Bristol — HB-9");
  assert.equal(hotelMailSubjectKey("Relance : Lien de paiement — Le Bristol — HB-9"), hotelMailSubjectKey("Lien de paiement — Le Bristol — HB-9"));
  assert.equal(hotelMailSubjectKey("R: Payment link — Casa Monti — 36441"), "payment link - casa monti - 36441");
  assert.equal(hotelMailSubjectKey("AW: Payment link — Casa Monti — 36441"), "payment link - casa monti - 36441");
  assert.equal(hotelMailSubjectKey("Re: Follow-up — Payment link - Casa Monti - 36441"), "payment link - casa monti - 36441");
  assert.equal(
    appendSentSubject(["Payment link — Casa Monti — 36441"], "Follow-up — Payment link — Casa Monti — 36441").length,
    1
  );
  assert.equal(appendSentSubject(["Payment link — Casa Monti — 36441"], "VIP welcome — Casa Monti — 36441").length, 2);
});

test("le tableau sonde aussi l’onglet en arrière-plan", () => {
  const src = readFileSync(join(process.cwd(), "components/admin/HotelReplyToasts.tsx"), "utf8");
  const start = src.indexOf("async function tick");
  const end = src.indexOf("function onMessage");
  const tick = src.slice(start, end);
  assert.doesNotMatch(tick, /visibilityState === "hidden"\) return/);
  assert.doesNotMatch(tick, /visibilityState === "hidden"/);
  assert.match(tick, /deliverAdminNotices/);
  assert.match(tick, /takePopupBacklog/);
  assert.match(src, /popupCursor/);
  assert.match(tick, /replied > 0/);
  assert.doesNotMatch(src, /pointerdown/);
  const prompt = readFileSync(join(process.cwd(), "components/admin/BrowserAlertPrompt.tsx"), "utf8");
  assert.match(prompt, /askBrowserAlerts/);
  assert.match(prompt, /Activer les notifications/);
  const store = readFileSync(join(process.cwd(), "lib/crm/admin-notice-store.ts"), "utf8");
  assert.match(store, /browserAlert\(/);
  const dock = readFileSync(join(process.cwd(), "components/admin/WhatsappDock.tsx"), "utf8");
  assert.doesNotMatch(dock, /browserAlert/);
  assert.doesNotMatch(dock, /deliverWhatsappNotice/);
  const inbox = readFileSync(join(process.cwd(), "components/admin/WhatsappInbox.tsx"), "utf8");
  assert.doesNotMatch(inbox, /browserAlert\(/);
});

test("le cron relit le fil Gmail, la Boîte ne le fait plus au rendu", () => {
  const page = readFileSync(join(process.cwd(), "components/admin/boite/HotelsPanel.tsx"), "utf8");
  const cron = readFileSync(join(process.cwd(), "app/api/cron/gmail-ingest/route.ts"), "utf8");
  const mcp = readFileSync(join(process.cwd(), "lib/crm/mcp-read.ts"), "utf8");
  const registry = readFileSync(join(process.cwd(), "lib/crm/mcp-registry.ts"), "utf8");
  const load = readFileSync(join(process.cwd(), "lib/crm/dashboard-mails.ts"), "utf8");
  assert.equal(page.includes("refreshStaleHotelThreads"), false);
  assert.equal(load.includes("HOTEL_COURRIER_CLASS_CLEAR"), false);
  assert.match(cron, /refreshStaleHotelThreads/);
  assert.match(mcp, /courriers_hotel/);
  assert.match(registry, /courriers_hotel/);
});

test("la recherche d’une réponse ne se limite pas à l’objet exact", () => {
  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  const start = src.indexOf("async function collectThreadHits");
  const end = src.indexOf("function toGmailHit");
  const fn = src.slice(start, end);
  assert.match(fn, /hotelLooseSearchQueries/);
  assert.match(fn, /confirmations/);
  const send = src.slice(src.indexOf("export async function sendHotelRequest"), src.indexOf("async function staffFullName"));
  assert.match(send, /hotelSendTooSoon/);
  assert.match(send, /claimHotelSend/);
});

test("la synchro des fils lit le lot en un in, pas un select par dossier", () => {
  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  const loader = src.slice(src.indexOf("export async function loadHotelDeskSnapshot"), src.indexOf("function deskRowsFor"));
  assert.match(loader, /\.in\("booking_id", ids\)/);
  assert.equal((loader.match(/\.select\("\*"\)/g) || []).length, 3);
  assert.equal(loader.includes('.eq("booking_id"'), false);
  const open = src.slice(src.indexOf("export async function syncOpenHotelThreads"), src.indexOf("const HOTEL_THREAD_STALE_MS"));
  assert.match(open, /loadHotelDeskSnapshot\(admin, ids\)/);
  assert.match(open, /syncHotelDeskThreads\(admin, bookingId, snapshot\)/);
  const stale = src.slice(src.indexOf("export async function refreshStaleHotelThreads"), src.indexOf("export async function syncHotelDeskThreads"));
  assert.match(stale, /loadHotelDeskSnapshot\(admin, ids\)/);
});

test("un 429 Gmail accuse réception, Pub/Sub ne repart pas en boucle", () => {
  const route = readFileSync(join(process.cwd(), "app/api/webhooks/gmail/route.ts"), "utf8");
  const limited = route.slice(route.indexOf("isGmailRateLimit"), route.indexOf("capture_failed"));
  assert.match(limited, /status: 204/);
  assert.equal(limited.includes("status: 429"), false);
  assert.equal(limited.includes("status: 500"), false);
});

test("le layout est à Dublin, le MCP reste à Paris parce qu’il appelle RateHawk", () => {
  const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { regions?: string[] };
  assert.deepEqual(vercel.regions, ["dub1", "cdg1"]);
  const layout = readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8");
  const mcp = readFileSync(join(process.cwd(), "app/api/mcp/route.ts"), "utf8");
  assert.match(layout, /preferredRegion = "dub1"/);
  assert.match(mcp, /preferredRegion = "cdg1"/);
});

test("la synchro des réponses relit aussi un séjour en préparation", () => {
  const src = readFileSync(join(process.cwd(), "lib/crm/hotel-desk-run.ts"), "utf8");
  const start = src.indexOf("export async function syncRecentHotelReplies");
  const end = src.indexOf("export async function syncOpenHotelThreads");
  const fn = src.slice(start, end);
  assert.match(fn, /HOTEL_REPLY_STAY_STATUSES/);
  assert.match(fn, /stayNeedsHotelReplyWatch/);
  assert.doesNotMatch(fn, /\.eq\("status", "confirmed"\)/);
  assert.match(fn, /limit\(12\)|,\s*12\)/);
});

test("seul un courrier envoyé lance la recherche", () => {
  const sent = letter();
  assert.deepEqual(subjectsToFollow(sent), ["Lien de paiement — Le Bristol — HB-9"]);
  assert.deepEqual(subjectsToFollow({ ...sent, sent_subjects: ["Payment link — Le Bristol — HB-9"] }), [
    "Payment link — Le Bristol — HB-9",
  ]);
  assert.deepEqual(subjectsToFollow({ ...sent, status: "waiting", sent_at: null }), []);
  assert.deepEqual(subjectsToFollow({ ...sent, status: "skipped" }), []);
  assert.deepEqual(subjectsToFollow({ ...sent, status: "draft" }), []);
});

test("Hyatt : un nouveau fil avec le numéro rejoint la bonne demande, un homonyme non", () => {
  const sent = "David Berda — Payment link — Park Hyatt Saigon — 18 December 2026 — 150912RA041982";
  const other = "David Berda — Payment link — Park Hyatt Saigon — 31 December 2026 — 150912RA099999";
  const cue = (subject: string, id: string): HotelReplyCue => ({
    subjectKey: hotelMailSubjectKey(subject),
    requestId: id,
    confirmations: hotelConfirmationTokens(subject),
    guest: "David Berda",
    reference: "TB-2026-0148",
    recipients: ["federica.cantarini@hyatt.com", "prive.eame@hyatt.com"],
  });
  const inbound = {
    from: "Xuan Anh Tran <xuananh.tran@hyatt.com>",
    subject: "Park Hyatt Saigon - 150912RA041982 - Mr. David Berda",
    body: "Dear team, the payment link is ready.",
  };
  const cues = [cue(sent, "dec-18"), cue(other, "dec-31")];
  assert.equal(hotelReplySubjectKey({ ...inbound, cues })?.subjectKey, hotelMailSubjectKey(sent));
  const classified = classifyHotelMail({ ...inbound, keys: [sent, other], cues });
  assert.equal(classified.keep, true);
  assert.equal(classified.countsAsReply, true);
  assert.equal(classified.direction, "in");
  assert.equal(classified.via, "confirmation");
  assert.equal(classified.subjectKey, hotelMailSubjectKey(sent));
  assert.equal(
    hotelReplySubjectKey({
      from: inbound.from,
      subject: "Re: your stay",
      body: "Confirmation 150912RA041982 is confirmed.",
      cues,
    })?.subjectKey,
    hotelMailSubjectKey(sent)
  );
  assert.equal(
    hotelReplySubjectKey({
      from: inbound.from,
      subject: "Park Hyatt Saigon - Mr. David Berda",
      body: "Hello, about the stay.",
      cues,
    }),
    null
  );
  assert.equal(
    hotelReplySubjectKey({
      from: "Reservations <stay@marriott.com>",
      subject: "Your stay is confirmed",
      body: "Confirmation XYZ999RA000001 for Mr. David Berda.",
      cues: [
        {
          subjectKey: hotelMailSubjectKey(sent),
          requestId: "dec-18",
          confirmations: hotelConfirmationTokens(sent),
          guest: "David Berda",
          reference: "TB-2026-0148",
          recipients: ["stay@marriott.com"],
        },
      ],
    }),
    null
  );
  const queries = hotelLooseSearchQueries({
    subject: sent,
    emails: cue(sent, "dec-18").recipients,
    confirmations: hotelConfirmationTokens(sent),
    after: "2026/12/01",
  });
  assert.ok(queries.some((item) => item.bindsThread && item.query.includes('"150912RA041982"') && !item.query.includes("subject:")));
  const domainQuery = queries.find((item) => item.query.includes("from:hyatt.com"));
  assert.ok(domainQuery);
  assert.equal(domainQuery?.bindsThread, false);
  const generic = hotelLooseSearchQueries({
    subject: sent,
    emails: ["david@gmail.com"],
    confirmations: [],
    after: "2026/12/01",
  });
  assert.equal(generic.some((item) => /from:gmail\.com\)/.test(item.query)), false);
  assert.ok(generic.some((item) => item.query.includes("from:david@gmail.com") && !item.bindsThread));
  const away = classifyHotelMail({
    from: inbound.from,
    subject: inbound.subject,
    body: "I am out of the office until Monday.",
    keys: [sent],
    cues: [cue(sent, "dec-18")],
  });
  assert.equal(away.keep, true);
  assert.equal(away.countsAsReply, false);
  const now = Date.parse("2026-12-18T10:00:06.000Z");
  assert.equal(hotelSendTooSoon({ sentAt: "2026-12-18T10:00:00.000Z", status: "sent", nowMs: now }), true);
  assert.equal(hotelSendTooSoon({ sentAt: "2026-12-18T09:00:00.000Z", status: "sent", nowMs: now }), false);
  assert.equal(
    hotelSendTooSoon({
      sentAt: "2026-12-18T10:00:00.000Z",
      lastFollowUpAt: "2026-12-17T10:00:00.000Z",
      status: "follow_up",
      nowMs: now,
    }),
    false
  );
});

test("Phu Quoc ne se colle pas au fil Saigon, même dans le même dossier Hyatt", () => {
  const saigon = "David Berda — Payment link — Park Hyatt Saigon — 31 December 2026 — 150912RA041982";
  const phu = "David Berda — Payment link — Park Hyatt Phu Quoc — 24 December 2026 — 151649RA001191";
  const cue = (subject: string, id: string, hotel: string): HotelReplyCue => ({
    subjectKey: hotelMailSubjectKey(subject),
    requestId: id,
    confirmations: hotelConfirmationTokens(subject),
    guest: "David Berda",
    reference: "TB-2026-0148",
    recipients: ["reservations@hyatt.com"],
    hotel,
  });
  const cues = [cue(saigon, "saigon", "Park Hyatt Saigon"), cue(phu, "phu", "Park Hyatt Phu Quoc")];
  const receipt = {
    from: "Park Hyatt Phu Quoc <reservations@hyatt.com>",
    subject: "Park Hyatt Phu Quoc - payment received",
    body: "Dear team, the full payment of VND 346,595,760 has been successfully received for confirmation 151649RA001191.",
    cues,
    threadKey: hotelMailSubjectKey(saigon),
  };
  assert.equal(hotelReplySubjectKey(receipt)?.subjectKey, hotelMailSubjectKey(phu));
  assert.equal(hotelReplySubjectKey(receipt)?.via, "confirmation");
  const byPlace = hotelReplySubjectKey({
    from: receipt.from,
    subject: "Re: your stay at Park Hyatt Phu Quoc",
    body: "The full payment has been successfully received.",
    cues,
    threadKey: hotelMailSubjectKey(saigon),
  });
  assert.equal(byPlace?.subjectKey, hotelMailSubjectKey(phu));
  assert.equal(byPlace?.via, "place");
  assert.equal(
    hotelReplySubjectKey({
      from: "World of Hyatt <worldofhyatt@loyalty.hyatt.com>",
      subject: "Updates Coming to World of Hyatt in 2027",
      body: "You're receiving this newsletter.",
      cues,
    }),
    null
  );
});

test("une réponse d'une autre adresse reste, un objet voisin non", () => {
  const keys = ["Payment link — Le Bristol — HB-9"];
  const reply = classifyHotelMail({
    from: "Danilo <ciao@hotel.test>",
    subject: "Re: Payment link — Le Bristol — HB-9",
    body: "The link is ready:\nhttps://secure.hotel.test/authorizations/stay-1\nNuméro : 4242 4242 4242 4242",
    keys,
  });
  assert.equal(reply.keep, true);
  assert.equal(reply.countsAsReply, true);
  assert.equal(reply.direction, "in");
  assert.equal(reply.link, "https://secure.hotel.test/authorizations/stay-1");
  assert.equal(reply.body.includes("4242"), false);
  assert.equal(
    classifyHotelMail({
      from: "desk@hotel.test",
      subject: "VIP welcome — Le Bristol — HB-9",
      body: "Welcome",
      keys,
    }).keep,
    false
  );
  const copy = classifyHotelMail({
    from: "Travel Business Agency <contact@travelba.fr>",
    subject: "Payment link — Le Bristol — HB-9",
    body: "Could you please send us the payment link",
    keys,
  });
  assert.equal(copy.direction, "out");
  assert.equal(copy.countsAsReply, false);
  const rewritten = classifyHotelMail({
    from: "Reservations <h5242@sofitel.com>",
    subject: "Your transfer request",
    body: "The arrival transfer is confirmed for 18:40.",
    keys,
    acceptThreadReply: true,
  });
  assert.equal(rewritten.keep, true);
  assert.equal(rewritten.countsAsReply, true);
  assert.equal(rewritten.subjectKey, hotelMailSubjectKey(keys[0] || ""));
  assert.equal(rewritten.body.includes("18:40"), true);
});

test("une absence ou un bounce ne passe pas le courrier à Répondu", () => {
  const keys = ["Payment link — Le Bristol — HB-9"];
  const away = classifyHotelMail({
    from: "desk@hotel.test",
    subject: "Re: Payment link — Le Bristol — HB-9",
    body: "I am out of the office until Monday.",
    keys,
  });
  assert.equal(away.keep, true);
  assert.equal(away.countsAsReply, false);
  assert.equal(away.notice, "auto");
  const bounce = classifyHotelMail({
    from: "Mailer-Daemon <mailer-daemon@googlemail.com>",
    subject: "Re: Payment link — Le Bristol — HB-9",
    body: "Delivery status notification. The message was not delivered.",
    keys,
  });
  assert.equal(bounce.countsAsReply, false);
  assert.equal(isAutomaticHotelMail("postmaster@hotel.test", "hello"), true);
  assert.equal(isAutomaticHotelMail("newsletter@leadinghotels.com", "View in browser"), true);
  assert.equal(isAutomaticHotelMail("news@hilton.com", "Unsubscribe from this list"), true);
  assert.equal(isAutomaticHotelMail("Marriott Bonvoy <noreply@marriott.com>", "Your one-time code is 123456"), true);
  assert.equal(isAutomaticHotelMail("info@click.e.hilton.com", "Hello"), true);
  assert.equal(isLoyaltyHotelSender("World of Hyatt <worldofhyatt@loyalty.hyatt.com>"), true);
  assert.equal(isAutomaticHotelMail("World of Hyatt <worldofhyatt@loyalty.hyatt.com>", "Updates Coming to World of Hyatt in 2027"), true);
  assert.equal(isAutomaticHotelMail("no-reply@loyalty.marriott.com", "Bonvoy points"), true);
  assert.equal(isAutomaticHotelMail("Hilton Honors <news@hiltonhonors.com>", "Your stay"), true);
  assert.equal(isAutomaticHotelMail("ALL Accor <hello@all.accor.com>", "Your points"), true);
  assert.equal(isAutomaticHotelMail("IHG <news@email.ihg.com>", "One Rewards"), true);
  assert.equal(isAutomaticHotelMail("Reservations <stay@hyatt.com>", "The payment link is ready."), false);
  const urls = `${"https://click.loyalty.example/very/long/path/to/a/tracking/pixel?id=1 ".repeat(40)}\nYou're receiving this because you joined World of Hyatt.`;
  assert.equal(isAutomaticHotelMail("Front Office <stay@hotel.test>", urls), true);
  assert.equal(
    classifyHotelMail({
      from: "Marriott Bonvoy <noreply@marriott.com>",
      subject: "Re: Payment link — Le Bristol — HB-9",
      body: "Your one-time code is 483920. It expires in 10 minutes.",
      keys,
    }).countsAsReply,
    false
  );
  assert.equal(nextLetterStatus("sent", false), "sent");
  assert.equal(nextLetterStatus("follow_up", true), "replied");
  assert.equal(nextLetterStatus("skipped", true), "skipped");
  assert.equal(nextLetterStatus("sent", away.countsAsReply), "sent");
});

test("une réponse Gmail de l’agence compte même sans texte utile, et le cid disparaît", () => {
  const keys = ["Payment link — Le Bristol — HB-9"];
  const fromGmail = classifyHotelMail({
    from: "Benjamin <benjamin@travelba.fr>",
    subject: "Re: Payment link — Le Bristol — HB-9",
    body: "On Tue, 30 Sep 2026, Hotel <desk@hotel.test> wrote:\n> The link is ready",
    keys,
  });
  assert.equal(fromGmail.keep, true);
  assert.equal(fromGmail.direction, "out");
  assert.equal(fromGmail.countsAsReply, false);
  assert.equal(fromGmail.body, "Message de l'agence.");
  const cid = hotelReplyForDesk("Hello,\n[cid:f04a9214-82c1-45e2-bcd8-e1323435a689]\nThe link is ready.");
  assert.equal(cid.includes("cid:"), false);
  assert.match(cid, /link is ready/);
});

function threadMessage(patch: Partial<CrmHotelThreadMessage> = {}): CrmHotelThreadMessage {
  return {
    id: "thread-1",
    booking_id: "b1",
    booking_item_id: "item-hotel",
    gmail_message_id: "gmail-1",
    gmail_thread_id: "thread",
    subject_key: "lien de paiement - le bristol - hb-9",
    direction: "in",
    from_email: "desk@bristol.test",
    subject: "Re: Lien de paiement — Le Bristol — HB-9",
    body: "Le lien est prêt.",
    link: "https://secure.hotel.test/authorizations/stay-1",
    received_at: "2026-09-28T14:00:00.000Z",
    counts_as_reply: true,
    source: "gmail",
    request_id: "req-1",
    message_id: null,
    ...patch,
  };
}

test("le fil garde chaque réponse et replie la copie Gmail de l'envoi", () => {
  const sentBody = "Pourriez-vous envoyer le lien de paiement ?";
  const turns = hotelThread({
    item: hotel(),
    requests: [
      letter({ reply_body: "ancienne réponse", reply_subject: "Re: Lien de paiement — Le Bristol — HB-9" }),
      letter({
        id: "req-2",
        kind: "upgrade",
        subject: "VIP welcome — Le Bristol — HB-9",
        sent_at: "2026-09-28T09:00:00.000Z",
        reply_body: "",
        reply_subject: "",
        replied_at: null,
        reply_message_id: null,
      }),
    ],
    messages: [],
    attached: [],
    thread: [
      threadMessage({
        id: "crm-out",
        gmail_message_id: "crm:request:req-1:2026-09-28T08:00:00.000Z",
        direction: "out",
        from_email: "contact@travelba.fr",
        subject: "Lien de paiement — Le Bristol — HB-9",
        body: sentBody,
        link: null,
        received_at: "2026-09-28T08:00:00.000Z",
        counts_as_reply: false,
        source: "crm",
      }),
      threadMessage({
        id: "gmail-out",
        gmail_message_id: "gmail-out",
        direction: "out",
        from_email: "contact@travelba.fr",
        subject: "Lien de paiement — Le Bristol — HB-9",
        body: sentBody,
        link: null,
        received_at: "2026-09-28T08:01:00.000Z",
        counts_as_reply: false,
        source: "gmail",
      }),
      threadMessage({ id: "reply-1", received_at: "2026-09-28T14:00:00.000Z", body: "Premier retour." }),
      threadMessage({
        id: "reply-2",
        gmail_message_id: "gmail-2",
        received_at: "2026-09-28T16:00:00.000Z",
        body: "Deuxième retour.\nhttps://secure.hotel.test/authorizations/stay-1",
        link: "https://secure.hotel.test/authorizations/stay-1",
      }),
      threadMessage({
        id: "other",
        gmail_message_id: "gmail-3",
        subject_key: "vip welcome - le bristol - hb-9",
        subject: "VIP welcome — Le Bristol — HB-9",
        direction: "out",
        source: "gmail",
        counts_as_reply: false,
        body: "Welcome.",
        link: null,
        received_at: "2026-09-28T09:00:00.000Z",
        request_id: "req-2",
      }),
    ],
  });
  assert.deepEqual(
    turns.map((turn) => turn.label),
    ["Lien de paiement", "Upgrade et accueil", "Réponse", "Réponse"]
  );
  assert.equal(turns.filter((turn) => turn.direction === "out" && turn.subject.includes("Lien")).length, 1);
  assert.equal(turns.some((turn) => turn.body === "ancienne réponse"), false);
  assert.equal(turns[3]?.link, "https://secure.hotel.test/authorizations/stay-1");
});

test("Autre demande suit Concierge et coche le destinataire prévu", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "next/navigation") return { useRouter: () => ({ refresh() {} }) };
    return load.call(this, request, parent, isMain);
  };
  try {
    const { HotelDesk } = await import("../../components/admin/HotelDesk");
    const { HotelThread } = await import("../../components/admin/HotelThread");
    const item = hotel({
      details: {
        hotel_name: "Le Bristol",
        country: "France",
        email: "reservations@bristol.test",
        hotel_contacts: [
          { type: "Concierge", first_name: "", last_name: "", email: "concierge@bristol.test" },
          { type: "Directrice", first_name: "Claire", last_name: "Martin", email: "claire@bristol.test" },
        ],
      },
    });
    const requests = [
      letter({ kind: "concierge", status: "waiting", subject: "Concierge — Le Bristol" }),
      letter({
        id: "req-other",
        kind: "other",
        status: "skipped",
        subject: "Camille Martin — Autre demande — Le Bristol — HB-9",
        body: "Chère équipe,\n\nSi la maison pouvait donner suite à la demande suivante, nous vous en serions très reconnaissants.\n\n…\n\nTravel Business Agency",
        recipients: ["reservations@bristol.test"],
        sent_at: null,
        reply_body: "",
        replied_at: null,
      }),
    ];
    const list = renderToStaticMarkup(
      createElement(HotelDesk, {
        bookingId: "b1",
        item,
        requests,
        today: "2026-10-12",
        messages: [],
        attached: [],
      })
    );
    assert.ok(list.indexOf("Concierge") < list.indexOf("Autre demande"), "Autre demande après Concierge");
    assert.ok(list.indexOf("Autre demande") < list.indexOf("Demande de remboursement"), "remboursement toujours visible");
    assert.match(list, /Pas besoin/);
    const thread = renderToStaticMarkup(
      createElement(HotelThread, {
        item,
        requests,
        messages: [],
        attached: [],
      })
    );
    assert.equal(thread.includes("Destinataires"), false);
    assert.equal(thread.includes("Envoyer"), false);
    const html = renderToStaticMarkup(
      createElement(HotelDesk, {
        bookingId: "b1",
        item,
        requests,
        today: "2026-10-12",
        messages: [],
        attached: [],
        focusReply: true,
      })
    );
    assert.match(html, /Destinataires/);
    assert.match(html, /Directrice/);
    assert.match(html, /Claire Martin/);
    assert.match(html, /claire@bristol\.test/);
    assert.match(html, /Concierge/);
    assert.match(html, /concierge@bristol\.test/);
    assert.match(html, /reservations@bristol\.test/);
    assert.match(html, /shadow-\[inset_3px_0_0_#C5A880\]/);
    assert.match(html, /Le message part seulement vers les adresses cochées/);
    assert.match(html, /Autre demande — Le Bristol/);
    const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) || [];
    assert.equal(boxes.length, 3);
    assert.equal(boxes.filter((box) => box.includes("checked")).length, 1);
    assert.equal((html.match(/shadow-\[inset_3px_0_0_#C5A880\]/g) || []).length, 1);
    assert.doesNotMatch(html, /RecipientRoster/);
  } finally {
    Module._load = load;
  }
});

function checkedNear(html: string, email: string, which: "first" | "last" = "first") {
  const at = which === "last" ? html.lastIndexOf(email) : html.indexOf(email);
  const start = html.lastIndexOf("<input", at);
  const end = html.indexOf(">", start);
  return html.slice(start, end).includes("checked");
}

test("la relance montre en copie une personne apparue dans le fil", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "next/navigation") return { useRouter: () => ({ refresh() {} }) };
    return load.call(this, request, parent, isMain);
  };
  try {
    const { HotelFollowUp } = await import("../../components/admin/HotelFollowUp");
    const html = renderToStaticMarkup(
      createElement(HotelFollowUp, {
        bookingId: "b1",
        itemId: "item-hotel",
        requestId: "req-1",
        messageId: null,
        people: [
          { email: "reservations@sofitel.test", firstName: "Reservations", lastName: "", role: "" },
          { email: "achraf@sofitel.test", firstName: "Achraf", lastName: "Chouichi", role: "" },
        ],
        recipients: ["reservations@sofitel.test"],
        ccRecipients: ["achraf@sofitel.test"],
        subject: "Re: Lien de paiement — Sofitel — QSX",
        body: "Nous faisons suite à votre message.",
        onClose() {},
      })
    );
    assert.match(html, /Les personnes apparues dans le fil sont en copie/);
    assert.match(html, /Copie/);
    assert.match(html, /achraf@sofitel\.test/);
    assert.match(html, /myler\.bookings@littleemperors\.com/);
    assert.match(html, /myler\.reservations@littleemperors\.com/);
    assert.match(html, /checked/);
    assert.equal(checkedNear(html, "myler.bookings@littleemperors.com"), false);
    assert.equal(checkedNear(html, "myler.reservations@littleemperors.com", "last"), false);
    assert.equal(checkedNear(html, "achraf@sofitel.test", "last"), true);
    assert.equal(html.includes("Envoyer la relance"), true);
  } finally {
    Module._load = load;
  }
});

test("un fil déjà parti se classe ou se rouvre sans formulaire d’envoi", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "next/navigation") return { useRouter: () => ({ refresh() {} }) };
    return load.call(this, request, parent, isMain);
  };
  try {
    const { HotelDesk } = await import("../../components/admin/HotelDesk");
    const item = hotel();
    const openHtml = renderToStaticMarkup(
      createElement(HotelDesk, {
        bookingId: "b1",
        item,
        requests: [letter({ status: "replied" })],
        today: "2026-10-20",
        messages: [],
        thread: [],
        attached: [],
      })
    );
    assert.match(openHtml, />Classer</);
    assert.equal(openHtml.includes("Note, facultative"), false);
    assert.equal(openHtml.includes("Rouvrir"), false);
    assert.equal(openHtml.includes("Envoyer"), false);
    const heldHtml = renderToStaticMarkup(
      createElement(HotelDesk, {
        bookingId: "b1",
        item,
        requests: [
          letter({
            status: "replied",
            classified_at: "2026-10-18T09:00:00.000Z",
            classified_by_name: "Raphaël",
            classified_note: "Payé via Pliant",
          }),
        ],
        today: "2026-10-20",
        messages: [],
        thread: [],
        attached: [],
      })
    );
    assert.match(heldHtml, /Rouvrir/);
    assert.match(heldHtml, /Classé le/);
    assert.match(heldHtml, /Raphaël/);
    assert.match(heldHtml, /Payé via Pliant/);
    assert.equal(heldHtml.includes(">Classer<"), false);
  } finally {
    Module._load = load;
  }
});

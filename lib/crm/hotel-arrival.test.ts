import assert from "node:assert/strict";
import test from "node:test";
import {
  addIsoDays,
  autonomousEurBase,
  exactEurStayProvision,
  isHotelReceiptMail,
  leReservationUnitsPerEur,
  roomGuestName,
  arrivalRowHasNoCardSecrets,
  businessDaysBefore,
  cardCloseDate,
  cardLast4,
  cardSecretsFromPayload,
  CHECKIN_CARD_CENTS,
  classifyPaymentPage,
  countryIso,
  bookedViaLittleEmperors,
  finishPaymentLinkLetter,
  formatArrivalAmount,
  GROSS_PAYMENT_LINK_PS,
  paymentGrossForCard,
  groupedPan,
  holidayDatesFromNager,
  hotelChannel,
  hotelLanguage,
  leStayAmount,
  printedStayAmount,
  linkRequestMail,
  applyPaymentLinkChoice,
  paymentLinkAsk,
  paymentLinkCharge,
  nagerHolidayUrl,
  nextBusinessDay,
  parisIsoDate,
  maskedCardNumber,
  parseMoneyToCents,
  fitsInt4,
  omitOverflowingArrivalCents,
  paymentUrlFromText,
  arrivalWaitMotif,
  arrivalWorkRank,
  cardIsFrozen,
  chainActionReport,
  chainLineHold,
  mergeCardStatuses,
  previewLinkDispatch,
  resolvedCardStatus,
  chargeJobPaused,
  pauseArrivalPatch,
  planHotelArrival,
  stayCardResumePlan,
  quotedAmount,
  replyPaymentUrl,
  shownStayProvision,
  stayCardFace,
  tripStayCard,
  hotelCardNeedsAlert,
  hotelCardWindow,
  PAST_STAY_LOG,
  pliantEurLimitCents,
  pliantRefusalIsFinal,
  pliantStopCovers,
  pliantStopNote,
  stayCardDonor,
  stayProvision,
  stayRevealNeedsAgencyCode,
  vipMail,
  type ArrivalTick,
} from "./hotel-arrival";

const holidays = new Set(["2026-11-03", "2026-11-11"]);

function tick(overrides: Partial<ArrivalTick> = {}): ArrivalTick {
  return {
    status: "pending",
    channel: "direct",
    parisToday: "2026-11-02",
    nowMs: Date.parse("2026-11-02T08:00:00.000Z"),
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    holidays: [],
    emails: ["reservations@hotel.test"],
    amountCents: 120000,
    passportCount: 1,
    travelerCount: 1,
    requestedAtMs: null,
    relanceCount: 0,
    lastRelanceAtMs: null,
    paymentUrl: null,
    bookingStatus: "confirmed",
    cardId: null,
    cardClosed: false,
    blockedReason: null,
    ...overrides,
  };
}

test("deux jours ouvrés avant le check-in, fuseau Paris, fériés du pays", () => {
  assert.equal(businessDaysBefore("2026-11-04", 2, new Set()), "2026-11-02");
  assert.equal(businessDaysBefore("2026-11-02", 2, new Set()), "2026-10-29");
  assert.equal(businessDaysBefore("2026-11-04", 2, holidays), "2026-10-30");
  assert.equal(nextBusinessDay("2026-10-30", new Set()), "2026-11-02");
  assert.equal(nextBusinessDay("2026-10-30", new Set(["2026-11-02"])), "2026-11-03");
  assert.equal(parisIsoDate(new Date("2026-11-02T23:30:00.000Z")), "2026-11-03");
  assert.equal(cardCloseDate("2026-11-08"), "2026-11-11");
  assert.equal(addIsoDays("2026-11-08", 3), "2026-11-11");
});

test("une pause bloque le lien et le paiement, le gel se voit", () => {
  const due = tick({ parisToday: "2026-12-16", checkIn: "2026-12-18", checkOut: "2026-12-21", paused: true });
  assert.equal(planHotelArrival(due).action, "wait");
  const paying = tick({
    parisToday: "2026-12-16",
    status: "link_received",
    paymentUrl: "https://pay.hotel.test/sofitel",
    blockedReason: "pause",
  });
  assert.equal(planHotelArrival(paying).action, "wait");
  assert.deepEqual(pauseArrivalPatch(true, { status: "pending", blocked_reason: null }), {
    chain_paused: true,
    status: "blocked",
    blocked_reason: "pause",
    task_open: true,
    task_note: "Chaîne en pause.",
  });
  assert.equal(pauseArrivalPatch(false, { status: "blocked", blocked_reason: "pause", requested_at: null }).status, "pending");
  assert.equal(stayCardResumePlan({ cardId: "card-6656", nouvelleCarte: false, locked: true }).action, "thaw");
  assert.equal(stayCardResumePlan({ cardId: "card-6656", nouvelleCarte: true, locked: true }).action, "replace");
  assert.deepEqual(chainLineHold({ chainPaused: true, cardStatus: "locked" }), { pause: true, carte_gelee: true });
  assert.equal(chainLineHold({ cardStatus: "LOCKED" }).carte_gelee, true);
  assert.equal(chainLineHold({ cardStatus: "active" }).carte_gelee, false);
  assert.equal(cardIsFrozen("Suspended"), true);
  assert.equal(resolvedCardStatus("active", "LOCKED"), "locked");
  assert.equal(resolvedCardStatus("locked", "ACTIVE"), "active");
  assert.equal(resolvedCardStatus("locked", null), "locked");
  assert.equal(mergeCardStatuses([{ pliant_card_id: "card", status: "active" }], [], [{ id: "card", status: "LOCKED" }]).get("card"), "locked");
  const early = tick({
    parisToday: "2026-12-15",
    checkIn: "2026-12-18",
    checkOut: "2026-12-21",
    autonomous: true,
    autoPayRequest: true,
    channel: "little_emperors",
  });
  assert.equal(planHotelArrival(early).action, "wait");
  assert.match(arrivalWaitMotif(early), /2026-12-16/);
  assert.equal(planHotelArrival({ ...early, parisToday: "2026-12-16" }).action, "request");
  assert.equal(planHotelArrival({ ...early, forceRequest: true }).action, "request");
  assert.match(previewLinkDispatch({ maintenant: true, pause: false, deja: false, live: true, testInbox: false }).motif || "", /tout de suite/);
  assert.equal(planHotelArrival({ ...early, forceRequest: true, paused: true }).action, "wait");
  assert.equal(planHotelArrival({ ...early, forceRequest: true, amountCents: null }).action, "task");
  assert.equal(arrivalWorkRank({ status: "pending", requested_at: null }), 0);
  assert.ok(arrivalWorkRank({ status: "link_requested", requested_at: "2026-12-01" }) > 0);
  const refused = chainActionReport({
    confirmer: true,
    sent: false,
    programmed: false,
    demandeEnvoyee: false,
    motif: "La fenêtre s’ouvre le 2026-12-16.",
  });
  assert.equal(refused.envoi, false);
  assert.equal(refused.demande_envoyee, false);
  assert.match(refused.motif || "", /2026-12-16/);
  const sent = chainActionReport({ confirmer: true, sent: true, programmed: false, demandeEnvoyee: true, motif: null });
  assert.equal(sent.envoi, true);
  assert.equal(sent.envoi_programme, false);
  const preview = chainActionReport({
    confirmer: false,
    sent: false,
    programmed: previewLinkDispatch({ maintenant: true, pause: false, deja: false, live: true, testInbox: false }).envoi_programme,
    demandeEnvoyee: false,
    motif: null,
  });
  assert.equal(preview.envoi, false);
  assert.equal(preview.envoi_programme, true);
  assert.equal(previewLinkDispatch({ maintenant: true, pause: false, deja: false, live: false, testInbox: false }).envoi_programme, false);
  assert.match(
    previewLinkDispatch({ maintenant: true, pause: false, deja: false, live: false, testInbox: false }).motif || "",
    /HOTEL_DIRECT_TEST_TO/
  );
  assert.equal(chargeJobPaused("arr-1", new Set(["arr-1"])), true);
  assert.equal(chargeJobPaused("arr-2", new Set(["arr-1"])), false);
});

test("langue française en France, anglais ailleurs", () => {
  assert.equal(hotelLanguage("France"), "fr");
  assert.equal(hotelLanguage("Réunion"), "fr");
  assert.equal(hotelLanguage("Thailand"), "en");
  assert.equal(hotelLanguage("Émirats arabes unis"), "en");
  assert.equal(countryIso("Royaume-Uni"), "GB");
  assert.equal(countryIso("FR"), "FR");
  assert.equal(nagerHolidayUrl(2026, "TH"), "https://date.nager.at/api/v3/PublicHolidays/2026/TH");
  assert.deepEqual(holidayDatesFromNager([{ date: "2026-12-05" }, { date: "nope" }]), ["2026-12-05"]);
});

test("canal, montant Little Emperors, net direct, 500 € Expedia", () => {
  assert.equal(hotelChannel({ sourceFamily: "expedia_taap", supplier: "Expedia" }), "expedia");
  assert.equal(hotelChannel({ sourceFamily: "little_emperors", leHotelId: 4 }), "little_emperors");
  assert.equal(hotelChannel({ supplier: "Hôtel de la Paix" }), "direct");
  assert.equal(parseMoneyToCents("1.234,56 EUR"), 123456);
  assert.equal(parseMoneyToCents("1,234.56"), 123456);
  assert.equal(
    leStayAmount(
      { checkIn: "2026-11-04", hotelName: "Leela" },
      [{ checkIn: "2026-11-04", hotelName: "The Leela", total: "2 400,00", currency: "eur" }]
    )?.cents,
    240000
  );
  assert.equal(
    leStayAmount(
      { checkIn: "2026-11-04", hotelName: "A" },
      [
        { checkIn: "2026-11-01", hotelName: "A", total: "10", currency: "EUR" },
        { checkIn: "2026-12-01", hotelName: "A", total: "20", currency: "EUR" },
      ]
    ),
    null
  );
  const sameHouse = [
    { checkIn: "2027-01-16", hotelName: "SO/ Sotogrande", total: "1512", currency: "EUR", confirmation: "B6V6BAF0500" },
    { checkIn: "2027-01-17", hotelName: "SO/ Sotogrande", total: "432", currency: "EUR", confirmation: "B6V6BAG0502" },
  ];
  assert.equal(leStayAmount({ checkIn: "2027-01-16", hotelName: "SO/ Sotogrande", confirmationRef: "B6V6BAF0500" }, sameHouse)?.cents, 151200);
  assert.equal(leStayAmount({ checkIn: "2027-01-17", hotelName: "SO/ Sotogrande", confirmationRef: "B6V6BAG0502" }, sameHouse)?.cents, 43200);
  assert.deepEqual(
    quotedAmount({
      channel: "little_emperors",
      leCents: 240000,
      leCurrency: "EUR",
      netCents: 100,
      bookingCurrency: "EUR",
    }),
    { cents: 240000, currency: "EUR" }
  );
  assert.equal(
    quotedAmount({ channel: "direct", leCents: null, leCurrency: null, netCents: 80000, bookingCurrency: "EUR" }).cents,
    80000
  );
  assert.equal(
    quotedAmount({ channel: "expedia", leCents: null, leCurrency: null, netCents: null, bookingCurrency: "USD" }).cents,
    CHECKIN_CARD_CENTS
  );
  assert.equal(formatArrivalAmount(240000, "EUR"), "2400,00 EUR");
});

test("deux chambres Little Emperors : chaque lien a son montant, et le PS suit la réservation", () => {
  const le = [
    { checkIn: "2027-01-16", hotelName: "SO/ Sotogrande", total: "1512", currency: "EUR", confirmation: "B6V6BAF0500" },
    { checkIn: "2027-01-17", hotelName: "SO/ Sotogrande", total: "432", currency: "EUR", confirmation: "B6V6BAG0502" },
  ];
  const confirmations = le.map((row) => row.confirmation);
  const suite = {
    supplier: "Little Emperors",
    confirmation_ref: "B6V6BAF0500",
    amount: 1512,
    details: { hotel_name: "SO/ Sotogrande" },
  };
  const cosy = {
    supplier: null,
    confirmation_ref: "B6V6BAG0502",
    amount: 432,
    details: { hotel_name: "SO/ Sotogrande" },
  };
  const direct = {
    supplier: "SynXis",
    confirmation_ref: "8472910",
    amount: 900,
    details: { hotel_name: "SO/ Sotogrande", le_hotel_id: 11239, arrival_channel: "direct" },
  };
  assert.equal(bookedViaLittleEmperors(suite, confirmations), true);
  assert.equal(bookedViaLittleEmperors(cosy, confirmations), true);
  assert.equal(bookedViaLittleEmperors(direct, confirmations), false);
  const suiteGross = paymentGrossForCard({
    checkIn: "2027-01-16",
    hotelName: "SO/ Sotogrande",
    confirmationRef: suite.confirmation_ref,
    amount: suite.amount,
    details: suite.details,
    le,
    currency: "EUR",
  });
  const cosyGross = paymentGrossForCard({
    checkIn: "2027-01-17",
    hotelName: "SO/ Sotogrande",
    confirmationRef: cosy.confirmation_ref,
    amount: cosy.amount,
    details: cosy.details,
    le,
    currency: "EUR",
  });
  assert.equal(suiteGross?.cents, 151200);
  assert.equal(cosyGross?.cents, 43200);
  const kept = finishPaymentLinkLetter({
    lang: "en",
    littleEmperors: true,
    amount: "1512,00 EUR",
    body: "Dear team,\n\nThe gross amount of the reservation, as shown on the confirmation, is 1512,00 EUR.\nCould you please send us the gross payment link for this gross amount of 1512,00 EUR? We would be most grateful.\n\nWith our thanks,\n\nCoralie\nTravel Business Agency",
  });
  assert.match(kept, /1512,00 EUR/);
  assert.equal(kept.includes(GROSS_PAYMENT_LINK_PS), true);
  assert.match(kept, /Coralie/);
  const filled = finishPaymentLinkLetter({
    lang: "en",
    littleEmperors: true,
    amount: "432,00 EUR",
    body: "Dear team,\n\nIf you could send us the gross payment link for this reservation, we would be most grateful.\n\nWith our thanks,\n\nCoralie\nTravel Business Agency",
  });
  assert.match(filled, /gross amount of 432,00 EUR/);
  assert.match(filled, /The gross amount of the reservation, as shown on the confirmation, is 432,00 EUR/);
  assert.equal(filled.split(GROSS_PAYMENT_LINK_PS).length, 2);
  assert.match(filled, /Coralie/);
  const quiet = finishPaymentLinkLetter({
    lang: "en",
    littleEmperors: false,
    amount: "900,00 EUR",
    body: `Dear team,\n\nIf you could send us the gross payment link for this reservation, we would be most grateful.\n\n${GROSS_PAYMENT_LINK_PS}`,
  });
  assert.match(quiet, /900,00 EUR/);
  assert.equal(quiet.includes("myLER"), false);
});

test("le plafond carte est le prix de l'hôtel plus 30 %", () => {
  const direct = stayProvision({
    channel: "direct",
    itemCents: 100000,
    documentCents: 120000,
    documentCurrency: "EUR",
    leCents: null,
    leCurrency: null,
    netCents: 80000,
    savedBaseCents: null,
    bookingCurrency: "EUR",
  });
  assert.deepEqual(direct, { baseCents: 120000, marginCents: 36000, ceilingCents: 156000, currency: "EUR" });
  const odd = stayProvision({
    channel: "direct",
    itemCents: 1,
    documentCents: null,
    documentCurrency: null,
    leCents: null,
    leCurrency: null,
    netCents: null,
    savedBaseCents: null,
    bookingCurrency: "EUR",
  });
  assert.equal(odd?.ceilingCents, 2);
  const emperors = stayProvision({
    channel: "little_emperors",
    itemCents: 100,
    documentCents: 100,
    documentCurrency: "EUR",
    leCents: 240000,
    leCurrency: "EUR",
    netCents: null,
    savedBaseCents: null,
    bookingCurrency: "EUR",
  });
  assert.equal(emperors?.baseCents, 240000);
  assert.equal(emperors?.ceilingCents, 312000);
  assert.equal(
    stayProvision({
      channel: "expedia",
      itemCents: null,
      documentCents: null,
      documentCurrency: null,
      leCents: null,
      leCurrency: null,
      netCents: null,
      savedBaseCents: null,
      bookingCurrency: "EUR",
    }),
    null
  );
  const shown = shownStayProvision(
    { amount: 800, supplier: "The Ranch", details: { document_amount: 1000, document_currency: "EUR" } },
    { channel: "direct", amount_cents: null, net_cents: null, currency: "EUR" },
    "EUR"
  );
  assert.equal(shown?.baseCents, 100000);
  assert.equal(shown?.ceilingCents, 130000);
  const fromLe = shownStayProvision(
    { amount: null, supplier: "Leela", details: {} },
    { channel: "little_emperors", amount_cents: 240000, net_cents: null, currency: "EUR" },
    "EUR"
  );
  assert.equal(fromLe?.ceilingCents, 312000);
});

test("le suivi n'a pas de champ carte, le secret se lit au moment de l'envoi", () => {
  assert.equal(
    arrivalRowHasNoCardSecrets({
      status: "paid",
      pliant_card_id: "card-1",
      payment_url: "https://pay.hotel.test/1",
      net_cents: 100,
    }),
    true
  );
  assert.deepEqual(cardSecretsFromPayload({ pan: "4242424242424242", cvv: "123", expiryMonth: 6, expiryYear: 2028 }), {
    pan: "4242424242424242",
    expiry: "06/28",
    cvc: "123",
  });
  assert.equal(cardSecretsFromPayload({ pan: "4111" }), null);
});

test("le montant imprimé ignore le prix de vente", () => {
  assert.deepEqual(
    printedStayAmount({
      le: { cents: 21578, currency: "EUR" },
      document: { cents: 100000, currency: "EUR" },
      netCents: 5000,
      currency: "EUR",
    }),
    { cents: 21578, currency: "EUR" }
  );
  assert.deepEqual(
    printedStayAmount({
      le: null,
      document: { cents: 18000, currency: "MAD" },
      netCents: 9000,
      currency: "EUR",
    }),
    { cents: 18000, currency: "MAD" }
  );
  assert.deepEqual(
    printedStayAmount({
      le: null,
      document: { cents: null, currency: null },
      netCents: 9000,
      currency: "EUR",
    }),
    { cents: 9000, currency: "EUR" }
  );
  assert.equal(
    printedStayAmount({ le: null, document: { cents: null, currency: null }, netCents: null, currency: "EUR" }),
    null
  );
});

test("mails : lien avec montant et référence, VIP avec attentions, carte seulement dans le texte d'envoi", () => {
  const link = linkRequestMail({
    lang: "fr",
    hotel: "Le Bristol",
    reference: "HB-9",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    amount: "2400,00 EUR",
    littleEmperors: true,
  });
  assert.match(link.subject, /HB-9/);
  assert.match(link.text, /2400,00 EUR/);
  assert.match(link.text, /HB-9/);
  assert.match(link.text, /4 novembre 2026/);
  assert.match(link.text, /montant brut de la réservation/);
  assert.match(link.text, /lien de paiement brut pour ce montant brut de 2400,00 EUR/);
  assert.match(link.text, /please send us the gross payment link for this booking$/);
  const charge = linkRequestMail({ ...{
    lang: "fr" as const,
    hotel: "Le Bristol",
    reference: "HB-9",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    amount: "2400,00 EUR",
    charge: true,
  } });
  assert.match(charge.text, /prélever ce montant brut de 2400,00 EUR/);
  assert.doesNotMatch(charge.text, /4242/);
  assert.equal(applyPaymentLinkChoice(link.text, true, "fr").includes(paymentLinkCharge("fr", "2400,00 EUR")), true);
  assert.equal(applyPaymentLinkChoice(charge.text, false, "fr").includes(paymentLinkAsk("fr", "2400,00 EUR")), true);
  const legacy = link.text.replace(
    paymentLinkAsk("fr", "2400,00 EUR"),
    paymentLinkAsk("fr")
  ).replace(
    "Le montant brut de la réservation, tel qu'indiqué sur la confirmation, est de 2400,00 EUR.",
    "Le montant du séjour est de 2400,00 EUR."
  );
  const kept = applyPaymentLinkChoice(legacy, true, "fr");
  assert.equal(kept.includes(paymentLinkAsk("fr")), false);
  assert.equal(kept.includes(paymentLinkCharge("fr", "2400,00 EUR")), true);
  assert.equal((kept.match(/lien de paiement/g) || []).length, 0);
  assert.match(kept, /montant brut de la réservation, tel qu'indiqué sur la confirmation, est de 2400,00 EUR/);
  const english = linkRequestMail({
    lang: "en",
    hotel: "The Leela",
    reference: "EX-1",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    amount: "215,78 EUR",
    littleEmperors: true,
  });
  assert.match(english.text, /The gross amount of the reservation, as shown on the confirmation, is 215,78 EUR/);
  assert.match(english.text, /gross payment link for this gross amount of 215,78 EUR/);
  assert.match(english.text, /please send us the gross payment link for this booking$/);
  const quiet = linkRequestMail({
    lang: "fr",
    hotel: "Le Bristol",
    reference: "HB-9",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    amount: null,
    littleEmperors: true,
  });
  assert.doesNotMatch(quiet.text, /montant/);
  assert.match(quiet.text, /lien de paiement brut de cette réservation/);
  assert.match(quiet.text, /please send us the gross payment link for this booking$/);
  const room = "Jeremy Lellouche";
  const ps = "We are a myLER, the booking was made through Little Emperors platform (in copy), please send us the gross payment link for this booking";
  for (const relance of [false, true]) {
    const letter = linkRequestMail({
      lang: "en",
      hotel: "Sofitel Marrakech Palais Imperial",
      reference: "3569ALH0636",
      checkIn: "2026-12-18",
      checkOut: "2026-12-21",
      amount: "663,00 EUR",
      guest: room,
      relance,
      littleEmperors: true,
    });
    assert.match(letter.subject, new RegExp(room));
    assert.match(letter.text, new RegExp(room));
    assert.match(letter.text, /3569ALH0636/);
    assert.equal(letter.text.trimEnd().endsWith(ps), true);
  }
  const direct = linkRequestMail({
    lang: "en",
    hotel: "Dolce by Wyndham Versailles",
    reference: "8472910",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    amount: "215,78 EUR",
  });
  assert.match(direct.text, /gross payment link for this gross amount of 215,78 EUR/);
  assert.doesNotMatch(direct.text, /myLER/);
  assert.doesNotMatch(direct.text, /Little Emperors/);
  const vip = vipMail({
    lang: "en",
    hotel: "The Leela",
    reference: "EX-1",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    card: null,
  });
  assert.match(vip.text, /welcome note/);
  assert.match(vip.text, /upgrade/i);
  assert.match(vip.text, /Travel Business Agency/);
  assert.doesNotMatch(vip.text, /4242/);
  const withCard = vipMail({ ...{
    lang: "fr" as const,
    hotel: "Le Bristol",
    reference: "HB-9",
    checkIn: "2026-11-04",
    checkOut: "2026-11-08",
    card: { holder: "Ada Martin", pan: "4242424242424242", expiry: "06/28", cvc: "123" },
  } });
  assert.match(withCard.text, /4242424242424242/);
  assert.match(withCard.text, /surclassement/);
  assert.match(withCard.text, /mot de bienvenue/);
  assert.match(withCard.text, /Travel Business Agency/);
});

test("lien de paiement extrait de la réponse hôtel", () => {
  const url = paymentUrlFromText("Bonjour https://pay.hotel.test/checkout/9 merci https://hotel.test/logo.png");
  assert.equal(url, "https://pay.hotel.test/checkout/9");
  assert.equal(
    replyPaymentUrl({
      from: "Reservations <reservations@hotel.test>",
      receivedAtMs: 20,
      requestedAtMs: 10,
      hotelEmails: ["reservations@hotel.test"],
      subject: "Payment",
      body: "https://secure.hotel.test/pay/1",
    }),
    "https://secure.hotel.test/pay/1"
  );
  assert.equal(
    replyPaymentUrl({
      from: "other@hotel.test",
      receivedAtMs: 20,
      requestedAtMs: 10,
      hotelEmails: ["reservations@hotel.test"],
      subject: "",
      body: "https://secure.hotel.test/pay/1",
    }),
    null
  );
});

test("la page de paiement interactive revient à l'agent", () => {
  assert.equal(classifyPaymentPage({ ok: true, url: "https://pay.hotel.test/3dsecure", body: "" }), "needs_agent");
  assert.equal(
    classifyPaymentPage({ ok: true, url: "https://pay.hotel.test/ok", body: "Thank you for your payment" }),
    "paid"
  );
  assert.equal(classifyPaymentPage({ ok: false, url: "https://pay.hotel.test/ok", body: "" }), "failed");
  assert.equal(classifyPaymentPage({ ok: true, url: "https://pay.hotel.test/form", body: "<form>card</form>" }), "needs_agent");
});

test("échéancier : attente, tâche agence, Expedia sans lien, relances, paiement, clôture", () => {
  assert.equal(planHotelArrival(tick({ parisToday: "2026-10-30" })).action, "wait");
  assert.equal(planHotelArrival(tick({ bookingStatus: "quoted" })).action, "wait");
  assert.equal(planHotelArrival(tick({ bookingStatus: "draft", cardId: "card-1" })).action, "wait");
  assert.equal(planHotelArrival(tick({ bookingEndDate: "2026-11-01" })).action, "wait");
  const expedia = planHotelArrival(tick({ channel: "expedia", amountCents: null }));
  assert.equal(expedia.action, "task");
  if (expedia.action === "task") {
    assert.equal(expedia.reason, "manual");
    assert.match(expedia.note, /mail automatique/);
    assert.match(expedia.note, /VIP/);
  }
  const missingMail = planHotelArrival(tick({ emails: [] }));
  assert.deepEqual(missingMail, { action: "task", note: "Aucun e-mail d'hôtel.", reason: "no_email" });
  const partial = planHotelArrival(tick({ amountCents: null, passportCount: 0, travelerCount: 2 }));
  assert.equal(partial.action, "task");
  if (partial.action === "task") {
    assert.equal(partial.reason, "manual");
    assert.match(partial.note, /lien de paiement/);
    assert.match(partial.note, /Montant manquant/);
    assert.match(partial.note, /Passeport manquant/);
  }
  const requested = Date.parse("2026-11-02T08:00:00.000Z");
  assert.equal(
    planHotelArrival(tick({ status: "link_requested", requestedAtMs: requested, nowMs: requested + 60_000 })).action,
    "wait"
  );
  const followUp = planHotelArrival(
    tick({ status: "link_requested", requestedAtMs: requested, nowMs: requested + 4 * 60 * 60 * 1000 })
  );
  assert.equal(followUp.action, "task");
  if (followUp.action === "task") assert.equal(followUp.reason, "manual");
  const nextDay = planHotelArrival(
    tick({
      status: "link_requested",
      relanceCount: 1,
      lastRelanceAtMs: Date.parse("2026-10-30T10:00:00.000Z"),
      parisToday: "2026-11-02",
    })
  );
  assert.equal(nextDay.action, "task");
  if (nextDay.action === "task") assert.match(nextDay.note, /Relancer/);
  const silent = planHotelArrival(tick({ status: "link_requested", relanceCount: 2 }));
  assert.equal(silent.action, "task");
  if (silent.action === "task") assert.equal(silent.reason, "no_reply");
  assert.equal(planHotelArrival(tick({ status: "link_requested", paymentUrl: "https://pay.hotel.test/1" })).action, "pay");
  const afterPay = planHotelArrival(tick({ status: "paid" }));
  assert.equal(afterPay.action, "task");
  if (afterPay.action === "task") {
    assert.equal(afterPay.reason, "manual");
    assert.match(afterPay.note, /VIP/);
  }
  assert.equal(
    planHotelArrival(tick({ status: "blocked", blockedReason: "payment", paymentUrl: "https://pay.hotel.test/1" })).action,
    "wait"
  );
  const resumed = planHotelArrival(tick({ status: "blocked", blockedReason: "no_email", emails: ["desk@hotel.test"] }));
  assert.equal(resumed.action, "task");
  if (resumed.action === "task") assert.equal(resumed.reason, "manual");
  assert.equal(
    planHotelArrival(tick({ status: "vip_sent", cardId: "card-1", parisToday: "2026-11-11", checkOut: "2026-11-08" }))
      .action,
    "close"
  );
  assert.equal(planHotelArrival(tick({ bookingStatus: "cancelled", cardId: "card-1" })).action, "close");
  assert.equal(
    planHotelArrival(
      tick({
        status: "blocked",
        blockedReason: "amount",
        amountCents: 90000,
        paymentUrl: "https://pay.hotel.test/1",
      })
    ).action,
    "pay"
  );
});

test("carte visuelle : le début reste masqué, le code agence ne se devine pas à la longueur", () => {
  assert.equal(cardLast4("4242 4242 4242 4242"), "4242");
  assert.equal(maskedCardNumber("4242"), "•••• •••• •••• 4242");
  assert.equal(maskedCardNumber(null), "•••• •••• •••• ••••");
  assert.equal(maskedCardNumber("12"), "•••• •••• •••• ••••");
  assert.equal(groupedPan("4242424242424242"), "4242 4242 4242 4242");
  const face = stayCardFace({
    itemId: "item-1",
    hotel: "Le Bristol",
    holder: "Camille Martin",
    last4: "42424",
    closed: false,
  });
  assert.equal(face.last4, null);
  assert.equal(Object.prototype.hasOwnProperty.call(face, "pan"), false);
  assert.equal(
    stayCardFace({ itemId: "item-1", hotel: "Le Bristol", holder: "Camille Martin", last4: "4242", closed: true }).last4,
    "4242"
  );
  const trip = tripStayCard([
    stayCardFace({ itemId: "h1", hotel: "Four Seasons", holder: "Arnaud", last4: "4242", closed: false }),
    stayCardFace({ itemId: "h2", hotel: "Le Bristol", holder: "Arnaud", last4: "1111", closed: false }),
  ]);
  assert.equal(trip?.itemId, "h1");
  assert.equal(trip?.hotel, "");
  assert.equal(
    tripStayCard([
      stayCardFace({ itemId: "h1", hotel: "Four Seasons", holder: "Arnaud", last4: "4242", closed: true }),
      stayCardFace({ itemId: "h2", hotel: "Four Seasons", holder: "Arnaud", last4: "4242", closed: false }),
    ])?.itemId,
    "h2"
  );
  assert.equal(tripStayCard([]) , null);
  assert.equal(stayRevealNeedsAgencyCode("client"), false);
  assert.equal(stayRevealNeedsAgencyCode("staff"), true);
});

test("le même hôtel reprend la CB déjà ouverte, sans en émettre une seconde", () => {
  const replaced = {
    id: "old",
    kind: "hotel",
    title: "Mondrian Bordeaux Les Carmes",
    confirmation_ref: null,
    start_at: "2026-10-13",
    end_at: "2026-10-14",
    lifecycle: "superseded",
  };
  const incoming = {
    id: "new",
    kind: "hotel",
    title: "Mondrian Bordeaux",
    confirmation_ref: "B7G5AJC0552",
    start_at: "2026-10-13",
    end_at: "2026-10-14",
    lifecycle: "active",
  };
  const arrivals = [
    { id: "arr-old", booking_item_id: "old", pliant_card_id: "card-1", card_last4: "7237", status: "blocked" },
  ];
  assert.deepEqual(stayCardDonor(incoming, [replaced, incoming], arrivals), {
    arrivalId: "arr-old",
    cardId: "card-1",
    last4: "7237",
  });
  assert.equal(stayCardDonor(replaced, [replaced, incoming], arrivals), null);
  assert.equal(
    stayCardDonor(
      { ...incoming, title: "Hotel Eden", confirmation_ref: "99999" },
      [replaced, { ...incoming, title: "Hotel Eden", confirmation_ref: "99999" }],
      arrivals
    ),
    null
  );
  assert.equal(
    stayCardDonor(incoming, [replaced, incoming], [
      { ...arrivals[0], status: "closed", card_closed_at: "2026-10-14T00:00:00.000Z" },
    ]),
    null
  );
});

test("un séjour déjà fini n’ouvre pas de carte", () => {
  assert.deepEqual(hotelCardWindow("2026-10-20", "2026-10-12"), { ok: false, reason: PAST_STAY_LOG });
  const today = hotelCardWindow("2026-10-20", "2026-10-20");
  assert.equal(today.ok, true);
  if (!today.ok) return;
  assert.equal(today.validFrom, "2026-10-20");
  assert.equal(today.validTo, cardCloseDate("2026-10-20"));
  assert.ok(today.validTo > today.validFrom);
});

test("sans départ, la validité part d’aujourd’hui, pas d’une arrivée passée", () => {
  const window = hotelCardWindow("2026-10-20", "");
  assert.equal(window.ok, true);
  if (!window.ok) return;
  assert.equal(window.validFrom, "2026-10-20");
  assert.equal(window.validTo, "2027-01-18");
  assert.ok(window.validTo > window.validFrom);
  assert.notEqual(window.validTo, cardCloseDate("2026-09-01"));
});

test("un séjour autonome Little Emperors prend l’euro stocké, pas le dirham", () => {
  assert.equal(
    autonomousEurBase({ cardCents: 66300, bookingCurrency: "EUR", directCents: 718560, directCurrency: "MAD" }),
    66300
  );
  assert.equal(
    autonomousEurBase({ cardCents: null, bookingCurrency: "MAD", directCents: 66300, directCurrency: "EUR" }),
    66300
  );
  assert.deepEqual(exactEurStayProvision(66300), {
    baseCents: 66300,
    marginCents: 0,
    ceilingCents: 66300,
    currency: "EUR",
  });
  const rate = leReservationUnitsPerEur(718560, 66300);
  assert.ok(rate && Math.abs(rate - 718560 / 66300) < 0.0001);
  assert.equal(roomGuestName({ guests: "Camille Martin, Paul Martin", travelers: [], holder: null }), "Camille Martin");
  assert.equal(isHotelReceiptMail("Your receipt", "Thank you"), true);
});

test("5907,49 SGD et 35843,60 HKD deviennent des euros, avec 5 %", () => {
  assert.equal(pliantEurLimitCents(590749, "SGD", 1.4357), 432045);
  assert.equal(pliantEurLimitCents(3584360, "HKD", 8.8097), 427209);
  assert.equal(pliantEurLimitCents(10000, "EUR", null), 10000);
  assert.equal(pliantEurLimitCents(590749, "SGD", null), null);
});

test("un refus définitif ne se répète pas pour le même montant", () => {
  const note = pliantStopNote("Invalid currency (SGD) in CreateCardRequest: not EUR", 590749, "SGD");
  assert.equal(pliantStopCovers(note, 590749, "SGD"), true);
  assert.equal(pliantStopCovers(note, 100, "SGD"), false);
  const mad = pliantStopNote("Cours indisponible (MAD).", 718560, "MAD");
  assert.equal(pliantStopCovers(mad, 66300, "EUR"), false);
  assert.equal(
    pliantRefusalIsFinal("Pliant a refusé la carte : Invalid currency (SGD) in CreateCardRequest: not EUR"),
    true
  );
  assert.equal(pliantRefusalIsFinal("Pliant a refusé la carte (503)."), false);
  assert.equal(pliantRefusalIsFinal("Pliant n'accepte que l'euro."), true);
  assert.equal(hotelCardNeedsAlert({ task_open: true, blocked_reason: "pliant", task_note: note }), true);
  assert.equal(hotelCardNeedsAlert({ task_open: true, blocked_reason: "pliant", task_note: "Pliant n'a pas créé la carte." }), false);
  assert.equal(hotelCardNeedsAlert({ task_open: false, blocked_reason: "past", task_note: PAST_STAY_LOG }), false);
});

test("un montant trop grand pour integer ne part pas avec le suivi d’arrivée", () => {
  assert.equal(fitsInt4(12_000), true);
  assert.equal(fitsInt4(2_147_483_647), true);
  assert.equal(fitsInt4(34_659_576_000), false);
  assert.equal(fitsInt4(3_940_650_000), false);
  assert.equal(fitsInt4(9_613_450_000), false);
  const patch = omitOverflowingArrivalCents({
    amount_cents: 34_659_576_000,
    card_limit_cents: 3_940_650_000,
    net_cents: 9_613_450_000,
    status: "pending",
    currency: "EUR",
  });
  assert.equal("amount_cents" in patch, false);
  assert.equal("card_limit_cents" in patch, false);
  assert.equal("net_cents" in patch, false);
  assert.equal(patch.status, "pending");
  assert.equal(patch.currency, "EUR");
});

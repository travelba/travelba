import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { alignCompoundSurnames } from "./compound-surname";
import { decideStayAutoCreate } from "./email-stay-open";
import { CLIENT_A_VERIFIER } from "./client-review";
import { planReservationOpens, provisionalStayNote, collectReservationRefs, decideReferenceMail, rereadShouldClose, type ReservationMail } from "./reservation-open";

const NEARBY = {
  customer_id: "e883bd1c",
  booking_id: null,
  score: 80,
  reason: "Nom approchant et prénom",
  label: "Benjamin Cohen",
};

const PARTY: [string, string, string][] = [
  ["Benjamin", "Cohen Zardi", "benjamin"],
  ["Eve Boukobza Cohen", "Zardi", "eve"],
  ["Isaac", "Cohen Zardi", "isaac"],
  ["Louis Cohen", "Zardi", "louis"],
  ["Gabrielle", "Cohen Zardi", "gabrielle"],
  ["Samson", "Cohen Zardi", "samson"],
  ["Arthur", "Cohen Zardi", "arthur"],
  ["Jules", "Cohen Zardi", "jules"],
];

function ticket(first: string, last: string, id: string): ReservationMail {
  return {
    id,
    receivedAt: "2026-12-03T08:21:00.000Z",
    candidates: [NEARBY],
    extract: {
      document_status: "confirmed",
      currency: null,
      title: "Dubaï",
      destination: "Dubaï",
      start_date: "2026-12-19",
      end_date: "2026-12-30",
      customer_first_name: first,
      customer_last_name: last,
      travelers: [{ first_name: first, last_name: last }],
      items: [
        {
          kind: "flight",
          title: "Paris → Dubaï",
          supplier: "Air France",
          confirmation_ref: "XNOVPS",
          start_at: "2026-12-19T10:00:00",
          end_at: "2026-12-19T18:00:00",
          amount: 0,
          details: { flight_number: "AF658", pnr: "XNOVPS", passengers: [{ first_name: first, last_name: last }] },
        },
        {
          kind: "flight",
          title: "Dubaï → Paris",
          supplier: "Air France",
          confirmation_ref: "XNOVPS",
          start_at: "2026-12-30T09:00:00",
          end_at: "2026-12-30T14:00:00",
          amount: 0,
          details: { flight_number: "AF655", pnr: "XNOVPS", passengers: [{ first_name: first, last_name: last }] },
        },
      ],
    },
  };
}

function expedia(): ReservationMail {
  return {
    id: "expedia",
    receivedAt: "2026-12-02T16:48:00.000Z",
    candidates: [NEARBY],
    extract: {
      document_status: "confirmed",
      currency: null,
      title: "Dubai",
      destination: "Dubai",
      start_date: "2026-12-20",
      end_date: "2026-12-29",
      customer_first_name: "Benjamin",
      customer_last_name: "Cohen Zardi",
      travelers: [{ first_name: "Benjamin", last_name: "Cohen Zardi" }],
      items: [
        {
          kind: "hotel",
          title: "Jumeirah Beach Hotel Dubai",
          supplier: "Expedia",
          confirmation_ref: "73603031332057",
          start_at: "2026-12-20",
          end_at: "2026-12-29",
          amount: 0,
          details: { hotel_name: "Jumeirah Beach Hotel", city: "Dubai" },
        },
      ],
    },
  };
}

describe("noms composés", () => {
  it("recolle Cohen Zardi quand le voyage le partage, et laisse un nom simple", () => {
    const aligned = alignCompoundSurnames([
      { first_name: "Benjamin", last_name: "Cohen Zardi" },
      { first_name: "Louis Cohen", last_name: "Zardi" },
      { first_name: "Eve Boukobza Cohen", last_name: "Zardi" },
      { first_name: "Lea Nessim", last_name: "Martin" },
    ]);
    assert.deepEqual(
      aligned.slice(0, 3).map((person) => `${person.first_name}|${person.last_name}`),
      ["Benjamin|Cohen Zardi", "Louis|Cohen Zardi", "Eve Boukobza|Cohen Zardi"]
    );
    assert.equal(aligned[3]?.last_name, "Martin");
    assert.equal(aligned[3]?.first_name, "Lea Nessim");
  });
});

describe("ouverture d’un mail de réservation", () => {
  const mails = [...PARTY.map(([first, last, id]) => ticket(first, last, id)), expedia()];

  it("XNOVPS : 8 billets, un dossier, 8 voyageurs, fiche Benjamin Cohen Zardi à vérifier, Expedia compris", () => {
    const plan = planReservationOpens(mails);
    assert.equal(plan.dossiers, 1);
    assert.equal(plan.fiches, 1);
    assert.equal(plan.openings.length, 1);
    const opening = plan.openings[0];
    assert.equal(opening?.action, "open_provisional");
    assert.equal(opening?.verify, true);
    assert.equal(opening?.customerId, null);
    assert.deepEqual(opening?.holder, { first_name: "Benjamin", last_name: "Cohen Zardi" });
    assert.equal(opening?.travelers.length, 8);
    assert.equal(opening?.mailIds.length, 9);
    const eve = opening?.travelers.find((person) => person.first_name.startsWith("Eve"));
    const louis = opening?.travelers.find((person) => person.first_name === "Louis");
    assert.equal(eve?.last_name, "Cohen Zardi");
    assert.equal(eve?.first_name, "Eve Boukobza");
    assert.equal(louis?.last_name, "Cohen Zardi");
    assert.equal(opening?.suggestion?.customerId, "e883bd1c");
    assert.equal(opening?.suggestion?.score, 80);
    assert.match(provisionalStayNote(opening?.suggestion || null), new RegExp(CLIENT_A_VERIFIER));
    assert.match(provisionalStayNote(opening?.suggestion || null), /Benjamin Cohen \(80\)/);
    const eveMail = decideStayAutoCreate(ticket("Eve Boukobza Cohen", "Zardi", "eve").extract, [NEARBY], {
      receivedAt: "2026-12-03T08:21:00.000Z",
      mailId: "eve",
      siblings: mails,
    });
    assert.equal(eveMail && "customerId" in eveMail, false);
    assert.equal(eveMail && "provisional" in eveMail ? eveMail.provisional.firstName : "", "Benjamin");
    assert.equal(eveMail && "provisional" in eveMail ? eveMail.provisional.lastName : "", "Cohen Zardi");
    assert.equal(eveMail && "provisional" in eveMail ? eveMail.provisional.travelers.length : 0, 8);
    assert.equal(eveMail && "provisional" in eveMail ? eveMail.provisional.suggestion?.customerId : "", "e883bd1c");
  });

  it("est idempotent : un second passage rattache le même PNR, sans seconde fiche", () => {
    const first = planReservationOpens(mails);
    const replay = planReservationOpens(mails);
    assert.deepEqual(replay.fiches, first.fiches);
    assert.deepEqual(replay.dossiers, first.dossiers);
    assert.deepEqual(replay.openings[0]?.holder, first.openings[0]?.holder);
    const booked = mails.map((mail) => ({
      ...mail,
      candidates: [
        ...(mail.candidates || []),
        {
          booking_id: "b-dxb",
          customer_id: "fiche-benjamin",
          score: 90,
          reason: "Référence fournisseur",
          label: "TB — Dubaï",
        },
      ],
    }));
    const second = planReservationOpens(booked);
    assert.equal(second.fiches, 0);
    assert.equal(second.dossiers, 0);
    assert.equal(second.openings[0]?.action, "attach");
    assert.equal(second.openings[0]?.bookingId, "b-dxb");
    assert.equal(second.openings[0]?.travelers.length, 8);
  });

  it("laisse un client sûr sur sa fiche", () => {
    const known = {
      customer_id: "c-raphael",
      booking_id: null,
      score: 92,
      reason: "Nom et prénom",
      label: "Raphaël Boukris",
    };
    const mail = ticket("Raphaël", "Boukris", "raphael");
    mail.extract.items = [
      {
        kind: "flight",
        title: "Nice → Dubaï",
        supplier: "Emirates",
        confirmation_ref: "KDP4AS",
        start_at: "2027-04-13T10:00:00",
        end_at: null,
        amount: 0,
        details: { flight_number: "EK78", pnr: "KDP4AS" },
      },
    ];
    mail.extract.start_date = "2027-04-13";
    mail.extract.end_date = "2027-04-20";
    mail.extract.destination = "Dubaï";
    mail.candidates = [known];
    mail.receivedAt = "2027-04-01";
    const plan = planReservationOpens([mail]);
    assert.equal(plan.fiches, 0);
    assert.equal(plan.dossiers, 1);
    assert.equal(plan.openings[0]?.action, "open_known");
    assert.equal(plan.openings[0]?.customerId, "c-raphael");
    assert.equal(plan.openings[0]?.verify, false);
    assert.deepEqual(
      decideStayAutoCreate(mail.extract, [known], { receivedAt: "2027-04-01", mailId: "raphael" }),
      { customerId: "c-raphael" }
    );
  });

  it("n’invite pas et ne montre pas le séjour", () => {
    const run = readFileSync(new URL("./reservation-open-run.ts", import.meta.url), "utf8");
    assert.match(run, /CLIENT_A_VERIFIER/);
    assert.match(run, /visible_to_client: false/);
    assert.match(run, /status: "draft"/);
    assert.equal(run.includes("inviteCustomer"), false);
    assert.equal(run.includes("visibleToClient: true"), false);
  });

  it("compte une seule fiche pour deux séjours du même titulaire, et ferme une annulation", () => {
    const first = expedia();
    first.id = "hotel-a";
    first.extract.start_date = "2026-12-20";
    first.extract.end_date = "2026-12-29";
    const second = expedia();
    second.id = "hotel-b";
    second.receivedAt = "2026-11-01T10:00:00.000Z";
    second.extract = {
      ...second.extract,
      start_date: "2026-11-10",
      end_date: "2026-11-15",
      items: [
        {
          kind: "hotel",
          title: "Jumeirah Beach Hotel Dubai",
          supplier: "Expedia",
          confirmation_ref: "88094664",
          start_at: "2026-11-10",
          end_at: "2026-11-15",
          amount: 0,
          details: { hotel_name: "Jumeirah Beach Hotel", city: "Dubai" },
        },
      ],
    };
    const plan = planReservationOpens([first, second]);
    assert.equal(plan.dossiers, 2);
    assert.equal(plan.fiches, 1);
    const cancelled = ticket("Benjamin", "Cohen Zardi", "annule");
    cancelled.extract.document_status = "cancelled";
    const closed = planReservationOpens([cancelled]);
    assert.equal(rereadShouldClose(closed, "annule", cancelled.extract, cancelled.receivedAt), true);
    assert.equal(
      rereadShouldClose(closed, "annule", cancelled.extract, cancelled.receivedAt, ["xnovps"]),
      false
    );
    assert.equal(rereadShouldClose(plan, "hotel-a", first.extract, first.receivedAt), false);
  });

  it("rattache un mail qui cite un PNR connu, et garde les autres en attente", () => {
    const bookings = [
      {
        bookingId: "b-singapour",
        customerId: "c-cassandre",
        reference: "TB-2026-0245",
        title: "Singapour",
        refs: ["xkgmy2"],
      },
    ];
    const notice = collectReservationRefs({
      subject: "PNR information: XNOVPS",
      body: "XNOVPS is impacted. iata code 20291655 office ID: PARTQ22WX",
    });
    assert.deepEqual(notice, ["xnovps"]);
    assert.equal(decideReferenceMail(notice, bookings).action, "wait");
    assert.equal(
      rereadShouldClose({ openings: [], skipped: [], dossiers: 0, fiches: 0 }, "notice", null, null, notice),
      false
    );
    const known = decideReferenceMail(["xkgmy2"], bookings);
    assert.equal(known.action, "attach");
    if (known.action === "attach") assert.equal(known.reference, "TB-2026-0245");
    const again = decideReferenceMail(["XKGMY2"], bookings);
    assert.deepEqual(again, known);
    const split = decideReferenceMail(["xkgmy2"], [
      ...bookings,
      { bookingId: "b-autre", customerId: "c-2", reference: "TB-2026-0999", title: "Autre", refs: ["xkgmy2"] },
    ]);
    assert.equal(split.action, "wait");
    assert.equal(collectReservationRefs({ subject: "Bonjour", body: "Aucune réservation dans ce message." }).length, 0);
    const prose = collectReservationRefs({
      subject: "RE: billet à émettre",
      body: "Votre lien sécurisé est prêt. Référence securise. PNR SECURISE. Booking reference BONJOUR. paiement sécurisé.",
      confirmationRefs: ["securise", "sécurisé", "Securise"],
    });
    assert.deepEqual(prose, []);
    assert.equal(
      rereadShouldClose({ openings: [], skipped: [], dossiers: 0, fiches: 0 }, "securise", null, null, prose),
      true
    );
    assert.deepEqual(
      collectReservationRefs({
        subject: "PNR information: XNOVPS",
        body: "XKGMY2 is impacted. Booking reference YEQ5XE. Référence du dossier ZDROWC.",
      }).sort(),
      ["xkgmy2", "xnovps", "yeq5xe", "zdrowc"]
    );
    assert.deepEqual(collectReservationRefs({ subject: "pnr xnovps", body: "xnovps is impacted" }), []);
    assert.deepEqual(collectReservationRefs({ confirmationRefs: ["xnovps", "zdrowc"] }).sort(), ["xnovps", "zdrowc"]);
    assert.deepEqual(
      collectReservationRefs({ subject: "Confirmation de votre commande du mercredi 25 novembre 2026", body: "référence commande" }),
      []
    );
    const run = readFileSync(new URL("./reservation-open-run.ts", import.meta.url), "utf8");
    const attach = run.slice(run.indexOf("export async function attachReferencedMail"));
    assert.equal(attach.includes("visible_to_client: true"), false);
    assert.equal(attach.includes("crm_booking_documents"), false);
    assert.match(attach, /depositEmailAttachments/);
    assert.equal(attach.includes("persistNewBookingFromExtract"), false);
    assert.equal(attach.includes("createProvisionalCustomer"), false);
  });
});

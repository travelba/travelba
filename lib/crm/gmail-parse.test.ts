import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BILLET_AVION_LABEL,
  BILLET_BACKFILL_DONE,
  BOOKING_CANCELLATION_LABEL,
  CDSGROUPE_LABEL,
  CRM_ALIAS_ADDRESS,
  CRM_ALIAS_LABEL,
  RESERVATIONS_TBA_LABEL,
  isBookingCancellationLabel,
  buildGmailHistorySearchParams,
  collectAttachments,
  collectBodyText,
  collectHistoryMessageIds,
  collectHistoryThreadMessages,
  unseenMessageIds,
  decodeGmailPushBody,
  extractEmailAddress,
  gmailLabelMatchKey,
  headerAddresses,
  gmailRetryAfterSeconds,
  headerValue,
  htmlToText,
  matchGmailLabelIds,
  mergeGmailLabelNames,
  nextBilletBackfillCursor,
  parseGmailMessage,
  type RawGmailMessage,
} from "./gmail-parse";

function b64url(text: string) {
  return Buffer.from(text, "utf8").toString("base64url");
}

describe("extractEmailAddress", () => {
  it("extrait l'adresse d'un en-tête From nommé", () => {
    assert.equal(
      extractEmailAddress("Little Emperors <reservations@little-emperors.com>"),
      "reservations@little-emperors.com"
    );
  });
  it("accepte une adresse brute", () => {
    assert.equal(extractEmailAddress("agent@expedia.com"), "agent@expedia.com");
  });
});

describe("htmlToText", () => {
  it("convertit les blocs et entités en texte", () => {
    const out = htmlToText(
      "<p>Booking&nbsp;Reference: 123</p><p>Guest&amp;Co</p><style>x{}</style>"
    );
    assert.match(out, /Booking Reference: 123/);
    assert.match(out, /Guest&Co/);
    assert.doesNotMatch(out, /x\{\}/);
  });
});

describe("headerValue", () => {
  it("est insensible à la casse", () => {
    const headers = [{ name: "subject", value: "Confirmation" }];
    assert.equal(headerValue(headers, "Subject"), "Confirmation");
  });
});

describe("collectBodyText", () => {
  it("préfère text/plain", () => {
    const payload = {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: b64url("Bonjour PNR ABC123") } },
        { mimeType: "text/html", body: { data: b64url("<p>ignore</p>") } },
      ],
    };
    assert.equal(collectBodyText(payload), "Bonjour PNR ABC123");
  });
  it("dérive du HTML si pas de texte", () => {
    const payload = {
      mimeType: "text/html",
      body: { data: b64url("<p>Ref: XYZ</p>") },
    };
    assert.match(collectBodyText(payload), /Ref: XYZ/);
  });
});

describe("collectAttachments", () => {
  it("ne retient que les parties avec attachmentId + filename", () => {
    const payload = {
      parts: [
        { mimeType: "text/plain", body: { data: b64url("corps") } },
        {
          mimeType: "application/pdf",
          filename: "voucher.pdf",
          body: { attachmentId: "att-1", size: 1024 },
        },
        { mimeType: "application/pdf", body: { attachmentId: "no-name" } },
      ],
    };
    const atts = collectAttachments(payload);
    assert.equal(atts.length, 1);
    assert.equal(atts[0].filename, "voucher.pdf");
    assert.equal(atts[0].attachmentId, "att-1");
  });
});

describe("parseGmailMessage", () => {
  it("lit sujet, expéditeur, corps et pièces jointes imbriquées", () => {
    const raw: RawGmailMessage = {
      id: "msg-1",
      threadId: "thr-1",
      labelIds: ["Label_1"],
      internalDate: "1770000000000",
      payload: {
        headers: [
          { name: "From", value: "Little Emperors <res@little-emperors.com>" },
          { name: "To", value: "Desk <desk@hotel.test>, contact@travelba.fr" },
          { name: "Cc", value: "\"Spa, Desk\" <spa@hotel.test>" },
          { name: "Subject", value: "Booking confirmation" },
        ],
        mimeType: "multipart/mixed",
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: b64url("Guest Test — ref 97620170") } },
            ],
          },
          {
            mimeType: "application/pdf",
            filename: "confirmation.pdf",
            body: { attachmentId: "att-9", size: 2048 },
          },
        ],
      },
    };
    const parsed = parseGmailMessage(raw);
    assert.equal(parsed.id, "msg-1");
    assert.equal(parsed.subject, "Booking confirmation");
    assert.equal(parsed.fromEmail, "res@little-emperors.com");
    assert.deepEqual(parsed.toEmails, ["desk@hotel.test", "contact@travelba.fr"]);
    assert.deepEqual(parsed.ccEmails, ["spa@hotel.test"]);
    assert.deepEqual(headerAddresses("a@hotel.test, b@hotel.test"), ["a@hotel.test", "b@hotel.test"]);
    assert.match(parsed.text, /97620170/);
    assert.equal(parsed.attachments.length, 1);
    assert.equal(parsed.attachments[0].filename, "confirmation.pdf");
    assert.deepEqual(parsed.inlineMails, []);
    assert.ok(parsed.receivedAt);
  });
});

describe("message imbriqué", () => {
  it("garde un .eml sans nom de fichier", () => {
    const parsed = parseGmailMessage({
      id: "wrap",
      payload: {
        mimeType: "multipart/mixed",
        headers: [{ name: "Subject", value: "" }],
        parts: [
          {
            mimeType: "message/rfc822",
            body: { attachmentId: "eml-1", size: 400 },
          },
        ],
      },
    });
    assert.equal(parsed.subject, "");
    assert.equal(parsed.attachments.length, 1);
    assert.equal(parsed.attachments[0].filename, "message.eml");
    assert.equal(parsed.attachments[0].mimeType, "message/rfc822");
  });
});

describe("buildGmailHistorySearchParams", () => {
  it("demande messageAdded et labelAdded (params répétés)", () => {
    const params = buildGmailHistorySearchParams("100", { labelId: "Label_LE" });
    assert.equal(params.get("startHistoryId"), "100");
    assert.equal(params.get("labelId"), "Label_LE");
    assert.deepEqual(params.getAll("historyTypes"), ["messageAdded", "labelAdded"]);
  });
  it("ajoute le pageToken si fourni", () => {
    const params = buildGmailHistorySearchParams("100", { pageToken: "p2" });
    assert.equal(params.get("pageToken"), "p2");
    assert.equal(params.get("labelId"), null);
  });
});

describe("collectHistoryMessageIds", () => {
  it("recueille un mail nouveau (messageAdded)", () => {
    const ids = collectHistoryMessageIds([
      { messagesAdded: [{ message: { id: "msg-new", labelIds: ["Label_LE"] } }] },
    ]);
    assert.deepEqual(ids, ["msg-new"]);
  });
  it("recueille un mail existant auquel on applique un label (labelsAdded)", () => {
    const ids = collectHistoryMessageIds(
      [
        {
          labelsAdded: [
            {
              message: { id: "msg-old", labelIds: ["INBOX", "Label_LE"] },
              labelIds: ["Label_LE"],
            },
          ],
        },
      ],
      "Label_LE"
    );
    assert.deepEqual(ids, ["msg-old"]);
  });
  it("ignore un labelsAdded qui ne concerne pas le label suivi", () => {
    const ids = collectHistoryMessageIds(
      [
        {
          labelsAdded: [
            {
              message: { id: "msg-starred", labelIds: ["INBOX", "STARRED"] },
              labelIds: ["STARRED"],
            },
          ],
        },
      ],
      "Label_LE"
    );
    assert.deepEqual(ids, []);
  });
  it("déduplique un mail à la fois nouveau et labellisé", () => {
    const ids = collectHistoryMessageIds([
      {
        messagesAdded: [{ message: { id: "msg-both" } }],
        labelsAdded: [{ message: { id: "msg-both" }, labelIds: ["Label_LE"] }],
      },
    ]);
    assert.deepEqual(ids, ["msg-both"]);
  });
  it("renvoie une liste vide sans historique", () => {
    assert.deepEqual(collectHistoryMessageIds(undefined), []);
    assert.deepEqual(collectHistoryMessageIds([]), []);
  });
  it("retient un message nouveau d’un fil, même sans le label", () => {
    const rows = collectHistoryThreadMessages([
      {
        messagesAdded: [
          { message: { id: "deja", threadId: "fil-easyjet", labelIds: ["Label_BA"] } },
          { message: { id: "suite", threadId: "fil-easyjet", labelIds: ["INBOX"] } },
        ],
      },
    ]);
    assert.deepEqual(rows, [
      { id: "deja", threadId: "fil-easyjet" },
      { id: "suite", threadId: "fil-easyjet" },
    ]);
    assert.deepEqual(unseenMessageIds(["deja"], rows), ["suite"]);
  });
});

describe("decodeGmailPushBody", () => {
  it("décode le payload Pub/Sub", () => {
    const data = Buffer.from(
      JSON.stringify({ emailAddress: "contact@travelba.fr", historyId: 4242 }),
      "utf8"
    ).toString("base64");
    const decoded = decodeGmailPushBody({ message: { data } });
    assert.deepEqual(decoded, {
      emailAddress: "contact@travelba.fr",
      historyId: "4242",
    });
  });
  it("renvoie null sur un corps invalide", () => {
    assert.equal(decodeGmailPushBody({}), null);
    assert.equal(decodeGmailPushBody({ message: { data: "%%%" } }), null);
  });
});

describe("labels Gmail billet-avion", () => {
  it("ajoute billet-avion aux labels déjà configurés", () => {
    assert.deepEqual(mergeGmailLabelNames("Little Emperors,Expedia TAAP"), [
      "Little Emperors",
      "Expedia TAAP",
      BILLET_AVION_LABEL,
      BOOKING_CANCELLATION_LABEL,
      CRM_ALIAS_LABEL,
      RESERVATIONS_TBA_LABEL,
      CDSGROUPE_LABEL,
    ]);
  });

  it("ne duplique pas un label déjà présent, espaces ou tirets", () => {
    assert.deepEqual(mergeGmailLabelNames("billet avion, Little Emperors"), [
      "billet avion",
      "Little Emperors",
      "expedia-taap",
      BOOKING_CANCELLATION_LABEL,
      CRM_ALIAS_LABEL,
      RESERVATIONS_TBA_LABEL,
      CDSGROUPE_LABEL,
    ]);
  });

  it("retombe sur les labels par défaut", () => {
    assert.deepEqual(mergeGmailLabelNames("  "), [
      "little-emperors",
      "expedia-taap",
      BILLET_AVION_LABEL,
      BOOKING_CANCELLATION_LABEL,
      CRM_ALIAS_LABEL,
      RESERVATIONS_TBA_LABEL,
      CDSGROUPE_LABEL,
    ]);
  });

  it("rapproche CRM de label:crm", () => {
    assert.equal(CRM_ALIAS_ADDRESS, "crm@travelba.fr");
    assert.equal(gmailLabelMatchKey("CRM"), CRM_ALIAS_LABEL);
    assert.equal(gmailLabelMatchKey("crm"), CRM_ALIAS_LABEL);
    const map = matchGmailLabelIds(
      ["crm"],
      [{ id: "Label_CRM", name: "CRM" }]
    );
    assert.equal(map.get("crm"), "Label_CRM");
  });

  it("rapproche Booking cancellation de label:booking-cancellation", () => {
    assert.equal(gmailLabelMatchKey("Booking cancellation"), BOOKING_CANCELLATION_LABEL);
    assert.equal(isBookingCancellationLabel("booking-cancellation"), true);
    assert.equal(isBookingCancellationLabel("Little Emperors"), false);
  });

  it("rapproche CDSGroupe.com de label:cdsgroupe.com", () => {
    assert.equal(gmailLabelMatchKey("CDSGroupe.com"), CDSGROUPE_LABEL);
    assert.equal(gmailLabelMatchKey("cdsgroupe.com"), CDSGROUPE_LABEL);
    const map = matchGmailLabelIds(
      ["cdsgroupe.com"],
      [{ id: "Label_CDS", name: "CDSGroupe.com" }]
    );
    assert.equal(map.get("cdsgroupe.com"), "Label_CDS");
  });

  it("rapproche Reservations TBA de label:reservations-tba", () => {
    assert.equal(gmailLabelMatchKey("Reservations TBA"), RESERVATIONS_TBA_LABEL);
    assert.equal(gmailLabelMatchKey("reservations_tba"), RESERVATIONS_TBA_LABEL);
    const map = matchGmailLabelIds(
      ["reservations-tba"],
      [{ id: "Label_RTBA", name: "Reservations TBA" }]
    );
    assert.equal(map.get("reservations-tba"), "Label_RTBA");
  });

  it("rapproche Billet avion de label:billet-avion", () => {
    assert.equal(gmailLabelMatchKey("Billet avion"), BILLET_AVION_LABEL);
    assert.equal(gmailLabelMatchKey("Little Emperors"), "little-emperors");
    const map = matchGmailLabelIds(
      ["billet-avion", "little-emperors"],
      [
        { id: "Label_BA", name: "Billet avion" },
        { id: "Label_LE", name: "Little Emperors" },
      ]
    );
    assert.equal(map.get("billet-avion"), "Label_BA");
    assert.equal(map.get("little-emperors"), "Label_LE");
  });

  it("reste sur la page tant qu'il reste des billets à prendre", () => {
    const step = nextBilletBackfillCursor({
      unseenIds: ["m1", "m2", "m3"],
      insertLimit: 2,
      nextPageToken: "page-2",
      resumeToken: "",
      headOnly: false,
    });
    assert.deepEqual(step.insertIds, ["m1", "m2"]);
    assert.equal(step.cursor, "");
  });

  it("en mode terminé, ne redescend pas dans l'historique", () => {
    const step = nextBilletBackfillCursor({
      unseenIds: ["n1", "n2"],
      insertLimit: 1,
      nextPageToken: "page-2",
      resumeToken: "",
      headOnly: true,
    });
    assert.deepEqual(step.insertIds, ["n1"]);
    assert.equal(step.cursor, BILLET_BACKFILL_DONE);
  });

  it("avance puis marque le rattrapage terminé", () => {
    const next = nextBilletBackfillCursor({
      unseenIds: ["m9"],
      insertLimit: 15,
      nextPageToken: "page-2",
      resumeToken: "",
      headOnly: false,
    });
    assert.equal(next.cursor, "page-2");
    const done = nextBilletBackfillCursor({
      unseenIds: [],
      insertLimit: 15,
      resumeToken: "page-2",
      headOnly: false,
    });
    assert.equal(done.cursor, BILLET_BACKFILL_DONE);
  });
});

describe("Retry-After Gmail", () => {
  it("lit un nombre de secondes", () => {
    assert.equal(gmailRetryAfterSeconds("12"), 12);
    assert.equal(gmailRetryAfterSeconds(" 0 "), 0);
    assert.equal(gmailRetryAfterSeconds("99999"), 3600);
  });

  it("lit une date HTTP", () => {
    const now = Date.parse("2026-12-10T08:00:00.000Z");
    assert.equal(gmailRetryAfterSeconds("Wed, 10 Dec 2026 08:00:30 GMT", now), 30);
  });

  it("ignore un en-tête vide ou illisible", () => {
    assert.equal(gmailRetryAfterSeconds(null), null);
    assert.equal(gmailRetryAfterSeconds("plus tard"), null);
  });
});

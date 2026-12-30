import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  duplicateCompleteMessage,
  fillMissingCardFields,
  findStayDuplicate,
  sellingPriceConflict,
} from "./card-duplicate";
import { decideCardUpdate, decideCardWrite } from "./card-duplicate";

const parkroyal = {
  id: "54042896-bf8b-465b-8d62-749c4251627e",
  kind: "hotel",
  title: "PARKROYAL COLLECTION Pickering",
  confirmation_ref: "73623577878036",
  start_at: "2027-02-23",
  end_at: "2027-02-24",
  amount: 482,
  details: { hotel_name: "PARKROYAL COLLECTION Pickering", price_mode: "avec" },
  lifecycle: "active",
  visible_to_client: false,
};

const parkroyalMcp = {
  id: "",
  kind: "hotel",
  title: "PARKROYAL COLLECTION Pickering, Singapore",
  confirmation_ref: "73623577878036",
  start_at: "2027-02-23",
  end_at: "2027-02-24",
  amount: 482,
  details: { hotel_name: "PARKROYAL COLLECTION Pickering, Singapore", price_mode: "avec", board: "Petit-déjeuner" },
};

describe("findStayDuplicate", () => {
  it("reconnaît le doublon PARKROYAL après l’import", () => {
    const hit = findStayDuplicate([parkroyal], parkroyalMcp);
    assert.equal(hit?.reason, "same_ref");
    assert.equal(hit?.card.id, parkroyal.id);
  });

  it("reconnaît le même hôtel dans l’ordre inverse", () => {
    const first = { ...parkroyalMcp, id: "mcp-first" };
    const hit = findStayDuplicate([first], parkroyal);
    assert.equal(hit?.reason, "same_ref");
    assert.equal(hit?.card.id, "mcp-first");
  });

  it("laisse deux segments du même PNR", () => {
    const outbound = {
      id: "out",
      kind: "flight",
      title: "Paris → Ibiza",
      confirmation_ref: "GPQHPX",
      start_at: "2027-06-01T08:00:00",
      details: { flight_number: "VY1234", pnr: "GPQHPX" },
    };
    const inbound = {
      id: "",
      kind: "flight",
      title: "Ibiza → Paris",
      confirmation_ref: "GPQHPX",
      start_at: "2027-06-08T18:00:00",
      details: { flight_number: "VY1235", pnr: "GPQHPX" },
    };
    assert.equal(findStayDuplicate([outbound], inbound), null);
  });

  it("ne découpe pas une référence sur les espaces", () => {
    const existing = {
      id: "exp-1",
      kind: "hotel",
      title: "Hôtel",
      confirmation_ref: "Expedia 73572000696059 (n° hôtel en attente)",
      start_at: "2026-10-23",
      end_at: "2026-10-24",
    };
    const incoming = {
      id: "",
      kind: "hotel",
      title: "Autre",
      confirmation_ref: "73572000696059",
      start_at: "2026-10-23",
      end_at: "2026-10-24",
    };
    assert.equal(findStayDuplicate([existing], incoming), null);
  });

  it("ignore une référence générique", () => {
    const existing = {
      id: "gen-1",
      kind: "hotel",
      title: "Hôtel A",
      confirmation_ref: "CONFIRMATION",
      start_at: "2026-10-23",
      end_at: "2026-10-24",
    };
    const incoming = {
      id: "",
      kind: "hotel",
      title: "Hôtel B",
      confirmation_ref: "CONFIRMATION",
      start_at: "2026-10-23",
      end_at: "2026-10-24",
    };
    assert.equal(findStayDuplicate([existing], incoming), null);
  });

  it("ne fusionne pas deux séjours d’hôtel consécutifs sous la même référence", () => {
    const first = {
      id: "stay-a",
      kind: "hotel",
      title: "Hôtel",
      confirmation_ref: "B6V6AL50506",
      start_at: "2026-12-05",
      end_at: "2026-12-08",
    };
    const next = {
      id: "",
      kind: "hotel",
      title: "Hôtel",
      confirmation_ref: "B6V6AL50506",
      start_at: "2026-12-08",
      end_at: "2026-12-10",
    };
    assert.equal(findStayDuplicate([first], next), null);
  });

  it("laisse deux vols du même PNR aux passagers disjoints", () => {
    const evelyne = {
      id: "fisch",
      kind: "flight",
      title: "Paris → Marrakech",
      confirmation_ref: "YSD84O",
      start_at: "2027-02-14T08:00:00",
      details: {
        flight_number: "AT749",
        pnr: "YSD84O",
        passengers: [{ first_name: "Evelyne", last_name: "Fisch" }],
      },
    };
    const shirley = {
      id: "",
      kind: "flight",
      title: "Paris → Marrakech",
      confirmation_ref: "YSD84O",
      start_at: "2027-02-14T08:00:00",
      details: {
        flight_number: "AT749",
        pnr: "YSD84O",
        passengers: [{ first_name: "Shirley", last_name: "Bchir" }],
      },
    };
    assert.equal(findStayDuplicate([evelyne], shirley), null);
  });

  it("laisse deux chambres Little Emperors distinctes", () => {
    const first = {
      id: "room-a",
      kind: "hotel",
      title: "Marina Bay Sands",
      confirmation_ref: "25999SH065603",
      start_at: "2027-02-21",
      end_at: "2027-02-23",
    };
    const second = {
      id: "",
      kind: "hotel",
      title: "Marina Bay Sands",
      confirmation_ref: "25999SH065604",
      start_at: "2027-02-21",
      end_at: "2027-02-23",
    };
    assert.equal(findStayDuplicate([first], second), null);
  });

  it("demande confirmation pour le même hôtel et les mêmes dates sans référence commune", () => {
    const existing = {
      id: "stay-1",
      kind: "hotel",
      title: "Mondrian Bordeaux Les Carmes",
      confirmation_ref: null,
      start_at: "2026-10-13",
      end_at: "2026-10-14",
      details: { hotel_name: "Mondrian Bordeaux Les Carmes" },
    };
    const incoming = {
      id: "",
      kind: "hotel",
      title: "Mondrian Bordeaux",
      confirmation_ref: null,
      start_at: "2026-10-13",
      end_at: "2026-10-14",
      details: { hotel_name: "Mondrian Bordeaux" },
    };
    const hit = findStayDuplicate([existing], incoming);
    assert.equal(hit?.reason, "same_hotel_dates");
  });
});

describe("decideCardWrite", () => {
  it("complète PARKROYAL au lieu de créer une seconde carte", () => {
    const decision = decideCardWrite([parkroyal], parkroyalMcp, {});
    assert.equal(decision.action, "complete");
    if (decision.action === "complete") {
      assert.equal(decision.card.id, parkroyal.id);
      assert.match(decision.message, /complétée/);
      assert.match(duplicateCompleteMessage(parkroyal.id), new RegExp(parkroyal.id));
    }
  });

  it("refuse un prix de vente différent", () => {
    const decision = decideCardWrite([parkroyal], { ...parkroyalMcp, amount: 510 }, {});
    assert.equal(decision.action, "refuse");
    if (decision.action === "refuse") {
      assert.equal(decision.carte_id, parkroyal.id);
      assert.match(decision.error, /prix de vente/i);
    }
  });

  it("crée une seconde carte seulement avec forcer_doublon", () => {
    const decision = decideCardWrite([parkroyal], parkroyalMcp, { forcer_doublon: true });
    assert.equal(decision.action, "create");
    if (decision.action === "create") assert.equal(decision.force, true);
  });

  it("demande confirmation sans référence commune", () => {
    const existing = {
      id: "stay-1",
      kind: "hotel",
      title: "Mondrian Bordeaux Les Carmes",
      start_at: "2026-10-13",
      end_at: "2026-10-14",
      details: { hotel_name: "Mondrian Bordeaux Les Carmes" },
    };
    const incoming = {
      id: "",
      kind: "hotel",
      title: MondrianTitle(),
      start_at: "2026-10-13",
      end_at: "2026-10-14",
      details: { hotel_name: "Mondrian Bordeaux" },
    };
    const decision = decideCardWrite([existing], incoming, {});
    assert.equal(decision.action, "refuse");
    if (decision.action === "refuse") assert.equal(decision.confirmation_requise, true);
    const confirmed = decideCardWrite([existing], incoming, { confirmer_doublon: true });
    assert.equal(confirmed.action, "complete");
  });
});

function MondrianTitle() {
  return "Mondrian Bordeaux";
}

describe("fillMissingCardFields", () => {
  it("complète la pension sans changer le prix ni inventer la visibilité", () => {
    const filled = fillMissingCardFields(parkroyal, parkroyalMcp);
    assert.equal(filled.details.board, "Petit-déjeuner");
    assert.equal(filled.amount, 482);
    assert.equal("visible_to_client" in filled, false);
  });

  it("détecte un conflit de prix de vente", () => {
    assert.equal(sellingPriceConflict(parkroyal, { ...parkroyalMcp, amount: 500 }), true);
    assert.equal(sellingPriceConflict(parkroyal, parkroyalMcp), false);
  });
});

describe("decideCardUpdate", () => {
  const twin = {
    ...parkroyal,
    id: "twin-0210",
    confirmation_ref: "B6V6AL50506",
    start_at: "2026-12-05",
    end_at: "2026-12-08",
    amount: 1044,
  };
  const other = { ...twin, id: "other-0210", title: "SO Sotogrande" };

  it("laisse modifier une note d’une paire déjà facturée", () => {
    const decision = decideCardUpdate([twin, other], twin, { ...twin, details: { ...twin.details, notes: "Relu" } }, {});
    assert.equal(decision.action, "create");
  });

  it("laisse renvoyer une carte inchangée", () => {
    const decision = decideCardUpdate([twin, other], twin, twin, {});
    assert.equal(decision.action, "create");
  });

  it("refuse seulement si la modification crée un nouveau doublon facturé", () => {
    const lonely = { ...twin, id: "lonely", confirmation_ref: "AUTRE-REF" };
    const decision = decideCardUpdate([other, lonely], lonely, { ...lonely, confirmation_ref: "B6V6AL50506" }, {});
    assert.equal(decision.action, "refuse");
  });

  it("ne fusionne pas un vol, même segment et mêmes passagers", () => {
    const flight = {
      id: "vol-1",
      kind: "flight",
      title: "Paris → Marrakech",
      confirmation_ref: "ZUROAF",
      start_at: "2027-02-12T12:00:00",
      details: { flight_number: "AT749", passengers: [{ first_name: "Maya", last_name: "Khiari" }] },
    };
    assert.equal(findStayDuplicate([flight], { ...flight, title: "Paris → Marrakech" }), null);
    const decision = decideCardUpdate([flight], flight, { ...flight, title: "Paris → Marrakech " }, {});
    assert.equal(decision.action, "create");
  });

  it("ne fusionne pas les séjours Casa Cipriani aux dates différentes", () => {
    const longStay = {
      id: "casa-long",
      kind: "hotel",
      title: "Casa Cipriani New York",
      confirmation_ref: "595708644;595708974",
      start_at: "2026-11-15",
      end_at: "2026-11-22",
    };
    const shortStay = {
      id: "",
      kind: "hotel",
      title: "Casa Cipriani New York",
      confirmation_ref: "595708974;32548SH083901",
      start_at: "2026-11-20",
      end_at: "2026-11-22",
    };
    assert.equal(findStayDuplicate([longStay], shortStay), null);
  });
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { activeConciergeBrief, BRIEF_IDLE_MS } from "./concierge-brief";
import { filterEngineReply, runConciergeEngine } from "./concierge-engine";
import { planPhase2 } from "./concierge-phase2";
import { CONCIERGE_TOOLS, conciergeToolNeedsHuman, conciergeToolsByAutonomy } from "./concierge-tools";
import { fixtureWebProvider } from "./concierge-engine-web";
import { replyUsesUnknownFact } from "./whatsapp-conversation";
import { buildConciergeDossier } from "./whatsapp-concierge";

const NOW = new Date("2026-12-26T10:00:00.000Z");

const mexico = {
  id: "stay-mex",
  reference: "TB-2026-0075",
  title: "Mayakoba",
  destination: "Mayakoba",
  start_date: "2026-12-20",
  end_date: "2026-12-28",
  currency: "EUR",
  total_amount: 0,
  visible_to_client: true,
  prices_visible: false,
  cover_image_path: null,
  notes_client: "Chambre calme",
  share_code: null,
};

const telAviv = {
  ...mexico,
  id: "stay-tlv",
  reference: "TB-2026-0100",
  title: "Tel Aviv",
  destination: "Tel Aviv",
  start_date: "2027-01-10",
  end_date: "2027-01-18",
  notes_client: null,
};

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    company: "Maison Zerdoun",
    preferences: ["Flying Blue"],
    companions: [{ firstName: "Léa", lastName: "Zerdoun", relationship: "conjoint" }],
    travelers: [
      { id: "t1", bookingId: "stay-mex", firstName: "Benjamin", lastName: "Zerdoun" },
      { id: "t2", bookingId: "stay-mex", firstName: "Léa", lastName: "Zerdoun" },
    ],
    bookings: [mexico, telAviv],
    items: [
      {
        id: "vb7067",
        booking_id: "stay-mex",
        kind: "flight" as const,
        title: "Acapulco → Mexico",
        start_at: "2026-12-27T11:08:00",
        end_at: "2026-12-27T12:15:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "XKTKTX",
        details: { flight_number: "VB7067", from: "ACA", to: "NLU", city_from: "Acapulco", city_to: "Mexico" },
      },
    ],
    balances: [{ currency: "EUR", balance: -80 }],
  });
}

test("une conversation normale passe par le cerveau LLM, sans court-circuit d’enquête", async () => {
  const seen: string[] = [];
  const generate = async ({
    prompt,
    tools,
  }: {
    prompt: string;
    tools: {
      lire_voyageur: () => { dit: string };
      lire_pieces: (sujet?: string) => { dit: string };
      lire_vols: () => { dit: string };
    };
  }) => {
    seen.push(prompt);
    const who = tools.lire_voyageur();
    const vols = tools.lire_vols();
    const pieces = tools.lire_pieces("franchise");
    return {
      text: `Léa voyage avec vous. ${who.dit.includes("Mayakoba") ? "Le prochain vol est VB7067." : vols.dit} ${
        pieces.dit.includes("23 kg") ? "La franchise lue est 23 kg." : ""
      }`.trim(),
    };
  };
  const phase = await planPhase2({
    phone: "+33600000000",
    message: "Quelle est la franchise bagages exacte ?",
    dossier: dossier(),
    history: [
      { direction: "inbound", body: "On arrive demain à Mexico.", at: NOW.toISOString() },
      { direction: "outbound", body: "Je reste avec vous pour l’arrivée.", at: NOW.toISOString() },
    ],
    now: NOW,
    engineGenerate: generate,
    web: fixtureWebProvider(),
    agent: {
      sources: [
        {
          id: "pdf-1",
          source: "pdf",
          kind: "billet",
          fileName: "billet.pdf",
          bookingId: "stay-mex",
          text: "Franchise bagages 23 kg en soute.",
        },
      ],
      documents: [],
      companions: [],
    },
  });
  assert.equal(phase.turn.tools?.includes("enquete_piece"), false);
  assert.match(phase.turn.text, /23 kg/);
  assert.match(phase.turn.text, /VB7067/);
  assert.doesNotMatch(phase.turn.text, /Je confirme/);
  assert.doesNotMatch(phase.turn.text, /je transmets à votre conseiller/i);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
  assert.match(seen[0] || "", /On arrive demain à Mexico/);
  assert.match(seen[0] || "", /Maison Zerdoun/);
  assert.match(seen[0] || "", /Léa/);
  assert.match(seen[0] || "", /Tel Aviv/);
});

test("la mémoire voyageur garde l’historique, les séjours, les accompagnants et les pièces", async () => {
  const file = dossier();
  assert.equal(file.company, "Maison Zerdoun");
  assert.equal(file.companions?.[0]?.firstName, "Léa");
  assert.equal(file.stays.length, 2);
  assert.ok(file.preferences.includes("Flying Blue"));

  const engine = await runConciergeEngine({
    message: "Qui voyage avec moi, et quel autre séjour est prévu ?",
    dossier: file,
    history: [
      { direction: "inbound", body: "On parle de Léa.", at: "2026-12-20T10:00:00.000Z" },
      { direction: "outbound", body: "Léa est bien sur le séjour à Mayakoba.", at: "2026-12-20T10:01:00.000Z" },
    ],
    now: NOW,
    pieces: [
      {
        id: "v1",
        source: "pdf",
        kind: "voucher",
        fileName: "hotel.pdf",
        bookingId: "stay-mex",
        text: "Confirmation hôtel Rosewood Mayakoba, chambre jardin.",
      },
      {
        id: "p1",
        source: "pdf",
        kind: "passeport",
        fileName: "passeport.pdf",
        bookingId: "stay-mex",
        text: "Passeport 12AB34567",
      },
    ],
    generate: async ({ prompt, tools }) => {
      const who = tools.lire_voyageur();
      const pieces = tools.lire_pieces("Rosewood");
      assert.match(prompt, /On parle de Léa/);
      assert.match(who.dit, /Léa/);
      assert.match(who.dit, /Tel Aviv/);
      assert.match(who.dit, /Maison Zerdoun/);
      assert.match(pieces.dit, /Rosewood Mayakoba/);
      assert.equal(pieces.dit.includes("12AB34567"), false);
      return { text: "Léa voyage avec vous. Un séjour à Tel Aviv est aussi prévu. L’hôtel confirmé est Rosewood Mayakoba." };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(engine.blocked, false);
  assert.match(engine.reply, /Léa/);
  assert.match(engine.reply, /Tel Aviv/);
  assert.match(engine.reply, /Rosewood Mayakoba/);
  assert.ok(engine.tools.includes("lire_voyageur"));
  assert.ok(engine.tools.includes("lire_pieces"));
});

test("un vieux brief n’interrompt pas une question sur le voyage en cours", async () => {
  const stale = {
    phone: "+33600000000",
    destination: "Montpellier",
    start: null,
    end: null,
    travellers: null,
    budget: null,
    wishes: null,
    stage: "dates" as const,
    updatedAt: new Date(NOW.getTime() - BRIEF_IDLE_MS - 60_000).toISOString(),
  };
  assert.equal(
    activeConciergeBrief({ brief: stale, message: "Quel est mon prochain vol ?", dossier: dossier(), now: NOW }),
    null
  );

  const hijack = {
    ...stale,
    updatedAt: NOW.toISOString(),
  };
  assert.equal(
    activeConciergeBrief({ brief: hijack, message: "Quel est mon prochain vol ?", dossier: dossier(), now: NOW }),
    null
  );

  const kept = activeConciergeBrief({
    brief: hijack,
    message: "Je pars à Montpellier en mars",
    dossier: dossier(),
    now: NOW,
  });
  assert.equal(kept?.destination, "Montpellier");

  const phase = await planPhase2({
    phone: "+33600000000",
    message: "Quel est mon prochain vol ?",
    dossier: dossier(),
    brief: stale,
    now: NOW,
    engineGenerate: async ({ tools }) => {
      const vols = tools.lire_vols();
      return { text: vols.dit.includes("VB7067") ? "Votre prochain vol est VB7067, Acapulco vers Mexico." : vols.dit };
    },
    web: fixtureWebProvider(),
  });
  assert.match(phase.turn.text, /VB7067/);
  assert.doesNotMatch(phase.turn.text, /Quelles dates|Montpellier|Quel jour/);
  assert.equal(phase.brief, null);
});

test("les garde-fous restent : vol, PNR, prix, paiement, Pliant, e-mail hôtel", async () => {
  const file = dossier();
  assert.equal(replyUsesUnknownFact("Votre vol VB7067 part à 11h08.", file, []), false);
  assert.equal(replyUsesUnknownFact("Votre vol AF9999 part à 11h08.", file, []), true);
  assert.equal(replyUsesUnknownFact("Référence PNR ABC12D.", file, []), true);
  assert.equal(replyUsesUnknownFact("Le séjour coûte 9999 euros.", file, []), true);

  const invented = filterEngineReply({
    text: "Votre vol AF9999 est confirmé, PNR ABC12D, pour 9999 euros.",
    dossier: file,
    history: [],
    corpus: "",
  });
  assert.equal(invented.blocked, true);

  const pliant = filterEngineReply({
    text: "Votre carte Pliant est débloquée.",
    dossier: file,
    history: [],
    corpus: "",
  });
  assert.equal(pliant.blocked, true);

  const pay = await planPhase2({
    phone: "+33600000000",
    message: "J’ai fait le virement",
    dossier: file,
    now: NOW,
    balance: -80,
  });
  assert.equal(pay.turn.handoff, "payment");

  const hotel = await planPhase2({
    phone: "+33600000000",
    message: "Pouvez-vous écrire à l’hôtel pour un late check-out ?",
    dossier: file,
    now: NOW,
    engineGenerate: async () => ({ text: "J’écris tout de suite à l’hôtel." }),
    agent: { sources: [], documents: [], companions: [] },
  });
  assert.equal(hotel.hotelCase, true);
  assert.equal(hotel.proposal?.kind, "hotel_mail");
  assert.doesNotMatch(hotel.turn.text, /J’écris tout de suite/);

  assert.equal(conciergeToolNeedsHuman("envoyer_hotel"), true);
  assert.equal(conciergeToolNeedsHuman("paiement_pliant"), true);
  assert.equal(conciergeToolsByAutonomy("search").some((row) => row.name === "recherche_vols"), true);
  assert.equal(CONCIERGE_TOOLS.some((row) => row.name === "lire_pieces" && row.autonomy === "read"), true);
});

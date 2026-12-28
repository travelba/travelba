import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ensureConfirmQuestion, isInformationalAsk, stripConfirmQuestion } from "./concierge-actions";
import { filterEngineReply, runConciergeEngine } from "./concierge-engine";
import {
  defaultEngineWebProvider,
  fixtureWebProvider,
  hitsFromPerplexityPayload,
  perplexityWebProvider,
  resolveWebProvider,
} from "./concierge-engine-web";
import { planPhase2 } from "./concierge-phase2";
import { replyUsesUnknownFact } from "./whatsapp-conversation";
import { buildConciergeDossier } from "./whatsapp-concierge";

const NOW = new Date("2026-12-25T22:30:00.000Z");
const DISTANCE = "Ah bon c’est quoi la distance entre les deux aéroport ?";

const booking = {
  id: "stay-0075",
  reference: "TB-2026-0075",
  title: "Mayakoba · Isla Holbox · Acapulco",
  destination: "Acapulco",
  start_date: "2026-12-15",
  end_date: "2026-12-28",
  currency: "EUR",
  total_amount: 0,
  visible_to_client: true,
  prices_visible: false,
  cover_image_path: null,
  notes_client: null,
  share_code: null,
};

function items() {
  return [
    {
      id: "vb7067",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Acapulco → Mexico",
      start_at: "2026-12-27T11:08:00",
      end_at: "2026-12-27T12:15:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "XKTKTX",
      details: {
        flight_number: "VB7067",
        from: "ACA",
        to: "NLU",
        city_from: "Acapulco",
        city_to: "Mexico",
      },
    },
    {
      id: "kl686",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Mexico → Amsterdam",
      start_at: "2026-12-27T21:50:00",
      end_at: "2026-12-28T15:10:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "ZIJIS8",
      details: {
        flight_number: "KL686",
        from: "MEX",
        to: "AMS",
        city_from: "Mexico",
        city_to: "Amsterdam",
      },
    },
  ];
}

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [booking],
    items: items(),
    balances: [{ currency: "EUR", balance: -120 }],
  });
}

test("la distance NLU–MEX se répond sans demande ni Je confirme", async () => {
  assert.equal(isInformationalAsk(DISTANCE), true);
  const history = [
    {
      direction: "outbound" as const,
      body: "Vous arrivez à Mexico NLU avec VB7067, puis vous repartez de MEX avec KL686. Il faudra changer d’aéroport.",
      at: NOW.toISOString(),
    },
  ];
  const generate = async ({ tools }: { tools: { lire_vols: () => { dit: string }; recherche_web: (query: string) => Promise<{ dit: string }>; ouvrir_demande: (resume: string, kind: string) => { accepted: boolean } } }) => {
    const vols = tools.lire_vols();
    const opened = tools.ouvrir_demande("Vérifier la distance NLU MEX.", "question");
    assert.equal(opened.accepted, false);
    assert.match(vols.dit, /NLU/);
    assert.match(vols.dit, /MEX/);
    await tools.recherche_web("distance aéroport NLU MEX Mexico");
    return {
      text: "Entre NLU et MEX, comptez environ 45 à 50 km, soit 50 minutes à 1h15 selon la circulation. Je peux vous proposer un transfert privé. Je confirme la demande. Je confirme ?",
    };
  };
  const engine = await runConciergeEngine({
    message: DISTANCE,
    dossier: dossier(),
    history,
    now: NOW,
    generate,
    web: fixtureWebProvider(),
  });
  assert.equal(engine.handoff, null);
  assert.equal(engine.blocked, false);
  assert.match(engine.reply, /45 à 50 km/);
  assert.match(engine.reply, /1h15/);
  assert.match(engine.reply, /transfert privé/);
  assert.doesNotMatch(engine.reply, /Je confirme/);
  assert.doesNotMatch(engine.reply, /Je vérifie/);

  const phase = await planPhase2({
    phone: "+33600000000",
    message: DISTANCE,
    dossier: dossier(),
    history,
    now: NOW,
    engineGenerate: generate,
    web: fixtureWebProvider(),
  });
  assert.equal(phase.turn.handoff, null);
  assert.match(phase.turn.text, /45 à 50 km/);
  assert.doesNotMatch(phase.turn.text, /Je confirme/);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
  assert.equal(/expedia|little emperors|perplexity|api/i.test(phase.turn.text), false);
});

test("planPhase2 et le moteur hors fixture n’utilisent jamais le jeu de test", async () => {
  const phase2 = readFileSync("lib/crm/concierge-phase2.ts", "utf8");
  const engine = readFileSync("lib/crm/concierge-engine.ts", "utf8");
  assert.match(phase2, /resolveWebProvider/);
  assert.equal(phase2.includes("fixtureWebProvider"), false);
  assert.match(engine, /defaultEngineWebProvider/);
  assert.equal(engine.includes("input.web || fixtureWebProvider()"), false);

  const env = process.env as Record<string, string | undefined>;
  const previous = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    const resolved = resolveWebProvider({ PERPLEXITY_API_KEY: "test-key" });
    assert.equal(resolved.name, "perplexity");
    assert.equal(resolveWebProvider({ VERCEL: "1" }).name, "off");
    assert.equal(resolveWebProvider({ AI_GATEWAY_API_KEY: "gw" }).name, "gateway");
    assert.equal(defaultEngineWebProvider(undefined, { NODE_ENV: "production" }).name, "off");
    assert.notEqual(defaultEngineWebProvider(undefined, { NODE_ENV: "production", PERPLEXITY_API_KEY: "k" }).name, "fixture");

    const live = await runConciergeEngine({
      message: "Quelle météo demain à Mexico ?",
      dossier: dossier(),
      now: NOW,
      generate: async ({ tools }) => {
        const web = await tools.recherche_web("météo Mexico");
        return { text: web.enabled ? "La météo se lit comme une règle générale." : "Je n’ai pas la météo du jour sous la main." };
      },
    });
    assert.notEqual(live.webProvider, "fixture");

    const phase = await planPhase2({
      phone: "+33600000000",
      message: DISTANCE,
      dossier: dossier(),
      now: NOW,
      engineGenerate: async () => ({ text: "Entre NLU et MEX, environ 45 km." }),
      engineEnv: { NODE_ENV: "production" },
    });
    assert.notEqual(phase.webProvider, "fixture");
  } finally {
    if (previous === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previous;
  }
});

test("Perplexity direct lit les citations sans nommer le fournisseur", async () => {
  const hits = hitsFromPerplexityPayload({
    choices: [{ message: { content: "Environ 45 km entre les deux aéroports, selon Perplexity." } }],
    citations: ["https://www.aeropuertos.example/nlu-mex"],
    search_results: [
      {
        title: "Mexico airports",
        url: "https://www.gob.mx/aeropuertos",
        snippet: "NLU et MEX sont deux aéroports distincts.",
      },
    ],
  });
  assert.equal(hits[0]?.url, "https://www.gob.mx/aeropuertos");
  assert.equal(/perplexity/i.test(hits.map((hit) => `${hit.title} ${hit.snippet}`).join(" ")), false);

  const seen: string[] = [];
  const provider = perplexityWebProvider("test-key", (async (input) => {
    seen.push(String(input));
    return new Response(
      JSON.stringify({
        search_results: [{ title: "Trajet", url: "https://www.gob.mx/aeropuertos", snippet: "Environ 45 km." }],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch);
  const found = await provider.search("distance NLU MEX");
  assert.equal(provider.name, "perplexity");
  assert.equal(seen[0], "https://api.perplexity.ai/chat/completions");
  assert.equal(found[0]?.url, "https://www.gob.mx/aeropuertos");
});

test("la confirmation ne bégaie pas et ne s’ajoute pas à une information", () => {
  const stutter = ensureConfirmQuestion("Je vérifie la distance routière exacte entre les aéroports NLU et MEX avec l’agence. Je confirme la demande . Je confirme ?");
  assert.doesNotMatch(stutter, /Je confirme/);
  assert.match(stutter, /Souhaitez-vous que je transmette cette demande à l’agence \?/);

  const once = ensureConfirmQuestion("Demande de transfert. Rien n’est commandé.");
  assert.equal(once, "Demande de transfert. Rien n’est commandé. Souhaitez-vous que je transmette cette demande à l’agence ?");
  assert.equal(ensureConfirmQuestion(once), once);

  const signed = ensureConfirmQuestion(
    "Le règlement par l’agence sur votre compte est bien demandé. L’équipe Travel BA finalise la réservation et vous adressera la confirmation.\n\nLe Concierge - Travel BA"
  );
  assert.equal(/Le Concierge - Travel BA\.\s*Rien n’est réservé/.test(signed), false);
  assert.equal((signed.match(/Le Concierge - Travel BA/g) || []).length, 0);
  const booked = ensureConfirmQuestion("Votre réservation est confirmée.\nConfirmation MPL-305.\n\nLe Concierge - Travel BA", {
    booked: true,
  });
  assert.equal(/Rien n’est réservé|Souhaitez-vous que je transmette/.test(booked), false);
  const opened = ensureConfirmQuestion("L’équipe Travel BA finalise la réservation.", { requestOpen: true });
  assert.equal(/Souhaitez-vous que je transmette/.test(opened), false);
  const claimed = ensureConfirmQuestion(
    "La demande de départ tardif le 30 mars à l’Hôtel Richer de Belleval est envoyée. L’équipe Travel BA vous confirmera l’horaire accordé et les éventuels frais."
  );
  assert.equal(/Rien n’est réservé|Souhaitez-vous que je transmette/.test(claimed), false);

  const info = stripConfirmQuestion("Entre NLU et MEX, environ 45 km. Je confirme ?");
  assert.doesNotMatch(info, /Je confirme/);
});

test("les garde-fous dossier restent : vol, prix, PNR, paiement, Pliant", async () => {
  const file = dossier();
  assert.equal(replyUsesUnknownFact("Votre vol VB7067 part à 11h08.", file, []), false);
  assert.equal(replyUsesUnknownFact("Your flight KL686 leaves at 21:50.", file, []), false);
  assert.equal(replyUsesUnknownFact("Votre ESTA est valable jusqu’au 01/06/2027.", file, []), false);
  assert.equal(replyUsesUnknownFact("Comptez environ 45 km, soit 1h15 selon la circulation.", file, []), false);
  assert.equal(replyUsesUnknownFact("Votre vol AF9999 part à 11h08.", file, []), true);
  assert.equal(replyUsesUnknownFact("Référence PNR ABC12D.", file, []), true);
  assert.equal(replyUsesUnknownFact("Le séjour coûte 9999 euros.", file, []), true);
  assert.equal(replyUsesUnknownFact("Appelez le +33 6 12 34 56 78.", file, []), true);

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
    balance: -120,
  });
  assert.equal(pay.turn.handoff, "payment");
});

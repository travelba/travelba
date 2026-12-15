import "server-only";

import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { aiGatewayConfigured, openaiApiKey } from "./ingest-types";
import { chargeHostOnly, cleanChargeDom, type UnknownCheckout } from "./hotel-charge-ai";

function model() {
  const key = openaiApiKey();
  if (key) return createOpenAI({ apiKey: key })("gpt-4o-mini");
  return "openai/gpt-4o-mini";
}

/** Repli : page inconnue. Pas de numéro, pas de lien complet. */
export async function askUnknownCheckout(input: { url: string; html: string }): Promise<UnknownCheckout> {
  const host = chargeHostOnly(input.url);
  const text = cleanChargeDom(input.html);
  if (!host || !text || !aiGatewayConfigured()) return { doute: true };
  try {
    const result = await generateText({
      model: model(),
      abortSignal: AbortSignal.timeout(8000),
      prompt: `Page de paiement d’hôtel, hôte ${host}. Texte nettoyé, sans secret.
Réponds uniquement en JSON : {"doute":false,"montant":"663,00","devise":"EUR","date":"2026-12-18","numero":"input[name=\\"card\\"]","expiration":"input[name=\\"exp\\"]","cvc":"input[name=\\"cvc\\"]","valider":"button[type=\\"submit\\"]"}.
doute true si le montant, la devise ou un champ carte manque. N’invente pas un montant absent du texte.
${text}`,
    });
    const match = result.text.match(/\{[\s\S]*\}/);
    if (!match) return { doute: true };
    const parsed = JSON.parse(match[0]) as UnknownCheckout;
    return parsed && typeof parsed === "object" ? parsed : { doute: true };
  } catch {
    return { doute: true };
  }
}

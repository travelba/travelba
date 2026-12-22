import { siteConfig } from "../site";
import { CONCIERGE_SIGNATURE } from "./whatsapp";
import { greetingGivenName } from "./identity";
import { resolveContentSid, whatsappContentApproved } from "./twilio-content-sid";
import {
  TRAIN_BILLET_NAME,
  resolveTrainBilletSid,
  trainBilletContentVariables,
  trainBilletPreview,
} from "./train-billet-whatsapp";

const SAMPLE_PATH = "exemple/billet-train-exemple.pdf";

export const BILLET_VOYAGE_NAME = "billet_voyage";
export const BILLET_VOYAGE_ENV = "TWILIO_CONTENT_BILLET_VOYAGE";

const BODY = [
  "Bonjour {{1}},",
  "",
  "Voici le billet de {{2}} pour {{3}}, trajet {{4}}, départ {{5}}. Le PDF est joint à ce message.",
  "",
  CONCIERGE_SIGNATURE,
].join("\n");

function clean(value: string, max: number) {
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function billetVoyageBody() {
  return BODY;
}

export function billetVoyageContentCreateBody() {
  return {
    friendly_name: BILLET_VOYAGE_NAME,
    language: "fr" as const,
    variables: {
      "1": "Camille",
      "2": "Camille Martin",
      "3": "vol AF 1620",
      "4": "Paris → Tel Aviv",
      "5": "21 déc. 2026 à 10h00",
      "6": SAMPLE_PATH,
    },
    types: {
      "twilio/media": {
        body: BODY,
        media: [`${siteConfig.url}/api/whatsapp/autorisations/{{6}}`],
      },
    },
  };
}

export function billetVoyageContentVariables(input: {
  firstName: string;
  passenger: string;
  label: string;
  route: string;
  when: string;
  mediaPath: string;
}) {
  const firstName = (greetingGivenName(input.firstName) || "voyageur").slice(0, 40);
  let passenger = clean(input.passenger, 60);
  if (!passenger || /^le\s/i.test(passenger) || /passager indiqué/i.test(passenger)) passenger = "vos voyageurs";
  let label = clean(input.label, 40);
  if (label && !/^le\s/i.test(label)) {
    label = (/train|tgv|ouigo|eurostar|inoui/i.test(label) ? `le train ${label}` : `le vol ${label}`).slice(0, 40);
  }
  label = label.replace(/^le le\s+/i, "le ");
  const route = clean(input.route, 80);
  const when = clean(input.when, 60);
  const mediaPath = input.mediaPath.trim();
  if (!firstName || !passenger || !label || !route || !when || !mediaPath) return null;
  if (mediaPath.includes("..") || /^https?:/i.test(mediaPath) || !mediaPath.endsWith(".pdf")) return null;
  return { "1": firstName, "2": passenger, "3": label, "4": route, "5": when, "6": mediaPath };
}

export function billetVoyagePreview(variables: Record<string, string>) {
  const text = BODY.replace("{{1}}", variables["1"] || "")
    .replace("{{2}}", variables["2"] || "")
    .replace("{{3}}", variables["3"] || "")
    .replace("{{4}}", variables["4"] || "")
    .replace("{{5}}", variables["5"] || "");
  if (/\{\{\d+\}\}/.test(text)) return null;
  return text;
}

export async function resolveBilletVoyageSid(
  resolveSid: (envName: string) => Promise<string | null> = (env) => resolveContentSid(env),
  approved: (sid: string) => Promise<boolean> = (sid) => whatsappContentApproved(sid)
) {
  const sid = ((await resolveSid(BILLET_VOYAGE_ENV)) || "").trim();
  if (!sid) return null;
  if (!(await approved(sid))) return null;
  return sid;
}

export type TicketWhatsappPlan = {
  templateKey: string;
  contentSid: string;
  variables: Record<string, string>;
  preview: string;
};

/** Modèle vouvoyé s’il est approuvé. Sinon train_billet, avec une place qui n’est plus « billet ». */
export async function planTicketWhatsappSend(input: {
  firstName: string;
  passenger: string;
  label: string;
  route: string;
  when: string;
  fallbackPlace: string;
  mediaPath: string;
  resolveVoyageSid?: () => Promise<string | null>;
  resolveTrainSid?: () => Promise<string | null>;
}): Promise<TicketWhatsappPlan | null> {
  const voyageSid = await (input.resolveVoyageSid ?? resolveBilletVoyageSid)();
  if (voyageSid) {
    const variables = billetVoyageContentVariables({
      firstName: input.firstName,
      passenger: input.passenger,
      label: input.label,
      route: input.route,
      when: input.when,
      mediaPath: input.mediaPath,
    });
    const preview = variables ? billetVoyagePreview(variables) : null;
    if (variables && preview) {
      return { templateKey: BILLET_VOYAGE_NAME, contentSid: voyageSid, variables, preview };
    }
  }
  const trainSid = await (input.resolveTrainSid ?? resolveTrainBilletSid)();
  if (!trainSid) return null;
  const variables = trainBilletContentVariables({
    firstName: input.firstName,
    label: input.label,
    route: input.route,
    when: input.when,
    place: input.fallbackPlace,
    mediaPath: input.mediaPath,
  });
  const preview = variables ? trainBilletPreview(variables) : null;
  if (!variables || !preview) return null;
  return { templateKey: TRAIN_BILLET_NAME, contentSid: trainSid, variables, preview };
}

import { TRAIN_BILLET_ENV } from "./train-whatsapp";
import { TRAIN_BILLET_NAME } from "./train-content";
import { resolveContentSid, whatsappContentApproved } from "./twilio-content-sid";
import { greetingGivenName } from "./identity";

export { TRAIN_BILLET_ENV, TRAIN_BILLET_NAME };

/** Ancien SID refusé par Meta. Jamais renvoyé. */
export const TRAIN_BILLET_REJECTED_SID = "HX1acc2e5dcf16e9f89c314e94a395508e";

export function trainBilletContentVariables(input: {
  firstName: string;
  label: string;
  route: string;
  when: string;
  place: string;
  mediaPath: string;
}) {
  const firstName = (greetingGivenName(input.firstName) || "voyageur").slice(0, 40);
  const label = input.label.replace(/\s+/g, " ").trim().slice(0, 40);
  const route = input.route.replace(/\s+/g, " ").trim().slice(0, 80);
  const when = input.when.replace(/\s+/g, " ").trim().slice(0, 60);
  const place = input.place.replace(/\s+/g, " ").trim().slice(0, 60) || "indiqué sur le billet";
  const mediaPath = input.mediaPath.trim();
  if (!firstName || !label || !route || !when || !mediaPath) return null;
  if (mediaPath.includes("..") || /^https?:/i.test(mediaPath) || !mediaPath.endsWith(".pdf")) return null;
  return { "1": firstName, "2": label, "3": route, "4": when, "5": place, "6": mediaPath };
}

export function trainBilletPreview(variables: Record<string, string>) {
  return [
    `Bonjour ${variables["1"]},`,
    "",
    `Ton billet ${variables["2"]} est là.`,
    `Trajet : ${variables["3"]}, départ ${variables["4"]}.`,
    `Place : ${variables["5"]}.`,
    "On te l’envoie pour le départ.",
  ].join("\n");
}

/** SID approuvé train_billet. Base puis variable. L’ancien SID refusé est ignoré. */
export async function resolveTrainBilletSid(
  resolveSid: (envName: string) => Promise<string | null> = (env) => resolveContentSid(env),
  approved: (sid: string) => Promise<boolean> = (sid) => whatsappContentApproved(sid)
) {
  const sid = ((await resolveSid(TRAIN_BILLET_ENV)) || "").trim();
  if (!sid || sid === TRAIN_BILLET_REJECTED_SID) return null;
  if (!(await approved(sid))) return null;
  return sid;
}

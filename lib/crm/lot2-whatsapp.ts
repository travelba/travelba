import { greetingGivenName } from "./identity";
import { isTripShareCode } from "./trip-share-check";
import { resolveContentSid, whatsappContentApproved } from "./twilio-content-sid";
import { productionOnlySecret } from "./preview-secrets";
import { isContentSid } from "./whatsapp-content-sid-store";

/** Signature exigée sur les nouveaux messages WhatsApp clients. */
export const LOT2_SIGNATURE = "Le Concierge - Travel BA";

export const LOT2_TEMPLATES = {
  carnet_pret: "TWILIO_CONTENT_CARNET_PRET",
  vol_depart_h24: "TWILIO_CONTENT_VOL_DEPART_H24",
  train_depart_h24: "TWILIO_CONTENT_TRAIN_DEPART_H24",
  arrivee_veille_consolide: "TWILIO_CONTENT_ARRIVEE_VEILLE_CONSOLIDE",
  vol_alerte_temps_reel: "TWILIO_CONTENT_VOL_ALERTE_TEMPS_REEL",
} as const;

/** SID Twilio soumis à Meta. La variable d’environnement, puis la base, surchargent. */
export const LOT2_DEFAULT_SIDS = {
  carnet_pret: "HXe6039f050644b99f6c51e798f80b86da",
  vol_depart_h24: "HXa9fc38ddec3ea9a24b6be20afa0bbd2d",
  train_depart_h24: "HX80aba1cf3f1eebbcd17317a9d5ff25cc",
  arrivee_veille_consolide: "HX15ca4aa16aebb2a406ed889e41fde065",
  vol_alerte_temps_reel: "HX42c43fd6e767d7212420b45de6e1d452",
} as const;

export type Lot2Template = keyof typeof LOT2_TEMPLATES;

function clean(value: string, max: number) {
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function given(value: string | null | undefined) {
  return (greetingGivenName(value) || "voyageur").slice(0, 40);
}

function mediaOk(path: string) {
  const mediaPath = path.trim();
  if (!mediaPath || mediaPath.includes("..") || /^https?:/i.test(mediaPath) || !mediaPath.endsWith(".pdf")) return "";
  return mediaPath;
}

function known(value: string, fallback: string, max: number) {
  return clean(value, max) || fallback;
}

/** Aperçu journal. Le corps réel est celui approuvé chez Meta. */
export function lot2Preview(name: Lot2Template, variables: Record<string, string>) {
  const lines =
    name === "carnet_pret"
      ? [`Bonjour ${variables["1"]},`, "", `Votre carnet pour ${variables["2"]} est prêt.`, `https://travelba.fr/v/${variables["3"]}`]
      : name === "vol_depart_h24"
        ? [
            `Bonjour ${variables["1"]},`,
            "",
            `Vol ${variables["2"]}, départ ${variables["3"]} de ${variables["4"]}.`,
            `Arrivée ${variables["5"]} à ${variables["6"]}.`,
            `Référence ${variables["7"]}. Le billet est joint.`,
          ]
        : name === "train_depart_h24"
          ? [
              `Bonjour ${variables["1"]},`,
              "",
              `Train ${variables["2"]}, départ ${variables["3"]} de ${variables["4"]}.`,
              `Arrivée ${variables["5"]} à ${variables["6"]}.`,
              `Référence ${variables["7"]}. Le billet est joint.`,
            ]
          : name === "arrivee_veille_consolide"
            ? [`Bonjour ${variables["1"]},`, "", `Demain, ${variables["2"]}.`, variables["3"], variables["4"], `https://travelba.fr/v/${variables["5"]}`]
            : [
                `Bonjour ${variables["1"]},`,
                "",
                `Vol ${variables["2"]} · ${variables["3"]}.`,
                `${variables["4"]}.`,
                `Horaire estimé : ${variables["5"]}.`,
                variables["6"],
              ];
  if (lines.some((line) => line == null || /undefined/.test(line))) return null;
  return [...lines, "", LOT2_SIGNATURE].join("\n");
}

export function carnetPretVariables(input: { firstName: string; destination: string; token: string }) {
  const token = clean(input.token, 16).toUpperCase();
  if (!isTripShareCode(token)) return null;
  return {
    "1": given(input.firstName),
    "2": known(input.destination, "votre séjour", 80),
    "3": token,
  };
}

export function volDepartH24Variables(input: {
  firstName: string;
  flight: string;
  departClock: string;
  departPlace: string;
  arrivePlace: string;
  arriveClock: string;
  reference: string;
  mediaPath: string;
}) {
  const mediaPath = mediaOk(input.mediaPath);
  const flight = clean(input.flight, 20);
  if (!flight || !mediaPath) return null;
  return {
    "1": given(input.firstName),
    "2": flight,
    "3": known(input.departClock, "indiquée sur le billet", 40),
    "4": known(input.departPlace, "aéroport de départ", 80),
    "5": known(input.arrivePlace, "aéroport d’arrivée", 80),
    "6": known(input.arriveClock, "indiquée sur le billet", 40),
    "7": known(input.reference, "indiquée sur le billet", 20),
    "8": mediaPath,
  };
}

export function trainDepartH24Variables(input: {
  firstName: string;
  train: string;
  departClock: string;
  departStation: string;
  arriveStation: string;
  arriveClock: string;
  reference: string;
  mediaPath: string;
}) {
  const mediaPath = mediaOk(input.mediaPath);
  const train = clean(input.train, 40);
  if (!train || !mediaPath) return null;
  return {
    "1": given(input.firstName),
    "2": train,
    "3": known(input.departClock, "indiquée sur le billet", 40),
    "4": known(input.departStation, "gare de départ", 80),
    "5": known(input.arriveStation, "gare d’arrivée", 80),
    "6": known(input.arriveClock, "indiquée sur le billet", 40),
    "7": known(input.reference, "indiquée sur le billet", 20),
    "8": mediaPath,
  };
}

export function arriveeVeilleVariables(input: {
  firstName: string;
  destination: string;
  hotelParagraph: string;
  practicalParagraph: string;
  token: string;
}) {
  const token = clean(input.token, 16).toUpperCase();
  const hotel = clean(input.hotelParagraph, 300);
  if (!hotel || !isTripShareCode(token)) return null;
  return {
    "1": given(input.firstName),
    "2": known(input.destination, "votre destination", 80),
    "3": hotel,
    "4": known(input.practicalParagraph, "Les informations pratiques sont dans votre carnet.", 300),
    "5": token,
  };
}

export function volAlerteVariables(input: {
  firstName: string;
  flight: string;
  route: string;
  reason: string;
  estimated: string;
  place: string;
}) {
  const flight = clean(input.flight, 20);
  const reason = clean(input.reason, 120);
  if (!flight || !reason) return null;
  return {
    "1": given(input.firstName),
    "2": flight,
    "3": known(input.route, "votre trajet", 80),
    "4": reason,
    "5": known(input.estimated, "horaire en cours de confirmation", 40),
    "6": known(input.place, "terminal et porte indiqués à l’aéroport", 60),
  };
}

export function lot2DefaultSid(name: Lot2Template) {
  return LOT2_DEFAULT_SIDS[name];
}

/**
 * SID à envoyer : base, puis variable, puis le SID soumis.
 * Tant que Meta n’a pas approuvé, rien ne part.
 */
export async function resolveLot2Sid(
  name: Lot2Template,
  resolveSid: (envName: string) => Promise<string | null> = (env) => resolveContentSid(env),
  approved: (sid: string) => Promise<boolean> = (sid) => whatsappContentApproved(sid)
) {
  const stored = ((await resolveSid(LOT2_TEMPLATES[name])) || "").trim();
  const env = productionOnlySecret(process.env[LOT2_TEMPLATES[name]]);
  const sid = (isContentSid(stored) && stored) || (isContentSid(env) && env) || LOT2_DEFAULT_SIDS[name];
  if (!isContentSid(sid)) return null;
  if (!(await approved(sid))) return null;
  return sid;
}

export function lot2LogicalKey(input: { bookingId: string; recipient: string; template: string; step: string }) {
  const phone = input.recipient.replace(/\D/g, "").slice(-12);
  return `lot2:${input.bookingId}:${phone}:${input.template}:${input.step}`.slice(0, 180);
}

export function hotelArrivalParagraph(input: {
  hotel: string;
  reservation: string;
  breakfast: string;
  precheckinUrl?: string;
}) {
  const hotel = clean(input.hotel, 80);
  if (!hotel) return "";
  const reservation = clean(input.reservation, 40);
  const breakfast = clean(input.breakfast, 40);
  const bits = [hotel];
  if (reservation) bits.push(`réservation ${reservation}`);
  if (breakfast) bits.push(`petit-déjeuner ${breakfast}`);
  let text = bits.join(", ");
  const url = (input.precheckinUrl || "").trim();
  if (/^https:\/\/[^\s]+$/i.test(url)) text += `. Pré-check-in : ${url}`;
  return text.slice(0, 300);
}

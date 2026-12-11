import { isDeletedAccountEmail } from "./account-deletion-copy";
import { loginEmailFromSearch } from "./login-email";
import { whatsappAddress } from "./whatsapp";

/** Domaine réservé (RFC 2606) : le message ne peut pas être acheminé. */
const PORTAL_AUTH_DOMAIN = "clients.travelba.invalid";

export type InviteCanal = "whatsapp" | "email" | "les_deux";
export type InviteDelivery = "email" | "whatsapp";

/**
 * Adresse Auth d’un client sans e-mail. Elle n’est pas écrite sur la fiche,
 * pas montrée, et pas une boîte que l’on peut joindre.
 */
export function portalAuthEmail(customerId: string) {
  return `acces+${customerId}@${PORTAL_AUTH_DOMAIN}`;
}

export function isPortalAuthEmail(email: string | null | undefined) {
  return new RegExp(
    `^acces\\+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@${PORTAL_AUTH_DOMAIN.replace(/\./g, "\\.")}$`,
    "i"
  ).test((email || "").trim());
}

/** E-mail que le client peut voir. L’adresse interne et un compte supprimé restent vides. */
export function clientFacingEmail(email: string | null | undefined) {
  const clean = (email || "").trim().toLowerCase();
  if (!clean || isPortalAuthEmail(clean) || isDeletedAccountEmail(clean)) return "";
  return clean;
}

export function redactPortalAuthEmail(message: string) {
  return message.replace(/acces\+[0-9a-f-]+@clients\.travelba\.invalid/gi, "adresse interne");
}

/** E-mail de `generateLink`. La fiche gagne ; sinon l’adresse du compte, y compris l’interne. */
export function accessLoginEmail(customerEmail: string | null | undefined, authEmail: string | null | undefined) {
  const fiche = clientFacingEmail(customerEmail);
  if (fiche) return fiche;
  const auth = (authEmail || "").trim().toLowerCase();
  if (!auth || isDeletedAccountEmail(auth)) return null;
  return loginEmailFromSearch(auth) || null;
}

export function parseInviteCanal(value: unknown): InviteCanal | null | "invalid" {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return "invalid";
  const canal = value.trim().toLowerCase();
  if (canal === "whatsapp" || canal === "email" || canal === "les_deux") return canal;
  return "invalid";
}

export type InviteChannelPlan = {
  canaux: InviteDelivery[];
  email: boolean;
  whatsapp: boolean;
  /** `fiche` : l’e-mail du client. `interne` : adresse Auth jamais montrée. */
  identite: "fiche" | "interne";
  erreur: string | null;
};

const NO_EMAIL = "Cette fiche n'a pas d'e-mail.";
const NO_PHONE = "Ajoutez un téléphone à la fiche : l’invitation part par WhatsApp.";
const NO_CONTACT = "Cette fiche n’a ni e-mail ni téléphone.";
const BOTH_NEEDS_EMAIL = "Cette fiche n’a pas d’e-mail. L’invitation peut partir par WhatsApp seul.";
const BOTH_NEEDS_PHONE = "Ajoutez un téléphone à la fiche pour envoyer aussi par WhatsApp.";

/**
 * Canaux d’une invitation.
 * Sans `canal`, une fiche avec e-mail garde le flux actuel (e-mail, WhatsApp si le téléphone est valide).
 * Sans e-mail, le téléphone suffit : WhatsApp seul.
 */
export function planInviteChannels(input: {
  email: string | null | undefined;
  phone: string | null | undefined;
  canal?: InviteCanal | null;
}): InviteChannelPlan {
  const hasEmail = Boolean(clientFacingEmail(input.email));
  const hasPhone = Boolean(whatsappAddress(input.phone));
  const canal = input.canal ?? null;
  const fail = (erreur: string): InviteChannelPlan => ({
    canaux: [],
    email: false,
    whatsapp: false,
    identite: "fiche",
    erreur,
  });

  if (canal === "email" && !hasEmail) return fail(NO_EMAIL);
  if (canal === "whatsapp" && !hasPhone) return fail(NO_PHONE);
  if (canal === "les_deux" && !hasEmail) return fail(BOTH_NEEDS_EMAIL);
  if (canal === "les_deux" && !hasPhone) return fail(BOTH_NEEDS_PHONE);
  if (!canal && !hasEmail && !hasPhone) return fail(NO_CONTACT);

  if (!hasEmail) {
    return { canaux: ["whatsapp"], email: false, whatsapp: true, identite: "interne", erreur: null };
  }
  if (canal === "whatsapp") {
    return { canaux: ["whatsapp"], email: false, whatsapp: true, identite: "fiche", erreur: null };
  }
  if (canal === "email") {
    return { canaux: ["email"], email: true, whatsapp: false, identite: "fiche", erreur: null };
  }
  return {
    canaux: hasPhone ? ["email", "whatsapp"] : ["email"],
    email: true,
    whatsapp: hasPhone,
    identite: "fiche",
    erreur: null,
  };
}

/** Texte d’aperçu : les canaux qui partent vraiment. */
export function invitePreviewMessage(canaux: InviteDelivery[], whatsappPret: boolean) {
  const email = canaux.includes("email");
  const whatsapp = canaux.includes("whatsapp");
  if (whatsapp && !whatsappPret && email) {
    return "L’invitation partira par e-mail. WhatsApp ne part pas : le modèle n’est pas configuré.";
  }
  if (whatsapp && !whatsappPret) {
    return "WhatsApp ne part pas : le modèle n’est pas configuré. Aucun e-mail ne part.";
  }
  if (email && whatsapp) return "L’invitation partira par e-mail et par WhatsApp.";
  if (whatsapp) return "L’invitation partira par WhatsApp seulement. Aucun e-mail ne part.";
  if (email) return "L’invitation partira par e-mail.";
  return "Aucun message ne part.";
}

export function inviteChannelsThatLeave(canaux: InviteDelivery[], whatsappPret: boolean): InviteDelivery[] {
  return canaux.filter((canal) => canal !== "whatsapp" || whatsappPret);
}

/** Refus du renvoi d’accès ou de l’annonce Hôtels, avant tout envoi. */
export function accessResendRefusal(input: {
  authUserId: string | null | undefined;
  loginEmail: string | null;
  phone: string | null | undefined;
  hotel: boolean;
  hotelEnabled?: boolean | null;
}): { code: string; message: string; httpStatus: number } | null {
  if (!input.authUserId) {
    return { code: "no_auth", message: "Invitez d’abord ce client.", httpStatus: 409 };
  }
  if (!input.loginEmail) {
    return { code: "no_email", message: "Ce client n’a pas d’e-mail.", httpStatus: 409 };
  }
  if (input.hotel && input.hotelEnabled !== true) {
    return { code: "disabled", message: "Activez d’abord l’accès Hôtels. Rien n’a été envoyé.", httpStatus: 409 };
  }
  if (!whatsappAddress(input.phone)) {
    return {
      code: "no_phone",
      message: input.hotel
        ? "Ajoutez un téléphone à la fiche : l’annonce part par WhatsApp."
        : "Ajoutez un téléphone à la fiche : les accès partent par WhatsApp.",
      httpStatus: 409,
    };
  }
  return null;
}

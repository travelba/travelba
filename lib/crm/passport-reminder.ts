import { formatDateFr } from "./dates";

export type PassportReminder = {
  id: string;
  customerId: string;
  piece: string;
  holder: string;
  firstName: string;
  expiresOn: string;
  phone: string | null;
  email: string | null;
  expired: boolean;
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("fr")
    .trim();
}

/** Texte français. Le prénom est celui du client. Rien n’est envoyé. */
export function passportReminderMessage(input: { firstName: string; holder: string; expiresOn: string }) {
  const first = input.firstName.trim();
  const hello = first ? `Bonjour ${first}` : "Bonjour";
  const holder = input.holder.trim();
  const own = !holder || (first && fold(holder).startsWith(fold(first)));
  const about = own ? "votre passeport" : `le passeport de ${holder}`;
  return `${hello}, ${about} expire le ${formatDateFr(input.expiresOn)}. Dites-nous si l’agence peut vous aider à le renouveler.`;
}

export function passportPhoneDigits(phone: string | null | undefined) {
  const digits = (phone || "").replace(/\D/g, "");
  return digits.length >= 8 ? digits : null;
}

/** Liens `wa.me` et `mailto:` préremplis. Absents si le canal manque. */
export function passportReminderLinks(row: Pick<PassportReminder, "firstName" | "holder" | "expiresOn" | "phone" | "email">) {
  const message = passportReminderMessage(row);
  const digits = passportPhoneDigits(row.phone);
  const email = (row.email || "").trim();
  return {
    message,
    whatsapp: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null,
    email: email
      ? `mailto:${email}?subject=${encodeURIComponent("Passeport à renouveler")}&body=${encodeURIComponent(message)}`
      : null,
  };
}

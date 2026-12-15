import { siteConfig } from "@/lib/site";
import { HOTEL_DESK_FROM } from "@/lib/crm/hotel-desk";
import { agencyCopyCc, tokenMailCc } from "@/lib/crm/outbound-mail";

/** Enveloppe Resend du courrier hôtel. Le bouton, le MCP et la chaîne autonome passent par ici. */
export type HotelDeskMailPayload = {
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  replyTo: string;
  headers?: Record<string, string>;
  attachments: { filename: string; content: Buffer }[];
};

export function hotelDeskSendPayload(mail: {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  attachments: { filename: string; content: Buffer }[];
  /** Le courrier porte un lien carte : jamais en copie de la boîte partagée de l’agence. */
  carriesCardLink?: boolean;
  /** In-Reply-To et References, pour répondre à un message précis. */
  headers?: Record<string, string>;
}): HotelDeskMailPayload {
  return {
    from: `${siteConfig.name} <${HOTEL_DESK_FROM}>`,
    to: mail.to,
    cc: mail.carriesCardLink ? tokenMailCc(mail.cc) : agencyCopyCc(mail.to, mail.cc),
    subject: mail.subject,
    text: mail.text,
    replyTo: HOTEL_DESK_FROM,
    headers: mail.headers,
    attachments: mail.attachments,
  };
}

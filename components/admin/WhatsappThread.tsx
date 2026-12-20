import Link from "next/link";
import { whatsappThreadHref } from "@/lib/crm/boite-tabs";
import { WhatsappInbox, type InboxProposal, type InboxTemplate } from "@/components/admin/WhatsappInbox";
import { foldThreads, sessionWindowOpen, type InboxMessage } from "@/lib/crm/whatsapp-inbox";

export type WhatsappThreadMessage = {
  id: string;
  direction: string;
  body: string;
  status: string | null;
  error?: string | null;
  created_at: string;
  booking_id?: string | null;
  template_key?: string | null;
  author_name?: string | null;
  media_path?: string | null;
  transcript?: string | null;
  tools?: string[] | null;
  phone?: string | null;
  concierge_mark?: string | null;
  payload?: unknown;
};

export type WhatsappThreadRequest = {
  id: string;
  kind: string;
  body: string;
  booking_id: string | null;
  message_id?: string | null;
  created_at: string;
};

export function WhatsappThread({
  messages,
  requests,
  bookings = [],
  phone = null,
  customerId = null,
  customerName = null,
  customerFirstName = null,
  bookingId = null,
  paused = false,
  pausedUntil = null,
  templates = [],
  proposals = [],
  previewBlocked = false,
  desk = null,
}: {
  messages: WhatsappThreadMessage[];
  requests: WhatsappThreadRequest[];
  bookings?: { id: string; reference: string }[];
  phone?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  /** Prénom de la fiche, pour l’aperçu du message libre. */
  customerFirstName?: string | null;
  bookingId?: string | null;
  paused?: boolean;
  /** Fin du verrou, heure ISO. Le bouton « Rendre au Concierge » lève la pause. */
  pausedUntil?: string | null;
  templates?: InboxTemplate[];
  proposals?: InboxProposal[];
  previewBlocked?: boolean;
  desk?: React.ReactNode;
}) {
  const stay = new Map(bookings.map((row) => [row.id, row.reference]));
  const requestByMessage = new Map(requests.filter((row) => row.message_id).map((row) => [row.message_id as string, row.id]));
  const inboxMessages: InboxMessage[] = messages.map((message) => ({
    id: message.id,
    phone: message.phone || phone,
    customerId,
    customerName,
    firstName: customerFirstName,
    bookingId: message.booking_id || null,
    bookingReference: message.booking_id ? stay.get(message.booking_id) || null : null,
    direction: message.direction === "inbound" ? "inbound" : "outbound",
    body: message.body,
    createdAt: message.created_at,
    status: message.status,
    error: message.error || null,
    templateKey: message.template_key || null,
    authorName: message.author_name || null,
    mediaPath: message.media_path || null,
    transcript: message.transcript || null,
    tools: message.tools || [],
    requestId: requestByMessage.get(message.id) || null,
    conciergeMark: message.concierge_mark === "good" || message.concierge_mark === "bad" ? message.concierge_mark : null,
  }));
  const key = phone || customerId || "fil";
  const threads = foldThreads(inboxMessages, {
    paused: paused && phone ? [phone] : [],
    pausedUntil: paused && phone && pausedUntil ? { [phone]: pausedUntil } : {},
    escalated: requests.length ? [key] : [],
  });
  const lastInbound = [...inboxMessages].filter((row) => row.direction === "inbound").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  if (!messages.length && !phone) {
    return <p className="text-sm text-[var(--color-ink-soft)]">Aucun message WhatsApp.</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--color-ink-soft)]">Même fil que la boîte WhatsApp.</p>
        {phone ? (
          <Link href={whatsappThreadHref(phone)} className="text-sm underline">
            Ouvrir dans la boîte
          </Link>
        ) : null}
      </div>
      {desk}
      <WhatsappInbox
        embedded
        threads={threads.length ? threads : [{
          key,
          phone,
          customerId,
          customerName,
          firstName: customerFirstName,
          prospect: !customerId,
          bookingId,
          bookingReference: null,
          lastBody: "",
          lastAt: "",
          unread: 0,
          status: paused ? "agency" : "robot",
          held: paused,
          pausedUntil: paused ? pausedUntil : null,
        }]}
        messages={inboxMessages}
        activeKey={threads[0]?.key || key}
        proposals={proposals}
        templates={templates}
        windowOpen={sessionWindowOpen(lastInbound?.createdAt || null, new Date())}
        previewBlocked={previewBlocked}
      />
    </div>
  );
}

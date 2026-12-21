"use client";

import Link from "next/link";
import { whatsappListHref, whatsappThreadHref } from "@/lib/crm/boite-tabs";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { useVisiblePoll } from "@/components/crm/useVisiblePoll";
import { PAGE_POLL_MS } from "@/lib/crm/page-poll";
import { ConciergeProposalDesk } from "@/components/admin/ConciergeProposalDesk";
import { WhatsappHoldButton, type HandoffResult } from "@/components/admin/WhatsappHoldButton";
import { composerFreePreview } from "@/lib/crm/free-message-copy";
import {
  adminReplyKind,
  closedWindowComposerLine,
  conciergePauseCaption,
  conversationBadge,
  deliveryCaption,
  filterThreads,
  isVoiceNotePath,
  latestInboundAt,
  messageSpeaker,
  messagesOldestFirst,
  parisStamp,
  speakerLabel,
  withFreeMessageChoice,
  type InboxFilter,
  type InboxMessage,
  type InboxThread,
} from "@/lib/crm/whatsapp-inbox";
import { askBrowserAlerts } from "@/lib/crm/browser-alert";
import { isHandoffNote } from "@/lib/crm/whatsapp-takeover";
import { VoiceNote } from "@/components/admin/VoiceNote";
import { WhatsappAttachment } from "@/components/admin/WhatsappAttachment";
import { isWhatsappAttachmentPath } from "@/lib/crm/whatsapp-attachment";
import { useChatScroll } from "@/lib/crm/use-chat-scroll";

export type InboxProposal = { id: string; draft: string };
export type InboxTemplate = { key: string; label: string };

const FILTERS: { id: InboxFilter; label: string }[] = [
  { id: "tous", label: "Tous" },
  { id: "non-lus", label: "Non lus" },
  { id: "a-approuver", label: "À approuver" },
  { id: "escalade", label: "Escaladés" },
  { id: "robot", label: "Le Concierge" },
  { id: "agence", label: "Agence" },
  { id: "prospects", label: "Prospects" },
];

export function WhatsappInbox({
  threads,
  messages,
  activeKey,
  proposals,
  templates,
  windowOpen,
  previewBlocked,
  embedded = false,
  initialFilter = "tous",
}: {
  threads: InboxThread[];
  messages: InboxMessage[];
  activeKey: string | null;
  proposals: InboxProposal[];
  templates: InboxTemplate[];
  windowOpen: boolean;
  previewBlocked: boolean;
  embedded?: boolean;
  /** `?filtre=` de la Boîte : le filtre à l’ouverture. */
  initialFilter?: InboxFilter;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [body, setBody] = useState("");
  const [template, setTemplate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const visible = useMemo(() => filterThreads(threads, { query, filter }), [threads, query, filter]);
  const active = threads.find((thread) => thread.key === activeKey) || null;
  const serverHeld = Boolean(active && (active.held ?? active.status === "agency"));
  const [localHold, setLocalHold] = useState<{ key: string; held: boolean; seenServer: boolean; notes: InboxMessage[] } | null>(null);
  const liveHold = localHold && localHold.key === (active?.key || "") && localHold.seenServer === serverHeld ? localHold : null;
  const held = liveHold ? liveHold.held : serverHeld;
  const notes = liveHold?.notes || [];
  const ordered = messagesOldestFirst([
    ...messages,
    ...notes.filter((note) => !messages.some((row) => row.templateKey === "systeme" && row.body === note.body)),
  ]);
  const [chatLog, pinChatToLatest] = useChatScroll(activeKey, ordered[ordered.length - 1]?.id || null, ordered.length);

  useVisiblePoll(() => router.refresh(), PAGE_POLL_MS.whatsappInbox, !embedded);

  async function post(payload: Record<string, unknown>, options?: { keepDraft?: boolean }) {
    setBusy(true);
    setNote("");
    const response = await fetch("/api/admin/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => null)) as { error?: string; apercu?: boolean } | null;
    setBusy(false);
    if (!response.ok) {
      setNote(data?.error || "L’envoi n’a pas abouti.");
      return false;
    }
    if (data?.apercu) {
      setNote("Rien n’a été envoyé.");
      return false;
    }
    if (!options?.keepDraft) setBody("");
    router.refresh();
    return true;
  }

  async function send() {
    if (!active?.phone) return;
    const file = (document.getElementById("wa-file") as HTMLInputElement | null)?.files?.[0];
    let mediaName: string | null = null;
    let mediaType: string | null = null;
    let mediaBase64: string | null = null;
    if (file) {
      mediaName = file.name;
      mediaType = file.type;
      mediaBase64 = await fileToBase64(file);
    }
    const kind = adminReplyKind({ windowOpen, template });
    if (kind === "libre" && file) {
      setNote("Hors fenêtre, la pièce jointe ne part pas avec le message libre. Envoyez le texte, ou déposez la pièce sur le dossier.");
      return;
    }
    if (kind === "libre" && !active.customerId && !active.bookingId) {
      setNote("Le message libre a besoin de la fiche du client.");
      return;
    }
    const ok = await post({
      action: "reply",
      phone: active.phone,
      customerId: active.customerId,
      bookingId: active.bookingId,
      body,
      template: kind === "sejour" ? template : "",
      confirmer: kind === "libre",
      mediaName: kind === "libre" ? null : mediaName,
      mediaType: kind === "libre" ? null : mediaType,
      mediaBase64: kind === "libre" ? null : mediaBase64,
    });
    if (ok) {
      const input = document.getElementById("wa-file") as HTMLInputElement | null;
      if (input) input.value = "";
      setNote(previewBlocked ? "Aperçu : rien n’est parti." : "Message envoyé. Le Concierge est en pause.");
      pinChatToLatest();
    }
  }

  return (
    <div className={embedded ? "" : "grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]"}>
      {embedded ? null : (
        <aside className={`rounded-3xl border border-[var(--border)] bg-white ${active ? "max-lg:hidden" : ""}`}>
          <div className="space-y-3 border-b border-[var(--border)] p-3">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom, téléphone, dossier"
              className="w-full rounded-full border border-[var(--border)] px-3 py-2 text-sm"
              aria-label="Rechercher une conversation"
            />
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`rounded-full px-2.5 py-1 text-xs ${filter === item.id ? "bg-[#0B192C] text-white" : "bg-[#f4efe6] text-[#0B192C]"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <ul className="max-h-[70vh] overflow-y-auto">
            {visible.map((thread) => (
              <li key={thread.key}>
                <Link
                  href={whatsappThreadHref(thread.key)}
                  className={`block border-b border-[var(--border)] px-3 py-3 ${thread.key === activeKey ? "bg-[#f7f1e6]" : ""}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-[#0B192C]">
                      {thread.customerName || thread.phone || "Numéro inconnu"}
                    </span>
                    {thread.unread > 0 ? (
                      <span className="rounded-full bg-[#C5A880] px-1.5 text-[10px] text-[#0B192C]">{thread.unread}</span>
                    ) : null}
                  </span>
                  <span className="mt-1 block truncate text-xs text-[var(--color-ink-soft)]">{thread.lastBody}</span>
                  <span className="mt-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-[#8a7350]">
                    <span>
                      {conversationBadge(thread.status, Boolean(thread.held ?? thread.status === "agency"))}
                      {thread.prospect ? " · Prospect" : ""}
                    </span>
                    <span>{thread.bookingReference || parisStamp(thread.lastAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
            {visible.length ? null : <li className="p-4 text-sm text-[var(--color-ink-soft)]">Aucune conversation.</li>}
          </ul>
        </aside>
      )}

      <section className={`flex h-[calc(100dvh-9rem)] min-h-[24rem] flex-col rounded-3xl border border-[var(--border)] bg-[#efe7da] ${!embedded && !active ? "max-lg:hidden" : ""}`}>
        {active ? (
          <header
            className={`flex shrink-0 flex-col gap-2 rounded-t-3xl bg-[#0B192C] px-3 py-2 text-white ${
              embedded ? "" : "sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-30 lg:static lg:top-auto lg:z-auto"
            }`}
          >
            {embedded ? null : (
              <Link
                href={whatsappListHref(filter)}
                className="inline-flex min-h-11 w-fit items-center gap-0.5 rounded-full bg-white/15 pl-1 pr-3 text-sm font-medium lg:hidden"
                aria-label="Retour aux conversations"
              >
                <Icon name="chevron_left" className="h-6 w-6" />
                Retour
              </Link>
            )}
            <div className="min-w-0">
              <p className="truncate text-base font-semibold leading-tight">{active.customerName || active.phone}</p>
              <p className="truncate text-xs text-[#C5A880]">
                {conversationBadge(active.status, held)}
                {held && active.pausedUntil ? ` · ${conciergePauseCaption(active.pausedUntil)}` : ""}
                {active.bookingReference ? ` · ${active.bookingReference}` : ""}
                {active.customerId ? "" : " · Prospect"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {active.customerId ? (
                <Link className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3" href={`/admin/clients/${active.customerId}`}>
                  Fiche
                </Link>
              ) : null}
              {active.bookingId ? (
                <Link className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3" href={`/admin/reservations/${active.bookingId}?onglet=whatsapp`}>
                  Séjour
                </Link>
              ) : null}
              {active.phone ? (
                <WhatsappHoldButton
                  phone={active.phone}
                  customerId={active.customerId}
                  held={held}
                  className="inline-flex min-h-11 items-center rounded-full bg-[#C5A880] px-4 text-sm font-medium text-[#0B192C] disabled:opacity-60"
                  onResult={(result) => applyHandoff(active, result, serverHeld, setLocalHold, () => router.refresh())}
                />
              ) : null}
            </div>
          </header>
        ) : (
          <p className="p-6 text-sm text-[var(--color-ink-soft)]">Choisissez une conversation.</p>
        )}

        <div ref={chatLog} data-chat-log="" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-4">
          {ordered.map((message) => {
            if (isHandoffNote(message)) {
              return (
                <p key={message.id} role="status" className="text-center text-xs font-medium text-[#8a7350]">
                  {message.body}
                </p>
              );
            }
            const speaker = messageSpeaker(message);
            const mine = speaker !== "client";
            const voice = isVoiceNotePath(message.mediaPath);
            return (
              <article key={message.id} id={`m-${message.id}`} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm ${voice ? "w-[min(100%,20rem)]" : ""} ${
                    message.requestId
                      ? "border border-[#C5A880] bg-white"
                      : speaker === "client"
                        ? "bg-white text-[#0B192C]"
                        : speaker === "agency"
                          ? "bg-[#0B192C] text-white"
                          : "bg-[#f7f1e6] text-[#0B192C]"
                  }`}
                >
                  <p className="mb-1 text-[10px] uppercase tracking-wide text-[#C5A880]">
                    {speakerLabel(speaker, message.authorName)}
                    {speaker === "robot" ? " · robot" : ""}
                  </p>
                  {voice && message.mediaPath ? (
                    <VoiceNote path={message.mediaPath} text={message.body} />
                  ) : (
                    <p className="whitespace-pre-wrap">{message.body}</p>
                  )}
                  {!voice && isWhatsappAttachmentPath(message.mediaPath) && message.mediaPath ? (
                    <WhatsappAttachment path={message.mediaPath} tone={speaker === "agency" ? "dark" : "light"} />
                  ) : null}
                  {message.tools.length ? (
                    <p className="mt-2 text-[10px] uppercase tracking-wide opacity-70">Outils : {message.tools.join(", ")}</p>
                  ) : null}
                  <p className={`mt-1 text-[10px] ${mine && speaker === "agency" ? "text-white/70" : "text-[var(--color-ink-soft)]"}`}>
                    {parisStamp(message.createdAt)}
                    {deliveryCaption(message.status, message.error) ? ` · ${deliveryCaption(message.status, message.error)}` : ""}
                    {message.requestId ? " · Demande ouverte" : ""}
                  </p>
                  {message.requestId ? (
                    <button
                      type="button"
                      className="mt-2 rounded-full bg-[#0B192C] px-2 py-1 text-[10px] text-white"
                      onClick={() => void post({ action: "done", requestId: message.requestId })}
                    >
                      Marquer traitée
                    </button>
                  ) : null}
                  {speaker === "robot" ? (
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        className={`text-[10px] underline ${message.conciergeMark === "good" ? "font-bold text-[#0B192C]" : ""}`}
                        aria-pressed={message.conciergeMark === "good"}
                        disabled={busy}
                        onClick={() =>
                          void post(
                            { action: "mark", messageId: message.id, mark: message.conciergeMark === "good" ? "clear" : "good" },
                            { keepDraft: true }
                          )
                        }
                      >
                        Bien
                      </button>
                      <button
                        type="button"
                        className={`text-[10px] underline ${message.conciergeMark === "bad" ? "font-bold text-[#0B192C]" : ""}`}
                        aria-pressed={message.conciergeMark === "bad"}
                        disabled={busy}
                        onClick={() =>
                          void post(
                            { action: "mark", messageId: message.id, mark: message.conciergeMark === "bad" ? "clear" : "bad" },
                            { keepDraft: true }
                          )
                        }
                      >
                        À revoir
                      </button>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>

        {active?.prospect && active.phone ? (
          <form
            className="mx-3 mb-2 flex flex-wrap items-end gap-2 rounded-2xl bg-white p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void post({ action: "create-client", phone: active.phone, firstName, lastName });
            }}
          >
            <p className="w-full text-xs text-[var(--color-ink-soft)]">Prospect. La fiche est créée sans invitation.</p>
            <input value={firstName} onChange={(event) => setFirstName(event.target.value)} placeholder="Prénom" className="rounded-full border px-3 py-1.5 text-sm" required />
            <input value={lastName} onChange={(event) => setLastName(event.target.value)} placeholder="Nom" className="rounded-full border px-3 py-1.5 text-sm" required />
            <button type="submit" className="admin-af-btn rounded-full px-3 py-1.5 text-sm" disabled={busy}>
              Créer la fiche
            </button>
          </form>
        ) : null}

        {proposals.map((proposal) => (
          <div key={proposal.id} className="mx-3 mb-2 rounded-2xl bg-white p-3">
            <p className="text-xs uppercase tracking-wide text-[#8a7350]">Proposition du Concierge</p>
            <ConciergeProposalDesk id={proposal.id} draft={proposal.draft} />
          </div>
        ))}

        {active?.phone ? (
          <form
            className="m-3 rounded-2xl bg-white p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <ClosedWindowFields
              windowOpen={windowOpen}
              lastInboundAt={latestInboundAt(messages)}
              template={template}
              templates={templates}
              body={body}
              firstName={active.firstName || active.customerName}
              previewBlocked={previewBlocked}
              busy={busy}
              onTemplate={setTemplate}
              onBody={setBody}
            />
            {note ? <p className="mt-2 text-sm text-[#0B192C]">{note}</p> : null}
          </form>
        ) : null}
      </section>
    </div>
  );
}

function ClosedWindowFields({
  windowOpen,
  lastInboundAt,
  template,
  templates,
  body,
  firstName,
  previewBlocked,
  busy,
  onTemplate,
  onBody,
}: {
  windowOpen: boolean;
  lastInboundAt: string | null;
  template: string;
  templates: InboxTemplate[];
  body: string;
  firstName: string | null;
  previewBlocked: boolean;
  busy: boolean;
  onTemplate: (value: string) => void;
  onBody: (value: string) => void;
}) {
  const stay = adminReplyKind({ windowOpen, template }) === "sejour";
  const choices = withFreeMessageChoice(templates);
  const preview = composerFreePreview({ windowOpen, template, text: body, firstName });
  return (
    <>
      <p className="mb-2 text-xs text-[var(--color-ink-soft)]">
        {windowOpen ? "Fenêtre de 24 h ouverte : texte libre." : closedWindowComposerLine(lastInboundAt, !stay)}
        {previewBlocked ? " Aperçu : l’envoi est coupé." : ""}
      </p>
      {windowOpen ? null : (
        <select
          value={template}
          onChange={(event) => onTemplate(event.target.value)}
          className="mb-2 w-full rounded-full border px-3 py-2 text-sm"
          aria-label="Modèle approuvé"
        >
          <option value="">Choisir un modèle</option>
          {choices.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
      )}
      <textarea
        value={body}
        onChange={(event) => onBody(event.target.value)}
        rows={3}
        placeholder={windowOpen ? "Écrire au client" : "Texte libre hors fenêtre"}
        disabled={stay}
        className="w-full rounded-2xl border border-[var(--border)] px-3 py-2 text-sm disabled:bg-[#f6f3ee]"
      />
      {preview.texte ? (
        <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[#f7f1e6] px-3 py-2" role="status" aria-live="polite">
          <p className="text-[10px] uppercase tracking-wide text-[#8a7350]">Le client recevra</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-[#0B192C]">{preview.texte}</p>
        </div>
      ) : null}
      {preview.erreur ? (
        <p className="mt-2 text-sm text-[#0B192C]" role="alert">
          {preview.erreur}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <input id="wa-file" type="file" accept="image/*,application/pdf" className="text-xs" aria-label="Pièce jointe" />
        <button
          type="submit"
          className="admin-af-btn admin-tap rounded-full px-4 py-2 text-sm"
          disabled={busy || previewBlocked || (preview.libre && !preview.texte)}
        >
          Envoyer
        </button>
      </div>
    </>
  );
}

function applyHandoff(
  active: InboxThread,
  result: HandoffResult,
  seenServer: boolean,
  setLocalHold: (value: { key: string; held: boolean; seenServer: boolean; notes: InboxMessage[] }) => void,
  refresh: () => void
) {
  const note: InboxMessage | null =
    result.line && result.at
      ? {
          id: `handoff-${result.at}`,
          phone: active.phone,
          customerId: active.customerId,
          customerName: active.customerName,
          bookingId: active.bookingId,
          bookingReference: active.bookingReference,
          direction: "outbound",
          body: result.line,
          createdAt: result.at,
          status: "sent",
          templateKey: "systeme",
          authorName: null,
          mediaPath: null,
          tools: [],
          requestId: null,
        }
      : null;
  setLocalHold({
    key: active.key,
    held: result.status === "agency",
    seenServer,
    notes: note ? [note] : [],
  });
  refresh();
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function askWhatsappNotifications() {
  askBrowserAlerts();
}

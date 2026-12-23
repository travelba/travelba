import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { InboxMessage, InboxThread } from "./whatsapp-inbox";

const nodeRequire = createRequire(import.meta.url);
const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
const load = Module._load;
Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
  if (request === "next/navigation") {
    return {
      useRouter: () => ({ refresh() {}, push() {} }),
      usePathname: () => "/admin",
    };
  }
  return load.call(this, request, parent, isMain);
};

const dockModule = import("../../components/admin/WhatsappDock");

const threads: InboxThread[] = [
  {
    key: "+33601020304",
    phone: "+33601020304",
    customerId: "client-camille",
    customerName: "Camille Martin",
    prospect: false,
    bookingId: "sejour-exemple",
    bookingReference: "TB-EXEMPLE",
    lastBody: "Le transfert est confirmé.",
    lastAt: "2026-10-20T10:20:00Z",
    unread: 0,
    status: "agency",
  },
  {
    key: "+33611111111",
    phone: "+33611111111",
    customerId: null,
    customerName: null,
    prospect: true,
    bookingId: null,
    bookingReference: null,
    lastBody: "Lisbonne",
    lastAt: "2026-10-20T10:05:00Z",
    unread: 1,
    status: "robot",
  },
];

const message: InboxMessage = {
  id: "m1",
  phone: "+33601020304",
  customerId: "client-camille",
  customerName: "Camille Martin",
  bookingId: "sejour-exemple",
  bookingReference: "TB-EXEMPLE",
  direction: "inbound",
  body: "Bonjour",
  createdAt: "2026-10-20T08:12:00Z",
  status: "received",
  templateKey: null,
  authorName: null,
  mediaPath: null,
  tools: [],
  requestId: null,
};

function render(props: Record<string, unknown>) {
  return dockModule.then(({ WhatsappDock }) =>
    renderToStaticMarkup(
      createElement(WhatsappDock, {
        threads,
        templates: [],
        previewBlocked: true,
        live: false,
        persist: false,
        messagesByKey: { "+33601020304": [message] },
        ...props,
      })
    )
  );
}

test("le fil ouvert sur téléphone a Retour et Fermer au-dessus du chrome, le bureau garde sa croix", async () => {
  const html = await render({
    initialPanelOpen: true,
    initialTabs: [{ key: "+33601020304", expanded: true }],
  });
  assert.match(html, /aria-label="Discussion avec Camille Martin"/);
  assert.match(html, /data-dock-sheet="conversation"/);
  const at = html.indexOf('data-dock-sheet="conversation"');
  const sheet = html.slice(at, at + 500);
  assert.match(sheet, /z-\[70\]/);
  assert.doesNotMatch(sheet, /\bz-40\b/);
  assert.match(html, /aria-label="Retour"/);
  assert.match(html, />Retour</);
  assert.match(html, /aria-label="Fermer Camille Martin"/);
  assert.doesNotMatch(html, /aria-label="Réduire Camille Martin"/);
  assert.match(html, /h-11 w-11/);
  assert.match(html, /min-h-11 w-full/);
  assert.match(html, /safe-area-inset-top/);
  assert.match(html, /safe-area-inset-bottom/);
  assert.match(html, /lg:hidden/);
  assert.match(html, /Rendre au Concierge/);
  assert.match(html, /Camille Martin/);
  assert.match(html, /px-1 text-xs text-white\/70/);
  assert.doesNotMatch(html, /max-h-\[70vh\]/);
  assert.match(html, />Replier</);
});

test("la liste téléphone est une feuille plein écran avec Fermer", async () => {
  const html = await render({ initialDrawer: true });
  assert.match(html, /aria-label="Discussions WhatsApp"/);
  assert.match(html, /aria-label="Fermer les discussions"/);
  assert.match(html, /data-dock-sheet="list"/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /z-\[70\]/);
  assert.match(html, /h-11 w-11/);
  assert.match(html, /safe-area-inset-top/);
  assert.doesNotMatch(html, /w-\[min\(100%,22rem\)\]/);
});

test("le fil téléphone joue la note sans la charger avant le clic", async () => {
  const html = await render({
    initialPanelOpen: true,
    initialTabs: [{ key: "+33601020304", expanded: true }],
    messagesByKey: {
      "+33601020304": [
        {
          ...message,
          body: "Note vocale : La vue est belle",
          mediaPath: "customers/client-camille/whatsapp/note.wav",
        },
      ],
    },
  });
  assert.match(html, /<audio[^>]*preload="none"/);
  assert.match(html, /playsinline/i);
  assert.match(html, /La vue est belle/);
  assert.match(html, /\/api\/files\?path=/);
  assert.match(html, /w-\[min\(100%,20rem\)\]/);
});

test("le fil du quai montre le plus ancien en haut, téléphone et bureau", async () => {
  const html = await render({
    initialPanelOpen: true,
    initialTabs: [{ key: "+33601020304", expanded: true }],
    messagesByKey: {
      "+33601020304": [
        { ...message, id: "old", createdAt: "2026-10-20T08:12:00Z", body: "Message ancien du client" },
        { ...message, id: "new", createdAt: "2026-10-20T10:20:00Z", direction: "outbound", body: "Message récent de l’agence", status: "delivered", templateKey: "staff", authorName: "Victoria" },
      ],
    },
  });
  assert.match(html, /data-chat-log/);
  assert.ok(html.indexOf("Message ancien du client") < html.indexOf("Message récent de l’agence"));
});

test("Fiche, Dossier et Fil complet ont une adresse, et Dossier disparaît sans séjour", async () => {
  const html = await render({
    initialPanelOpen: true,
    initialTabs: [{ key: "+33601020304", expanded: true }],
  });
  assert.match(html, /href="\/admin\/clients\/client-camille"/);
  assert.match(html, /href="\/admin\/reservations\/sejour-exemple\?tab=client"/);
  assert.match(html, /href="\/admin\/boite\?onglet=whatsapp&amp;fil=%2B33601020304"/);
  assert.doesNotMatch(html, /onglet=whatsapp"/);
  const prospect = await render({
    initialPanelOpen: true,
    initialTabs: [{ key: "+33611111111", expanded: true }],
  });
  assert.match(prospect, /Fil complet/);
  assert.doesNotMatch(prospect, />Fiche</);
  assert.doesNotMatch(prospect, />Dossier</);
});

test("la bulle affiche les non-lus et reste au-dessus de la barre", async () => {
  const html = await render({});
  assert.match(html, /aria-label="Discussions WhatsApp, 1 non lu"/);
  assert.match(html, /bottom-\[calc\(4\.75rem\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(html, /lg:hidden/);
});


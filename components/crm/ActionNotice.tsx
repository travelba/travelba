"use client";

import { useSyncExternalStore } from "react";

export type ActionNoticeTone = "ok" | "error";

type ActionNoticeItem = { id: number; tone: ActionNoticeTone; text: string };

let seq = 0;
let items: ActionNoticeItem[] = [];
const listeners = new Set<() => void>();

function publish(next: ActionNoticeItem[]) {
  items = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  return items;
}

/** Bandeau sobre, marine ou champagne. Disparaît seul. Aucun envoi. */
export function pushActionNotice(tone: ActionNoticeTone, text: string) {
  const id = ++seq;
  const textShown = text.trim();
  if (!textShown) return;
  publish([...items.slice(-2), { id, tone, text: textShown }]);
  window.setTimeout(() => {
    publish(items.filter((item) => item.id !== id));
  }, 4200);
}

export function ActionNoticeHost() {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!list.length) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[80] flex flex-col items-center gap-2 px-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-6"
      aria-live="polite"
    >
      {list.map((item) => (
        <p
          key={item.id}
          role="status"
          className={`admin-toast-in pointer-events-auto max-w-sm rounded-2xl px-4 py-3 text-sm font-semibold shadow-[0_12px_32px_rgba(11,25,44,0.18)] ring-1 ring-[#C5A880] ${
            item.tone === "error" ? "bg-[#0B192C] text-[#f6efe2]" : "bg-[#f6efe2] text-[#0B192C]"
          }`}
        >
          {item.text}
        </p>
      ))}
    </div>
  );
}

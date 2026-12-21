"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

const SLACK = 48;

/** L’agent est encore en bas du fil, à quelques pixels près. */
export function chatNearLatest(node: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  return node.scrollHeight - node.scrollTop - node.clientHeight <= SLACK;
}

/** Colle le fil au dernier message à l’ouverture, puis après un envoi. */
export function useChatScroll(threadKey: string | null, lastMessageId: string | null, messageCount: number) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const seenKey = useRef<string | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !threadKey) return;
    if (seenKey.current !== threadKey) {
      seenKey.current = threadKey;
      stick.current = true;
    }
    if (!stick.current) return;
    node.scrollTop = node.scrollHeight;
  }, [threadKey, lastMessageId, messageCount]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const onScroll = () => {
      stick.current = chatNearLatest(node);
    };
    const keepLatest = () => {
      if (stick.current) node.scrollTop = node.scrollHeight;
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(keepLatest);
    observer.observe(node);
    return () => {
      node.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [threadKey, messageCount]);

  function pinToLatest() {
    stick.current = true;
    const node = ref.current;
    if (node) node.scrollTop = node.scrollHeight;
  }

  return [ref, pinToLatest] as const;
}

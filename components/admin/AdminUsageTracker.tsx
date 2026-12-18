"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  CLICK_SELECTOR,
  USAGE_ENDPOINT,
  USAGE_FLUSH_AT,
  USAGE_FLUSH_MS,
  controlFallback,
  controlLabel,
  deviceFromWidth,
  normalizeAdminRoute,
  zoneFromLandmarks,
  type UsageEvent,
} from "@/lib/crm/ui-usage";

const SKIP_SELECTOR = "input, textarea, select, option, [contenteditable], [role='textbox']";

let queue: UsageEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let lastPath = "";

function screen() {
  const width = Math.max(0, Math.min(8192, Math.round(window.innerWidth || 0)));
  const touch = window.matchMedia?.("(pointer: coarse)")?.matches === true;
  const nav = navigator as Navigator & { standalone?: boolean };
  const standalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches === true || nav.standalone === true;
  return { device: deviceFromWidth(width), width, touch, standalone };
}

function deliver(body: string) {
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(USAGE_ENDPOINT, blob)) return;
    }
  } catch {
    /* on tente l’envoi de secours */
  }
  try {
    void fetch(USAGE_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  } catch {
    /* réseau avalé */
  }
}

function flush() {
  if (!queue.length) return;
  const events = queue.slice(0, 50);
  queue = queue.slice(events.length);
  deliver(
    JSON.stringify({
      events: events.map((event) => ({
        kind: event.kind,
        route: event.route,
        target: event.target,
        zone: event.zone,
        device: event.device,
        width: event.width,
        touch: event.touch,
        standalone: event.standalone,
      })),
    })
  );
  if (queue.length) flush();
}

function enqueue(event: UsageEvent) {
  queue.push(event);
  if (queue.length >= USAGE_FLUSH_AT) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    flush();
    return;
  }
  if (timer == null) {
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, USAGE_FLUSH_MS);
  }
}

function landmark(el: Element, selector: string) {
  return Boolean(el.closest(selector));
}

function clickEvent(el: HTMLElement, route: string): UsageEvent {
  const tracked = el.closest("[data-track]")?.getAttribute("data-track") || el.getAttribute("data-track");
  const fallback = controlFallback({
    tag: el.tagName,
    role: el.getAttribute("role"),
    href: el.getAttribute("href"),
    inList: landmark(el, "tr, li, [role='row'], [role='option'], [role='listitem']"),
  });
  const zone = zoneFromLandmarks({
    dataZone: el.closest("[data-zone]")?.getAttribute("data-zone") || null,
    dialog: landmark(el, "[role='dialog'], dialog"),
    navigation: landmark(el, "nav, [role='navigation']"),
    header: landmark(el, "header, [role='banner']"),
    aside: landmark(el, "aside, [role='complementary']"),
    form: landmark(el, "form"),
    main: landmark(el, "main, [role='main']"),
  });
  return {
    kind: "ui_click",
    route,
    target: controlLabel({
      dataTrack: tracked,
      ariaLabel: el.getAttribute("aria-label"),
      title: el.getAttribute("title"),
      text: tracked ? null : el.textContent,
      fallback,
    }),
    zone,
    ...screen(),
    n: 1,
  };
}

/** Une seule fois dans le layout agence, quand un membre est connecté. */
export function AdminUsageTracker() {
  const pathname = usePathname();

  useEffect(() => {
    const path = pathname || "";
    if (!path || path === lastPath) return;
    lastPath = path;
    const route = normalizeAdminRoute(path);
    if (!route) return;
    enqueue({ kind: "ui_page", route, target: "page", zone: "page", ...screen(), n: 1 });
  }, [pathname]);

  useEffect(() => {
    const onClick = (event: Event) => {
      const node = event.target;
      if (!(node instanceof Element)) return;
      if (node.closest(SKIP_SELECTOR)) return;
      const el = node.closest(CLICK_SELECTOR);
      if (!(el instanceof HTMLElement)) return;
      const route = normalizeAdminRoute(window.location.pathname);
      if (!route) return;
      enqueue(clickEvent(el, route));
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onPageHide = () => flush();
    document.addEventListener("click", onClick, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      flush();
    };
  }, []);

  return null;
}

"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { placeAnchoredMenu, type AnchoredMenuBox } from "@/lib/crm/anchored-menu";
import { useIsClient } from "@/lib/crm/use-is-client";

function sameBox(a: AnchoredMenuBox | null, b: AnchoredMenuBox) {
  return a !== null && a.top === b.top && a.left === b.left && a.width === b.width && a.maxHeight === b.maxHeight;
}

/**
 * Bouton « … » dont le panneau reste dans la fenêtre.
 * Ancré au bord droit du bouton, puis décalé ou rétréci (max `calc(100vw - 16px)`)
 * pour qu’aucun libellé ne soit coupé. Le portail sort du `overflow-x: clip` de l’admin.
 */
export function AnchoredMenu({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const mounted = useIsClient();
  const [box, setBox] = useState<AnchoredMenuBox | null>(null);

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    function place() {
      const button = buttonRef.current;
      const panel = panelRef.current;
      if (!button || !panel) return;
      const rect = button.getBoundingClientRect();
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const draft = placeAnchoredMenu(rect, viewport, 0);
      panel.style.width = `${draft.width}px`;
      const next = placeAnchoredMenu(rect, viewport, panel.scrollHeight);
      setBox((prev) => (sameBox(prev, next) ? prev : next));
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, mounted]);

  return (
    <div className="relative" data-dossier-menu>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-label="Autres actions du dossier"
        onClick={onToggle}
        className="admin-tap inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-white text-sm font-bold text-[var(--admin-navy)] lg:h-10 lg:w-10"
      >
        …
      </button>
      {open && mounted
        ? createPortal(
            <div
              ref={panelRef}
              data-dossier-menu
              style={{
                position: "fixed",
                top: box?.top ?? 0,
                left: box?.left ?? 0,
                width: box?.width,
                maxWidth: "calc(100vw - 16px)",
                maxHeight: box?.maxHeight,
                visibility: box ? "visible" : "hidden",
              }}
              className="admin-portal z-[60] overflow-x-hidden overflow-y-auto"
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

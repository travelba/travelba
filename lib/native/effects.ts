import { isIosNativeApp } from "@/lib/native/detect";
import { hasNativeFeature, portalPlugin, type HapticKind } from "@/lib/native/portal";

/** Retour haptique discret. Rien sur le site ou sur un binaire sans la fonction. */
export async function haptic(kind: HapticKind = "light") {
  if (!isIosNativeApp() || !(await hasNativeFeature("haptics"))) return;
  try {
    const plugin = await portalPlugin();
    await plugin.haptic({ kind });
  } catch {
    /* pas de vibration */
  }
}

function reducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

const TAP_TARGET = "button, [role='button'], [role='tab'], nav a, a[data-card-control], input[type='checkbox'], input[type='radio']";

/** Une légère pression sous le doigt pour les boutons et les onglets. */
export function installTapHaptics() {
  let last = 0;
  document.addEventListener(
    "click",
    (event) => {
      const target = (event.target as Element | null)?.closest?.(TAP_TARGET);
      if (!target || (target as HTMLButtonElement).disabled) return;
      const now = Date.now();
      if (now - last < 120) return;
      last = now;
      void haptic(target.matches("input, [role='tab'], nav a") ? "selection" : "light");
    },
    { capture: true, passive: true }
  );
}

/** Le contenu glisse doucement à chaque changement d’écran, comme une vue native. */
export function animateRouteChange() {
  if (reducedMotion()) return;
  const main = document.querySelector("main");
  if (!main || typeof main.animate !== "function") return;
  main.animate(
    [
      { opacity: 0.001, transform: "translate3d(14px,0,0)" },
      { opacity: 1, transform: "translate3d(0,0,0)" },
    ],
    { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" }
  );
}

/** Confettis or, ivoire et marine, deux secondes et demie. Toile retirée ensuite. */
export function celebrate() {
  if (reducedMotion()) return;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:90";
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.remove();
    return;
  }
  const colors = ["#C5A880", "#E4D3B3", "#0B192C", "#FAF9F6", "#9E7E51"];
  const width = canvas.width;
  const height = canvas.height;
  const pieces = Array.from({ length: 140 }, (_, index) => ({
    x: width / 2 + (Math.random() - 0.5) * width * 0.25,
    y: height * 0.32,
    vx: (Math.random() - 0.5) * 16 * ratio,
    vy: (-8 - Math.random() * 10) * ratio,
    size: (5 + Math.random() * 6) * ratio,
    spin: Math.random() * Math.PI,
    turn: (Math.random() - 0.5) * 0.3,
    color: colors[index % colors.length],
  }));
  const started = performance.now();
  const frame = (time: number) => {
    const elapsed = time - started;
    ctx.clearRect(0, 0, width, height);
    const fade = elapsed > 1900 ? Math.max(0, 1 - (elapsed - 1900) / 600) : 1;
    for (const piece of pieces) {
      piece.vy += 0.32 * ratio;
      piece.vx *= 0.985;
      piece.x += piece.vx;
      piece.y += piece.vy;
      piece.spin += piece.turn;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(piece.x, piece.y);
      ctx.rotate(piece.spin);
      ctx.fillStyle = piece.color;
      ctx.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      ctx.restore();
    }
    if (elapsed < 2500) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

const CELEBRATED_KEY = "tba.celebrated";

/** La confirmation d’une réservation (data-stay-confirmed) déclenche une seule fois les confettis. */
export function watchConfirmations() {
  const check = () => {
    const node = document.querySelector("[data-stay-confirmed]");
    if (!node) return;
    const key = location.pathname;
    let done: string[] = [];
    try {
      done = JSON.parse(sessionStorage.getItem(CELEBRATED_KEY) || "[]");
    } catch {
      done = [];
    }
    if (done.includes(key)) return;
    try {
      sessionStorage.setItem(CELEBRATED_KEY, JSON.stringify([...done, key].slice(-20)));
    } catch {
      /* session privée */
    }
    void haptic("success");
    celebrate();
  };
  check();
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
}

let badgeAt = 0;

/** Pastille de l’icône = messages non lus du conseiller. */
export async function syncAppBadge(force = false) {
  if (!isIosNativeApp() || !(await hasNativeFeature("badge"))) return;
  if (!location.pathname.startsWith("/mon-compte")) return;
  const now = Date.now();
  if (!force && now - badgeAt < 15_000) return;
  badgeAt = now;
  try {
    const response = await fetch("/api/client/messages?compte=1", { credentials: "same-origin" });
    if (!response.ok) return;
    const json = (await response.json()) as { unread?: number };
    const count = Number(json.unread);
    const plugin = await portalPlugin();
    await plugin.setBadge({ count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0 });
  } catch {
    badgeAt = 0;
  }
}

/**
 * Navigateur du paiement hôtel.
 * Chrome local, sinon Chromium empaqueté sur la fonction Vercel.
 * Le numéro de carte ne sort pas de cette fonction.
 */

import { existsSync } from "node:fs";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { chooseBrowserLaunch, findChromiumBin } from "./chromium-pack";
import { runChargeSession, type ChargeFill, type ChargeSessionResult, type ChargeWatch } from "./hotel-auto";
import { acceptUnknownReading, codedCheckout, type ChargeSelectors, type UnknownCheckout } from "./hotel-charge-ai";
import {
  accorFieldsReady,
  accorNeedsCookie,
  accorSurface,
  accorSurfaceNote,
  chooseAccorAmount,
  isHeraAccorTarget,
  planAccorFields,
  type AccorField,
  type AccorFrame,
} from "./hotel-charge-accor";
import { decideCmiAmount, isCmiDocument, readCmiForm } from "./hotel-charge-cmi";
import { checkoutAmount } from "./hotel-charge-page";

type BrowserPage = Awaited<ReturnType<Awaited<ReturnType<typeof puppeteer.launch>>["newPage"]>>;

export function localChargeChrome() {
  const found: string[] = [];
  for (const value of [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]) {
    const path = value?.trim();
    if (!path || found.includes(path) || !existsSync(path)) continue;
    found.push(path);
  }
  return found;
}

export async function probeHotelChromium() {
  const plan = chooseBrowserLaunch({ localPaths: localChargeChrome(), packagedBin: findChromiumBin() });
  if (plan.mode === "error") return { ok: false as const, chromium: false, note: plan.message };
  let executablePath = plan.mode === "local" ? plan.executablePath : "";
  let args = ["--no-sandbox", "--disable-dev-shm-usage"];
  if (plan.mode === "packaged") {
    chromium.setGraphicsMode = false;
    executablePath = await chromium.executablePath(plan.binDir);
    args = chromium.args;
  }
  const browser = await puppeteer.launch({ executablePath, headless: true, args });
  try {
    const page = await browser.newPage();
    await page.setContent("<title>Sonde paiement</title><p>663,00 EUR</p>", { waitUntil: "domcontentloaded" });
    const title = await page.title();
    return { ok: title === "Sonde paiement", chromium: true, mode: plan.mode, title };
  } catch {
    return { ok: false as const, chromium: true, note: "Chromium n’a pas ouvert la page." };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function chargeStayInBrowser(input: {
  url: string;
  secrets: { pan: string; expiry: string; cvc: string; holder?: string };
  stayCents: number;
  ceilingCents: number;
  unitsPerEur?: number | null;
  stayLocalCents?: number | null;
  askUnknown?: (brief: { url: string; html: string }) => Promise<UnknownCheckout>;
  on3ds?: (note: string) => Promise<void>;
  waitMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) {
  const plan = chooseBrowserLaunch({ localPaths: localChargeChrome(), packagedBin: findChromiumBin() });
  if (plan.mode === "error") {
    return { status: "needs_agent" as const, reason: "erreur" as const, note: plan.message, screenshot: null as Uint8Array | null };
  }
  let executablePath = plan.mode === "local" ? plan.executablePath : "";
  let args = ["--no-sandbox", "--disable-dev-shm-usage"];
  if (plan.mode === "packaged") {
    chromium.setGraphicsMode = false;
    executablePath = await chromium.executablePath(plan.binDir);
    args = chromium.args;
  }
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args,
    defaultViewport: { width: 1280, height: 900 },
  });
  try {
    const page = await browser.newPage();
    let cmiHtml = "";
    page.on("response", (response) => {
      void response
        .text()
        .then((text) => {
          if (!cmiHtml && isCmiDocument(response.url(), text)) cmiHtml = text;
        })
        .catch(() => undefined);
    });
    await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 20000 });
    if (!cmiHtml) await new Promise((resolve) => setTimeout(resolve, 400));
    const openedHtml = cmiHtml || (await page.content());
    const openedText = await page.evaluate(() => document.body?.innerText || "");
    if (isCmiDocument(page.url() || input.url, openedHtml)) {
      return await chargeCmiPage(page, input, openedHtml);
    }
    const surface = accorSurface(page.url() || input.url, openedText, openedHtml);
    if (surface !== "checkout") {
      return { status: "needs_agent" as const, reason: "montant" as const, note: accorSurfaceNote(surface), screenshot: null };
    }
    if (isHeraAccorTarget(input.url) || isHeraAccorTarget(page.url())) {
      return await chargeHeraPage(page, input);
    }
    const html = await page.content();
    const text = await page.evaluate(() => document.body?.innerText || "");
    const money = checkoutAmount(text);
    if (/3d\s*secure|authentication required|verified by visa/i.test(text) && money.cents == null) {
      return {
        status: "needs_agent" as const,
        reason: "montant" as const,
        note: "Le montant en euros n’est pas lu sur la page.",
        screenshot: null,
      };
    }
    const coded = codedCheckout(html, text);
    let selectors: ChargeSelectors | null = coded?.selectors || null;
    let forced: { cents: number; currency: string } | null = coded ? { cents: coded.cents, currency: coded.currency } : null;
    if (!coded) {
      const ask =
        input.askUnknown ||
        (async (brief: { url: string; html: string }) => {
          const { askUnknownCheckout } = await import("./hotel-charge-ai-run");
          return askUnknownCheckout(brief);
        });
      const reading = acceptUnknownReading(text, await ask({ url: page.url(), html }));
      if ("doute" in reading) {
        return { status: "needs_agent" as const, reason: "page" as const, note: `${reading.doute} Paiement à la main.`, screenshot: null };
      }
      selectors = reading.selectors;
      forced = { cents: reading.cents, currency: reading.currency };
    }
    const chosen = selectors;
    const fill: ChargeFill = {
      async url() {
        return page.url();
      },
      async text() {
        return page.evaluate(() => document.body?.innerText || "");
      },
      async amount() {
        if (forced) return forced;
        const visible = await page.evaluate(() => document.body?.innerText || "");
        return checkoutAmount(visible);
      },
      async hasCardFields() {
        if (!chosen) return false;
        const number = await page.$(chosen.numero);
        return Boolean(number);
      },
      async fill(secrets) {
        if (coded) {
          await page.type('input[autocomplete="cc-number"]', secrets.pan, { delay: 0 });
          const exp = await page.$('input[autocomplete="cc-exp"]');
          if (exp) await exp.type(secrets.expiry);
          else {
            const month = secrets.expiry.slice(0, 2);
            const year = secrets.expiry.slice(-2);
            const monthField = await page.$('input[autocomplete="cc-exp-month"]');
            const yearField = await page.$('input[autocomplete="cc-exp-year"]');
            if (monthField) await monthField.type(month);
            if (yearField) await yearField.type(year);
          }
          await page.type('input[autocomplete="cc-csc"]', secrets.cvc, { delay: 0 });
          return;
        }
        if (!chosen) throw new Error("champs");
        await page.type(chosen.numero, secrets.pan, { delay: 0 });
        await page.type(chosen.expiration, secrets.expiry, { delay: 0 });
        await page.type(chosen.cvc, secrets.cvc, { delay: 0 });
      },
      async submit() {
        const button = await page.$(coded ? 'button[type="submit"], input[type="submit"]' : chosen?.valider || "button");
        if (!button) throw new Error("envoi");
        await button.click();
        await page.waitForNetworkIdle({ timeout: 15000 }).catch(() => undefined);
      },
      async clearSecrets() {
        await page.evaluate(() => {
          for (const node of document.querySelectorAll("input")) {
            const auto = (node.getAttribute("autocomplete") || "").toLowerCase();
            if (auto.startsWith("cc-")) (node as HTMLInputElement).value = "";
          }
        });
      },
      async screenshot() {
        const bytes = await page.screenshot({ type: "jpeg", quality: 60 });
        return bytes;
      },
    };
    return await runChargeSession(
      fill,
      input.secrets,
      {
        stayCents: input.stayCents,
        ceilingCents: input.ceilingCents,
        unitsPerEur: input.unitsPerEur,
      },
      chargeWatch(input)
    );
  } catch {
    return { status: "needs_agent" as const, reason: "erreur" as const, note: "Le navigateur n’a pas ouvert la page.", screenshot: null };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function chargeCmiPage(
  page: BrowserPage,
  input: {
    secrets: { pan: string; expiry: string; cvc: string; holder?: string };
    stayCents: number;
    ceilingCents: number;
    unitsPerEur?: number | null;
    stayLocalCents?: number | null;
    on3ds?: (note: string) => Promise<void>;
    waitMs?: number;
    pollMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
  html: string
): Promise<ChargeSessionResult> {
  const form = readCmiForm(html);
  if (!form) {
    return { status: "needs_agent", reason: "montant", note: "Le montant CMI n’est pas lu sur la page.", screenshot: null };
  }
  const decision = decideCmiAmount({
    form,
    stayCents: input.stayCents,
    ceilingCents: input.ceilingCents,
    stayLocalCents: input.stayLocalCents,
    unitsPerEur: input.unitsPerEur,
  });
  if (!decision.pay) return { status: "needs_agent", reason: decision.reason, note: decision.note, screenshot: null };
  const started = page.url();
  const alreadyCard = await page.$('input[autocomplete="cc-number"], input[name="pan"]');
  if (!alreadyCard) {
    await page
      .waitForFunction((from) => window.location.href !== from, { timeout: 4000 }, started)
      .catch(() => undefined);
  }
  if (!alreadyCard && page.url() === started) {
    const posted = await page.evaluate(() => {
      const node = document.querySelector("form");
      if (!(node instanceof HTMLFormElement)) return false;
      node.submit();
      return true;
    });
    if (!posted) return { status: "needs_agent", reason: "page", note: "Le formulaire CMI n’a pas pu être envoyé.", screenshot: null };
    await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => undefined);
  }
  const watch = { ...chargeWatch(input), successStatus: "succeeded" as const, approved: true };
  const fill: ChargeFill = {
    async url() {
      return page.url();
    },
    async text() {
      return page.evaluate(() => document.body?.innerText || "");
    },
    async amount() {
      return { cents: decision.eurCents, currency: "EUR" };
    },
    async hasCardFields() {
      const node = await page.$('input[autocomplete="cc-number"], input[name="pan"]');
      return Boolean(node);
    },
    async fill(secrets) {
      const pan = (await page.$('input[autocomplete="cc-number"]')) || (await page.$('input[name="pan"]'));
      if (!pan) throw new Error("champ");
      await pan.type(secrets.pan, { delay: 0 });
      const exp = await page.$('input[autocomplete="cc-exp"]');
      if (exp) await exp.type(secrets.expiry, { delay: 0 });
      else {
        const month = await page.$('input[name="Ecom_Payment_Card_ExpDate_Month"], input[autocomplete="cc-exp-month"]');
        const year = await page.$('input[name="Ecom_Payment_Card_ExpDate_Year"], input[autocomplete="cc-exp-year"]');
        if (month) await month.type(secrets.expiry.slice(0, 2), { delay: 0 });
        if (year) await year.type(secrets.expiry.slice(-2), { delay: 0 });
      }
      const cvc =
        (await page.$('input[autocomplete="cc-csc"]')) ||
        (await page.$('input[name="cv2"]')) ||
        (await page.$('input[name="cvc"]'));
      if (!cvc) throw new Error("champ");
      await cvc.type(secrets.cvc, { delay: 0 });
      if (secrets.holder) {
        const holder = await page.$('input[autocomplete="cc-name"], input[name="cardholder"]');
        if (holder) await holder.type(secrets.holder, { delay: 0 });
      }
    },
    async submit() {
      const button = await page.$('button[type="submit"], input[type="submit"]');
      if (!button) throw new Error("envoi");
      await button.click();
      await page.waitForNetworkIdle({ timeout: 15000 }).catch(() => undefined);
    },
    async clearSecrets() {
      await clearCardInputs(page);
    },
    async screenshot() {
      return page.screenshot({ type: "jpeg", quality: 60 });
    },
  };
  return runChargeSession(
    fill,
    input.secrets,
    { stayCents: decision.eurCents, ceilingCents: input.ceilingCents },
    watch
  );
}

function chargeWatch(input: {
  on3ds?: (note: string) => Promise<void>;
  waitMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  successStatus?: "submitted" | "succeeded";
}): ChargeWatch {
  return {
    on3ds: input.on3ds,
    waitMs: input.waitMs,
    pollMs: input.pollMs,
    now: input.now,
    sleep: input.sleep,
    successStatus: input.successStatus,
  };
}

async function chargeHeraPage(
  page: BrowserPage,
  input: {
    secrets: { pan: string; expiry: string; cvc: string; holder?: string };
    stayCents: number;
    ceilingCents: number;
    unitsPerEur?: number | null;
    on3ds?: (note: string) => Promise<void>;
    waitMs?: number;
    pollMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  }
): Promise<ChargeSessionResult> {
  await acceptChargeCookies(page);
  const ready = await waitForAccorFields(page);
  const expect = {
    stayCents: input.stayCents,
    ceilingCents: input.ceilingCents,
    unitsPerEur: input.unitsPerEur,
  };
  const visible = await page.evaluate(() => document.body?.innerText || "");
  const chosen = chooseAccorAmount(visible, expect);
  if ("refuse" in chosen) {
    return { status: "needs_agent", reason: chosen.refuse, note: chosen.note, screenshot: null };
  }
  if ("empty" in chosen) {
    const kind = accorSurface(page.url(), visible, await page.content());
    const note = kind === "checkout" ? "Le montant en euros n’est pas lu sur la page." : accorSurfaceNote(kind);
    return { status: "needs_agent", reason: "montant", note, screenshot: null };
  }
  const watch = { ...chargeWatch(input), successStatus: "succeeded" as const };
  if (!ready.ok) {
    return { status: "needs_agent", reason: "page", note: "Les champs carte ne sont pas lisibles. Paiement à la main.", screenshot: null };
  }
  const fields = ready.fields;
  const fill: ChargeFill = {
    async url() {
      return page.url();
    },
    async text() {
      return page.evaluate(() => document.body?.innerText || "");
    },
    async amount() {
      const visible = await page.evaluate(() => document.body?.innerText || "");
      const money = chooseAccorAmount(visible, expect);
      if ("cents" in money) return { cents: money.cents, currency: money.currency };
      return { cents: chosen.cents, currency: chosen.currency };
    },
    async hasCardFields() {
      return true;
    },
    async fill(secrets) {
      for (const field of fields) {
        const value =
          field.role === "holder"
            ? secrets.holder || ""
            : field.role === "numero"
              ? secrets.pan
              : field.role === "expiration"
                ? secrets.expiry
                : secrets.cvc;
        if (!value) continue;
        await typeAccorField(page, field, value);
      }
    },
    async submit() {
      const button = await page.$('button[type="submit"], input[type="submit"]');
      if (button) await button.click();
      else {
        const clicked = await page.evaluate(() => {
          const labels = ["payer", "pay", "pay now", "confirmer", "valider", "régler", "regler"];
          for (const node of document.querySelectorAll("button, [role='button']")) {
            const text = (node.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            if (labels.includes(text) && node instanceof HTMLElement) {
              node.click();
              return true;
            }
          }
          return false;
        });
        if (!clicked) throw new Error("envoi");
      }
      await page.waitForNetworkIdle({ timeout: 15000 }).catch(() => undefined);
    },
    async clearSecrets() {
      await clearCardInputs(page);
    },
    async screenshot() {
      return page.screenshot({ type: "jpeg", quality: 60 });
    },
  };
  return runChargeSession(fill, input.secrets, expect, watch);
}

async function acceptChargeCookies(page: BrowserPage) {
  const html = await page.content().catch(() => "");
  if (!accorNeedsCookie(html)) return;
  await page
    .evaluate(() => {
      document.querySelector<HTMLElement>("#onetrust-accept-btn-handler, #didomi-notice-agree-button")?.click();
      const labels = ["tout accepter", "accepter tout", "accept all", "accept all cookies", "j'accepte"];
      for (const node of document.querySelectorAll("button, [role='button']")) {
        const text = (node.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (labels.includes(text) && node instanceof HTMLElement) node.click();
      }
    })
    .catch(() => undefined);
}

async function waitForAccorFields(page: BrowserPage) {
  const deadline = Date.now() + 8000;
  let fields: AccorField[] = [];
  while (Date.now() < deadline) {
    const html = await page.content();
    const frames = await readAccorFrames(page);
    fields = planAccorFields(html, frames);
    const loaded = frames.filter((frame) => /card number|expir|security code|cc-number|cc-exp|cc-csc/i.test(`${frame.name} ${frame.title} ${frame.html}`)).every((frame) => /<input/i.test(frame.html));
    if (accorFieldsReady(fields) && loaded) return { ok: true as const, fields };
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return { ok: false as const, fields };
}

async function readAccorFrames(page: BrowserPage): Promise<AccorFrame[]> {
  const frames: AccorFrame[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    frames.push({
      url: frame.url(),
      name: frame.name(),
      title: await frame.title().catch(() => ""),
      html: await frame.content().catch(() => ""),
    });
  }
  return frames;
}

async function typeAccorField(page: BrowserPage, field: AccorField, value: string) {
  if (field.target === "main") {
    const el = await page.$(field.selector);
    if (!el) throw new Error("champ");
    await el.type(value, { delay: 0 });
    return;
  }
  const frame = page.frames().find((item) => item !== page.mainFrame() && (item.name() === field.frameHint || item.url().includes(field.frameHint)));
  if (!frame) throw new Error("cadre");
  if (field.role === "expiration") {
    const month = await frame.$('input[autocomplete="cc-exp-month"]');
    if (month) {
      await month.type(value.slice(0, 2), { delay: 0 });
      const year = await frame.$('input[autocomplete="cc-exp-year"]');
      if (year) await year.type(value.slice(-2), { delay: 0 });
      return;
    }
  }
  const el = await frame.$(field.selector);
  if (!el) throw new Error("champ");
  await el.type(value, { delay: 0 });
}

async function clearCardInputs(page: BrowserPage) {
  const wipe = () => {
    for (const node of document.querySelectorAll("input")) {
      const auto = (node.getAttribute("autocomplete") || "").toLowerCase();
      if (auto.startsWith("cc-")) (node as HTMLInputElement).value = "";
    }
  };
  await page.evaluate(wipe).catch(() => undefined);
  for (const frame of page.frames()) {
    await frame.evaluate(wipe).catch(() => undefined);
  }
}

/**
 * Navigateur du paiement hôtel.
 * Chrome local, sinon Chromium empaqueté sur la fonction Vercel.
 * Le numéro de carte ne sort pas de cette fonction.
 */

import { existsSync } from "node:fs";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { chooseBrowserLaunch, findChromiumBin } from "./chromium-pack";
import { runChargeSession, type ChargeFill } from "./hotel-auto";
import { acceptUnknownReading, codedCheckout, type ChargeSelectors, type UnknownCheckout } from "./hotel-charge-ai";
import { checkoutAmount } from "./hotel-charge-page";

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
  secrets: { pan: string; expiry: string; cvc: string };
  stayCents: number;
  ceilingCents: number;
  unitsPerEur?: number | null;
  askUnknown?: (brief: { url: string; html: string }) => Promise<UnknownCheckout>;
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
    await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 20000 });
    const html = await page.content();
    const text = await page.evaluate(() => document.body?.innerText || "");
    if (/3d\s*secure|authentication required|verified by visa/i.test(text)) {
      return {
        status: "needs_agent" as const,
        reason: "3ds" as const,
        note: "La page demande une authentification. Paiement à la main.",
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
    return await runChargeSession(fill, input.secrets, {
      stayCents: input.stayCents,
      ceilingCents: input.ceilingCents,
      unitsPerEur: input.unitsPerEur,
    });
  } catch {
    return { status: "needs_agent" as const, reason: "erreur" as const, note: "Le navigateur n’a pas ouvert la page.", screenshot: null };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

import {
  ETA_IL_HOST,
  ETA_IL_MODEL,
  ETA_IL_PORTAL,
  type EtaIlDraft,
  type EtaIlPhase,
} from "./eta-il-draft";
import { eventForPortalAction, portalEvent, type PortalLogEvent } from "./eta-il-log";
import {
  MAILBOX_CODE_ENTERED,
  MAILBOX_CODE_MISSING,
  MAILBOX_CODE_UNREAD,
  MAILBOX_CODE_UNTYPED,
  MailboxReadError,
  mailboxCodeAsked,
  mailboxReadFailure,
} from "./mailbox-code";

const SUBMIT = /submit|envoyer|envoi|\bpay\b|paiement|\bpayment\b|checkout|carte bancaire|card number|אשר|שלם/i;

export type PortalStep =
  | { action: "open"; url: string }
  | { action: "click"; target: string }
  | { action: "type"; target: string; text: string }
  | { action: "scroll" }
  | { action: "hold"; summary: string };

export type PortalPage = {
  url(): string;
  open(url: string): Promise<void>;
  click(target: string): Promise<void>;
  type(target: string, text: string): Promise<void>;
  scroll(): Promise<void>;
  describe(): Promise<string>;
  capture?(): Promise<Uint8Array>;
  /** Saisit le code à 6 chiffres, case par case quand l’écran le découpe. */
  typeDigits?(code: string): Promise<void>;
};

export function portalUrlAllowed(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === ETA_IL_HOST;
  } catch {
    return false;
  }
}

export function redactPassportNumbers(text: string, numbers: string[]) {
  let out = text;
  for (const number of numbers) {
    const clean = number.replace(/\s+/g, "");
    if (clean.length < 4) continue;
    out = out.split(number).join("•••").split(clean).join("•••");
  }
  return out;
}

/** Message si le compte n’a pas gpt-6-astra. Pas de repli vers un autre modèle. */
export function astraRefusalMessage(status: number, body: string) {
  const denied =
    status === 401 ||
    status === 403 ||
    status === 404 ||
    /model_not_found|does not have access|not available|insufficient/i.test(body);
  if (denied) return "GPT-6 Astra n’est pas disponible sur ce compte API.";
  return "Le remplissage n’a pas abouti.";
}

/** Un hold sur l’accueil ou un écran inattendu n’est pas un formulaire tenu. */
export function holdKeepsForm(summary: string) {
  return !/écran inattendu|captcha|accueil|sans champs|before you start|bloqu|pas été fourni|suspendue|suspendu/i.test(summary);
}

/** Le résumé doit citer chaque voyageur coché. Le représentant n’en fait pas partie. */
export function summaryCoversApplicants(summary: string, firstNames: string[]) {
  const hay = summary.toLowerCase();
  if (!firstNames.length) return false;
  return firstNames.every((name) => {
    const token = name.trim().split(/\s+/)[0]?.toLowerCase() || "";
    return token.length > 1 && hay.includes(token);
  });
}

/** Une option de liste. « France » et « FR » visent « FRA (France) » quand le choix est unique. */
export function pickOptionLabel(options: string[], query: string) {
  const wanted = query.replace(/\s+/g, " ").trim().toLowerCase();
  if (wanted.length < 2) return null;
  const usable = options
    .map((option) => option.replace(/\s+/g, " ").trim())
    .filter((option) => option && !/^click to select$/i.test(option));
  if (wanted.length >= 3) {
    const included = usable.filter((option) => option.toLowerCase().includes(wanted));
    if (included.length === 1) return included[0];
    const named = included.filter((option) => {
      const paren = option.toLowerCase().match(/\(([^)]+)\)/);
      return paren?.[1] === wanted || option.toLowerCase().startsWith(wanted);
    });
    if (named.length === 1) return named[0];
  }
  const prefixed = usable.filter((option) => option.toLowerCase().startsWith(wanted));
  return prefixed.length === 1 ? prefixed[0] : null;
}

/** Trois contrôles manqués. Le mot captcha n’apparaît que si l’écran en montre un. */
export function blockedPortalMessage(seen: string) {
  if (/captcha=(image|widget|texte)/.test(seen)) return "Un captcha bloque. Reprenez la main.";
  return "Le contrôle n’a pas répondu. Reprenez la main.";
}

export function portalEye(bytes: Uint8Array) {
  return {
    role: "user" as const,
    content: [
      {
        type: "input_text" as const,
        text: "Écran du portail. Lis un captcha de caractères s’il est visible, puis saisis-le. Ne recopie pas un numéro de passeport.",
      },
      {
        type: "input_image" as const,
        image_url: `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`,
      },
    ],
  };
}

export function stepDecision(step: PortalStep): "run" | "hold" | "stop" {
  if (step.action === "hold") return "hold";
  if (step.action === "open" && !portalUrlAllowed(step.url)) return "stop";
  if (step.action === "click" && SUBMIT.test(step.target)) return "hold";
  if (step.action === "type" && SUBMIT.test(step.target)) return "hold";
  if (step.action === "type" && /^\d{13,19}$/.test(step.text.replace(/\s+/g, ""))) return "stop";
  return "run";
}

const PORTAL_INSTRUCTIONS = [
  `Ouvre uniquement ${ETA_IL_PORTAL} et remplis une demande ETA-IL par passeport français.`,
  "N’envoie pas le formulaire. Ne paie pas. Ne saisis aucune carte.",
  "Chaque tour appelle portal_step. Pas de texte libre.",
  "Quand les champs de la demande sont remplis, appelle portal_step avec action hold.",
  "Le résumé hold nomme uniquement les voyageurs de demandes, et les dates, sans numéro de passeport.",
  "demandes est la liste exhaustive. N’ouvre aucune demande pour une autre personne.",
  "Si un demandeur est mineur, le représentant adulte du dossier qui n’a pas encore d’ETA est aussi une demande : ouvre son ETA, puis indique-le comme guardian. Someone else, sans demande à son nom, seulement s’il a déjà son ETA.",
  "Le pays de délivrance est une liste. Clique son libellé pour l’ouvrir, puis type le nom du pays (France) ou clique l’option exacte, par exemple FRA (France).",
  "Ne hold pas pour signaler une information déjà présente dans la demande.",
  "Si une image de caractères est jointe, lis ces caractères et saisis-les. Ne hold pas pour ça.",
  "Si l’écran demande le code à 6 chiffres envoyé par courriel, ne hold pas : il est saisi depuis la boîte agence. Continue le formulaire.",
  "Si le captcha est une grille ou une case « je ne suis pas un robot », hold et dis-le dans le résumé.",
].join(" ");

export const portalToolChoice = { type: "function" as const, name: "portal_step" };

function portalTools() {
  return [
    {
      type: "function" as const,
      name: "portal_step",
      description: "Une action sur le portail ETA-IL. Pas d’envoi, pas de paiement, pas d’autre site.",
      strict: true,
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          action: { type: "string", enum: ["open", "click", "type", "scroll", "hold"] },
          url: { type: "string" },
          target: { type: "string" },
          text: { type: "string" },
          summary: { type: "string" },
        },
        required: ["action", "url", "target", "text", "summary"],
      },
    },
  ];
}

/** Outils, consigne et choix imposés. La suite les renvoie : sans eux Astra répond en texte. */
export function astraTurn() {
  return {
    model: ETA_IL_MODEL,
    reasoning: { effort: "medium" as const },
    tools: portalTools(),
    tool_choice: portalToolChoice,
    instructions: PORTAL_INSTRUCTIONS,
  };
}

export function buildEtaIlRequest(draft: EtaIlDraft) {
  return {
    ...astraTurn(),
    input: [
      {
        role: "user",
        content: JSON.stringify({
          portal: ETA_IL_PORTAL,
          startDate: draft.startDate,
          endDate: draft.endDate,
          demandes: draft.applicants.map((row) => `${row.firstName} ${row.lastName}`.trim()),
          applicants: draft.applicants,
          ...(draft.guardian
            ? {
                guardian: draft.guardian,
                guardianUsage: draft.applicants.some(
                  (row) =>
                    row.firstName === draft.guardian?.firstName && row.lastName === draft.guardian?.lastName
                )
                  ? "Demandeur ETA, puis guardian dans Your information. Pas seulement Someone else."
                  : "Your information seulement, après Someone else. Il a déjà son ETA : aucune nouvelle demande à ce nom.",
              }
            : {}),
        }),
      },
    ],
  };
}

type ResponseOutput = {
  id?: string;
  status?: string;
  error?: { message?: string } | null;
  output?: Array<{
    type?: string;
    name?: string;
    call_id?: string;
    arguments?: string;
  }>;
};

const PENDING_STATUS = new Set(["queued", "in_progress"]);

/** Statut et types de sortie seulement. Le texte peut contenir un numéro de passeport. */
export function responseTrace(data: ResponseOutput) {
  const types = (data.output || []).map((item) => item.type || "inconnu");
  return `${data.status || "sans statut"} ${types.join(",") || "vide"}`;
}

export function readPortalStep(data: ResponseOutput): { callId: string; step: PortalStep } | null {
  const call = (data.output || []).find((item) => item.type === "function_call" && item.name === "portal_step");
  if (!call?.call_id || !call.arguments) return null;
  let raw: Record<string, string>;
  try {
    raw = JSON.parse(call.arguments) as Record<string, string>;
  } catch {
    return null;
  }
  const action = raw.action;
  if (action === "open") return { callId: call.call_id, step: { action, url: raw.url || "" } };
  if (action === "click") return { callId: call.call_id, step: { action, target: raw.target || "" } };
  if (action === "type") {
    return { callId: call.call_id, step: { action, target: raw.target || "", text: raw.text || "" } };
  }
  if (action === "scroll") return { callId: call.call_id, step: { action: "scroll" } };
  if (action === "hold") return { callId: call.call_id, step: { action: "hold", summary: raw.summary || "" } };
  return null;
}

async function callResponses(
  apiKey: string,
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
) {
  const res = await fetchImpl(url, {
    ...init,
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function settleResponse(opts: {
  apiKey: string;
  body: unknown;
  fetchImpl: typeof fetch;
  pollMs: number;
}): Promise<{ ok: true; data: ResponseOutput } | { ok: false; status: number; text: string }> {
  let res = await callResponses(
    opts.apiKey,
    "https://api.openai.com/v1/responses",
    { method: "POST", body: JSON.stringify(opts.body) },
    opts.fetchImpl
  );
  if (!res.ok) return { ok: false, status: res.status, text: res.text };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    let data: ResponseOutput;
    try {
      data = JSON.parse(res.text) as ResponseOutput;
    } catch {
      return { ok: false, status: res.status, text: "" };
    }
    if (!data.id || !data.status || !PENDING_STATUS.has(data.status)) return { ok: true, data };
    if (opts.pollMs > 0) await new Promise((resolve) => setTimeout(resolve, opts.pollMs));
    res = await callResponses(
      opts.apiKey,
      `https://api.openai.com/v1/responses/${data.id}`,
      { method: "GET" },
      opts.fetchImpl
    );
    if (!res.ok) return { ok: false, status: res.status, text: res.text };
  }
  try {
    return { ok: true, data: JSON.parse(res.text) as ResponseOutput };
  } catch {
    return { ok: false, status: res.status, text: "" };
  }
}

export async function runEtaIlSession(opts: {
  apiKey: string;
  draft: EtaIlDraft;
  page: PortalPage;
  fetchImpl?: typeof fetch;
  maxSteps?: number;
  pollMs?: number;
  onEvent?: (event: PortalLogEvent) => Promise<void> | void;
  onFrame?: (bytes: Uint8Array) => Promise<void> | void;
  /** Lit le code à 6 chiffres dans la boîte agence. Null si le courriel n’est pas arrivé. Une erreur de lecture est levée. */
  readMailboxCode?: () => Promise<string | null>;
  /** Pouls pendant les attentes longues. Une erreur ici n’arrête pas le portail. */
  onPulse?: () => Promise<void> | void;
}): Promise<{ phase: EtaIlPhase; summary: string | null; message: string | null; filled: boolean }> {
  const fetchImpl = opts.fetchImpl || fetch;
  const pollMs = opts.pollMs ?? 750;
  const numbers = [
    ...opts.draft.applicants.map((row) => row.number),
    opts.draft.guardian?.number || "",
  ].filter((value) => value.length > 3);
  const maxSteps = opts.maxSteps ?? 24;
  let misses = 0;
  let previous: string | undefined;
  let input: unknown = buildEtaIlRequest(opts.draft).input;
  let mailboxCode: string | null | undefined;
  let mailboxTries = 0;
  let mailboxFailure: string | null = null;

  const pulse = async () => {
    if (!opts.onPulse) return;
    try {
      await opts.onPulse();
    } catch {
      // Le pouls ne bloque pas le portail.
    }
  };

  const notify = async (kind: PortalLogEvent["kind"], text: string) => {
    if (!opts.onEvent) return;
    try {
      await opts.onEvent(portalEvent(kind, text));
    } catch (err) {
      console.error("[eta-il] journal", err instanceof Error ? err.message : "échec");
    }
  };

  const mailboxHalt = (mailbox: "entered" | "missing" | "untyped" | "skip" | "failed", summary: string | null = null) => {
    if (mailbox !== "failed" && mailbox !== "missing" && mailbox !== "untyped") return null;
    return {
      phase: "bloqué" as const,
      summary: mailbox === "failed" ? null : summary,
      message:
        mailbox === "failed"
          ? mailboxFailure || MAILBOX_CODE_UNREAD
          : mailbox === "untyped"
            ? MAILBOX_CODE_UNTYPED
            : MAILBOX_CODE_MISSING,
      filled: false,
    };
  };

  const enterMailboxCode = async (seen: string): Promise<"entered" | "missing" | "untyped" | "skip" | "failed"> => {
    if (!opts.readMailboxCode || mailboxTries >= 2 || !mailboxCodeAsked(seen)) return "skip";
    mailboxTries += 1;
    await pulse();
    await notify("attente", "Lecture du code dans la boîte agence.");
    if (mailboxCode === undefined) {
      try {
        mailboxCode = await opts.readMailboxCode();
      } catch (err) {
        const failure = err instanceof MailboxReadError ? err : mailboxReadFailure(err);
        mailboxFailure = failure?.message || MAILBOX_CODE_UNREAD;
        console.error("[eta-il] boîte", err instanceof Error ? err.message : "échec");
        return "failed";
      }
    }
    if (!mailboxCode || !/^\d{6}$/.test(mailboxCode)) return "missing";
    try {
      if (opts.page.typeDigits) await opts.page.typeDigits(mailboxCode);
      else await opts.page.type("Code to 6 digits", mailboxCode);
    } catch (err) {
      console.error("[eta-il] code", err instanceof Error ? err.message : "échec");
      return "untyped";
    }
    await notify("champ", "Code de vérification saisi depuis la boîte agence.");
    await publishFrame(opts.page, opts.onFrame);
    return "entered";
  };

  for (let turn = 0; turn < maxSteps; turn += 1) {
    await pulse();
    const request = previous
      ? { ...astraTurn(), previous_response_id: previous, input }
      : buildEtaIlRequest(opts.draft);
    const settled = await settleResponse({ apiKey: opts.apiKey, body: request, fetchImpl, pollMs });
    if (!settled.ok) {
      return {
        phase: "bloqué",
        summary: null,
        message: settled.text
          ? astraRefusalMessage(settled.status, settled.text)
          : "Le remplissage n’a pas abouti.",
        filled: false,
      };
    }
    const data = settled.data;
    previous = data.id;
    const parsed = readPortalStep(data);
    if (!parsed) {
      console.error("[eta-il] étape absente", responseTrace(data));
      return {
        phase: "bloqué",
        summary: null,
        message: "Le portail n’a pas été rempli. Reprenez la main sur le site officiel.",
        filled: false,
      };
    }
    const decision = stepDecision(parsed.step);
    if (decision === "hold") {
      const summary =
        parsed.step.action === "hold"
          ? redactPassportNumbers(parsed.step.summary, numbers)
          : "Formulaire rempli. Envoi et paiement en attente de confirmation.";
      if (mailboxCodeAsked(summary)) {
        const mailbox = await enterMailboxCode(summary);
        if (mailbox === "entered") {
          const seen = redactPassportNumbers(await opts.page.describe().catch(() => ""), numbers);
          input = await continuationInput(opts.page, parsed.callId, `${MAILBOX_CODE_ENTERED} ${seen}`, 0);
          continue;
        }
        const halted = mailboxHalt(mailbox, summary);
        if (halted) {
          await publishFrame(opts.page, opts.onFrame);
          return halted;
        }
      }
      const named =
        parsed.step.action !== "hold" ||
        summaryCoversApplicants(
          summary,
          opts.draft.applicants.map((row) => row.firstName)
        );
      const filled = (parsed.step.action === "hold" ? holdKeepsForm(summary) : true) && named;
      await publishFrame(opts.page, opts.onFrame);
      if (!filled) {
        return {
          phase: "bloqué",
          summary,
          message: named ? summary : "Le formulaire ne cite pas les voyageurs cochés.",
          filled: false,
        };
      }
      await emitPortalEvent(opts.onEvent, parsed.step, numbers, opts.draft.guardian);
      return { phase: "à confirmer", summary, message: null, filled: true };
    }
    if (decision !== "stop") await emitPortalEvent(opts.onEvent, parsed.step, numbers, opts.draft.guardian);
    if (decision === "stop") {
      return {
        phase: "bloqué",
        summary: null,
        message: "Action refusée : le bot reste sur le portail ETA-IL, sans paiement.",
        filled: false,
      };
    }
    let note: string;
    try {
      await applyStep(opts.page, parsed.step);
      misses = 0;
      await publishFrame(opts.page, opts.onFrame);
      note = redactPassportNumbers(await opts.page.describe(), numbers);
      const mailbox = await enterMailboxCode(note);
      if (mailbox === "entered") {
        const seen = redactPassportNumbers(await opts.page.describe().catch(() => ""), numbers);
        note = `${MAILBOX_CODE_ENTERED} ${seen}`;
      } else {
        const halted = mailboxHalt(mailbox);
        if (halted) return halted;
      }
    } catch (err) {
      misses += 1;
      await publishFrame(opts.page, opts.onFrame);
      const seen = redactPassportNumbers(await opts.page.describe().catch(() => ""), numbers);
      const mailbox = await enterMailboxCode(seen);
      if (mailbox === "entered") {
        misses = 0;
        const after = redactPassportNumbers(await opts.page.describe().catch(() => ""), numbers);
        note = `${MAILBOX_CODE_ENTERED} ${after}`;
      } else {
        const halted = mailboxHalt(mailbox);
        if (halted) return halted;
        if (misses >= 3) {
          return {
            phase: "bloqué",
            summary: null,
            message: blockedPortalMessage(seen),
            filled: false,
          };
        }
        const why = err instanceof Error && err.message === "immobile" ? "Le clic n’a pas changé la page." : "Contrôle introuvable.";
        note = `${why} Choisis un libellé listé. Si une image de caractères est jointe, lis-la et saisis-la. ${seen}`;
      }
    }
    input = await continuationInput(opts.page, parsed.callId, note, misses);
  }
  return {
    phase: "à confirmer",
    summary: "Limite d’étapes atteinte. Vérifiez le formulaire avant l’envoi.",
    message: null,
    filled: false,
  };
}

async function continuationInput(page: PortalPage, callId: string, note: string, misses: number) {
  const items: unknown[] = [{ type: "function_call_output", call_id: callId, output: note }];
  const eye = misses > 0 || /captcha=image/.test(note);
  if (!eye || !page.capture) return items;
  try {
    const bytes = await page.capture();
    if (bytes.byteLength > 0 && bytes.byteLength < 400_000) items.push(portalEye(bytes));
  } catch (err) {
    console.error("[eta-il] captcha", err instanceof Error ? err.message : "échec");
  }
  return items;
}

async function publishFrame(
  page: PortalPage,
  onFrame: ((bytes: Uint8Array) => Promise<void> | void) | undefined
) {
  if (!onFrame || !page.capture) return;
  try {
    const bytes = await page.capture();
    if (bytes.byteLength) await onFrame(bytes);
  } catch (err) {
    console.error("[eta-il] écran", err instanceof Error ? err.message : "échec");
  }
}

async function emitPortalEvent(
  onEvent: ((event: PortalLogEvent) => Promise<void> | void) | undefined,
  step: PortalStep,
  numbers: string[],
  guardian?: { firstName: string; lastName: string; number: string } | null
) {
  const traced = eventForPortalAction(step, guardian);
  if (!traced || !onEvent) return;
  try {
    await onEvent(portalEvent(traced.kind, redactPassportNumbers(traced.text, numbers)));
  } catch (err) {
    console.error("[eta-il] journal", err instanceof Error ? err.message : "échec");
  }
}

async function applyStep(page: PortalPage, step: PortalStep) {
  if (step.action === "open") {
    if (!portalUrlAllowed(step.url)) throw new Error("hôte");
    await page.open(step.url);
    return;
  }
  if (page.url() && !portalUrlAllowed(page.url())) throw new Error("hôte");
  if (step.action === "click") await page.click(step.target);
  if (step.action === "type") await page.type(step.target, step.text);
  if (step.action === "scroll") await page.scroll();
}


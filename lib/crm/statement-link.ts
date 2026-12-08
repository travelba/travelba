import { createHash, createHmac } from "node:crypto";
import { productionOnlySecret } from "./preview-secrets";
import { secretEquals } from "./secret-equals";
import { STATEMENT_URL_TTL_SECONDS, statementMediaVariable } from "./statement-whatsapp";

function signingSecret() {
  const service = productionOnlySecret(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!service) return null;
  return createHash("sha256").update(`travelba:releve:v1:${service}`).digest();
}

const STATEMENT_ID = /^[0-9a-f-]{36}$/i;

/** Jeton d’une heure. WhatsApp récupère le PDF au moment de l’envoi. */
export function signStatementToken(customerId: string, now = Date.now(), bookingId?: string | null) {
  if (!STATEMENT_ID.test(customerId)) return null;
  const booking = bookingId && STATEMENT_ID.test(bookingId) ? bookingId.toLowerCase() : "";
  const secret = signingSecret();
  if (!secret) return null;
  const exp = Math.floor(now / 1000) + STATEMENT_URL_TTL_SECONDS;
  const payload = booking ? `${customerId}.${booking}.${exp}.releve` : `${customerId}.${exp}.releve`;
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return booking ? `${customerId}.${booking}.${exp}.${sig}` : `${customerId}.${exp}.${sig}`;
}

export function verifyStatementToken(token: string, now = Date.now()): StatementToken | null {
  const parts = token.split(".");
  let customerId = "";
  let bookingId: string | null = null;
  let expRaw = "";
  let sig = "";
  if (parts.length === 3) {
    [customerId, expRaw, sig] = parts;
  } else if (parts.length === 4) {
    [customerId, bookingId, expRaw, sig] = parts;
  } else {
    return null;
  }
  if (!STATEMENT_ID.test(customerId) || !/^\d{10}$/.test(expRaw) || !sig) return null;
  if (bookingId && !STATEMENT_ID.test(bookingId)) return null;
  const exp = Number(expRaw);
  if (exp * 1000 <= now) return null;
  const secret = signingSecret();
  if (!secret) return null;
  const payload = bookingId ? `${customerId}.${bookingId}.${expRaw}.releve` : `${customerId}.${expRaw}.releve`;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!secretEquals(sig, expected)) return null;
  return bookingId ? { customerId, bookingId, exp } : { customerId, exp };
}

export type StatementToken = { customerId: string; exp: number; bookingId?: string };

/** Variable {{1}} : jeton puis nom de fichier .pdf. */
export function statementSignedPath(
  customerId: string,
  now = Date.now(),
  filename?: string | null,
  bookingId?: string | null
) {
  const token = signStatementToken(customerId, now, bookingId);
  if (!token) return null;
  return statementMediaVariable(token, filename);
}

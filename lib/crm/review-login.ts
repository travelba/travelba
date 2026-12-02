const DEFAULT_REVIEW_EMAILS = ["expedia.review@travelba.fr", "expedia.voyageur@travelba.fr"];

/** Hors production, ces adresses se connectent par mot de passe, sans second facteur. */
export function reviewSkipsSecondFactor(email: string, env: Record<string, string | undefined> = process.env) {
  if ((env.VERCEL_ENV || "").trim().toLowerCase() === "production") return false;
  const raw = env.REVIEW_2FA_BYPASS_EMAILS;
  const list = (raw == null || raw.trim() === "" ? DEFAULT_REVIEW_EMAILS : raw.split(","))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

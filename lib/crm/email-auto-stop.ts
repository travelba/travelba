/** Un choix de carte ne se retente pas : le mail reste dans la file, l’automatique s’arrête. */

export const CARD_CHOICE_MARK = { file: "email", message: "choix-carte" } as const;

/** Au-delà, la reprise horaire lâche le mail. Le cron passe toutes les cinq minutes, la reprise toutes les heures. */
export const AUTO_ATTACH_ATTEMPT_CAP = 6;

type Warning = { file?: string | null; message?: string | null };

export function autoAttachNeedsCardChoice(message: string) {
  return /Plusieurs cartes correspondent/i.test(message || "");
}

export function hasCardChoiceMark(warnings: unknown) {
  if (!Array.isArray(warnings)) return false;
  return warnings.some(
    (row) =>
      row &&
      typeof row === "object" &&
      (row as Warning).file === CARD_CHOICE_MARK.file &&
      (row as Warning).message === CARD_CHOICE_MARK.message
  );
}

export function markCardChoice(warnings: unknown) {
  const next = (Array.isArray(warnings) ? warnings : [])
    .filter((row) => row && typeof row === "object" && typeof (row as Warning).file === "string" && typeof (row as Warning).message === "string")
    .map((row) => ({ file: (row as Warning).file as string, message: (row as Warning).message as string }));
  if (!hasCardChoiceMark(next)) next.push({ ...CARD_CHOICE_MARK });
  return next;
}

export function autoAttachGaveUp(attempts: number | null | undefined, cap = AUTO_ATTACH_ATTEMPT_CAP) {
  return (attempts || 0) >= cap;
}

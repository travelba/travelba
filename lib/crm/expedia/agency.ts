import { isAgencyExpediaProfile, type AgencyExpediaProfileId } from "./desk";

/** Refuse la réservation agence hors des trois profils B2B, ou sans les cases exigées. */
export function agencyBookingAllowed(input: {
  profileId: string | null | undefined;
  packageRate: boolean;
  agentTerms: boolean;
  packageAccepted: boolean;
}): { ok: true } | { ok: false; message: string } {
  if (!isAgencyExpediaProfile(input.profileId)) {
    return { ok: false, message: "Ce profil n’est pas ouvert pour l’agence." };
  }
  if (!input.agentTerms) return { ok: false, message: "Cochez les conditions agent avant de réserver." };
  if (input.packageRate && !input.packageAccepted) {
    return { ok: false, message: "Cochez l’engagement package avant de réserver." };
  }
  return { ok: true };
}

export function agencyProfileIds(ids: readonly string[] | null | undefined): AgencyExpediaProfileId[] {
  const out: AgencyExpediaProfileId[] = [];
  for (const id of ids || []) {
    if (!isAgencyExpediaProfile(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

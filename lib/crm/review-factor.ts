import type { SupabaseClient } from "@supabase/supabase-js";
import { reviewSkipsSecondFactor } from "./review-login";

/** Retire les facteurs déjà posés pour un compte de revue, hors production. Les autres comptes ne sont pas touchés. */
export async function clearReviewSecondFactor(admin: SupabaseClient, userId: string, email: string) {
  if (!reviewSkipsSecondFactor(email)) return 0;
  const listed = await admin.auth.admin.mfa.listFactors({ userId });
  const factors = listed.data?.factors || [];
  for (const factor of factors) {
    await admin.auth.admin.mfa.deleteFactor({ userId, id: factor.id });
  }
  return factors.length;
}

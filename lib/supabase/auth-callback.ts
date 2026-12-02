import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { sessionAudienceFromCookies } from "@/lib/crm/client-session-cookie";
import { signOutPublicOrigin } from "@/lib/crm/sign-out";
import { AUTH_COOKIE_OPTIONS, clientAuthCookieOptions } from "@/lib/supabase/cookie-options";
import { publicSupabaseEnv } from "@/lib/supabase/env";

/**
 * Origine vue par le navigateur (preview Vercel ou travelba.fr).
 * Jamais NEXT_PUBLIC_SITE_URL : sur une preview, cette variable pointe vers la prod.
 */
export const authCallbackOrigin = signOutPublicOrigin;

export type AuthCallbackCookie = {
  name: string;
  value: string;
  options: Record<string, unknown>;
};

export function authCallbackErrorPath(next: string) {
  return next.startsWith("/admin") ? "/admin/login?error=auth" : "/connexion?error=auth";
}

export function applyAuthCallbackCookies(response: NextResponse, writes: AuthCallbackCookie[]) {
  for (const cookie of writes) {
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  return response;
}

export function authCallbackRedirect(origin: string, path: string, writes: AuthCallbackCookie[]) {
  return applyAuthCallbackCookies(NextResponse.redirect(new URL(path, origin)), writes);
}

/** Client Auth dont les cookies d’échange sont recopiés sur la redirection, pas seulement sur le cookie store. */
export async function createAuthCallbackClient(writes: AuthCallbackCookie[]) {
  const cookieStore = await cookies();
  const { url, anonKey } = publicSupabaseEnv();
  const clientSession = sessionAudienceFromCookies(cookieStore.getAll()) === "client";
  return createServerClient(url, anonKey, {
    cookieOptions: clientSession ? clientAuthCookieOptions(process.env.NODE_ENV === "production") : AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          const merged = { ...AUTH_COOKIE_OPTIONS, ...options };
          writes.push({ name, value, options: merged });
          try {
            cookieStore.set(name, value, merged);
          } catch {
            /* La réponse de redirection reprend ces cookies. */
          }
        }
      },
    },
  });
}

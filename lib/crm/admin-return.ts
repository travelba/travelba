import { safeInternalPath } from "@/lib/crm/safe-path";

/** Chemin interne à rouvrir après la connexion agence, requête comprise. */
export function adminReturnTarget(pathname: string, search = "") {
  const path = pathname.startsWith("/") ? pathname : "/admin";
  if (path === "/admin/login" || path.startsWith("/admin/login/")) return "/admin";
  const query = search.startsWith("?") ? search : search ? `?${search}` : "";
  const full = `${path}${query}`;
  return safeInternalPath(full.startsWith("/admin") ? full : "/admin", "/admin");
}

/** Découpe `next` pour une redirection : le `?` ne doit pas entrer dans le pathname. */
export function applyAdminReturn(next: string | null | undefined) {
  const safe = safeInternalPath(next, "/admin");
  if (!safe.startsWith("/admin") || safe.startsWith("/admin/login")) {
    return { pathname: "/admin", search: "" };
  }
  const cut = safe.indexOf("?");
  if (cut === -1) return { pathname: safe, search: "" };
  return { pathname: safe.slice(0, cut) || "/admin", search: safe.slice(cut) };
}

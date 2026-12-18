"use client";

import Link from "next/link";
import { Suspense, use, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMirror } from "@/lib/crm/use-mirror";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { signOutAccount } from "@/lib/crm/account-sign-out";
import { AgencyLogo } from "@/components/AgencyLogo";
import { AdminOmnibar } from "@/components/admin/AdminOmnibar";
import { HotelReplyToasts } from "@/components/admin/HotelReplyToasts";
import { ActionNoticeHost } from "@/components/crm/ActionNotice";
import { WhatsappDock } from "@/components/admin/WhatsappDock";
import type { InboxThread } from "@/lib/crm/whatsapp-inbox";
import { Icon } from "@/components/crm/icons";
import { MobileTabBar, SearchOverlay, SidebarGroups, UserMenu } from "@/components/admin/AdminNavParts";
import {
  activeAdminNavHref,
  adminNavGroups,
  adminPageTitle,
  EMPTY_NAV_COUNTS,
  openAdminNavGroups,
  parseCollapsedGroups,
  toggleCollapsedGroup,
  type AdminNavCounts,
  type AdminNavGroup,
} from "@/lib/crm/admin-nav";
import type { Permission } from "@/lib/crm/agency-access";
import type { StaffRole } from "@/lib/crm/staff-team";

const COLLAPSED_KEY = "tba-admin-nav-collapsed";
const collapsedListeners = new Set<() => void>();

function subscribeCollapsed(callback: () => void) {
  collapsedListeners.add(callback);
  window.addEventListener("storage", callback);
  return () => {
    collapsedListeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) || "[]";
  } catch {
    return "[]";
  }
}

function writeCollapsed(next: string[]) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
  } catch {
    // Sans stockage, les groupes restent ouverts à la prochaine visite.
  }
  for (const listener of collapsedListeners) listener();
}

type DockSnap = {
  threads: InboxThread[];
  templates: { key: string; label: string }[];
  previewBlocked: boolean;
};

export function AdminNav({
  counts: countsInput = EMPTY_NAV_COUNTS,
  countsPromise = null,
  whatsappThreads = [],
  whatsappTemplates = [],
  whatsappPreview = false,
  dockPromise = null,
  staffName = "",
  staffRole = "",
  allows = null,
  showExample = false,
  unifiedHotelSearch = false,
  children,
}: {
  /** Les compteurs du menu (`adminBadges`). */
  counts?: AdminNavCounts;
  /** Lancé par le layout. Le menu se remplit sans retenir la page. */
  countsPromise?: Promise<AdminNavCounts> | null;
  whatsappThreads?: InboxThread[];
  whatsappTemplates?: { key: string; label: string }[];
  whatsappPreview?: boolean;
  dockPromise?: Promise<DockSnap> | null;
  staffName?: string;
  staffRole?: StaffRole | "";
  allows?: Partial<Record<Permission, boolean>> | null;
  showExample?: boolean;
  /** Entrées Recherche hôtels et Rapprochements. Le drapeau est lu côté serveur. */
  unifiedHotelSearch?: boolean;
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const counts = countsInput;
  const groups = useMemo(
    () => adminNavGroups({ role: staffRole, showExample, allows, unifiedHotelSearch }),
    [staffRole, showExample, allows, unifiedHotelSearch]
  );
  const partner = staffRole === "partner";
  const ratehawkCert = staffRole === "ratehawk_cert";
  const narrow = partner || ratehawkCert;
  const home = partner ? "/admin/little-emperors" : ratehawkCert ? "/admin/ratehawk" : "/admin";
  const search = searchParams.toString();
  const activeHref = activeAdminNavHref(groups, pathname, search);
  const searching = pathname === "/admin/recherche";
  const currentQuery = searching ? searchParams.get("q") || "" : "";
  // Le layout persiste d’une page à l’autre : le champ suit l’URL (`?q=`) tant qu’on n’y tape pas.
  const [query, setQuery] = useMirror(currentQuery);
  const [searchOpen, setSearchOpen] = useState(false);
  const pendingSearchFocus = useRef(false);
  const collapsedRaw = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => "[]");
  const collapsed = useMemo(() => parseCollapsedGroups(collapsedRaw), [collapsedRaw]);
  const openIds = openAdminNavGroups(groups, collapsed, activeHref);
  const pageTitle = adminPageTitle(groups, pathname, search);

  useEffect(() => {
    if (!searchOpen || !pendingSearchFocus.current) return;
    pendingSearchFocus.current = false;
    const field = document.getElementById("admin-omnibar-overlay");
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (pathname === "/admin/login" || narrow) return;
    function onKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      const desktop = window.matchMedia("(min-width: 1024px)").matches;
      const field = document.getElementById(desktop ? "admin-omnibar" : "admin-omnibar-overlay");
      if (field instanceof HTMLInputElement) {
        field.focus();
        field.select();
        return;
      }
      pendingSearchFocus.current = true;
      setSearchOpen(true);
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [pathname, narrow]);

  if (pathname === "/admin/login") {
    return <main className="px-4 py-6 sm:px-6 sm:py-8">{children}</main>;
  }

  async function signOut() {
    // Route serveur : le signOut du navigateur attend Auth avant de naviguer.
    // S’il ne répond pas, le clic ne fait rien et le proxy renvoie vers /admin.
    await signOutAccount("local", partner ? "/admin/login?espace=myler" : "/admin/login");
  }

  function goSearch(q: string) {
    setSearchOpen(false);
    router.push(q ? `/admin/recherche?q=${encodeURIComponent(q)}` : "/admin/recherche");
  }

  function goHit(href: string) {
    setSearchOpen(false);
    router.push(href);
  }

  function toggleGroup(groupId: string) {
    writeCollapsed(toggleCollapsedGroup(collapsed, groupId));
  }

  const newBooking = (
    <Link
      href="/admin/reservations/nouveau"
      aria-current={pathname === "/admin/reservations/nouveau" ? "page" : undefined}
      className="admin-af-btn-accent admin-tap inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <Icon name="add" className="h-4 w-4" />
      Nouveau dossier
    </Link>
  );

  return (
    <>
      <header className="admin-chrome sticky top-0 z-50 w-full max-w-full overflow-x-clip bg-[var(--admin-navy)] pt-[env(safe-area-inset-top)] text-white lg:hidden">
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link href={home} aria-label={partner ? "Little Emperors" : ratehawkCert ? "Ratehawk" : "Accueil"} className="shrink-0">
              <AgencyLogo className="h-9 w-9" />
            </Link>
            <p className="truncate font-display text-sm font-semibold" aria-live="polite">
              {pageTitle}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {narrow ? null : (
              <>
                <Link
                  href="/admin/reservations/nouveau"
                  aria-label="Nouveau dossier"
                  aria-current={pathname === "/admin/reservations/nouveau" ? "page" : undefined}
                  className="admin-af-btn-accent admin-tap inline-flex h-11 w-11 items-center justify-center rounded-lg"
                >
                  <Icon name="add" className="h-5 w-5" />
                </Link>
                <button
                  type="button"
                  aria-label="Rechercher"
                  aria-expanded={searchOpen}
                  onClick={() => setSearchOpen(true)}
                  className="admin-tap inline-flex h-11 w-11 items-center justify-center rounded-lg text-white"
                >
                  <Icon name="search" className="h-5 w-5" />
                </button>
              </>
            )}
            <UserMenu name={staffName} role={staffRole} onSignOut={signOut} variant="dark" />
          </div>
        </div>
      </header>
      {searchOpen ? (
        <SearchOverlay
          open
          initialQuery={currentQuery}
          onClose={() => setSearchOpen(false)}
          onSubmit={goSearch}
          onNavigate={goHit}
        />
      ) : null}
      <aside
        aria-label={partner ? "Little Emperors" : ratehawkCert ? "Ratehawk" : "Barre latérale agence"}
        className="admin-chrome z-50 hidden w-72 flex-col bg-[var(--admin-navy)] px-5 py-6 text-white lg:fixed lg:left-0 lg:top-0 lg:flex lg:h-full lg:shrink-0"
      >
        <Link href={home} className="flex items-center gap-3 px-1">
          <AgencyLogo className="h-10 w-10" />
          <span className="flex flex-col leading-tight">
            <span className="font-label text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--admin-gold)]">
              Travel Business
            </span>
            <span className="text-sm font-medium text-[#dbe5f6]">
              {partner ? "MyLER partner" : ratehawkCert ? "Certification Ratehawk" : "Espace agence"}
            </span>
          </span>
        </Link>
        {narrow ? null : <div className="mt-5">{newBooking}</div>}
        <div className="mt-5 min-h-0 flex-1 overflow-y-auto pr-1">
          <Suspense
            fallback={
              <SidebarGroups
                groups={groups}
                activeHref={activeHref}
                counts={EMPTY_NAV_COUNTS}
                openIds={openIds}
                onToggle={toggleGroup}
              />
            }
          >
            {countsPromise ? (
              <LiveSidebar
                promise={countsPromise}
                groups={groups}
                activeHref={activeHref}
                openIds={openIds}
                onToggle={toggleGroup}
              />
            ) : (
              <SidebarGroups
                groups={groups}
                activeHref={activeHref}
                counts={counts}
                openIds={openIds}
                onToggle={toggleGroup}
              />
            )}
          </Suspense>
        </div>
      </aside>

      <div className="admin-shell lg:pl-72">
        <div className="flex min-w-0 items-stretch">
          <div className="min-w-0 flex-1">
            <header className="admin-chrome sticky top-0 z-40 hidden h-20 items-center justify-between border-b border-[var(--border)] bg-[rgba(250,249,246,0.9)] px-8 shadow-[0_1px_8px_rgba(11,25,44,0.04)] backdrop-blur-xl lg:flex">
              {partner ? (
                <p className="font-display text-lg font-bold text-[var(--admin-navy)]">Little Emperors</p>
              ) : ratehawkCert ? (
                <p className="font-display text-lg font-bold text-[var(--admin-navy)]">Ratehawk</p>
              ) : (
              <AdminOmnibar
                value={query}
                onValueChange={setQuery}
                onSubmit={goSearch}
                onNavigate={goHit}
                highlighted={searching}
              />
              )}
              <div className="ml-6 flex items-center gap-4">
                <UserMenu name={staffName} role={staffRole} onSignOut={signOut} />
              </div>
            </header>
            <main className={`min-w-0 max-w-full px-4 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-8 lg:pt-8 ${narrow ? "pb-8" : "pb-[calc(5rem+env(safe-area-inset-bottom))]"}`}>
              {children}
            </main>
          </div>
          {narrow ? null : (
            <div className="admin-chrome">
              {dockPromise ? (
                <Suspense fallback={null}>
                  <LiveDock promise={dockPromise} />
                </Suspense>
              ) : (
                <WhatsappDock threads={whatsappThreads} templates={whatsappTemplates} previewBlocked={whatsappPreview} />
              )}
            </div>
          )}
        </div>
      </div>
      {narrow ? null : (
        <div className="admin-chrome">
        <Suspense fallback={<MobileTabBar pathname={pathname} counts={EMPTY_NAV_COUNTS} />}>
          {countsPromise ? (
            <LiveTabs pathname={pathname} promise={countsPromise} />
          ) : (
            <MobileTabBar pathname={pathname} counts={counts} />
          )}
        </Suspense>
        </div>
      )}
      {narrow ? null : <HotelReplyToasts />}
      <ActionNoticeHost />
    </>
  );
}

function LiveSidebar({
  promise,
  groups,
  activeHref,
  openIds,
  onToggle,
}: {
  promise: Promise<AdminNavCounts>;
  groups: AdminNavGroup[];
  activeHref: string | null;
  openIds: string[];
  onToggle: (groupId: string) => void;
}) {
  const counts = use(promise);
  return (
    <SidebarGroups groups={groups} activeHref={activeHref} counts={counts} openIds={openIds} onToggle={onToggle} />
  );
}

function LiveTabs({ promise, pathname }: { promise: Promise<AdminNavCounts>; pathname: string }) {
  const counts = use(promise);
  return <MobileTabBar pathname={pathname} counts={counts} />;
}

function LiveDock({ promise }: { promise: Promise<DockSnap> }) {
  const dock = use(promise);
  return <WhatsappDock threads={dock.threads} templates={dock.templates} previewBlocked={dock.previewBlocked} />;
}

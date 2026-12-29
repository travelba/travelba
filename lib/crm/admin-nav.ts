/** Menu de l’espace agence : cinq entrées et Réglages, badges, entrée active, barre basse téléphone. */

import type { Permission } from "@/lib/crm/agency-access";
import type { StaffRole } from "@/lib/crm/staff-team";

export type AdminBadgeKey = "revolut" | "stripe" | "emails" | "le" | "pieces" | "whatsapp" | "hotels" | "costs" | "messages";

export type AdminNavCounts = Record<AdminBadgeKey, number>;

export const EMPTY_NAV_COUNTS: AdminNavCounts = {
  revolut: 0,
  stripe: 0,
  emails: 0,
  le: 0,
  pieces: 0,
  whatsapp: 0,
  hotels: 0,
  costs: 0,
  messages: 0,
};

export type AdminNavItem = {
  href: string;
  label: string;
  /** Nom d’icône de `components/crm/icons.tsx`. */
  icon: string;
  exact?: boolean;
  /** Un compteur, ou la somme de plusieurs (À encaisser = Revolut + Stripe). */
  badge?: AdminBadgeKey | AdminBadgeKey[];
  /** Ouvre dans un autre onglet (aperçu client). */
  newTab?: boolean;
};

export type AdminNavGroup = {
  id: string;
  label: string;
  /** Titre de la page quand les entrées du groupe sont ses onglets (`?onglet=`). Sinon l’entrée active. */
  title?: string;
  items: AdminNavItem[];
  /** Sous-groupes affichés dans la barre (Réglages). `items` reste la liste plate. */
  sections?: { id: string; label: string; items: AdminNavItem[] }[];
};

export const ADMIN_ROUTES = {
  accueil: "/admin",
  dossiers: "/admin/reservations",
  clients: "/admin/clients",
  boite: "/admin/boite",
  argent: "/admin/argent",
  reglages: "/admin/reglages",
} as const;

export type ReglagesAudience = "all" | "admin" | "manage_users" | "view_journal";

/** Une entrée de Réglages. Même liste pour la barre, les onglets et les cartes. */
export type ReglagesLink = {
  href: string;
  label: string;
  description: string;
  icon: string;
  audience: ReglagesAudience;
  /** Visible aussi pour l’agence quand la recherche hôtelière unifiée est ouverte. */
  alsoWhenUnified?: boolean;
  tab: boolean;
  exact?: boolean;
};

export type ReglagesSection = {
  id: "agence" | "facturation" | "communications";
  label: string;
  items: ReglagesLink[];
};

/** Source unique des Réglages : Agence, Facturation, Communications & Hôtels. */
export const REGLAGES_SECTIONS: ReglagesSection[] = [
  {
    id: "agence",
    label: "Agence",
    items: [
      {
        href: "/admin/equipe",
        label: "Équipe",
        description: "Collègues et partenaire MyLER.",
        icon: "user_cog",
        audience: "manage_users",
        tab: true,
      },
      {
        href: "/admin/cles",
        label: "Clés API",
        description: "Une clé par personne, pour brancher son assistant sur le CRM.",
        icon: "key",
        audience: "admin",
        tab: true,
      },
      {
        href: "/admin/journal",
        label: "Journal",
        description: "Ce que l’agence a fait, et qui.",
        icon: "history_edu",
        audience: "view_journal",
        tab: true,
      },
    ],
  },
  {
    id: "facturation",
    label: "Facturation",
    items: [
      {
        href: "/admin/reglages/facture",
        label: "Facture",
        description: "RIB de repli, échéance et mentions imprimées.",
        icon: "description",
        audience: "admin",
        tab: true,
      },
      {
        href: "/admin/reglages/depenses",
        label: "Dépenses types",
        description: "Raccourcis du bloc Dépenses : libellé et montant, en un clic.",
        icon: "receipt_long",
        audience: "admin",
        tab: true,
      },
    ],
  },
  {
    id: "communications",
    label: "Communications & Hôtels",
    items: [
      {
        href: "/admin/reglages/hotels",
        label: "Accès hôtels",
        description: "Qui peut chercher et réserver un hôtel depuis l’espace client.",
        icon: "lock",
        audience: "admin",
        tab: true,
      },
      {
        href: "/admin/reglages/liens-hotels",
        label: "Correspondances hôtels",
        description: "Fiches canoniques et liens entre fournisseurs, au même endroit.",
        icon: "verified",
        audience: "admin",
        alsoWhenUnified: true,
        tab: true,
      },
      {
        href: "/admin/concierge",
        label: "Savoir Concierge",
        description: "Ce que le Concierge sait répondre au client.",
        icon: "menu_book",
        audience: "admin",
        tab: true,
      },
      {
        href: "/admin/reglages/whatsapp",
        label: "Modèles WhatsApp",
        description: "Textes prêts pour le client.",
        icon: "chat",
        audience: "all",
        tab: true,
      },
      {
        href: "/admin/reglages/mails",
        label: "E-mails client",
        description: "Aperçu des e-mails que le client reçoit.",
        icon: "mail",
        audience: "all",
        tab: true,
      },
      {
        href: "/admin/reglages/gmail",
        label: "Diagnostic Gmail",
        description: "État de la boîte qui alimente la file.",
        icon: "activity",
        audience: "admin",
        tab: true,
      },
    ],
  },
];

export function reglagesLinkVisible(
  item: ReglagesLink,
  input: { admin: boolean; allows?: Partial<Record<Permission, boolean>> | null; unifiedHotelSearch?: boolean }
) {
  if (item.alsoWhenUnified && input.unifiedHotelSearch) return true;
  if (input.admin || item.audience === "all") return true;
  if (item.audience === "admin") return false;
  const allows = input.allows;
  if (allows == null) return false;
  return allows[item.audience] === true;
}

/** Sections visibles pour ce rôle. Les groupes vides disparaissent. */
export function visibleReglagesSections(input: {
  admin: boolean;
  allows?: Partial<Record<Permission, boolean>> | null;
  unifiedHotelSearch?: boolean;
}): ReglagesSection[] {
  return REGLAGES_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => reglagesLinkVisible(item, input)),
  })).filter((section) => section.items.length > 0);
}

export function reglagesNavItem(item: ReglagesLink): AdminNavItem {
  return { href: item.href, label: item.label, icon: item.icon, exact: item.exact };
}

/**
 * Les cinq entrées du menu, puis Réglages. Le libellé de l’entrée est le H1 de la page.
 * `allows` null : menu d’aujourd’hui. Renseigné (matrice en base) : Argent et Boîte suivent le droit du rôle.
 */
export function adminNavGroups(input: {
  role?: StaffRole | "";
  showExample?: boolean;
  allows?: Partial<Record<Permission, boolean>> | null;
  /** Recherche unifiée. Fermé : les deux entrées n’apparaissent pas. */
  unifiedHotelSearch?: boolean;
}): AdminNavGroup[] {
  if (input.role === "partner") {
    return [
      {
        id: "boite",
        label: "Little Emperors",
        items: [{ href: "/admin/little-emperors", label: "Little Emperors", icon: "hotel", exact: true }],
      },
    ];
  }
  if (input.role === "ratehawk_cert") {
    return [
      {
        id: "ratehawk",
        label: "Ratehawk",
        items: [{ href: "/admin/ratehawk", label: "Ratehawk", icon: "hotel", exact: true }],
      },
    ];
  }
  const admin = input.role === "admin";
  const allows = input.allows ?? null;
  const show = (permission: Permission) => !allows || allows[permission] === true;
  const reglagesSections = visibleReglagesSections({
    admin,
    allows,
    unifiedHotelSearch: input.unifiedHotelSearch,
  });
  const reglagesItems: AdminNavItem[] = [
    ...(admin ? [{ href: ADMIN_ROUTES.reglages, label: "Réglages", icon: "build", exact: true } satisfies AdminNavItem] : []),
    ...reglagesSections.flatMap((section) => section.items.map(reglagesNavItem)),
    ...(input.showExample
      ? [{ href: "/exemple", label: "Aperçu espace client", icon: "eye", newTab: true } satisfies AdminNavItem]
      : []),
  ];
  const groups: AdminNavGroup[] = [
    {
      id: "accueil",
      label: "Accueil",
      items: [{ href: ADMIN_ROUTES.accueil, label: "Accueil", icon: "home", exact: true }],
    },
    {
      id: "dossiers",
      label: "Dossiers",
      title: "Dossiers",
      items: [
        { href: ADMIN_ROUTES.dossiers, label: "Dossiers", icon: "luggage" },
        { href: "/admin/restaurants", label: "Restaurants", icon: "restaurant" },
        ...(input.unifiedHotelSearch
          ? [{ href: "/admin/hotels/recherche", label: "Recherche hôtels", icon: "search" } satisfies AdminNavItem]
          : [{ href: "/admin/ratehawk", label: "Ratehawk", icon: "hotel" } satisfies AdminNavItem]),
      ],
    },
    {
      id: "clients",
      label: "Clients",
      title: "Clients",
      items: [
        { href: ADMIN_ROUTES.clients, label: "Clients", icon: "group" },
        { href: "/admin/societes", label: "Sociétés", icon: "account_balance" },
        { href: `${ADMIN_ROUTES.clients}?filtre=echeance`, label: "Pièces à échéance", icon: "id_card", badge: "pieces" },
        ...(admin || input.allows?.review_signups
          ? [{ href: "/admin/inscriptions", label: "Inscriptions", icon: "person_add" } satisfies AdminNavItem]
          : []),
      ],
    },
    {
      id: "boite",
      label: "Boîte de réception",
      title: "Boîte de réception",
      items: [
        { href: `${ADMIN_ROUTES.boite}?onglet=fournisseurs`, label: "Fournisseurs", icon: "inbox", badge: ["emails", "le"] },
        { href: `${ADMIN_ROUTES.boite}?onglet=hotels`, label: "Hôtels", icon: "hotel", badge: "hotels" },
        { href: `${ADMIN_ROUTES.boite}?onglet=whatsapp`, label: "WhatsApp", icon: "forum", badge: "whatsapp" },
        { href: `${ADMIN_ROUTES.boite}?onglet=messages`, label: "Espace client", icon: "chat", badge: "messages" },
      ],
    },
    {
      id: "argent",
      label: "Argent",
      title: "Argent",
      items: [
        { href: `${ADMIN_ROUTES.argent}?onglet=a-encaisser`, label: "À encaisser", icon: "payments", badge: ["revolut", "stripe"] },
        { href: `${ADMIN_ROUTES.argent}?onglet=a-pointer`, label: "À pointer", icon: "receipt_long", badge: "costs" },
        { href: `${ADMIN_ROUTES.argent}?onglet=grand-livre`, label: "Grand livre", icon: "landmark" },
        { href: `${ADMIN_ROUTES.argent}?onglet=comptes`, label: "Comptes", icon: "account_balance" },
      ],
    },
    {
      id: "reglages",
      label: "Réglages",
      sections: reglagesSections.map((section) => ({
        id: section.id,
        label: section.label,
        items: section.items.map(reglagesNavItem),
      })),
      items: reglagesItems,
    },
  ];
  if (!allows || admin) return groups;
  return groups.filter((group) => {
    if (group.id === "argent") return show("view_finances");
    if (group.id === "boite") return show("view_inbox");
    return true;
  });
}

function splitHref(href: string) {
  const [withoutHash] = href.split("#");
  const [path, query = ""] = withoutHash.split("?");
  return { path, query: new URLSearchParams(query), hash: href.includes("#") };
}

/**
 * L’entrée active : le chemin le plus long qui préfixe la page, la requête (`?onglet=`, `?vue=`, `?filtre=echeance`)
 * l’emportant sur l’entrée sans requête. Une page à onglets sans `?onglet=` allume son premier onglet.
 * Une ancre ne s’allume jamais. Null hors menu.
 */
export function activeAdminNavHref(groups: AdminNavGroup[], pathname: string, search = ""): string | null {
  const current = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  let best = null as { href: string; score: number } | null;
  for (const group of groups) {
    group.items.forEach((item, index) => {
      const { path, query, hash } = splitHref(item.href);
      if (hash) return;
      const matchesPath = item.exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
      if (!matchesPath) return;
      let queryMatch = true;
      let defaultTab = false;
      for (const [key, value] of query.entries()) {
        if (current.get(key) === value) continue;
        if (key === "onglet" && index === 0 && !current.has("onglet")) {
          defaultTab = true;
          continue;
        }
        queryMatch = false;
      }
      if (!queryMatch) return;
      const score = path.length * 10 + (defaultTab ? 0 : [...query.keys()].length);
      if (!best || score > best.score) best = { href: item.href, score };
    });
  }
  return best?.href ?? null;
}

export function adminNavBadge(item: Pick<AdminNavItem, "badge">, counts: AdminNavCounts) {
  if (!item.badge) return null;
  const keys = Array.isArray(item.badge) ? item.badge : [item.badge];
  const value = keys.reduce((sum, key) => sum + (counts[key] || 0), 0);
  return value > 0 ? value : null;
}

/** Groupes à montrer ouverts : ceux que l’agent n’a pas repliés, et toujours celui de la page courante. */
export function openAdminNavGroups(groups: AdminNavGroup[], collapsed: Iterable<string>, activeHref: string | null) {
  const closed = new Set(collapsed);
  return groups.filter((group) => !closed.has(group.id) || group.items.some((item) => item.href === activeHref)).map((group) => group.id);
}

export function parseCollapsedGroups(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

export function toggleCollapsedGroup(collapsed: string[], groupId: string) {
  return collapsed.includes(groupId) ? collapsed.filter((id) => id !== groupId) : [...collapsed, groupId];
}

/** Barre basse téléphone : les cinq entrées du menu. Réglages est dans le menu utilisateur. */
export type AdminMobileTab = {
  id: "accueil" | "dossiers" | "clients" | "boite" | "argent";
  label: string;
  icon: string;
  href: string;
  /** Chemins qui allument l’onglet. */
  paths: string[];
  badges: AdminBadgeKey[];
};

export const ADMIN_MOBILE_TABS: AdminMobileTab[] = [
  { id: "accueil", label: "Accueil", icon: "home", href: ADMIN_ROUTES.accueil, paths: ["/admin"], badges: [] },
  {
    id: "dossiers",
    label: "Dossiers",
    icon: "luggage",
    href: ADMIN_ROUTES.dossiers,
    paths: ["/admin/reservations", "/admin/restaurants", "/admin/formalites", "/admin/services", "/admin/ratehawk", "/admin/hotels"],
    badges: [],
  },
  { id: "clients", label: "Clients", icon: "group", href: ADMIN_ROUTES.clients, paths: ["/admin/clients", "/admin/inscriptions"], badges: [] },
  {
    id: "boite",
    label: "Boîte",
    icon: "inbox",
    href: ADMIN_ROUTES.boite,
    paths: ["/admin/boite", "/admin/emails", "/admin/whatsapp", "/admin/little-emperors", "/admin/hotels-demandes"],
    badges: ["emails", "le", "whatsapp", "hotels", "messages"],
  },
  {
    id: "argent",
    label: "Argent",
    icon: "payments",
    href: ADMIN_ROUTES.argent,
    paths: ["/admin/argent", "/admin/transactions", "/admin/revolut", "/admin/stripe", "/admin/pliant", "/admin/comptabilite"],
    badges: ["revolut", "stripe", "costs"],
  },
];

export function mobileTabActive(tab: AdminMobileTab, pathname: string) {
  return tab.paths.some((path) => (path === "/admin" ? pathname === path : pathname === path || pathname.startsWith(`${path}/`)));
}

export function mobileTabBadge(tab: AdminMobileTab, counts: AdminNavCounts) {
  const total = tab.badges.reduce((sum, key) => sum + (counts[key] || 0), 0);
  return total > 0 ? total : null;
}

/** Titre court de l’en-tête téléphone : l’entrée du menu (ou le titre de sa page à onglets), sinon la page connue. */
export function adminPageTitle(groups: AdminNavGroup[], pathname: string, search = "") {
  if (pathname === "/admin/reservations/nouveau") return "Nouveau dossier";
  if (/^\/admin\/reservations\/[^/]+/.test(pathname)) return "Dossier";
  if (/^\/admin\/clients\/[^/]+/.test(pathname)) return "Fiche client";
  if (pathname.startsWith("/admin/inscriptions")) return "Inscriptions";
  if (pathname.startsWith("/admin/transactions/client/")) return "Transactions du client";
  if (pathname === "/admin/restaurants/catalogue") return "Catalogue restaurants";
  if (pathname === "/admin/restaurants/aujourdhui" || pathname === "/admin/restaurants") return "Restaurants";
  if (pathname === "/admin/recherche") return "Recherche";
  if (pathname === "/admin/hotels/recherche") return "Recherche hôtels";
  if (pathname === "/admin/hotels/rapprochements" || pathname === "/admin/reglages/liens-hotels") return "Correspondances hôtels";
  if (pathname === "/admin/reglages" || pathname.startsWith("/admin/reglages/")) return "Réglages";
  if (pathname === "/admin/journal") return "Journal";
  if (/^\/admin\/equipe\/[^/]+/.test(pathname)) return "Collègue";
  const active = activeAdminNavHref(groups, pathname, search);
  for (const group of groups) {
    const item = group.items.find((entry) => entry.href === active);
    if (item) return group.title || item.label;
  }
  return "Espace agence";
}

/** Initiales de l’agent pour l’avatar : « VB », sinon « TB ». */
export function staffInitials(name: string) {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "TB"
  );
}

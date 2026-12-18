import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  aggregateUsage,
  businessAuditRows,
  controlFallback,
  controlLabel,
  deviceFromWidth,
  eventsFromAuditDetail,
  isBusinessAuditEvent,
  normalizeAdminRoute,
  parseUsageBatch,
  sanitizeLabel,
  toUsageAuditRow,
  zoneFromLandmarks,
  type UsageEvent,
} from "./ui-usage";

const UUID = "550e8400-e29b-41d4-a716-446655440000";

function click(partial: Partial<UsageEvent> & Pick<UsageEvent, "route" | "target" | "device">): UsageEvent {
  return {
    kind: "ui_click",
    zone: "contenu",
    width: partial.device === "mobile" ? 390 : partial.device === "tablet" ? 800 : 1280,
    touch: partial.device === "mobile",
    standalone: false,
    n: 1,
    ...partial,
  };
}

test("les routes d’admin perdent l’identifiant, la référence et la requête", () => {
  assert.equal(normalizeAdminRoute(`/admin/dossiers/${UUID}`), "/admin/dossiers/:id");
  assert.equal(normalizeAdminRoute("/admin/dossiers/TB-2026-0033"), "/admin/dossiers/:id");
  assert.equal(normalizeAdminRoute("/admin/clients/tb-2026-0007?q=jean.dupont@mail.com"), "/admin/clients/:id");
  assert.equal(normalizeAdminRoute(`/admin/hotels/${UUID}#chambre`), "/admin/hotels/:id");
  assert.equal(normalizeAdminRoute("/admin/devis/TB-2026-0102"), "/admin/devis/:id");
  assert.equal(normalizeAdminRoute(`/admin/reservations/${UUID}/carnet-pdf`), "/admin/reservations/:id/carnet-pdf");
  assert.equal(normalizeAdminRoute("/admin/reservations/nouveau"), "/admin/reservations/nouveau");
  assert.equal(normalizeAdminRoute("/admin/clients/jean-dupont"), "/admin/clients/:id");
  assert.equal(normalizeAdminRoute("/admin/recherche?q=Dupont+%2B33612345678"), "/admin/recherche");
  assert.equal(normalizeAdminRoute("/mon-compte"), null);
  assert.equal(normalizeAdminRoute("https://travelba.fr/admin/boite?onglet=fournisseurs"), "/admin/boite");
});

test("le format d’écran suit la largeur", () => {
  assert.equal(deviceFromWidth(390), "mobile");
  assert.equal(deviceFromWidth(767), "mobile");
  assert.equal(deviceFromWidth(768), "tablet");
  assert.equal(deviceFromWidth(1023), "tablet");
  assert.equal(deviceFromWidth(1024), "desktop");
  assert.equal(deviceFromWidth(Number.NaN), "mobile");
});

test("le libellé ne garde ni e-mail, ni téléphone, ni montant, ni nom propre", () => {
  assert.equal(sanitizeLabel("Enregistrer", "bouton"), "Enregistrer");
  assert.equal(sanitizeLabel("Écrire à jean.dupont@mail.com", "bouton"), "Écrire à");
  assert.equal(sanitizeLabel("Appeler 06 12 34 56 78", "bouton"), "Appeler");
  assert.equal(sanitizeLabel("Payer 1 240,00 €", "bouton"), "Payer");
  assert.equal(sanitizeLabel("Jean Dupont", "client"), "client");
  assert.equal(sanitizeLabel("TB-2026-0033", "dossier"), "dossier");
  assert.equal(sanitizeLabel("a".repeat(80), "bouton").length, 60);
  assert.equal(
    controlLabel({
      dataTrack: "enregistrer-sejour",
      ariaLabel: "Jean Dupont",
      title: null,
      text: "jean.dupont@mail.com",
      fallback: "bouton",
    }),
    "enregistrer-sejour"
  );
  assert.equal(
    controlLabel({
      dataTrack: null,
      ariaLabel: null,
      title: null,
      text: "Léa Martin",
      fallback: controlFallback({ tag: "A", role: null, href: "/admin/clients/x", inList: true }),
    }),
    "client"
  );
  assert.equal(zoneFromLandmarks({
    dataZone: "En-tête",
    dialog: true,
    navigation: false,
    header: false,
    aside: false,
    form: false,
    main: false,
  }), "en-tete");
  assert.equal(zoneFromLandmarks({
    dataZone: null,
    dialog: false,
    navigation: true,
    header: true,
    aside: false,
    form: false,
    main: false,
  }), "navigation");
});

test("le lot est strict et ne stocke aucune donnée client", () => {
  const raw = {
    kind: "ui_click" as const,
    route: `/admin/reservations/${UUID}?client=jean.dupont@mail.com`,
    target: "Léa Martin",
    zone: "En-tête",
    device: "mobile" as const,
    width: 390,
    touch: true,
    standalone: false,
  };
  const ok = parseUsageBatch({ events: [raw] });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.events[0]?.route, "/admin/reservations/:id");
  assert.equal(ok.events[0]?.target, "action");
  assert.equal(sanitizeLabel("Payer 90 €", "bouton"), "Payer");
  assert.equal(sanitizeLabel("Little Emperors", "bouton"), "Little Emperors");
  const row = toUsageAuditRow("staff-1", "user-1", ok.events);
  assert.equal(row.entity_type, "ui_usage");
  assert.equal(row.actor_kind, "human");
  assert.equal(row.action, "ui_usage");
  assert.equal("customer_id" in row, false);
  assert.equal("booking_id" in row, false);
  assert.equal("email_ingest_id" in row, false);
  assert.equal(JSON.stringify(row).includes("jean.dupont"), false);
  assert.equal(parseUsageBatch({ events: [], client: "Léa Martin" }).ok, false);
  assert.equal(parseUsageBatch({ events: Array.from({ length: 51 }, () => raw) }).ok, false);
  const noisy = parseUsageBatch({
    events: [raw, { ...raw, email: "a@b.c" }],
  });
  assert.equal(noisy.ok, true);
  if (noisy.ok) assert.equal(noisy.events.length, 1);
});

test("le résumé sépare mobile et ordinateur et nomme les pages peu ouvertes", () => {
  const events: UsageEvent[] = [
    click({ route: "/admin/reservations/:id", target: "Enregistrer", device: "mobile", zone: "entete", n: 8 }),
    click({ route: "/admin/reservations/:id", target: "Enregistrer", device: "desktop", zone: "entete", n: 3 }),
    click({ route: "/admin/boite", target: "Déposer", device: "desktop", zone: "contenu", n: 1 }),
    { kind: "ui_page", route: "/admin", target: "page", zone: "page", device: "mobile", width: 390, touch: true, standalone: false, n: 4 },
    { kind: "ui_page", route: "/admin/reservations", target: "page", zone: "page", device: "desktop", width: 1280, touch: false, standalone: true, n: 2 },
    { kind: "ui_page", route: "/admin/argent", target: "page", zone: "page", device: "tablet", width: 800, touch: false, standalone: false, n: 1 },
  ];
  const summary = aggregateUsage(events, ["/admin", "/admin/reservations", "/admin/cles", "/admin/argent"]);
  assert.equal(summary.total, 19);
  assert.deepEqual(summary.repartition, { mobile: 12, tablet: 1, desktop: 6 });
  assert.equal(summary.boutons_mobile[0]?.cible, "Enregistrer");
  assert.equal(summary.boutons_mobile[0]?.nombre, 8);
  assert.equal(summary.boutons_desktop.some((row) => row.cible === "Enregistrer"), true);
  assert.equal(summary.boutons_mobile.some((row) => row.cible === "Déposer"), false);
  assert.equal(summary.pages.mobile[0]?.route, "/admin");
  assert.equal(summary.pages.desktop[0]?.route, "/admin/reservations");
  assert.equal(summary.pages.tablet[0]?.route, "/admin/argent");
  assert.equal(summary.peu_utilisees.some((row) => row.route === "/admin/cles" && row.nombre === 0), true);
  assert.equal(summary.peu_utilisees.some((row) => row.route === "/admin/boite" && row.zone === "contenu" && row.nombre === 1), true);
  assert.equal(summary.peu_utilisees.some((row) => row.route === "/admin" && row.nombre === 0), false);
});

test("une ligne relue est renormalisée", () => {
  const events = eventsFromAuditDetail({
    events: [
      {
        kind: "ui_click",
        route: "/admin/clients/Jean",
        target: "jean.dupont@mail.com",
        zone: "liste",
        device: "desktop",
        width: 1440,
        touch: false,
        standalone: false,
        n: 2,
      },
    ],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.route, "/admin/clients/:id");
  assert.equal(events[0]?.target, "action");
  assert.equal(events[0]?.n, 2);
});

test("le journal métier ignore l’usage d’interface", () => {
  const rows = businessAuditRows([
    { entity_type: "ui_usage", action: "ui_usage", summary: "Usage interface · 4" },
    { entity_type: "email_ingest", action: "ui_click", summary: "Enregistrer" },
    { entity_type: "booking", action: "titre_dossier", summary: "Titre du dossier" },
    { action: "invitation_client", summary: "Invitation envoyée" },
  ]);
  assert.deepEqual(
    rows.map((row) => row.summary),
    ["Titre du dossier", "Invitation envoyée"]
  );
  assert.equal(isBusinessAuditEvent({ entity_type: "ui_usage", action: "titre_dossier" }), false);
  assert.equal(isBusinessAuditEvent({ entity_type: "booking", action: "ui_page" }), false);
});

test("chaque lecture de crm_audit_events exclut ui_usage", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (name.endsWith(".ts") || name.endsWith(".tsx")) files.push(full);
    }
  };
  walk("app");
  walk("lib");
  walk("components");
  const misses: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const re = /\.from\(\s*["']crm_audit_events["']\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(source))) {
      const after = source.slice(match.index, match.index + 280);
      if (!/\.select\s*\(/.test(after)) continue;
      const before = source.slice(Math.max(0, match.index - 200), match.index);
      const guarded = /withoutUiUsage\s*\(/.test(before);
      const ownUsage = /\.eq\(\s*["']entity_type["']\s*,\s*["']ui_usage["']\s*\)/.test(after);
      if (!guarded && !ownUsage) misses.push(`${file}:${match.index}`);
    }
  }
  assert.deepEqual(misses, []);
});

test("le capteur n’envoie pas la saisie et part en beacon", () => {
  const source = readFileSync("components/admin/AdminUsageTracker.tsx", "utf8");
  assert.equal(source.includes(".value"), false);
  assert.match(source, /input, textarea, select, option/);
  assert.match(source, /sendBeacon/);
  assert.match(source, /capture:\s*true/);
  assert.match(source, /passive:\s*true/);
  assert.match(source, /visibilitychange/);
  assert.match(source, /pagehide/);
  assert.match(source, /15_000|USAGE_FLUSH_MS/);
  assert.match(source, /USAGE_FLUSH_AT/);
  const layout = readFileSync("app/admin/layout.tsx", "utf8");
  assert.match(layout, /staff \? <AdminUsageTracker \/> : null/);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  activityDetailWithContext,
  activityDevice,
  activitySessions,
  groupConsultations,
  hashJournalIp,
  profileFieldChanges,
  scrubActivityText,
  sensitiveSearchTerm,
  tellActivity,
  truncateIp,
} from "./activity-story";

test("ouvrir les hôtels dit la rubrique de l’espace client, sans inventer d’hôtel ni d’appareil", () => {
  const story = tellActivity({
    name: "Benjamin Roussel",
    action: "view",
    summary: "A ouvert les hôtels",
    path: "/mon-compte/hotels",
    clientHref: "/admin/clients/benjamin",
  });
  assert.equal(
    story.text,
    "Benjamin Roussel (client) a ouvert la rubrique Hôtels depuis son espace client"
  );
  assert.equal(story.kind, "consultation");
  assert.deepEqual(story.segments[0], { kind: "link", text: "Benjamin Roussel", href: "/admin/clients/benjamin" });
  assert.equal(story.text.includes("mobile"), false);
  assert.equal(story.text.includes("Fairmont"), false);
});

test("une fiche hôtel nomme le dossier, l’espace et l’appareil", () => {
  const story = tellActivity({
    name: "Benjamin Roussel",
    action: "hotel_view",
    summary: "A ouvert l’hôtel Fairmont Mayakoba",
    detail: "Riviera Maya",
    path: "/mon-compte/hotels",
    context: { device: "mobile", surface: "espace_client", role: "client" },
    booking: { label: "TB-2026-0211", href: "/admin/reservations/dossier" },
  });
  assert.equal(
    story.text,
    "Benjamin Roussel (client) a consulté la fiche hôtel Fairmont Mayakoba à Riviera Maya du dossier TB-2026-0211 depuis son espace client, sur mobile"
  );
  const link = story.segments.find((part) => part.kind === "link" && part.text === "TB-2026-0211");
  assert.equal(link && link.kind === "link" ? link.href : "", "/admin/reservations/dossier");
});

test("une recherche montre le terme et le nombre, et masque un terme sensible", () => {
  const story = tellActivity({
    name: "Camille Morel",
    action: "hotel_search",
    summary: "A cherché Mykonos, 12–19 juil., 2 adultes",
    detail: "14 hôtels · réel",
    path: "/mon-compte/hotels",
  });
  assert.match(story.text, /a cherché « Mykonos », 12–19 juil\., 2 adultes · 14 résultats/);
  assert.equal(story.aside, "Mode réel");
  assert.equal(story.kind, "recherche");
  const hidden = tellActivity({
    name: "Camille Morel",
    action: "hotel_search",
    summary: "A cherché ada@exemple.fr",
    detail: "3 hôtels",
  });
  assert.match(hidden.text, /a lancé une recherche · 3 résultats/);
  assert.equal(hidden.text.includes("ada@"), false);
  assert.equal(sensitiveSearchTerm("12AB345678"), true);
});

test("une modification montre l’avant et l’après, jamais l’IBAN ni un passeport", () => {
  const changes = profileFieldChanges(
    { phone: "+33611111111", city: "Lyon", iban: "FR761111" },
    { phone: "+33622222222", city: "Lyon", iban: "FR762222" }
  );
  assert.deepEqual(changes, [
    { field: "téléphone", before: "+33611111111", after: "+33622222222" },
    { field: "IBAN", before: "masqué", after: "masqué" },
  ]);
  const story = tellActivity({
    name: "Camille Morel",
    action: "profile",
    summary: "A mis à jour sa fiche : téléphone, IBAN",
    detail: activityDetailWithContext(null, { changes, device: "desktop", surface: "espace_client" }),
    context: { changes, device: "desktop", surface: "espace_client" },
  });
  assert.match(story.text, /Camille Morel \(client\) a modifié sa fiche depuis son espace client, sur ordinateur/);
  assert.equal(story.changes[0].before, "+33611111111");
  assert.equal(story.text.includes("FR76"), false);
  assert.equal(scrubActivityText("Passeport P<FRASMITH<<ADA<<<<<<<<<<<<<<<< 12AB345678").includes("12AB345678"), false);
});

test("les consultations répétées se regroupent avec les heures", () => {
  const grouped = groupConsultations([
    { id: "a", action: "view", summary: "A ouvert les hôtels", path: "/mon-compte/hotels", time: "09h07", bookingId: null },
    { id: "b", action: "hotel_search", summary: "A cherché Mykonos", path: "/mon-compte/hotels", time: "09h08", bookingId: null },
    { id: "c", action: "view", summary: "A ouvert les hôtels", path: "/mon-compte/hotels", time: "11h02", bookingId: null },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].count, 2);
  assert.deepEqual(grouped[0].times, ["09h07", "11h02"]);
  const story = tellActivity({
    name: "Benjamin Roussel",
    action: "view",
    summary: "A ouvert les hôtels",
    path: "/mon-compte/hotels",
    count: grouped[0].count,
    times: grouped[0].times,
  });
  assert.match(story.text, /a consulté 2 fois la rubrique Hôtels/);
  assert.deepEqual(story.times, ["09h07", "11h02"]);
});

test("le parcours suit la connexion, les gestes et la déconnexion", () => {
  const sessions = activitySessions([
    { id: "1", action: "view", time: "09h01" },
    { id: "2", action: "login", time: "09h07" },
    { id: "3", action: "view", time: "09h08" },
    { id: "4", action: "sign-out", time: "09h20" },
  ]);
  assert.equal(sessions[0].title, "Session déjà ouverte");
  assert.equal(sessions[1].title, "Connexion à 09h07");
  assert.deepEqual(sessions[1].events.map((event) => event.id), ["2", "3", "4"]);
});

test("un envoi, un passeport et le concierge ont le bon rôle", () => {
  const sent = tellActivity({
    name: "Camille Morel",
    action: "whatsapp_carte_embarquement",
    summary: "Carte d’embarquement envoyée · Camille · AF123",
    clientHref: "/admin/clients/camille",
    booking: { label: "Tel-Aviv (TB-2026-0055)", href: "/admin/reservations/b1" },
  });
  assert.match(sent.text, /^L’agence \(système\) a envoyé un WhatsApp à Camille Morel/);
  assert.match(sent.text, /du dossier Tel-Aviv \(TB-2026-0055\)/);
  assert.equal(sent.kind, "envoi");
  const file = tellActivity({
    name: "Camille Morel",
    action: "download",
    summary: "A téléchargé : Passeport de Camille",
    path: "/mon-compte/profil/documents",
  });
  assert.match(file.text, /a téléchargé Passeport de Camille depuis son espace client/);
  assert.equal(file.kind, "document");
  const bot = tellActivity({
    name: "Camille Morel",
    action: "concierge",
    summary: "Le concierge : a noté un restaurant",
    clientHref: "/admin/clients/camille",
  });
  assert.match(bot.text, /^Le concierge \(bot\) a noté un restaurant pour Camille Morel/);
  assert.equal(bot.kind, "bot");
});

test("l’appareil se lit sur le navigateur, l’IP stockée n’est plus une adresse", () => {
  assert.equal(activityDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile"), "mobile");
  assert.equal(activityDevice("Mozilla/5.0 (Macintosh) Safari"), "desktop");
  assert.equal(truncateIp("203.0.113.44"), "203.0.113.0");
  const hashed = hashJournalIp("203.0.113.44");
  assert.match(hashed || "", /^h:[a-f0-9]{16}$/);
  assert.equal((hashed || "").includes("203.0.113"), false);
  assert.equal(hashJournalIp(hashed), hashed);
  assert.equal(hashJournalIp("  "), null);
});

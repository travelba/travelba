import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { explainReview, hasReviewMark, openReadableReview, reviewAlertHasReason, reviewDoubts, reviewHeadline, reviewStepLabel, snapshotReview, storedReviewReason, verifiedJournalSummary, withoutReviewMark } from "./review-doubt";

test("une carte sans drapeau ne dit rien", () => {
  assert.deepEqual(
    reviewDoubts({
      kind: "hotel",
      title: "Phuket",
      details: { city: "Phuket", needs_review: false },
    }),
    []
  );
});

test("une option dont le nom est la ville dit les deux", () => {
  const july = {
    kind: "hotel",
    title: "Phuket",
    start_at: "2027-07-15",
    end_at: "2027-07-20",
    details: {
      hotel_name: "Phuket",
      city: "Phuket",
      needs_review: true,
      source_file_name: "OPT-Option 153182539 Juillet.pdf",
    },
  };
  assert.equal(reviewStepLabel(july), "Phuket, 15–20 juil");
  assert.deepEqual(reviewDoubts(july), [
    "Le fichier « OPT-Option 153182539 Juillet.pdf » est une option, pas une confirmation.",
    "Le nom lu est la ville (Phuket), pas l’établissement.",
  ]);
});

test("sans nom d’hôtel, la carte qui porte la ville le dit", () => {
  const august = {
    kind: "hotel",
    title: "Phuket",
    start_at: "2027-08-15",
    end_at: "2027-08-20",
    details: {
      city: "Phuket",
      needs_review: true,
      source_file_name: "OPT-Option 154182539 Aout.pdf",
    },
  };
  assert.equal(reviewStepLabel(august), "Phuket, 15–20 août");
  assert.match(reviewDoubts(august).join(" "), /n’a pas été lu/);
  assert.match(reviewDoubts(august).join(" "), /option/i);
});

test("la phrase enregistrée remplace la déduction", () => {
  assert.deepEqual(
    reviewDoubts({
      kind: "hotel",
      title: "Option villa",
      details: {
        needs_review: true,
        review_reason: "Issue d’un devis, pas d’une confirmation.",
        source_file_name: "devis.pdf",
        hotel_name: "Passion",
        city: "Paris",
      },
    }),
    ["Issue d’un devis, pas d’une confirmation."]
  );
  assert.equal(storedReviewReason({ review_reason: "court" }), "");
  assert.equal(storedReviewReason({ review_reason: "Nom d’hôtel illisible" }), "Nom d’hôtel illisible.");
});

test("un drapeau sans indice le dit", () => {
  assert.deepEqual(
    reviewDoubts({ kind: "flight", title: "Rome → Paris", details: { needs_review: true } }),
    ["La lecture est marquée douteuse, sans préciser le champ."]
  );
});

test("un mail sans champ douteux dit que la carte entière vient de l’e-mail", () => {
  const flight = {
    kind: "flight",
    title: "Tel Aviv → Addis Abeba",
    start_at: "2026-12-16T00:45:00",
    details: {
      needs_review: true,
      review_reason: "À vérifier avant de montrer au client.",
      source_file_name: "recu.pdf",
      flight_number: "ET 405",
      from: "TLV",
      to: "ADD",
    },
  };
  const [row] = explainReview(flight);
  assert.equal(row?.code, "mail");
  assert.match(row?.reason || "", /e-mail/);
  assert.equal(row?.fields.length, 0);
  assert.equal(row?.source?.file, "recu.pdf");
  assert.match(row?.action || "", /recu\.pdf/);
  assert.equal(reviewDoubts(flight)[0], "À vérifier avant de montrer au client.");
  const snapped = snapshotReview(flight);
  assert.equal(explainReview(snapped)[0]?.code, "mail");
});

test("un hôtel web n’affiche que les valeurs enregistrées par la recherche", () => {
  const hotel = {
    kind: "hotel",
    title: "Radisson Blu Anchorage Hotel",
    start_at: "2026-12-16",
    end_at: "2026-12-20",
    details: {
      needs_review: true,
      review_reason: "Infos hôtel trouvées par recherche web",
      source_file_name: "corps-email.txt",
      address: "1A Ozumba Mbadiwe St",
      check_in_time: "14:00",
      web_sources: ["https://www.example-hotel.test/contact"],
      web_facts: {
        address: "1a Ozumba Mbadiwe Road",
        check_in_time: "14:00",
        website: "https://www.example-hotel.test/",
        description: "",
        reception: { phone: "+234000", email: null },
        sources: ["https://www.example-hotel.test/contact"],
      },
    },
  };
  const [row] = explainReview(hotel);
  assert.equal(row?.code, "hotel_web");
  const address = row?.fields.find((field) => field.key === "address");
  assert.equal(address?.value, "1a Ozumba Mbadiwe Road");
  assert.equal(address?.alternative, "1A Ozumba Mbadiwe St");
  const arrival = row?.fields.find((field) => field.key === "check_in_time");
  assert.equal(arrival?.value, "14:00");
  assert.equal(arrival?.alternative, null);
  assert.equal(row?.fields.some((field) => field.key === "description"), false);
  assert.equal(row?.source?.file, "corps-email.txt");
  assert.match(row?.source?.urls.join(" ") || "", /example-hotel\.test/);
  assert.match(reviewHeadline(hotel), /recherche/);
});

test("un doute déjà structuré n’est pas réécrit", () => {
  const item = {
    kind: "flight",
    title: "Rome → Paris",
    details: {
      needs_review: true,
      review_reason: "À vérifier avant de montrer au client.",
      review_findings: [
        {
          code: "lecture",
          reason: "Le terminal n’est pas lisible.",
          fields: [{ key: "terminal", label: "Terminal", value: "2", alternative: "3" }],
          source: { kind: "fichier", file: "billet.pdf", page: 2, excerpt: "Terminal 2", url: null, urls: [] },
          action: "Vérifier le terminal dans « billet.pdf ».",
        },
      ],
    },
  };
  const [row] = explainReview(item);
  assert.equal(row?.code, "lecture");
  assert.equal(row?.fields[0]?.value, "2");
  assert.equal(row?.fields[0]?.alternative, "3");
  assert.equal(row?.source?.page, 2);
  assert.equal(row?.source?.excerpt, "Terminal 2");
  assert.doesNotMatch(row?.reason || "", /e-mail/);
});

test("une alerte sans raison lisible n’est pas créée", () => {
  const empty: Record<string, unknown> = { flight_number: "ET 405" };
  assert.equal(openReadableReview(empty, ""), false);
  assert.equal(openReadableReview(empty, "court"), false);
  assert.equal(openReadableReview(empty, "......"), false);
  assert.notEqual(empty.needs_review, true);
  assert.equal(reviewAlertHasReason(empty), false);

  const kept = snapshotReview({
    kind: "flight",
    title: "Tel Aviv → Addis Abeba",
    details: { needs_review: true, flight_number: "ET 405" },
  });
  assert.notEqual(kept.details?.needs_review, true);
  assert.equal(explainReview(kept).length, 0);

  const details: Record<string, unknown> = {};
  assert.equal(openReadableReview(details, "Le terminal n’est pas lisible"), true);
  assert.equal(details.needs_review, true);
  assert.equal(reviewAlertHasReason(details), true);
  assert.match(storedReviewReason(details), /terminal/);
});

test("le code ne pose pas needs_review sans une raison à côté", () => {
  const root = new URL("../..", import.meta.url);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!name.endsWith(".ts") && !name.endsWith(".tsx")) continue;
      if (name.endsWith(".test.ts") || name.endsWith(".test.tsx")) continue;
      files.push(path);
    }
  };
  walk(join(root.pathname, "lib"));
  walk(join(root.pathname, "components"));
  walk(join(root.pathname, "app"));
  const bare: string[] = [];
  for (const path of files) {
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (!/needs_review\s*[:=]\s*true\b/.test(line)) return;
      const window = lines.slice(index, index + 8).join("\n");
      if (/review_reason|openReadableReview/.test(window)) return;
      bare.push(`${relative(root.pathname, path)}:${index + 1}`);
    });
  }
  assert.deepEqual(bare, []);
});

test("vérifier retire le marqueur et garde le reste", () => {
  const details = withoutReviewMark({
    needs_review: true,
    review_reason: "À vérifier avant de montrer au client.",
    review_findings: [{ code: "mail", reason: "Toute carte créée depuis un e-mail reste à vérifier, avant de la montrer au client.", action: "Relire." }],
    hotel_name: "Mondrian",
    city: "Bordeaux",
  });
  assert.equal(hasReviewMark(details), false);
  assert.equal("needs_review" in details, false);
  assert.equal("review_reason" in details, false);
  assert.equal("review_findings" in details, false);
  assert.equal(details.hotel_name, "Mondrian");
  assert.equal(details.city, "Bordeaux");
  assert.deepEqual(
    reviewDoubts({ kind: "hotel", title: "Mondrian", details }),
    []
  );
  assert.equal(verifiedJournalSummary(["Rome → Paris"]), "Carte vérifiée : Rome → Paris.");
  assert.equal(verifiedJournalSummary(["Mondrian", "Transfert"]), "Cartes vérifiées : Mondrian, Transfert.");
});

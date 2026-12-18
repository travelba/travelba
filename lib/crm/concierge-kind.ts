const KIND_LABELS: Record<string, string> = {
  faq: "FAQ",
  policy: "Politique",
  politique: "Politique",
  tone: "Ton & style",
  ton: "Ton & style",
  partner: "Partenaire",
  partenaire: "Partenaire",
  service: "Service",
  services: "Service",
  condition: "Conditions",
  conditions: "Conditions",
  question: "Question",
  questions: "Question",
  formalite: "Formalité",
  formalité: "Formalité",
  visa: "Formalité",
  exemple: "Exemple",
  example: "Exemple",
  voix: "Ton & style",
};

/** Libellé français d’un savoir Concierge. Inconnu : première lettre en capitale. */
export function conciergeKindLabel(kind: string) {
  const key = kind.trim().toLowerCase();
  if (KIND_LABELS[key]) return KIND_LABELS[key];
  if (!key) return "Savoir";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export type FormalityBannerRow = {
  travelerId: string;
  name: string;
  status: "valide" | "en_cours";
  label: string;
  href: string | null;
};

export function formalityBannerLabel(status: "valide" | "en_cours") {
  return status === "valide" ? "Validé · PDF disponible" : "En cours par votre conseiller";
}

export function buildFormalityBanner(input: {
  travelers: { id: string; name: string }[];
  statuses: { traveler_id: string; status: string }[];
  documents: { traveler_id?: string | null; href: string | null }[];
}): FormalityBannerRow[] {
  const rows: FormalityBannerRow[] = [];
  for (const traveler of input.travelers) {
    const status = input.statuses.find((row) => row.traveler_id === traveler.id);
    const doc = input.documents.find((row) => row.traveler_id === traveler.id && row.href);
    if (status?.status === "pret" || doc) {
      rows.push({
        travelerId: traveler.id,
        name: traveler.name,
        status: "valide",
        label: formalityBannerLabel("valide"),
        href: doc?.href || null,
      });
      continue;
    }
    if (status && status.status !== "non_demande" && status.status !== "refuse") {
      rows.push({
        travelerId: traveler.id,
        name: traveler.name,
        status: "en_cours",
        label: formalityBannerLabel("en_cours"),
        href: null,
      });
    }
  }
  return rows;
}

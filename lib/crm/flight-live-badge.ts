import { flightClockLabel, flightGate, flightTerminal, readFlightWatch, type FlightCard } from "./flight-watch";

/** Badge discret du carnet. Vide tant qu’aucun statut live n’est connu. */
export function flightLiveBadge(item: FlightCard) {
  if (item.kind && item.kind !== "flight") return "";
  const watch = readFlightWatch(item.details);
  if (!watch.checked_at) return "";
  const bits: string[] = [];
  if (watch.status === "cancelled") bits.push("Annulé");
  else if (watch.status === "diverted") bits.push("Dérouté");
  else if (watch.status === "landed") bits.push("Arrivé");
  else if (watch.status === "en_route") bits.push("En vol");
  else if (watch.status === "delayed") bits.push("Retardé");
  else if (watch.status === "scheduled") bits.push("À l’heure");
  else return "";
  const estimated = flightClockLabel(watch.estimated_out || item.start_at);
  if (watch.status === "delayed" && estimated) bits.push(`Départ estimé ${estimated.replace("h", " h ")}`);
  const terminal = flightTerminal(item);
  if (terminal) bits.push(`Terminal ${terminal}`);
  const gate = flightGate(item);
  if (gate) bits.push(`Porte ${gate}`);
  return bits.join(" · ");
}

export function flightLiveBrief(item: FlightCard) {
  const line = flightLiveBadge(item);
  return line ? `Statut temps réel : ${line}. Ne pas répéter seulement l’horaire théorique.` : "";
}

export function flightAlertChange(input: {
  previousDelayMin: number;
  delayMin: number;
  previousGate: string;
  gate: string;
  previousTerminal: string;
  terminal: string;
}) {
  if (input.delayMin >= 20 && input.previousDelayMin < 20) {
    return { kind: "retard" as const, text: `Retard de ${input.delayMin} minutes.` };
  }
  if (input.delayMin >= 20 && input.delayMin !== input.previousDelayMin) {
    return { kind: "retard" as const, text: `Retard de ${input.delayMin} minutes.` };
  }
  if (input.gate && input.previousGate && input.gate !== input.previousGate) {
    return { kind: "porte" as const, text: `Changement de porte : ${input.gate}.` };
  }
  if (input.terminal && input.previousTerminal && input.terminal !== input.previousTerminal) {
    return { kind: "terminal" as const, text: `Changement de terminal : ${input.terminal}.` };
  }
  return null;
}

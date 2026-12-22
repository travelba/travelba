import { flightBaggageView } from "@/lib/crm/flight-baggage";

export function FlightBaggageBlock({
  details,
  returnDetails = null,
  compact = false,
}: {
  details: Record<string, unknown> | null | undefined;
  returnDetails?: Record<string, unknown> | null;
  compact?: boolean;
}) {
  const view = flightBaggageView(details);
  const retour = returnDetails ? flightBaggageView(returnDetails) : null;
  if (!view && !retour) return null;
  const sameReturn = Boolean(view && retour && view.resume === retour.resume && view.parPassager === retour.parPassager);
  const showPeople = Boolean(view && !view.parPassager && view.passagers.length > 1);
  const showReturnPeople = Boolean(retour && !sameReturn && !retour.parPassager && retour.passagers.length > 1);

  if (compact) {
    return (
      <p className="break-words text-xs leading-snug text-[var(--admin-navy)]" data-bagages="">
        {view ? view.resume : null}
        {retour && !sameReturn ? `${view ? " · " : ""}Retour : ${retour.resume}` : null}
      </p>
    );
  }

  return (
    <div className="space-y-2" data-bagages="">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Bagages inclus</p>
      {view ? <p>{retour && !sameReturn ? `Aller · ${view.resume}` : view.resume}</p> : null}
      {showPeople ? (
        <ul className="space-y-1 text-sm">
          {view?.passagers.map((person) => (
            <li key={person.nom}>
              <span className="font-semibold">{person.nom}</span>
              <span className="text-muted"> · {person.ligne}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {retour && !sameReturn ? <p>Retour · {retour.resume}</p> : null}
      {showReturnPeople ? (
        <ul className="space-y-1 text-sm">
          {retour?.passagers.map((person) => (
            <li key={`retour-${person.nom}`}>
              <span className="font-semibold">{person.nom}</span>
              <span className="text-muted"> · {person.ligne}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

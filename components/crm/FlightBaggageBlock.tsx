import { Icon } from "@/components/crm/icons";
import {
  baggageKindLabel,
  flightBaggageView,
  formatBaggagePieces,
  type BaggageKind,
  type FlightBaggageView,
} from "@/lib/crm/flight-baggage";

const ICON: Record<BaggageKind, string> = {
  soute: "baggage_soute",
  cabine: "baggage_cabine",
  sous_siege: "baggage_sous_siege",
};

function CategoryLine({ view }: { view: FlightBaggageView }) {
  if (!view.categories.length) {
    return <p className="break-words text-xs leading-snug text-[var(--admin-navy)]">{view.resume}</p>;
  }
  return (
    <ul className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-4 sm:gap-y-1">
      {view.categories.map((kind) => {
        const piece = view.pieces.find((row) => row.type === kind);
        const label = piece ? formatBaggagePieces([piece], { dimensions: false }) : baggageKindLabel(kind);
        return (
          <li key={kind} className="flex items-center gap-1.5 text-xs leading-snug text-[var(--admin-navy)]">
            <Icon name={ICON[kind]} className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

function TravelerRows({ view }: { view: FlightBaggageView }) {
  if (!view.passagers.length) return null;
  return (
    <ul className="divide-y divide-[#e5e3dc] border-y border-[#e5e3dc]">
      {view.passagers.map((person) => (
        <li key={person.nom} className="py-2">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">{person.nom}</p>
          <ul className="mt-1 space-y-1">
            {person.statuts.map((statut) => (
              <li key={statut.type} className="flex items-center gap-2 text-xs leading-snug">
                <Icon name={ICON[statut.type]} className="h-3.5 w-3.5 shrink-0 text-[var(--admin-navy)]" />
                <span className="w-[6.5rem] shrink-0 text-[var(--admin-navy)]">{baggageKindLabel(statut.type)}</span>
                <span className={statut.inclus ? "font-semibold text-[var(--admin-navy)]" : "text-muted"}>
                  {statut.libelle}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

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

  if (compact) {
    return (
      <div className="mt-1 space-y-1" data-bagages="">
        {view ? <CategoryLine view={view} /> : null}
        {retour && !sameReturn ? (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Retour</p>
            <CategoryLine view={retour} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-2" data-bagages="">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Bagages</p>
      {view ? (
        <>
          {retour && !sameReturn ? <p className="text-xs font-semibold text-muted">Aller</p> : null}
          <CategoryLine view={view} />
          <TravelerRows view={view} />
        </>
      ) : null}
      {retour && !sameReturn ? (
        <>
          <p className="text-xs font-semibold text-muted">Retour</p>
          <CategoryLine view={retour} />
          <TravelerRows view={retour} />
        </>
      ) : null}
    </div>
  );
}

"use client";

import { Field, fieldControlClass } from "@/components/crm/fields";
import {
  flightBaggageView,
  parseBaggageText,
  writeFlightBaggage,
  type BaggageKind,
  type BaggagePiece,
  type PassengerBaggage,
} from "@/lib/crm/flight-baggage";

const KINDS: { type: BaggageKind; label: string }[] = [
  { type: "soute", label: "Soute" },
  { type: "cabine", label: "Cabine" },
  { type: "sous_siege", label: "Sous le siège" },
];

function passengersOf(details: Record<string, unknown> | null | undefined) {
  const rows = Array.isArray(details?.passengers) ? details.passengers : [];
  return rows
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const row = entry as { first_name?: unknown; last_name?: unknown; baggage?: unknown };
      const nom = [row.first_name, row.last_name].map((part) => String(part || "").trim()).filter(Boolean).join(" ");
      return nom ? { nom, baggage: typeof row.baggage === "string" ? row.baggage : "" } : null;
    })
    .filter((row): row is { nom: string; baggage: string } => Boolean(row));
}

function pieceOf(pieces: BaggagePiece[], type: BaggageKind): BaggagePiece {
  return pieces.find((piece) => piece.type === type) || { type, quantite: 0, poids_kg: null, dimensions: null };
}

function withPiece(pieces: BaggagePiece[], next: BaggagePiece) {
  const rest = pieces.filter((piece) => piece.type !== next.type);
  if (next.quantite > 0) rest.push(next);
  return rest;
}

function currentPassengers(details: Record<string, unknown>): PassengerBaggage[] {
  const view = flightBaggageView(details);
  const named = passengersOf(details);
  if (!named.length) return [];
  return named.map((person) => {
    const hit = view?.passagers.find((row) => row.nom === person.nom);
    const pieces = hit ? parseBaggageText(hit.ligne) : parseBaggageText(person.baggage);
    return { nom: person.nom, pieces };
  });
}

function KindRow({
  piece,
  onChange,
}: {
  piece: BaggagePiece;
  onChange: (piece: BaggagePiece) => void;
}) {
  return (
    <div className="grid grid-cols-[7.5rem_4rem_4.5rem_1fr] items-center gap-2">
      <span className="text-xs font-semibold text-[var(--admin-navy)]">
        {KINDS.find((kind) => kind.type === piece.type)?.label}
      </span>
      <input
        inputMode="numeric"
        aria-label="Quantité"
        value={piece.quantite > 0 ? String(piece.quantite) : ""}
        placeholder="0"
        onChange={(event) => {
          const raw = event.target.value.trim();
          const quantite = raw === "" ? 0 : Math.max(0, Math.round(Number(raw)));
          onChange({ ...piece, quantite: Number.isFinite(quantite) ? quantite : 0 });
        }}
        className={fieldControlClass}
      />
      <input
        inputMode="decimal"
        aria-label="Poids en kg"
        value={piece.poids_kg ?? ""}
        placeholder="kg"
        onChange={(event) => {
          const raw = event.target.value.replace(",", ".").trim();
          const poids = raw === "" ? null : Number(raw);
          onChange({ ...piece, poids_kg: poids != null && Number.isFinite(poids) && poids > 0 ? poids : null });
        }}
        className={fieldControlClass}
      />
      <input
        aria-label="Dimensions"
        value={piece.dimensions ?? ""}
        placeholder="55 × 40 × 20 cm"
        onChange={(event) => onChange({ ...piece, dimensions: event.target.value.trim() || null })}
        className={fieldControlClass}
      />
    </div>
  );
}

export function FlightBaggageFields({
  details,
  onChange,
}: {
  details: Record<string, unknown>;
  onChange: (details: Record<string, unknown>) => void;
}) {
  const people = currentPassengers(details);
  const view = flightBaggageView(details);
  const perPassenger = people.length > 1 && Boolean(view && !view.parPassager);
  const shared =
    view?.parPassager && view.passagers[0]
      ? parseBaggageText(view.passagers[0].ligne)
      : view?.pieces || parseBaggageText(details.baggage);

  function publish(nextPeople: PassengerBaggage[], pieces: BaggagePiece[]) {
    if (nextPeople.length) onChange(writeFlightBaggage(details, { passengers: nextPeople.filter((person) => person.pieces.length) }));
    else onChange(writeFlightBaggage(details, { pieces }));
  }

  return (
    <div className="space-y-3 sm:col-span-2">
      <Field label="Bagages inclus">
        <p className="text-xs text-muted">Quantité, poids et dimensions seulement s’ils sont connus. Vide : rien n’est montré au client.</p>
      </Field>
      {people.length > 1 ? (
        <label className="flex items-center gap-2 text-sm text-[var(--admin-navy)]">
          <input
            type="checkbox"
            checked={perPassenger}
            onChange={(event) => {
              if (event.target.checked) {
                publish(
                  people.map((person) => ({ nom: person.nom, pieces: person.pieces.length ? person.pieces : shared })),
                  []
                );
              } else {
                const pieces = people.find((person) => person.pieces.length)?.pieces || shared;
                publish(
                  people.map((person) => ({ nom: person.nom, pieces })),
                  pieces
                );
              }
            }}
          />
          Franchise différente selon le passager
        </label>
      ) : null}
      {perPassenger ? (
        <div className="space-y-3">
          {people.map((person) => (
            <div key={person.nom} className="space-y-1 border-t border-[#e5e3dc] pt-2">
              <p className="text-sm font-semibold text-[var(--admin-navy)]">{person.nom}</p>
              {KINDS.map((kind) => (
                <KindRow
                  key={kind.type}
                  piece={pieceOf(person.pieces, kind.type)}
                  onChange={(piece) => {
                    publish(
                      people.map((row) => (row.nom === person.nom ? { ...row, pieces: withPiece(row.pieces, piece) } : row)),
                      []
                    );
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1">
          {KINDS.map((kind) => (
            <KindRow
              key={kind.type}
              piece={pieceOf(shared, kind.type)}
              onChange={(piece) => {
                const next = withPiece(shared, piece);
                if (people.length) publish(people.map((person) => ({ nom: person.nom, pieces: next })), next);
                else publish([], next);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

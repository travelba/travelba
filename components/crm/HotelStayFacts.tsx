import { HotelBenefits } from "@/components/crm/HotelBenefits";
import { hotelStayFacts, type HotelFact } from "@/lib/crm/hotel-gallery";
import { mapsSearchHref } from "@/lib/crm/card-fields";
import type { CrmBookingItem } from "@/lib/crm/types";

function Fact({ fact }: { fact: HotelFact }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">{fact.label}</p>
      {"lines" in fact ? (
        <ul className="mt-0.5 space-y-0.5 text-sm text-[var(--admin-navy)]">
          {fact.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : fact.label === "Adresse" && mapsSearchHref(fact.value) ? (
        <p className="mt-0.5 text-sm text-[var(--admin-navy)]">
          {fact.value}{" "}
          <a
            href={mapsSearchHref(fact.value)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
          >
            Itinéraire
          </a>
        </p>
      ) : (
        <p className="mt-0.5 text-sm text-[var(--admin-navy)]">{fact.value}</p>
      )}
    </div>
  );
}

/** Chambre, pension, petit-déjeuner, avantages, horaires, adresse, annulation, nuits, voyageurs. */
export function HotelStayFacts({ item }: { item: CrmBookingItem }) {
  const facts = hotelStayFacts(item);
  if (!facts.length) return null;
  const benefits = facts.find((fact) => (fact.label === "Avantages" || fact.label === "Inclus") && "lines" in fact);
  const rest = facts.filter((fact) => fact !== benefits);
  return (
    <div className="space-y-3">
      {benefits && "lines" in benefits ? (
        <HotelBenefits lines={benefits.lines} title={benefits.label === "Avantages" ? "Vos avantages exclusifs" : "Inclus"} />
      ) : null}
      {rest.map((fact) => (
        <Fact key={fact.label} fact={fact} />
      ))}
    </div>
  );
}

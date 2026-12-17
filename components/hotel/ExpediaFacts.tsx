import { cardRuleSentence, factRows, type StayFacts } from "@/lib/crm/expedia/facts";
import { EXPEDIA_AGENT_TERMS_URL, EXPEDIA_CUSTOMER_TERMS_URL } from "@/lib/crm/expedia/legal";

/** Détail exigé d’un tarif Expedia. Les montants absents restent une phrase, pas un chiffre inventé. */
export function ExpediaFacts({ facts, audience }: { facts: StayFacts; audience: "client" | "agent" }) {
  const terms = audience === "client" ? EXPEDIA_CUSTOMER_TERMS_URL : EXPEDIA_AGENT_TERMS_URL;
  return (
    <div className="space-y-1 text-sm text-[#0B192C]" data-expedia-facts="1">
      {facts.packaged ? <p className="font-semibold" data-expedia-package="1">Tarif package</p> : null}
      {factRows(facts).map(([label, value]) => (
        <p key={label}>
          <span className="text-[#5c5348]">{label} · </span>
          {value}
        </p>
      ))}
      {facts.taxes ? <p className="text-xs text-[#5c5348]">{facts.taxLegal}</p> : null}
      <p>{cardRuleSentence(facts.merchant, audience)}</p>
      <p>
        <a className="underline" href={terms} target="_blank" rel="noreferrer">
          Conditions du fournisseur
        </a>
      </p>
    </div>
  );
}

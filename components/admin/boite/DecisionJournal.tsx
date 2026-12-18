import { decisionRuleLabel, readDecisionJournal, type DecisionIssue } from "@/lib/crm/email-decision";

const ISSUE: Record<DecisionIssue, string> = {
  deposee: "Déposée",
  retenue: "Retenue",
  ignoree: "Ignorée",
  conflit: "Conflit",
};

/** Journal de décision d’un mail arrivé après la coupure. */
export function DecisionJournal({ warnings }: { warnings: unknown }) {
  const journal = readDecisionJournal(warnings);
  if (!journal) return null;
  return (
    <section className="mt-3 rounded-xl border border-[#C5A880]/50 bg-white p-3 text-sm text-[#0B192C]">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Journal de décision</p>
      <p className="mt-1 font-semibold">{decisionRuleLabel(journal.regle)}</p>
      <p className="mt-1 text-xs leading-5 text-[#0B192C]/80">{journal.resume}</p>
      {journal.cible ? (
        <p className="mt-2 text-xs leading-5">
          <span className="font-semibold">Cible. </span>
          {journal.cible.motif}
        </p>
      ) : null}
      {journal.candidats.length ? (
        <ul className="mt-2 space-y-1 text-xs leading-5">
          {journal.candidats.map((row) => (
            <li key={row.booking_id}>
              {row.retenu ? "Retenu" : "Écarté"} · {row.libelle} · {row.score} · {row.motif}
            </li>
          ))}
        </ul>
      ) : null}
      {journal.etapes.length ? (
        <ul className="mt-2 space-y-1 text-xs leading-5">
          {journal.etapes.map((row) => (
            <li key={row.cle}>
              <span className="font-semibold">{ISSUE[row.issue] || row.issue}.</span> {row.titre} — {row.motif}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

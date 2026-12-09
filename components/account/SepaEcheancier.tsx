import { formatMoney } from "@/lib/crm/money";
import {
  SEPA_TRANCHE_STATUS_LABEL,
  clientTrancheLines,
  sepaDayMonth,
  type SepaScheduleView,
} from "@/lib/crm/sepa-tranches";

/** Échéancier d’un prélèvement déjà lancé par le client. Aucun bouton : les tranches partent seules. */
export function SepaEcheancier({
  schedules,
  tone = "client",
}: {
  schedules: SepaScheduleView[];
  tone?: "client" | "admin";
}) {
  const shown = schedules.filter((schedule) => schedule.status !== "done" || schedule.remaining >= 0.5);
  if (!shown.length) return null;
  if (tone === "client") {
    const lines = shown.flatMap((schedule) => clientTrancheLines(schedule));
    if (!lines.length) return null;
    return (
      <section className="rounded-xl border border-[#e5d3b3] bg-[#fbf7ec] px-4 py-3" role="status">
        <p className="text-[13px] font-semibold text-[var(--admin-navy)]">Prélèvement SEPA</p>
        <ul className="mt-1 space-y-1">
          {lines.map((line) => (
            <li key={line} className="text-sm leading-snug text-[var(--admin-navy)]">
              {line}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs leading-snug text-[#3d4654]">
          Vous n’avez rien d’autre à faire. Chaque tranche part seule, sur le même mandat.
        </p>
      </section>
    );
  }
  return (
    <div className="space-y-3">
      {shown.map((schedule) => (
        <section key={schedule.id} className="rounded-xl border border-[#e5d3b3] bg-[#fbf7ec] px-4 py-3">
          <p className="text-[13px] font-semibold text-[var(--admin-navy)]">
            Échéancier de prélèvement · {schedule.mention}
          </p>
          <ul className="mt-2 space-y-2 md:hidden">
            {schedule.tranches.map((tranche) => (
              <li key={tranche.index} className="rounded-xl bg-white/70 px-3 py-2 text-sm text-[var(--admin-navy)]">
                <p className="font-semibold">
                  Tranche {tranche.index}/{tranche.count}
                </p>
                <p className="mt-1 tabular-nums">{formatMoney(tranche.amount, schedule.currency)}</p>
                <p className="text-[#3d4654]">{sepaDayMonth(tranche.plannedOn) || "—"}</p>
                <p>{SEPA_TRANCHE_STATUS_LABEL[tranche.status]}</p>
              </li>
            ))}
          </ul>
          <div className="mt-2 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm text-[var(--admin-navy)]">
              <thead>
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#9c7c4e]">
                  <th className="py-1 pr-3 font-semibold">Tranche</th>
                  <th className="py-1 pr-3 font-semibold">Montant</th>
                  <th className="py-1 pr-3 font-semibold">Date prévue</th>
                  <th className="py-1 font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody>
                {schedule.tranches.map((tranche) => (
                  <tr key={tranche.index} className="border-t border-[#eadfce]">
                    <td className="py-1.5 pr-3">
                      {tranche.index}/{tranche.count}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{formatMoney(tranche.amount, schedule.currency)}</td>
                    <td className="py-1.5 pr-3">{sepaDayMonth(tranche.plannedOn) || "—"}</td>
                    <td className="py-1.5">{SEPA_TRANCHE_STATUS_LABEL[tranche.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-[var(--admin-navy)]">
            Total encaissé {formatMoney(schedule.collected, schedule.currency)} · Reste{" "}
            {formatMoney(schedule.remaining, schedule.currency)}
          </p>
          {schedule.status === "stopped" && schedule.stoppedReason ? (
            <p className="mt-1 text-xs leading-snug text-[#3d4654]">{schedule.stoppedReason}</p>
          ) : (
            <p className="mt-1 text-xs leading-snug text-[#3d4654]">
              Les tranches en attente partent seules. Ce n’est pas un impayé à relancer.
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

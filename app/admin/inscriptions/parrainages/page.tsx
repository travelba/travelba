import Link from "next/link";
import { RewardNoteForm } from "@/components/admin/RewardNoteForm";
import { TabLinks } from "@/components/admin/TabLinks";
import { PageEyebrow, PageTitle, StatusChip } from "@/components/crm/ui";
import { roleAllows } from "@/lib/crm/agency-access";
import { loadPermissionMatrix } from "@/lib/crm/agency-guard";
import { requireStaffPage } from "@/lib/crm/auth";
import { listReferralBoard } from "@/lib/crm/signup-run";

export const metadata = { title: "Parrainages" };

export default async function ParrainagesPage() {
  const { staff } = await requireStaffPage();
  const matrix = await loadPermissionMatrix();
  if (!roleAllows(staff.role, "review_signups", matrix)) {
    return <PageTitle title="Parrainages" subtitle="Réservé aux administrateurs." />;
  }
  const board = await listReferralBoard();
  return (
    <div className="space-y-6">
      <div>
        <PageEyebrow>Clients</PageEyebrow>
        <PageTitle
          title="Parrainages"
          subtitle="Compteurs par parrain. La récompense est une note, sans mouvement d’argent."
        />
      </div>
      <TabLinks
        ariaLabel="Inscriptions"
        active="parrainages"
        tabs={[
          { id: "demandes", href: "/admin/inscriptions", label: "Demandes" },
          { id: "parrainages", href: "/admin/inscriptions/parrainages", label: "Parrainages" },
        ]}
      />
      {!board.ready ? (
        <p className="text-sm font-semibold">La migration n’est pas encore appliquée.</p>
      ) : board.groups.length === 0 ? (
        <p className="text-sm text-muted">Aucun parrainage.</p>
      ) : (
        board.groups.map((group) => {
          const validated = group.lignes.filter((row) => row.status === "valide");
          const groupReward =
            validated.length === 0
              ? null
              : validated.every((row) => (row.rewardNote || "").trim())
                ? "Récompense remise"
                : "Récompense à attribuer";
          return (
          <section key={group.id} className="rounded-2xl border border-[var(--border)] bg-white p-4">
            <h2 className="flex flex-wrap items-center gap-2 font-semibold text-[var(--admin-navy)]">
              <Link href={`/admin/clients/${group.id}`} className="underline-offset-2 hover:underline">
                {group.name}
              </Link>
              <span>· {group.code}</span>
              {groupReward ? (
                <StatusChip tone={groupReward === "Récompense remise" ? "green" : "amber"}>{groupReward}</StatusChip>
              ) : null}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {group.valides} validé{group.valides > 1 ? "s" : ""} · {group.enAttente} en attente
            </p>
            <ul className="mt-3 space-y-3">
              {group.lignes.map((row) => {
                const rewarded = Boolean((row.rewardNote || "").trim());
                const reward = row.status === "valide" ? (rewarded ? "Récompense remise" : "Récompense à attribuer") : null;
                return (
                <li key={row.id} className="text-sm">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{row.status === "valide" ? "Validé" : "En attente"}</span>
                    {reward ? <StatusChip tone={rewarded ? "green" : "amber"}>{reward}</StatusChip> : null}
                    {row.filleul ? <span>· {row.filleul}</span> : null}
                  </span>
                  <RewardNoteForm id={row.id} note={row.rewardNote || ""} />
                </li>
                );
              })}
            </ul>
          </section>
          );
        })
      )}
    </div>
  );
}

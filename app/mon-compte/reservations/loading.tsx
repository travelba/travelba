import { AccountPage } from "@/components/account/AccountPage";

export default function Loading() {
  return (
    <AccountPage motion="skeleton">
      <div className="space-y-4" aria-busy="true">
        <p className="sr-only">Chargement de vos réservations.</p>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#b89768]">Mon espace voyage</p>
          <p className="mt-1 font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">
            Réservations
          </p>
          <p className="mt-1 text-[13px] text-muted">
            Itinéraires publiés par l’agence, billets et vouchers du dossier.
          </p>
        </div>

        <div className="flex rounded-full border border-[#c5c6cd]/40 bg-[#efeeeb] p-1" aria-hidden>
          <div className="h-9 flex-1 rounded-full bg-[#0B192C]/15" />
          <div className="h-9 flex-1 rounded-full" />
        </div>

        <div className="space-y-4" aria-hidden>
          <div className="overflow-hidden rounded-2xl border border-[#e5e3dc] bg-white shadow-sm">
            <div className="h-44 animate-pulse bg-[#0B192C]/10" />
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="h-4 w-28 animate-pulse rounded bg-[#0B192C]/10" />
                <div className="h-4 w-20 animate-pulse rounded bg-[#0B192C]/10" />
              </div>
              <div className="h-11 w-full animate-pulse rounded-full bg-[#0B192C]/10" />
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-[#e5e3dc] bg-white shadow-sm">
            <div className="h-44 animate-pulse bg-[#0B192C]/10" />
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="h-4 w-28 animate-pulse rounded bg-[#0B192C]/10" />
                <div className="h-4 w-20 animate-pulse rounded bg-[#0B192C]/10" />
              </div>
              <div className="h-11 w-full animate-pulse rounded-full bg-[#0B192C]/10" />
            </div>
          </div>
        </div>
      </div>
    </AccountPage>
  );
}

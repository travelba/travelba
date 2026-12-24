import { AccountPage } from "@/components/account/AccountPage";

export default function Loading() {
  return (
    <AccountPage motion="skeleton">
      <div className="space-y-4" aria-busy="true">
        <p className="sr-only">Chargement du séjour.</p>
        <div className="h-4 w-28 animate-pulse rounded bg-[#0B192C]/10" aria-hidden />
        <div className="h-52 animate-pulse rounded-2xl bg-[#0B192C]/10" aria-hidden />
        <div className="h-28 animate-pulse rounded-2xl border border-[#e5e3dc] bg-white/80" aria-hidden />
        <div className="h-36 animate-pulse rounded-2xl border border-[#e5e3dc] bg-white/80" aria-hidden />
      </div>
    </AccountPage>
  );
}

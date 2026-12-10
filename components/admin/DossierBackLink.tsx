import Link from "next/link";
import { dossierBackLink } from "@/lib/crm/dossier-back";

/** Même place que l’ancien « ← Dossiers », à gauche du nom du séjour. */
export function DossierBackLink({
  customerId,
  name,
}: {
  customerId?: string | null;
  name?: string | null;
}) {
  const back = dossierBackLink({ customerId, name });
  return (
    <Link
      href={back.href}
      title={back.label}
      className="admin-tap inline-flex min-w-0 max-w-full shrink-0 items-center text-sm font-semibold text-[var(--admin-navy)] lg:pt-5"
    >
      <span className="min-w-0 truncate">{back.label}</span>
    </Link>
  );
}

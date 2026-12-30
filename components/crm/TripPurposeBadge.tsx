import { tripPurposeLabel } from "@/lib/crm/trip-purpose";

export function TripPurposeBadge({
  purpose,
  className = "",
}: {
  purpose?: string | null;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full bg-[#f8f3eb] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)] ${className}`}
    >
      {tripPurposeLabel(purpose)}
    </span>
  );
}

import { notFound } from "next/navigation";
import { CarnetPrintButton } from "@/components/admin/CarnetPrintButton";
import { requireStaffPage } from "@/lib/crm/auth";
import { carnetPrintLines } from "@/lib/crm/carnet-print";
import { formatDateFr } from "@/lib/crm/dates";
import { customerFullName, type CrmBooking, type CrmBookingItem } from "@/lib/crm/types";

type Props = { params: Promise<{ id: string }> };

export const metadata = { title: "Carnet PDF" };

export default async function CarnetPdfPage({ params }: Props) {
  const { id } = await params;
  const { supabase } = await requireStaffPage();
  const { data: booking } = await supabase.from("crm_bookings").select("*").eq("id", id).maybeSingle();
  if (!booking) notFound();
  const stay = booking as CrmBooking;
  const [{ data: items }, { data: travelers }, { data: customer }] = await Promise.all([
    supabase.from("crm_booking_items").select("*").eq("booking_id", id),
    supabase.from("crm_booking_travelers").select("first_name, last_name").eq("booking_id", id),
    supabase.from("crm_customers").select("first_name, last_name").eq("id", stay.customer_id).maybeSingle(),
  ]);
  const lines = carnetPrintLines((items || []) as CrmBookingItem[]);
  const names = ((travelers || []) as { first_name: string | null; last_name: string | null }[])
    .map((row) => [row.first_name, row.last_name].filter(Boolean).join(" "))
    .filter(Boolean);
  const client = customer ? customerFullName(customer as { first_name: string; last_name: string }) : "";
  const notes = (stay.notes_client || "").trim();

  return (
    <article className="carnet-sheet mx-auto max-w-3xl bg-white text-[var(--admin-navy)]">
      <style>{`
        html.tb-carnet-print .admin-chrome { display: none !important; }
        html.tb-carnet-print .admin-shell { padding-left: 0 !important; }
        html.tb-carnet-print .admin-af { background: white; }
        @media print {
          .carnet-print-actions { display: none !important; }
          .carnet-sheet { max-width: none; }
        }
      `}</style>
      <header className="border-b border-[var(--admin-gold)] pb-6">
        <p className="font-label text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--admin-gold-dark)]">TravelBA</p>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight">{stay.title || stay.destination || "Séjour"}</h1>
            <p className="mt-2 text-sm text-muted">
              {stay.reference}
              {client ? ` · ${client}` : ""}
            </p>
            <p className="mt-1 text-sm">
              {formatDateFr(stay.start_date)} – {formatDateFr(stay.end_date)}
            </p>
          </div>
          <CarnetPrintButton />
        </div>
        {names.length ? (
          <p className="mt-4 text-sm">
            <span className="font-semibold">Voyageurs. </span>
            {names.join(", ")}
          </p>
        ) : null}
      </header>
      <ol className="mt-8 space-y-6">
        {lines.map((line) => (
          <li key={line.id} className="border-l-2 border-[var(--admin-gold)] pl-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">{line.kind}</p>
            <p className="mt-1 font-display text-xl font-bold">{line.title}</p>
            {line.subtitle ? <p className="text-sm text-muted">{line.subtitle}</p> : null}
            <p className="mt-1 text-sm">{line.when}</p>
            {line.note ? <p className="mt-2 text-sm leading-6">{line.note}</p> : null}
          </li>
        ))}
      </ol>
      {!lines.length ? <p className="mt-8 text-sm text-muted">Aucune étape visible pour le client.</p> : null}
      {notes ? (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <h2 className="font-display text-lg font-bold">Notes utiles</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{notes}</p>
        </section>
      ) : null}
    </article>
  );
}

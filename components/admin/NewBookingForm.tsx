"use client";

import { BookingIngest } from "@/components/crm/BookingIngest";
import type { PickableCustomer } from "@/lib/crm/customer-search";

/**
 * Nouveau dossier : une seule zone de dépôt. « Saisir à la main » y ouvre une carte vide ;
 * « Créer le dossier » est l’unique geste de création, le dossier reste En préparation.
 */
export function NewBookingForm({
  aiConfigured,
  initialCustomer = null,
}: {
  aiConfigured: boolean;
  initialCustomer?: PickableCustomer | null;
}) {
  return (
    <BookingIngest
      role="admin"
      mode="create"
      ingestUrl="/api/admin/bookings/ingest"
      saveUrl="/api/admin/bookings/from-ingest"
      aiConfigured={aiConfigured}
      initialCustomer={initialCustomer}
      redirectTo={(booking) => `/admin/reservations/${booking.id}`}
    />
  );
}

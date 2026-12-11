import { notFound } from "next/navigation";
import { ClientActivity } from "@/components/admin/ClientActivity";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { buildClientActivityFeed } from "@/lib/crm/client-activity-feed";
import { exampleSessionEnabled } from "@/lib/crm/example-session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aperçu activité", robots: { index: false, follow: false } };

const TODAY = "2026-12-10";

export default async function ActivityPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ vue?: string }>;
}) {
  if (!exampleSessionEnabled()) notFound();
  const vue = (await searchParams).vue === "session" ? "session" : "journal";
  const groups = buildClientActivityFeed({
    today: TODAY,
    staffAuthIds: [],
    customers: [
      { id: "client-benjamin", first_name: "Benjamin", last_name: "Roussel", auth_user_id: "user-benjamin" },
      { id: "client-camille", first_name: "Camille", last_name: "Morel", auth_user_id: "user-camille" },
    ],
    bookings: [
      { id: "booking-mayakoba", reference: "TB-2026-0211", title: "Riviera Maya", destination: "Riviera Maya" },
    ],
    logins: [
      {
        id: "login-benjamin",
        customer_id: "client-benjamin",
        auth_user_id: "user-benjamin",
        method: "password",
        staff_id: null,
        created_at: "2026-12-10T08:02:00.000Z",
      },
    ],
    activity: [
      {
        id: "open-1",
        customer_id: "client-benjamin",
        auth_user_id: "user-benjamin",
        action: "view",
        summary: "A ouvert les hôtels",
        detail: null,
        path: "/mon-compte/hotels",
        booking_id: null,
        created_at: "2026-12-10T08:07:07.000Z",
      },
      {
        id: "open-2",
        customer_id: "client-benjamin",
        auth_user_id: "user-benjamin",
        action: "hotel_view",
        summary: "A ouvert l’hôtel Fairmont Mayakoba",
        detail: "sur mobile",
        path: "/mon-compte/hotels",
        booking_id: "booking-mayakoba",
        created_at: "2026-12-10T09:15:00.000Z",
      },
      {
        id: "search",
        customer_id: "client-benjamin",
        auth_user_id: "user-benjamin",
        action: "hotel_search",
        summary: "A cherché Mayakoba, 12–19 avr., 2 adultes",
        detail: "14 hôtels · réel · sur mobile",
        path: "/mon-compte/hotels",
        booking_id: null,
        created_at: "2026-12-10T08:09:00.000Z",
      },
      {
        id: "hotel",
        customer_id: "client-benjamin",
        auth_user_id: "user-benjamin",
        action: "hotel_view",
        summary: "A ouvert l’hôtel Fairmont Mayakoba",
        detail: "sur mobile",
        path: "/mon-compte/hotels",
        booking_id: "booking-mayakoba",
        created_at: "2026-12-10T08:11:00.000Z",
      },
      {
        id: "profile",
        customer_id: "client-camille",
        auth_user_id: "user-camille",
        action: "profile",
        summary: "A mis à jour sa fiche : téléphone",
        detail: "téléphone : +33611111111 → +33622222222 · sur ordinateur",
        path: "/mon-compte/profil",
        booking_id: null,
        created_at: "2026-12-10T10:02:00.000Z",
      },
      {
        id: "passport",
        customer_id: "client-camille",
        auth_user_id: "user-camille",
        action: "download",
        summary: "A téléchargé : Passeport de Camille",
        detail: null,
        path: "/mon-compte/profil/documents",
        booking_id: "booking-mayakoba",
        created_at: "2026-12-10T10:05:00.000Z",
      },
      {
        id: "whatsapp",
        customer_id: "client-camille",
        auth_user_id: "user-camille",
        action: "whatsapp_carte_embarquement",
        summary: "Carte d’embarquement envoyée · Camille · AF123",
        detail: "Paris → Cancún",
        path: null,
        booking_id: "booking-mayakoba",
        created_at: "2026-12-10T10:20:00.000Z",
      },
      {
        id: "bot",
        customer_id: "client-camille",
        auth_user_id: "user-camille",
        action: "concierge",
        summary: "Le concierge : a noté un restaurant",
        detail: null,
        path: null,
        booking_id: "booking-mayakoba",
        created_at: "2026-12-10T16:05:00.000Z",
      },
    ],
  });
  const open = groups.flatMap((group) => group.rows.map((row) => row.id));
  return (
    <main className="admin-af mx-auto min-h-screen max-w-3xl bg-[#faf9f6] px-4 py-6">
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Activité"
        subtitle="Qui a fait quoi. Les numéros de pièce et de carte n’y figurent pas."
      />
      <ClientActivity groups={groups} today={TODAY} initialOpen={open} initialVue={vue} />
    </main>
  );
}

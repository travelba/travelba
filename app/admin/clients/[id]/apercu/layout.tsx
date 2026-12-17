import { openClientPreview } from "@/lib/crm/client-preview-open";
import { previewShowsHotels } from "@/lib/crm/client-preview";
import { readHotelButtonVisibility } from "@/lib/crm/hotel-access-run";
import { customerFullName } from "@/lib/crm/types";
import { AccountChrome } from "@/components/account/AccountChrome";
import { ClientPreviewBanner } from "@/components/account/ClientPreviewBanner";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Aperçu espace client",
  robots: { index: false, follow: false },
};

export default async function ClientPreviewLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const opened = await openClientPreview(id);
  const name = customerFullName(opened.customer);
  const initials =
    [opened.customer.first_name?.[0], opened.customer.last_name?.[0]].filter(Boolean).join("").toUpperCase() || "TB";
  const hotels = previewShowsHotels(opened.customer, await readHotelButtonVisibility());

  return (
    <AccountChrome
      customerName={name}
      initials={initials}
      needsPhone={false}
      basePath={opened.basePath}
      preview
      hotels={hotels}
      notice={<ClientPreviewBanner name={name} backHref={opened.backHref} />}
    >
      {children}
    </AccountChrome>
  );
}

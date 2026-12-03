import { AccountPage } from "@/components/account/AccountPage";
import { openClientPreview } from "@/lib/crm/client-preview-open";

export default async function ClientPreviewMessages({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await openClientPreview(id);
  return (
    <AccountPage>
      <div className="space-y-3">
        <h1 className="font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">Messages</h1>
        <p className="rounded-2xl bg-white p-4 text-sm leading-relaxed text-[var(--admin-navy)]">
          Les messages ne s’ouvrent pas dans cet aperçu. Rien n’est marqué comme lu, et rien ne part.
        </p>
      </div>
    </AccountPage>
  );
}

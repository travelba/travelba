import { redirect } from "next/navigation";

type Props = { params: Promise<{ id: string }> };

/** Ancienne page Transactions : la fiche, onglet Finances / Solde. */
export default async function AdminClientTransactionsPage({ params }: Props) {
  const { id } = await params;
  redirect(`/admin/clients/${id}?onglet=finances`);
}

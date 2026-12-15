import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { listCrmFiles, removeCrmFiles } from "@/lib/crm/files";
import { customerFilePrefixes, isUuid } from "@/lib/crm/ids";
import { releaseUnreferencedStorage } from "@/lib/crm/piece-storage";
import { customerFullName } from "@/lib/crm/types";

export class CustomerDeleteError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Les mouvements Revolut, Stripe et Pliant rapprochés à ce client reviennent dans l’inbox (`unmatched`)
 * avant la suppression de ses crédits : sans cela ils resteraient `matched` vers des pointeurs nuls.
 */
async function releaseBankMatches(admin: SupabaseClient, customerId: string) {
  const { error: revolutError } = await admin
    .from("crm_revolut_transactions")
    .update({
      status: "unmatched",
      matched_customer_id: null,
      matched_transaction_id: null,
      matched_booking_id: null,
      settled_at: null,
    })
    .eq("matched_customer_id", customerId);
  if (revolutError) throw new CustomerDeleteError(revolutError.message);
  const { error: stripeError } = await admin
    .from("crm_stripe_transactions")
    .update({ status: "unmatched", matched_customer_id: null, matched_transaction_id: null })
    .eq("matched_customer_id", customerId);
  if (stripeError) throw new CustomerDeleteError(stripeError.message);
  const { error: pliantError } = await admin
    .from("crm_pliant_transactions")
    .update({ match_status: "unmatched", matched_customer_id: null, matched_transaction_id: null, customer_id: null })
    .eq("matched_customer_id", customerId);
  if (pliantError) throw new CustomerDeleteError(pliantError.message);
}

export type DeleteCustomerDeps = {
  admin: SupabaseClient;
  listFiles: (prefix: string) => Promise<string[]>;
  removeFiles: (paths: string[]) => Promise<void>;
};

export async function deleteCustomerById(customerId: string, deps?: Partial<DeleteCustomerDeps>) {
  if (!isUuid(customerId)) throw new CustomerDeleteError("Identifiant invalide");
  const admin = deps?.admin ?? createServiceClient();
  const listFiles = deps?.listFiles ?? listCrmFiles;
  const removeFiles = deps?.removeFiles ?? removeCrmFiles;

  const { data: customer, error: loadError } = await admin
    .from("crm_customers")
    .select("id, first_name, last_name, email, auth_user_id")
    .eq("id", customerId)
    .maybeSingle();
  if (loadError) throw new CustomerDeleteError(loadError.message, 500);
  if (!customer) throw new CustomerDeleteError("Client introuvable", 404);

  const { data: bookings, error: bookingsError } = await admin
    .from("crm_bookings")
    .select("id, cover_image_path")
    .eq("customer_id", customerId);
  if (bookingsError) throw new CustomerDeleteError(bookingsError.message, 500);
  const bookingRows = bookings || [];
  const bookingIds = bookingRows.map((row) => row.id as string);

  const paths: string[] = [];
  const { data: travelDocs } = await admin
    .from("crm_travel_documents")
    .select("storage_path")
    .eq("customer_id", customerId);
  for (const row of travelDocs || []) {
    if (row.storage_path) paths.push(row.storage_path);
  }

  if (bookingIds.length) {
    const { data: bookingDocs } = await admin
      .from("crm_booking_documents")
      .select("storage_path")
      .in("booking_id", bookingIds);
    for (const row of bookingDocs || []) {
      if (row.storage_path) paths.push(row.storage_path);
    }
  }
  for (const booking of bookingRows) {
    if (booking.cover_image_path) paths.push(booking.cover_image_path);
  }
  for (const prefix of customerFilePrefixes(customerId, bookingIds)) {
    paths.push(...(await listFiles(prefix)));
  }

  // Avant toute suppression : si cette écriture échoue, rien n’est à moitié effacé.
  await releaseBankMatches(admin, customerId);

  if (bookingIds.length) {
    const { error } = await admin.from("crm_bookings").delete().in("id", bookingIds);
    if (error) throw new CustomerDeleteError(error.message);
  }

  const { error: txError } = await admin
    .from("crm_transactions")
    .delete()
    .eq("customer_id", customerId);
  if (txError) throw new CustomerDeleteError(txError.message);

  const { error: delError } = await admin.from("crm_customers").delete().eq("id", customerId);
  if (delError) throw new CustomerDeleteError(delError.message);

  try {
    await releaseUnreferencedStorage(admin, paths, removeFiles);
  } catch (err) {
    if (err instanceof CustomerDeleteError) throw err;
    throw new CustomerDeleteError(err instanceof Error ? err.message : "Fichiers non vérifiés", 500);
  }

  if (customer.auth_user_id) {
    const { data: staff } = await admin
      .from("crm_staff")
      .select("id")
      .eq("auth_user_id", customer.auth_user_id)
      .maybeSingle();
    if (!staff) {
      const { error: authError } = await admin.auth.admin.deleteUser(customer.auth_user_id);
      if (authError) console.error("[delete-customer] auth", authError.message);
    }
  }

  return { ok: true as const, name: customerFullName(customer) };
}

import "server-only";

import { apnsTokenRejected, currentApnsSettings, postApns } from "@/lib/crm/apns";
import { missingDbColumn, queryWithOptionalColumn } from "@/lib/crm/optional-column";
import { pushTargetPath } from "@/lib/crm/native-portal";
import { pushAllowed, type PushPreference, type PushPreferenceRow } from "@/lib/crm/push-copy";
import { appSupportsBadge, buildApnsAlertPayload, pushCategoryFor, safePushImageUrl } from "@/lib/crm/push-payload";
import { bookingCoverUrl, isSizedCatalogCover, type CoverBooking } from "@/lib/crm/covers";
import { siteConfig } from "@/lib/site";
import { createServiceClient } from "@/lib/supabase/admin";

type PushDb = {
  from: (table: string) => {
    select: (columns: string) => PushQuery;
    insert: (row: Record<string, unknown>) => PromiseLike<{ error: { code?: string; message?: string } | null }>;
    delete: () => { eq: (column: string, value: string) => PromiseLike<{ error: { code?: string } | null }> };
  };
};

type PushQuery = {
  eq: (column: string, value: string) => PushQuery;
  maybeSingle: () => PromiseLike<{ data: Record<string, unknown> | null; error: { code?: string; message?: string } | null }>;
  limit: (n: number) => PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>;
};

export type CustomerPushInput = {
  customerId: string;
  kind: PushPreference;
  title: string;
  body: string;
  url: string;
  idempotencyKey: string;
  bookingId?: string | null;
  /** La préférence a déjà été lue par l’appelant. */
  preferenceChecked?: boolean;
  /** Le message reste dans l’application même si Apple ne part pas. */
  inApp?: boolean;
  /** Changement urgent (vol annulé, horaire, porte) : passe le mode Concentration si l’app y a droit. */
  urgent?: boolean;
  /** Image de la notification. Absente : la photo du séjour, si le catalogue en a une. */
  imageUrl?: string | null;
  /** Lien du bouton « Voir mon billet ». */
  ticketUrl?: string | null;
};

export type CustomerPushResult = { sent: number; skipped?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function quiet(error: unknown) {
  const message = error instanceof Error ? error.message : "envoi";
  console.error("[push]", message.replace(/[0-9a-f]{32,}/gi, "…").replace(/https?:\/\/\S+/g, "").slice(0, 160));
}

function asDb(client: unknown) {
  return client as PushDb;
}

/**
 * Notification APNs du titulaire. Ne fait rien si les variables manquent,
 * si la préférence est fermée, ou si l’appareil n’est pas enregistré.
 * N’interrompt pas l’appelant.
 */
async function rememberNotice(
  admin: PushDb,
  input: { customerId: string; bookingId: string | null; title: string; body: string; url: string; key: string }
) {
  const inserted = await admin.from("crm_notifications").insert({
    customer_id: input.customerId,
    booking_id: input.bookingId,
    kind: "push",
    title: input.title,
    message: input.body,
    action_url: input.url,
    idempotency_key: input.key,
  });
  if (inserted.error && inserted.error.code !== "23505") quiet(inserted.error.message);
}

type RichDb = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => PromiseLike<{ data: Record<string, unknown> | null; error: unknown }>;
      };
    };
  };
};

/** Messages non lus du fil client : la pastille de l’icône. Null si la table manque. */
async function unreadBadge(admin: unknown, customerId: string) {
  try {
    const { data, error } = await (admin as RichDb)
      .from("crm_app_threads")
      .select("customer_unread")
      .eq("customer_id", customerId)
      .maybeSingle();
    if (error) return null;
    const count = Number(data?.customer_unread);
    return Number.isFinite(count) && count >= 0 ? count : 0;
  } catch {
    return null;
  }
}

/** Photo catalogue du séjour (publique), en adresse absolue. Jamais une pièce importée. */
async function bookingImage(admin: unknown, bookingId: string | null) {
  if (!bookingId) return null;
  try {
    const { data, error } = await (admin as RichDb)
      .from("crm_bookings")
      .select("destination, title, cover_image_path")
      .eq("id", bookingId)
      .maybeSingle();
    if (error || !data) return null;
    const src = bookingCoverUrl(data as unknown as CoverBooking, 960);
    if (!src || !isSizedCatalogCover(src)) return null;
    return safePushImageUrl(new URL(src, siteConfig.url).toString());
  } catch {
    return null;
  }
}

export async function sendCustomerPush(input: CustomerPushInput): Promise<CustomerPushResult> {
  try {
    const url = pushTargetPath(input.url);
    const customerId = input.customerId.trim();
    const key = input.idempotencyKey.trim().slice(0, 180);
    const title = input.title.replace(/[\r\n]+/g, " ").trim().slice(0, 80);
    const body = input.body.replace(/[\r\n]+/g, " ").trim().slice(0, 180);
    if (!url || !UUID.test(customerId) || !key || !title || !body) return { sent: 0, skipped: "invalid" };

    const admin = asDb(createServiceClient());
    const existing = await admin.from("crm_notifications").select("id").eq("idempotency_key", key).limit(1);
    if (existing.error) {
      if (existing.error.code === "42P01" || existing.error.code === "PGRST205") return { sent: 0, skipped: "schema" };
      quiet(existing.error.message);
      return { sent: 0, skipped: "error" };
    }
    if ((existing.data || []).length) return { sent: 0, skipped: "already" };

    if (!input.preferenceChecked) {
      const prefs = await queryWithOptionalColumn(
        (columns) =>
          admin.from("crm_notification_preferences").select(columns).eq("customer_id", customerId).maybeSingle(),
        "push_travel, push_documents, push_payment",
        "push_messages"
      );
      if (prefs.error) {
        if (missingDbColumn(prefs.error, "push_travel") || prefs.error.code === "42703" || prefs.error.code === "PGRST204") {
          return { sent: 0, skipped: "schema" };
        }
        if (prefs.error.code === "42P01" || prefs.error.code === "PGRST205") return { sent: 0, skipped: "schema" };
        quiet(prefs.error.message);
        return { sent: 0, skipped: "error" };
      }
      if (!pushAllowed((prefs.data || null) as PushPreferenceRow | null, input.kind)) {
        return { sent: 0, skipped: "preference" };
      }
    }

    const bookingId = input.bookingId && UUID.test(input.bookingId) ? input.bookingId : null;
    const settings = currentApnsSettings();
    if (!settings) {
      if (input.inApp) await rememberNotice(admin, { customerId, bookingId, title, body, url, key });
      return { sent: 0, skipped: "unconfigured" };
    }

    const devices = await queryWithOptionalColumn(
      (columns) => admin.from("crm_espace_devices").select(columns).eq("customer_id", customerId).limit(20),
      "id, token",
      "app_version"
    );
    if (devices.error) {
      if (devices.error.code === "42P01" || devices.error.code === "PGRST205") return { sent: 0, skipped: "schema" };
      quiet(devices.error.message);
      return { sent: 0, skipped: "error" };
    }
    const rows = (devices.data || []) as { id?: string; token?: string; app_version?: string | null }[];
    const wantsBadge = rows.some((row) => appSupportsBadge(row.app_version));
    const [badge, image] = rows.length
      ? await Promise.all([
          wantsBadge ? unreadBadge(admin, customerId) : Promise.resolve(null),
          input.imageUrl !== undefined ? Promise.resolve(safePushImageUrl(input.imageUrl)) : bookingImage(admin, bookingId),
        ])
      : [null, null];
    const richPayload = (withBadge: boolean) =>
      buildApnsAlertPayload({
        title,
        body,
        url,
        category: pushCategoryFor(input.kind),
        imageUrl: image,
        badge: withBadge ? badge : null,
        interruption: input.urgent ? "time-sensitive" : null,
        threadId: bookingId,
        ticketUrl: input.ticketUrl ?? null,
      });
    let sent = 0;
    for (const row of rows) {
      const token = typeof row.token === "string" ? row.token : "";
      if (!token) continue;
      try {
        const result = await postApns(settings, token, richPayload(appSupportsBadge(row.app_version)));
        if (result.status === 200) sent += 1;
        else if (apnsTokenRejected(result) && row.id && UUID.test(row.id)) {
          await admin.from("crm_espace_devices").delete().eq("id", row.id);
        }
      } catch (error) {
        quiet(error);
      }
    }
    if (!sent && !input.inApp) return { sent: 0, skipped: rows.length ? "rejected" : "no-device" };

    await rememberNotice(admin, { customerId, bookingId, title, body, url, key });
    return sent ? { sent } : { sent: 0, skipped: rows.length ? "rejected" : "no-device" };
  } catch (error) {
    quiet(error);
    return { sent: 0, skipped: "error" };
  }
}

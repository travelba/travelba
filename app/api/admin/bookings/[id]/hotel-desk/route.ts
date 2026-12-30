import { NextResponse } from "next/server";
import { precheckCardChoice } from "@/lib/crm/hotel-desk";
import { appOrigin } from "@/lib/crm/invite";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { setHotelCourrierClass } from "@/lib/crm/hotel-courrier-classify";
import { moveHotelCourrier } from "@/lib/crm/hotel-courrier-move";
import { clearClientStayCard, issueHotelCheckinCard, restoreHotelRequest, saveHotelRequest, saveUploadedClientCard, sendHotelFollowUp, sendHotelMessage, sendHotelReply, sendHotelRequest, skipHotelRequest } from "@/lib/crm/hotel-desk-run";
import { HOTEL_DESK_KINDS } from "@/lib/crm/types";
import type { HotelDeskKind } from "@/lib/crm/types";
import { createServiceClient } from "@/lib/supabase/admin";
import { withGmailPriority } from "@/lib/crm/gmail-rate-store";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const CARD_MIME = /^(image\/jpeg|image\/png|image\/webp|application\/pdf)$/;
const MAX_CARD = 4_000_000;

function kindOf(value: unknown): HotelDeskKind | null {
  return HOTEL_DESK_KINDS.includes(value as HotelDeskKind) ? (value as HotelDeskKind) : null;
}

function textList(value: unknown) {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function guaranteeFlag(value: unknown): boolean | null {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return null;
}

function documentIds(value: unknown) {
  return textList(value).map((id) => id.trim()).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}

function contactRows(value: unknown) {
  let raw = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value) as unknown;
    } catch {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((person) => person && typeof person === "object" && typeof (person as { email?: string }).email === "string")
    .map((person) => {
      const row = person as { email?: string; firstName?: string; lastName?: string; role?: string };
      return {
        email: row.email || "",
        firstName: typeof row.firstName === "string" ? row.firstName : "",
        lastName: typeof row.lastName === "string" ? row.lastName : "",
        role: typeof row.role === "string" ? row.role : "",
      };
    });
}

function cardFileName(name: string) {
  const base = (name.split(/[/\\]/).pop() || "carte-client").replace(/\d{6,}/g, "");
  const clean = base.replace(/[^\w.\- ]+/g, "").trim().slice(0, 60);
  return clean || "carte-client";
}

async function readPayload(request: Request) {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("multipart/form-data")) {
    const json = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    return {
      ...(json || {}),
      note: typeof json?.note === "string" ? json.note : "",
      messageId: typeof json?.messageId === "string" ? json.messageId : "",
      carteCible: typeof json?.carteCible === "string" ? json.carteCible : "",
      fil: json?.fil === true,
      confirmer: json?.confirmer === true,
      clientCard: null as { filename: string; content: Buffer; mime?: string } | null,
    };
  }
  const form = await request.formData();
  const file = form.get("clientCard");
  let clientCard: { filename: string; content: Buffer; mime?: string } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CARD) throw new Error("La carte dépasse 4 Mo. Déposez une photo plus légère.");
    if (!CARD_MIME.test(file.type)) throw new Error("Déposez une photo ou un PDF de la carte.");
    clientCard = { filename: cardFileName(file.name), content: Buffer.from(await file.arrayBuffer()), mime: file.type };
  }
  return {
    action: String(form.get("action") || ""),
    itemId: String(form.get("itemId") || ""),
    kind: String(form.get("kind") || ""),
    requestId: String(form.get("requestId") || ""),
    messageId: String(form.get("messageId") || ""),
    threadId: String(form.get("threadId") || ""),
    pieceId: String(form.get("pieceId") || ""),
    cc: textList(form.get("cc")),
    subject: String(form.get("subject") || ""),
    body: String(form.get("body") || ""),
    recipients: textList(form.get("recipients")),
    cardChoice: String(form.get("cardChoice") || ""),
    carte_garantie: form.get("carte_garantie"),
    contacts: contactRows(form.get("contacts")),
    identityDocumentIds: documentIds(form.get("identityDocumentIds")),
    note: String(form.get("note") || ""),
    carteCible: String(form.get("carteCible") || ""),
    fil: String(form.get("fil") || "") === "true",
    confirmer: String(form.get("confirmer") || "") === "true",
    clientCard,
  };
}

export async function POST(request: Request, ctx: Ctx) {
  return withGmailPriority(() => staffHotelDeskAction(request, ctx));
}

async function staffHotelDeskAction(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  let body: Awaited<ReturnType<typeof readPayload>>;
  try {
    body = await readPayload(request);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
  }
  const itemId = String(body?.itemId || "").trim();
  const kind = kindOf(body?.kind);
  const action = body?.action;
  if (!itemId || !action) return jsonError("Action incomplète", 400);
  const admin = createServiceClient();
  if (action === "send-message") {
    try {
      await sendHotelMessage(admin, {
        bookingId: id,
        itemId,
        subject: typeof body?.subject === "string" ? body.subject : "",
        body: typeof body?.body === "string" ? body.body : "",
        recipients: Array.isArray(body?.recipients)
          ? body.recipients.filter((value): value is string => typeof value === "string")
          : undefined,
        staffId: auth.staff.id,
      });
      return NextResponse.json({ ok: true });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (action === "repondre") {
    try {
      await sendHotelReply(admin, {
        bookingId: id,
        itemId,
        threadId: typeof body.threadId === "string" ? body.threadId : null,
        requestId: typeof body.requestId === "string" ? body.requestId : null,
        messageId: typeof body.messageId === "string" ? body.messageId : null,
        pieceId: typeof body.pieceId === "string" ? body.pieceId : null,
        subject: typeof body.subject === "string" ? body.subject : "",
        body: typeof body.body === "string" ? body.body : "",
        recipients: Array.isArray(body.recipients) ? body.recipients.filter((value): value is string => typeof value === "string") : [],
        cc: Array.isArray(body.cc) ? body.cc.filter((value): value is string => typeof value === "string") : [],
        staffId: auth.staff.id,
      });
      return NextResponse.json({ ok: true });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (action === "relance") {
    try {
      await sendHotelFollowUp(admin, {
        bookingId: id,
        itemId,
        requestId: typeof body.requestId === "string" ? body.requestId : null,
        messageId: typeof body.messageId === "string" ? body.messageId : null,
        subject: typeof body.subject === "string" ? body.subject : "",
        body: typeof body.body === "string" ? body.body : "",
        recipients: Array.isArray(body.recipients) ? body.recipients.filter((value): value is string => typeof value === "string") : [],
        cc: Array.isArray(body.cc) ? body.cc.filter((value): value is string => typeof value === "string") : [],
        staffId: auth.staff.id,
      });
      return NextResponse.json({ ok: true });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (action === "save-client-card") {
    if (!body.clientCard?.content?.length) return jsonError("Déposez la carte du client.", 400);
    try {
      const saved = await saveUploadedClientCard(admin, id, itemId, body.clientCard);
      return NextResponse.json({ ok: true, name: saved.name });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (action === "clear-client-card") {
    await clearClientStayCard(admin, id, itemId);
    return NextResponse.json({ ok: true });
  }
  if (action === "deplacer-courrier") {
    try {
      const moved = await moveHotelCourrier(
        admin,
        {
          dossier_id: id,
          message_id: typeof body.messageId === "string" ? body.messageId : "",
          carte_cible: typeof body.carteCible === "string" ? body.carteCible : "",
          fil: body.fil === true,
          confirmer: body.confirmer === true,
        },
        { staffId: auth.staff.id, name: auth.staff.full_name },
        { journalPath: `/api/admin/bookings/${id}/hotel-desk` }
      );
      return NextResponse.json(moved);
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (action === "classer" || action === "rouvrir") {
    if (!kind) return jsonError("Action incomplète", 400);
    try {
      await setHotelCourrierClass(
        admin,
        {
          dossier_id: id,
          carte_id: itemId,
          demande: kind,
          note: typeof body.note === "string" ? body.note : "",
          rouvrir: action === "rouvrir",
        },
        { staffId: auth.staff.id, name: auth.staff.full_name },
        { journalPath: `/api/admin/bookings/${id}/hotel-desk` }
      );
      return NextResponse.json({ ok: true });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Action impossible", 400);
    }
  }
  if (!kind) return jsonError("Action incomplète", 400);
  const rawChoice = body?.cardChoice;
  const postedChoice: "pliant" | "client" | null = rawChoice === "client" || rawChoice === "pliant" ? rawChoice : null;
  const cardChoice: "pliant" | "client" | null =
    kind === "precheckin"
      ? precheckCardChoice({
          carteGarantie: guaranteeFlag(body?.carte_garantie) ?? guaranteeFlag((body as { carteGarantie?: unknown }).carteGarantie),
          carte: postedChoice,
        })
      : postedChoice;
  const identityDocumentIds = documentIds(body?.identityDocumentIds);
  try {
    if (action === "skip") {
      await skipHotelRequest(admin, id, itemId, kind);
      return NextResponse.json({ ok: true });
    }
    if (action === "restore") {
      await restoreHotelRequest(admin, id, itemId, kind);
      return NextResponse.json({ ok: true });
    }
    if (action === "issue-card") {
      if (kind !== "precheckin") return jsonError("Action incomplète", 400);
      const card = await issueHotelCheckinCard(admin, id, itemId);
      return NextResponse.json({ ok: true, last4: card.last4, holder: card.holder });
    }
    const letter = {
      bookingId: id,
      itemId,
      kind,
      subject: body?.subject || "",
      body: body?.body || "",
      recipients: Array.isArray(body?.recipients) ? body.recipients : [],
      cc: Array.isArray(body?.cc) ? body.cc.filter((value): value is string => typeof value === "string") : [],
      cardChoice,
      identityDocumentIds: body?.identityDocumentIds ? identityDocumentIds : undefined,
      clientCard: body?.clientCard || null,
      contacts: contactRows(body?.contacts),
    };
    if (action === "save") {
      await saveHotelRequest(admin, letter);
      return NextResponse.json({ ok: true });
    }
    if (action === "send") {
      await sendHotelRequest(admin, { ...letter, origin: appOrigin(request), staffId: auth.staff.id });
      return NextResponse.json({ ok: true });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Action impossible";
    return jsonError(message, 400);
  }
  return jsonError("Action inconnue", 400);
}

import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { extractBookingFromPrepared } from "@/lib/crm/ingest-file";
import { removeCrmFiles, uploadCrmFile } from "@/lib/crm/files";
import { loadStepContext, stageStepReading, stepAddAllowed } from "@/lib/crm/step-add-run";
import { STEP_READ_LIMIT } from "@/lib/crm/step-add";

export const runtime = "nodejs";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!stepAddAllowed(auth.staff.role)) return jsonError("Accès en lecture seule.", 403);
  const { id } = await ctx.params;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Envoi impossible. Le fichier est peut-être trop lourd.");
  }
  const picked = form.getAll("file").filter((file): file is File => file instanceof File);
  if (!picked.length) return jsonError("Ajoutez un document.");
  if (picked.length > STEP_READ_LIMIT) return jsonError("Huit fichiers au plus.");
  const files = await Promise.all(
    picked.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }))
  );
  let context: Awaited<ReturnType<typeof loadStepContext>>;
  try {
    context = await loadStepContext(auth.supabase, id);
  } catch {
    return jsonError("Dossier illisible.");
  }
  if (!context) return jsonError("Dossier introuvable", 404);
  const result = await stageStepReading(
    {
      staffId: auth.user.id,
      files,
      travelers: context.travelers,
      existing: context.existing,
      stayStart: context.stayStart,
      stayEnd: context.stayEnd,
      partyKeys: context.partyKeys,
    },
    {
      upload: async (path, bytes, mime) => {
        await uploadCrmFile(path, bytes, mime);
      },
      remove: removeCrmFiles,
      extract: (ready) => extractBookingFromPrepared(ready),
    }
  );
  if (!result.ok) return jsonError(result.error, 400);
  return NextResponse.json(result);
}

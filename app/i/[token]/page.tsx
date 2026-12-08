import type { Metadata } from "next";
import { InternalShareView } from "@/components/crm/InternalShareView";
import { readInternalShare, type InternalShareState } from "@/lib/crm/internal-share";
import { createServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Aperçu interne",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const CLOSED: Record<Exclude<InternalShareState, "valid">, { title: string; text: string }> = {
  unknown: {
    title: "Ce lien ne s’ouvre plus",
    text: "Il a expiré, a été révoqué, ou n’est pas un lien de l’agence.",
  },
  expired: {
    title: "Ce lien a expiré",
    text: "Demandez un nouveau lien à l’agence. Le séjour du client n’a pas changé.",
  },
  revoked: {
    title: "Ce lien a été révoqué",
    text: "Il ne montre plus le séjour. Demandez un nouveau lien à l’agence.",
  },
  unavailable: {
    title: "Lien momentanément indisponible",
    text: "Le service ne répond pas pour l’instant. Rechargez la page dans un instant.",
  },
};

function Closed({ title, text }: { title: string; text: string }) {
  return (
    <main className="min-h-screen bg-[#faf9f6] px-4 py-16 text-[#0B192C]">
      <div className="mx-auto max-w-md rounded-3xl border border-[#e8e4dc] bg-white p-6 shadow-[0_1px_8px_rgba(11,25,44,0.06)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Travel Business Agency</p>
        <h1 className="mt-3 text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5c584f]">{text}</p>
      </div>
    </main>
  );
}

type Props = { params: Promise<{ token: string }> };

/** Lecture seule, sans compte. Le jeton est vérifié ici. Aucune écriture sur le dossier. */
export default async function InternalSharePage({ params }: Props) {
  const { token } = await params;
  let result: Awaited<ReturnType<typeof readInternalShare>>;
  try {
    result = await readInternalShare(createServiceClient(), decodeURIComponent(token));
  } catch {
    result = { state: "unavailable" };
  }
  if (result.state !== "valid" || !result.view) {
    const copy = CLOSED[result.state === "valid" ? "unknown" : result.state];
    return <Closed title={copy.title} text={copy.text} />;
  }
  return <InternalShareView view={result.view} />;
}

import type { Metadata } from "next";
import { PublicTripView } from "@/components/crm/PublicTripView";
import { readInternalShare, type InternalShareState } from "@/lib/crm/internal-share";
import { createServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Aperçu interne",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const NOTICE = "Aperçu interne – non visible par le client";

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
    <main className="mx-auto min-h-screen w-full max-w-[480px] bg-[#f4f1ea] px-4 py-16 text-[#0B192C]">
      <h1 className="font-display text-xl font-extrabold">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
    </main>
  );
}

type Props = { params: Promise<{ token: string }> };

/** Même page que le lien public /v/, sans compte. Le jeton est vérifié ici. Aucune écriture. */
export default async function InternalSharePage({ params }: Props) {
  const { token } = await params;
  let result: Awaited<ReturnType<typeof readInternalShare>>;
  try {
    result = await readInternalShare(createServiceClient(), decodeURIComponent(token));
  } catch {
    result = { state: "unavailable" };
  }
  if (result.state !== "valid" || !result.carnet) {
    const copy = CLOSED[result.state === "valid" ? "unknown" : result.state];
    return <Closed title={copy.title} text={copy.text} />;
  }
  return (
    <PublicTripView
      booking={result.carnet.booking}
      items={result.carnet.items}
      docs={[]}
      calendarBase={null}
      notice={NOTICE}
      cardFootnotes={result.carnet.footnotes}
      showSalePrices
      moneySummary={result.carnet.money}
    />
  );
}

import type { Metadata } from "next";
import { ClientVoyageLecture } from "@/components/account/ClientVoyageLecture";
import { googlePhoneMap, type PhoneCalendarLinks } from "@/lib/crm/calendar-ics";
import { loadVoyagePage } from "@/lib/crm/voyage-share-load";
import type { CrmBooking } from "@/lib/crm/types";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

const CLOSED: Record<string, { title: string; text: string }> = {
  unknown: {
    title: "Ce lien ne s’ouvre plus",
    text: "Il a été désactivé, ou ce n’est pas un lien de l’agence.",
  },
  revoked: {
    title: "Ce lien a été désactivé",
    text: "Il ne montre plus le séjour. Demandez un nouveau lien à l’agence.",
  },
  hidden: {
    title: "Ce séjour n’est pas disponible",
    text: "Le voyage n’est pas encore montré. Demandez un lien à l’agence lorsqu’il le sera.",
  },
  unavailable: {
    title: "Lien momentanément indisponible",
    text: "Le service ne répond pas pour l’instant. Rechargez la page dans un instant.",
  },
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const page = await loadVoyagePage(decodeURIComponent(token));
  const title =
    page.kind === "open" ? `${page.lecture.headline} · ${page.lecture.booking.reference} — ${siteConfig.shortName}` : `Voyage — ${siteConfig.shortName}`;
  return {
    title,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

function Closed({ title, text }: { title: string; text: string }) {
  return (
    <main className="account-app admin-af mx-auto min-h-screen w-full max-w-[480px] bg-[#faf9f6] px-4 py-16 text-[#0B192C]">
      <h1 className="font-display text-xl font-extrabold">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
    </main>
  );
}

export default async function VoyageSharePage({ params }: Props) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw);
  const page = await loadVoyagePage(token);
  if (page.kind === "closed") {
    const copy = CLOSED[page.state] || CLOSED.unknown;
    return <Closed title={copy.title} text={copy.text} />;
  }
  if (page.kind === "hidden") {
    return <Closed title={CLOSED.hidden.title} text={CLOSED.hidden.text} />;
  }
  const phones = googlePhoneMap(page.lecture.booking as CrmBooking, page.lecture.items) as PhoneCalendarLinks;
  return <ClientVoyageLecture lecture={page.lecture} token={token} phones={phones} />;
}

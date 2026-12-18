import { TabLinks } from "@/components/admin/TabLinks";

/** Sous-navigation WhatsApp et Concierge. Les écrans restent à leur URL. */
export const CONCIERGE_NAV = [
  { id: "conversations", href: "/admin/boite?onglet=whatsapp", label: "Conversations" },
  { id: "approuver", href: "/admin/whatsapp/propositions", label: "À approuver" },
  { id: "revue", href: "/admin/whatsapp/revue", label: "Revue" },
  { id: "tests", href: "/admin/whatsapp/qualite", label: "Tests automatiques" },
  { id: "simulation", href: "/admin/whatsapp/qualite/simulation", label: "Simulation" },
  { id: "savoir", href: "/admin/concierge", label: "Savoir" },
  { id: "modeles", href: "/admin/reglages/whatsapp", label: "Modèles" },
] as const;

export type ConciergeNavId = (typeof CONCIERGE_NAV)[number]["id"];

export function ConciergeSubnav({ active }: { active: ConciergeNavId }) {
  return <TabLinks tabs={[...CONCIERGE_NAV]} active={active} ariaLabel="Concierge et WhatsApp" />;
}

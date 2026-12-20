import { whatsappAttachmentHref, whatsappAttachmentLabel } from "@/lib/crm/whatsapp-attachment";

export function WhatsappAttachment({ path, tone = "light" }: { path: string; tone?: "light" | "dark" }) {
  const href = whatsappAttachmentHref(path);
  if (!href) return null;
  const label = whatsappAttachmentLabel(path);
  return (
    <a
      className={`mt-2 block truncate text-xs underline ${tone === "dark" ? "text-white" : ""}`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label}
    </a>
  );
}

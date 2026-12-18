"use client";

/** Télécharge un CSV déjà composé. Rien n’est envoyé au serveur. */
export function CsvButton({
  filename,
  csv,
  label = "Exporter CSV",
}: {
  filename: string;
  csv: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
      }}
      className="admin-tap inline-flex min-h-10 items-center rounded-full border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
    >
      {label}
    </button>
  );
}

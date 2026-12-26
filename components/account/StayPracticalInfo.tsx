export function StayPracticalInfo({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <section className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-3">
      <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">Infos pratiques</p>
      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--admin-navy)]">{text}</p>
    </section>
  );
}

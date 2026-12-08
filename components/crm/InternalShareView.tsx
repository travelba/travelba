import type { InternalShareView as ShareView } from "@/lib/crm/internal-share";

/** Aperçu interne. Prix de vente, et coûts seulement si le lien a été créé avec. */
export function InternalShareView({ view }: { view: ShareView }) {
  return (
    <main className="min-h-screen bg-[#faf9f6] px-4 py-6 text-[#0B192C] sm:px-6">
      <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
        <p className="rounded-2xl bg-[#0B192C] px-4 py-3 text-sm font-semibold leading-snug text-[#F3EDE2]">
          Aperçu interne – non visible par le client
        </p>
        <header className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#9e7e51]">Travel Business Agency</p>
          <h1 className="text-2xl font-semibold leading-tight">{view.titre}</h1>
          <p className="text-sm text-[#5c584f]">
            {view.reference}
            {view.dates ? ` · ${view.dates}` : ""}
          </p>
          {view.voyageurs.length ? (
            <p className="text-sm text-[#3f3c36]">
              <span className="font-semibold">Voyageurs · </span>
              {view.voyageurs.join(", ")}
            </p>
          ) : null}
          {view.visible_client ? null : (
            <p className="text-sm font-medium text-[#9e7e51]">Ce séjour n’est pas montré au client.</p>
          )}
        </header>
        <ol className="flex flex-col gap-3">
          {view.cartes.map((card) => (
            <li key={card.id}>
              <article
                className={`rounded-2xl bg-white p-4 shadow-[0_1px_8px_rgba(11,25,44,0.06)] ${
                  card.cachee ? "border border-dashed border-[#C5A880]" : "border border-[#e8e4dc]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#9e7e51]">{card.kindLabel}</p>
                    <h2 className="mt-1 text-base font-semibold leading-snug">{card.title}</h2>
                    {card.subtitle ? <p className="mt-1 text-sm text-[#5c584f]">{card.subtitle}</p> : null}
                    {card.when || card.heure ? (
                      <p className="mt-1 text-sm text-[#5c584f]">{[card.when, card.heure].filter(Boolean).join(" · ")}</p>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums">{card.prix}</p>
                    {card.cachee ? <p className="mt-1 text-[11px] font-semibold text-[#9e7e51]">Caché au client</p> : null}
                  </div>
                </div>
                {card.cout ? (
                  <p className="mt-3 border-t border-[#efe8dc] pt-3 text-sm text-[#5c584f]">
                    Coût {card.cout}
                    {card.marge ? ` · Marge ${card.marge}` : ""}
                  </p>
                ) : null}
              </article>
            </li>
          ))}
        </ol>
        {view.cartes.length ? null : <p className="text-sm text-[#5c584f]">Aucune étape sur ce séjour.</p>}
        <p className="flex items-center justify-between rounded-2xl bg-[#0B192C] px-4 py-3 text-[#F3EDE2]">
          <span className="text-sm font-semibold">Total du dossier</span>
          <span className="text-base font-semibold tabular-nums">{view.total}</span>
        </p>
        <p className="text-center text-xs text-[#8a8478]">
          Lien interne, valable jusqu’au {view.expire_le}. Rien n’est envoyé au client.
        </p>
      </div>
    </main>
  );
}

-- Lien public /voyage/{jeton} : le séjour tel que le client le voit, sans compte.
-- L’empreinte seule est stockée. Le jeton clair n’existe que dans l’URL, au moment de la création.
-- La page lit par le service role, après vérification du jeton. Aucune écriture sur le dossier.
-- Additive. À jouer à la main. Ne change pas la visibilité, le grand livre ni les transactions.

create table if not exists public.crm_voyage_shares (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  booking_id uuid not null references public.crm_bookings (id) on delete cascade,
  revoked_at timestamptz,
  created_by_staff_id uuid references public.crm_staff (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.crm_voyage_shares is
  'Lien public du voyage (/voyage/jeton). Empreinte seulement. Un lien actif par dossier, désactivable. Service role et staff. Le client ne lit pas cette table.';

create index if not exists crm_voyage_shares_booking_idx
  on public.crm_voyage_shares (booking_id, created_at desc);

create unique index if not exists crm_voyage_shares_one_live
  on public.crm_voyage_shares (booking_id)
  where revoked_at is null;

alter table public.crm_voyage_shares enable row level security;

revoke all on public.crm_voyage_shares from anon, authenticated, public;
grant select, insert, update on public.crm_voyage_shares to authenticated;
grant all on public.crm_voyage_shares to service_role;

drop policy if exists crm_voyage_shares_staff on public.crm_voyage_shares;
create policy crm_voyage_shares_staff
  on public.crm_voyage_shares
  for all
  to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

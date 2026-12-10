-- Lien interne de relecture d’un dossier (/i/{jeton}).
-- L’empreinte seule est stockée. Le client n’a aucun accès.
-- La page publique lit par le service role, après vérification du jeton.
-- Additive. À jouer à la main. Ne change pas la visibilité, le grand livre ni les transactions.

create table if not exists public.crm_internal_shares (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  booking_id uuid not null references public.crm_bookings (id) on delete cascade,
  include_costs boolean not null default false,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by_staff_id uuid references public.crm_staff (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.crm_internal_shares is
  'Liens de relecture interne (/i/jeton). Empreinte seulement. 7 jours par défaut, révocables. Service role et staff. Le client ne lit pas cette table.';

create index if not exists crm_internal_shares_booking_idx
  on public.crm_internal_shares (booking_id, created_at desc);

alter table public.crm_internal_shares enable row level security;

revoke all on public.crm_internal_shares from anon, authenticated, public;
grant select, insert, update on public.crm_internal_shares to authenticated;
grant all on public.crm_internal_shares to service_role;

drop policy if exists crm_internal_shares_staff on public.crm_internal_shares;
create policy crm_internal_shares_staff
  on public.crm_internal_shares
  for all
  to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

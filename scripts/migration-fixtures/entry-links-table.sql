-- crm_entry_links au format de production (relevé des colonnes, 7 décembre 2026).
-- Le socle nu ne rejoue pas toutes les migrations : on pose la table finale avant de les rejouer.
create table if not exists public.crm_staff (id uuid primary key default gen_random_uuid(), auth_user_id uuid);
create table if not exists public.crm_entry_links (
  code text primary key,
  token_hash text not null,
  otp_type text not null,
  next_path text not null,
  created_at timestamptz not null default now(),
  email text,
  show_cover boolean,
  expires_at timestamptz,
  used_at timestamptz,
  revoked_at timestamptz,
  open_count int not null default 0,
  channel text,
  created_by_staff_id uuid references public.crm_staff (id) on delete set null
);
alter table public.crm_entry_links enable row level security;
revoke all on public.crm_entry_links from anon, authenticated;
grant all on public.crm_entry_links to service_role;

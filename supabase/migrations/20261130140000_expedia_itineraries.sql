-- Dossiers de certification Expedia. À jouer sur la branche staging seulement.

create table if not exists public.crm_expedia_itineraries (
  id uuid primary key default gen_random_uuid(),
  profile_id text not null,
  property_id text not null,
  affiliate_reference text not null,
  itinerary_id text,
  status text not null,
  check_in date,
  check_out date,
  total_cents integer,
  currency text,
  test_header text,
  created_at timestamptz not null default now()
);

alter table public.crm_expedia_itineraries enable row level security;

drop policy if exists crm_expedia_itineraries_staff on public.crm_expedia_itineraries;
create policy crm_expedia_itineraries_staff on public.crm_expedia_itineraries
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

grant select, insert, update on public.crm_expedia_itineraries to authenticated;

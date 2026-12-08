-- Statut de formalité par voyageur. Additive : aucune table existante n’est modifiée.
-- La référence officielle n’est gardée que sur ses quatre derniers caractères.
-- À jouer à la main. Le CRM lit un tableau vide si la table n’est pas encore là.

create table if not exists public.crm_visa_traveler_status (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.crm_bookings (id) on delete cascade,
  traveler_id uuid not null references public.crm_booking_travelers (id) on delete cascade,
  customer_id uuid references public.crm_customers (id) on delete set null,
  country text not null,
  status text not null default 'non_demande',
  sent_at timestamptz,
  decided_at timestamptz,
  refusal_reason text,
  relaunch_count integer not null default 0,
  last_relaunch_at timestamptz,
  relaunched_by text,
  external_ref_last4 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_visa_traveler_status_country_check check (country in ('IL', 'US', 'GB')),
  constraint crm_visa_traveler_status_status_check check (
    status in ('non_demande', 'en_cours', 'pret', 'refuse', 'expire', 'document_manquant')
  ),
  constraint crm_visa_traveler_status_relaunched_by_check check (
    relaunched_by is null or relaunched_by in ('client', 'agence')
  ),
  constraint crm_visa_traveler_status_ref_check check (
    external_ref_last4 is null or external_ref_last4 ~ '^[A-Z0-9]{1,4}$'
  ),
  constraint crm_visa_traveler_status_reason_check check (
    refusal_reason is null or char_length(refusal_reason) <= 240
  ),
  unique (booking_id, traveler_id, country)
);

create index if not exists crm_visa_traveler_status_booking_idx
  on public.crm_visa_traveler_status (booking_id, country);

create index if not exists crm_visa_traveler_status_relaunch_idx
  on public.crm_visa_traveler_status (last_relaunch_at desc)
  where relaunched_by = 'client';

comment on table public.crm_visa_traveler_status is
  'Statut de formalité d’un voyageur. Pas de numéro de passeport ni de référence complète.';
comment on column public.crm_visa_traveler_status.traveler_id is
  'Voyageur du dossier (crm_booking_travelers).';
comment on column public.crm_visa_traveler_status.customer_id is
  'Fiche client du séjour, pour la lecture. Pas une seconde demande.';
comment on column public.crm_visa_traveler_status.external_ref_last4 is
  'Quatre derniers caractères de la référence officielle. Jamais le numéro complet.';

alter table public.crm_visa_traveler_status enable row level security;

revoke all on public.crm_visa_traveler_status from anon, public;
grant select, insert, update, delete on public.crm_visa_traveler_status to authenticated;
grant all on public.crm_visa_traveler_status to service_role;

drop policy if exists crm_visa_traveler_status_staff on public.crm_visa_traveler_status;
create policy crm_visa_traveler_status_staff on public.crm_visa_traveler_status
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

drop policy if exists crm_visa_traveler_status_client on public.crm_visa_traveler_status;
create policy crm_visa_traveler_status_client on public.crm_visa_traveler_status
  for select to authenticated
  using (
    exists (
      select 1 from public.crm_bookings b
      where b.id = booking_id
        and b.customer_id = crm_private.customer_id()
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_visa_traveler_status_twin on public.crm_visa_traveler_status;
create policy crm_visa_traveler_status_twin on public.crm_visa_traveler_status
  for select to authenticated
  using (
    exists (
      select 1 from public.crm_bookings b
      where b.id = booking_id
        and crm_private.sees_twin_trip(b.customer_id)
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_visa_traveler_status_as_traveler on public.crm_visa_traveler_status;
create policy crm_visa_traveler_status_as_traveler on public.crm_visa_traveler_status
  for select to authenticated
  using (
    exists (
      select 1 from public.crm_bookings b
      where b.id = booking_id
        and crm_private.travels_on_booking(b.id)
        and b.visible_to_client
        and b.archived_at is null
    )
  );

-- Journal des webhooks Little Emperors reçus.
-- Date, événement, identifiant de réservation, résultat. Pas de corps, pas de secret, pas de voyageur.
-- À jouer à la main. Ne pas l’appliquer depuis un agent.

create table if not exists public.crm_le_webhook_events (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  event text,
  le_booking_id bigint,
  result text not null,
  crm_booking_id uuid references public.crm_bookings (id) on delete set null
);

comment on table public.crm_le_webhook_events is
  'Webhooks Little Emperors reçus : date, événement, réservation, résultat. Sans corps et sans secret.';

create index if not exists crm_le_webhook_events_received_idx
  on public.crm_le_webhook_events (received_at desc);

create index if not exists crm_le_webhook_events_booking_idx
  on public.crm_le_webhook_events (le_booking_id, received_at desc);

alter table public.crm_le_webhook_events enable row level security;

revoke all on public.crm_le_webhook_events from anon, public, authenticated;
grant select on public.crm_le_webhook_events to authenticated;

drop policy if exists crm_le_webhook_events_staff_read on public.crm_le_webhook_events;
create policy crm_le_webhook_events_staff_read on public.crm_le_webhook_events
  for select to authenticated
  using (crm_private.is_staff());

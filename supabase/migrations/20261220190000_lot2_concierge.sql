-- Lot 2 Concierge : file d’attente WhatsApp, infos pratiques, alerte d’envoi.
-- Idempotent. À jouer à la main. Le CRM répond sans ces colonnes.

alter table public.crm_bookings
  add column if not exists practical_info text;

create table if not exists public.crm_whatsapp_deferred (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  customer_id uuid references public.crm_customers (id) on delete set null,
  booking_id uuid references public.crm_bookings (id) on delete set null,
  phone text,
  email text,
  template_key text not null,
  content_sid text not null,
  variables jsonb not null default '{}'::jsonb,
  body text not null default '',
  dedupe_key text,
  zone text not null default 'Europe/Paris',
  send_after timestamptz not null,
  status text not null default 'pending',
  constraint crm_whatsapp_deferred_status_check check (status in ('pending', 'sent', 'failed'))
);

create unique index if not exists crm_whatsapp_deferred_dedupe_uidx
  on public.crm_whatsapp_deferred (dedupe_key)
  where dedupe_key is not null and status = 'pending';

create index if not exists crm_whatsapp_deferred_due_idx
  on public.crm_whatsapp_deferred (status, send_after);

alter table public.crm_whatsapp_deferred enable row level security;
revoke all on public.crm_whatsapp_deferred from anon, public, authenticated;
grant all on public.crm_whatsapp_deferred to service_role;

alter table public.crm_agency_alerts drop constraint if exists crm_agency_alerts_kind_check;
alter table public.crm_agency_alerts
  add constraint crm_agency_alerts_kind_check
  check (kind in (
    'passport_reveal',
    'card_reveal',
    'export',
    'payment',
    'refund',
    'failed_login',
    'role_change',
    'pliant',
    'signup',
    'hotel_booking',
    'whatsapp'
  ));

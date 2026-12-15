-- Demande de remboursement hôtel. Quatre derniers chiffres seulement.
-- Aucun PAN, aucun lien de paiement, aucun jeton.
-- À jouer à la main, avec accord. L’interrupteur naît éteint.

alter table public.crm_hotel_requests drop constraint if exists crm_hotel_requests_kind_check;

alter table public.crm_hotel_requests
  add constraint crm_hotel_requests_kind_check
  check (kind in (
    'payment_link',
    'upgrade',
    'precheckin',
    'full_credit',
    'transfer',
    'concierge',
    'other',
    'refund'
  ));

alter table public.crm_hotel_auto_settings
  add column if not exists auto_hotel_refund_enabled boolean not null default false;

create table if not exists public.crm_hotel_refunds (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.crm_bookings (id) on delete cascade,
  booking_item_id uuid not null references public.crm_booking_items (id) on delete cascade,
  request_id uuid references public.crm_hotel_requests (id) on delete set null,
  status text not null default 'a_demander' check (status in (
    'a_demander',
    'demande',
    'relance',
    'partiel',
    'rembourse',
    'refuse',
    'note'
  )),
  paid_cents integer,
  paid_currency text,
  paid_at timestamptz,
  card_last4 text,
  pliant_card_id text,
  transaction_ref text,
  expected_cents integer,
  fee_cents integer not null default 0,
  currency text,
  cancellation_ref text,
  cancelled_at timestamptz,
  refundability text check (refundability is null or refundability in ('free', 'partial', 'none')),
  internal_note text,
  follow_up_count integer not null default 0,
  last_follow_up_at timestamptz,
  next_follow_up_on date,
  refunded_cents integer not null default 0,
  pliant_credit_id text,
  alert_open boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_item_id),
  constraint crm_hotel_refunds_last4_check check (card_last4 is null or card_last4 ~ '^[0-9]{4}$')
);

create index if not exists crm_hotel_refunds_status_idx
  on public.crm_hotel_refunds (status, next_follow_up_on);

drop trigger if exists trg_crm_hotel_refunds_updated on public.crm_hotel_refunds;
create trigger trg_crm_hotel_refunds_updated
  before update on public.crm_hotel_refunds
  for each row execute function public.crm_set_updated_at();

revoke all on public.crm_hotel_refunds from anon, public;
grant select, insert, update, delete on public.crm_hotel_refunds to authenticated;

alter table public.crm_hotel_refunds enable row level security;

drop policy if exists crm_hotel_refunds_staff on public.crm_hotel_refunds;
create policy crm_hotel_refunds_staff on public.crm_hotel_refunds
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

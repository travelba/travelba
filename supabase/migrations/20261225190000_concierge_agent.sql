-- Agent Concierge : propositions hôtel / commercial, dossiers de suivi.
-- Additive. À jouer à la main. L’application répond sans ces colonnes.

alter table public.crm_concierge_proposals
  drop constraint if exists crm_concierge_proposals_kind_check;

alter table public.crm_concierge_proposals
  add constraint crm_concierge_proposals_kind_check
  check (kind in ('quote', 'payment', 'transfer', 'restaurant', 'help', 'hotel_mail', 'commercial', 'hotel_reply'));

alter table public.crm_concierge_proposals
  add column if not exists payload jsonb not null default '{}'::jsonb;

comment on column public.crm_concierge_proposals.payload is
  'Détail de la proposition (brouillon hôtel, demande commerciale). Sans prix net, commission ni pièce d’identité.';

create table if not exists public.crm_concierge_cases (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.crm_customers (id) on delete set null,
  booking_id uuid references public.crm_bookings (id) on delete set null,
  booking_item_id uuid references public.crm_booking_items (id) on delete set null,
  proposal_id uuid references public.crm_concierge_proposals (id) on delete set null,
  phone text,
  kind text not null default 'hotel',
  status text not null default 'waiting_hotel',
  client_ask text not null default '',
  last_hotel_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_concierge_cases_kind_check check (kind in ('hotel', 'transfer', 'commercial')),
  constraint crm_concierge_cases_status_check check (
    status in ('draft', 'waiting_hotel', 'waiting_agency', 'closed')
  ),
  constraint crm_concierge_cases_holder check (customer_id is not null or phone is not null)
);

create index if not exists crm_concierge_cases_open_idx
  on public.crm_concierge_cases (booking_id, status)
  where status in ('draft', 'waiting_hotel', 'waiting_agency');

comment on table public.crm_concierge_cases is
  'Demande client suivie par le Concierge. Le courrier hôtel n’est envoyé qu’après validation humaine.';

alter table public.crm_concierge_cases enable row level security;

drop policy if exists crm_concierge_cases_staff on public.crm_concierge_cases;
create policy crm_concierge_cases_staff on public.crm_concierge_cases
  for all using (crm_private.is_staff()) with check (crm_private.is_staff());

grant select, insert, update, delete on public.crm_concierge_cases to authenticated;
grant all on public.crm_concierge_cases to service_role;

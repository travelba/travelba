-- Actions du concierge en attente d’un oui du client.
-- L’ombre écrit proposed. Elle n’exécute pas, n’écrit pas de demande agence, n’envoie rien.
-- Pas de passeport, pas de date de naissance, pas de MRZ, pas de prix net, pas de commission, pas de fournisseur.
-- À jouer à la main. L’application répond sans cette table.

create table if not exists public.crm_concierge_actions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.crm_customers (id) on delete cascade,
  phone text,
  booking_id uuid references public.crm_bookings (id) on delete set null,
  kind text not null,
  status text not null default 'proposed',
  idempotency_key text not null,
  expires_at timestamptz not null,
  proposal_message_id uuid,
  confirm_message_id uuid,
  engine text not null default 'shadow',
  summary text not null default '',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_concierge_actions_status_check check (
    status in ('proposed', 'confirmed', 'cancelled', 'expired', 'executed')
  ),
  constraint crm_concierge_actions_engine_check check (engine in ('shadow', 'live')),
  constraint crm_concierge_actions_summary_len check (char_length(summary) <= 500),
  constraint crm_concierge_actions_kind_len check (char_length(kind) <= 40),
  constraint crm_concierge_actions_holder check (customer_id is not null or phone is not null)
);

comment on table public.crm_concierge_actions is
  'Acte proposé au client. proposed jusqu’au oui. Ombre : jamais executed, aucun envoi. Sans passeport, naissance, MRZ, net, commission ni fournisseur.';

create index if not exists crm_concierge_actions_customer_idx
  on public.crm_concierge_actions (customer_id, created_at desc);

create unique index if not exists crm_concierge_actions_idem_open_idx
  on public.crm_concierge_actions (idempotency_key)
  where status in ('proposed', 'confirmed', 'executed');

alter table public.crm_concierge_actions enable row level security;

revoke all on public.crm_concierge_actions from anon;
grant select, insert, update, delete on public.crm_concierge_actions to authenticated;
grant all on public.crm_concierge_actions to service_role;

drop policy if exists crm_concierge_actions_staff on public.crm_concierge_actions;
create policy crm_concierge_actions_staff on public.crm_concierge_actions
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

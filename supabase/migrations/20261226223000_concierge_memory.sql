-- Mémoire permanente du voyageur pour le Concierge.
-- Aucune expiration. Pas de numéro de carte, de passeport, de code secret ni de donnée financière interne.
-- Additive. À jouer à la main. L’application répond sans cette table.

create table if not exists public.crm_concierge_memory (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.crm_customers (id) on delete cascade,
  kind text not null,
  fact text not null,
  source text not null default 'whatsapp',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_concierge_memory_kind_check check (
    kind in ('compagnie', 'siege', 'hotel', 'chambre', 'regime', 'allergie', 'famille', 'accompagnant', 'habitude', 'note')
  ),
  constraint crm_concierge_memory_source_check check (
    source in ('whatsapp', 'fiche', 'agence')
  ),
  constraint crm_concierge_memory_fact_len check (char_length(fact) between 2 and 280)
);

create unique index if not exists crm_concierge_memory_fact_uidx
  on public.crm_concierge_memory (customer_id, kind, fact);

create index if not exists crm_concierge_memory_customer_idx
  on public.crm_concierge_memory (customer_id, updated_at desc);

comment on table public.crm_concierge_memory is
  'Mémoire permanente du voyageur. Préférences durables, sans expiration. Sans PAN, passeport, code secret ni donnée financière interne.';

alter table public.crm_concierge_memory enable row level security;

drop policy if exists crm_concierge_memory_staff on public.crm_concierge_memory;
create policy crm_concierge_memory_staff on public.crm_concierge_memory
  for all using (crm_private.is_staff()) with check (crm_private.is_staff());

grant select, insert, update, delete on public.crm_concierge_memory to authenticated;
grant all on public.crm_concierge_memory to service_role;

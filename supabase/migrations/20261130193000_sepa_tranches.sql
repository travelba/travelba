-- Échéancier de prélèvement SEPA. À jouer à la main.
-- N’écrit aucune ligne. Ne change pas la visibilité d’un dossier.
-- Le numéro de compte n’est pas ici : seulement les quatre derniers caractères, déjà connus.

create table if not exists public.crm_sepa_schedules (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.crm_customers (id) on delete cascade,
  company_id uuid,
  billing_company_id uuid,
  payer_kind text not null check (payer_kind in ('company', 'personal')),
  mention text not null,
  currency text not null default 'EUR',
  total_amount numeric(12,2) not null check (total_amount > 0),
  iban_last4 text,
  payment_method_id text,
  accept_ip text,
  accept_user_agent text,
  status text not null default 'active' check (status in ('active', 'stopped', 'done')),
  stopped_reason text,
  created_at timestamptz not null default now()
);

comment on table public.crm_sepa_schedules is
  'Plan d’un prélèvement SEPA après le clic du client. Les tranches suivantes partent seules, sur le même mandat.';
comment on column public.crm_sepa_schedules.company_id is
  'Société partagée, quand le prélèvement est le sien. Pas une clé étrangère : la table peut être jouée seule.';
comment on column public.crm_sepa_schedules.payment_method_id is
  'Moyen Stripe du mandat. Service role seulement. Pas un numéro de compte.';
comment on column public.crm_sepa_schedules.accept_ip is
  'Adresse IP du clic qui a autorisé le mandat. Sert aux tranches suivantes. Pas lisible par le client.';

create table if not exists public.crm_sepa_tranches (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.crm_sepa_schedules (id) on delete cascade,
  position integer not null check (position >= 1),
  total_count integer not null check (total_count >= 1),
  amount numeric(12,2) not null check (amount > 0),
  planned_on date not null,
  status text not null default 'attente' check (status in ('attente', 'en_cours', 'encaissee', 'echouee', 'annulee')),
  reference text not null,
  payment_intent_id text,
  transaction_id uuid references public.crm_transactions (id) on delete set null,
  failure_code text,
  launched_at timestamptz,
  created_at timestamptz not null default now(),
  unique (schedule_id, position)
);

comment on table public.crm_sepa_tranches is
  'Une tranche, une ligne de grand livre, un état : en attente, en cours, encaissée, échouée ou annulée.';

create index if not exists crm_sepa_schedules_customer_idx
  on public.crm_sepa_schedules (customer_id, status);

create index if not exists crm_sepa_schedules_company_idx
  on public.crm_sepa_schedules (company_id)
  where company_id is not null;

create index if not exists crm_sepa_tranches_due_idx
  on public.crm_sepa_tranches (planned_on)
  where status = 'attente';

alter table public.crm_sepa_schedules enable row level security;
alter table public.crm_sepa_tranches enable row level security;

revoke all on public.crm_sepa_schedules from anon, public, authenticated;
revoke all on public.crm_sepa_tranches from anon, public, authenticated;

grant select (
  id,
  customer_id,
  company_id,
  billing_company_id,
  payer_kind,
  mention,
  currency,
  total_amount,
  iban_last4,
  status,
  stopped_reason,
  created_at
) on public.crm_sepa_schedules to authenticated;

grant select (
  id,
  schedule_id,
  position,
  total_count,
  amount,
  planned_on,
  status,
  reference,
  launched_at,
  created_at
) on public.crm_sepa_tranches to authenticated;

grant all on public.crm_sepa_schedules to service_role;
grant all on public.crm_sepa_tranches to service_role;

drop policy if exists crm_sepa_schedules_read on public.crm_sepa_schedules;
create policy crm_sepa_schedules_read on public.crm_sepa_schedules
  for select to authenticated
  using (crm_private.is_staff() or customer_id = crm_private.customer_id());

drop policy if exists crm_sepa_tranches_read on public.crm_sepa_tranches;
create policy crm_sepa_tranches_read on public.crm_sepa_tranches
  for select to authenticated
  using (
    exists (
      select 1
      from public.crm_sepa_schedules as schedule
      where schedule.id = schedule_id
        and (crm_private.is_staff() or schedule.customer_id = crm_private.customer_id())
    )
  );

-- Lecture seule du catalogue le 10 décembre 2026 : les fonctions
-- ci-dessous sont celles de la production. Seul le calcul de auth.uid() change.
-- Enveloppé dans un select, Postgres le lit une fois par requête (InitPlan)
-- au lieu de le recalculer sur chaque ligne des policies.
-- Les index sont ajoutés, aucun n’est retiré. Tables petites : pas de concurrently,
-- le fichier peut passer dans une transaction.

create or replace function crm_private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.crm_staff s
    where s.auth_user_id = (select auth.uid())
      and s.role in ('admin', 'manager', 'agent', 'comptable', 'lecture')
      and s.active is true
  );
$$;

create or replace function crm_private.is_partner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.crm_staff s
    where s.auth_user_id = (select auth.uid())
      and s.role = 'partner'
  );
$$;

create or replace function crm_private.customer_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.id
  from public.crm_customers c
  where c.auth_user_id = (select auth.uid())
  limit 1;
$$;

-- Vue encours : agrégat de toutes les écritures postées, à chaque accueil.
create index if not exists crm_transactions_posted_balance_idx
  on public.crm_transactions (customer_id, currency, direction)
  include (amount)
  where status = 'posted';

-- Semaine et accueil : dossiers ouverts, hors annulés, bornés par les dates.
create index if not exists crm_bookings_open_window_idx
  on public.crm_bookings (start_date, end_date)
  where archived_at is null and status is distinct from 'cancelled';

-- Badge pièces et filtre « Pièces à échéance ».
create index if not exists crm_travel_documents_expires_idx
  on public.crm_travel_documents (expires_on)
  where expires_on is not null;

-- File fournisseurs : statut puis date de réception.
create index if not exists crm_email_ingest_queue_received_idx
  on public.crm_email_ingest (status, received_at desc);

-- Accueil : liens de paiement et pré-check-in par type, statut et échéance.
create index if not exists crm_hotel_requests_kind_status_due_idx
  on public.crm_hotel_requests (kind, status, due_on);

-- Traitement d’un e-mail : filtre email_ingest_id. L’index prévu en
-- 20261024223000 n’est pas en production (seq scan, 173 312 lignes, 368 ms à chaud).
create index if not exists crm_audit_events_ingest_idx
  on public.crm_audit_events (email_ingest_id, created_at desc);

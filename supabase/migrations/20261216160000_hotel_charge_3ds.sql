-- Statuts du paiement hôtel : confirmation Accor et attente 3DS.
-- Aucun numéro de carte. À jouer avant le déploiement du payeur Hera.

do $$
declare
  name text;
begin
  select con.conname into name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'crm_hotel_charge_jobs'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%queued%running%submitted%';
  if name is not null then
    execute format('alter table public.crm_hotel_charge_jobs drop constraint %I', name);
  end if;
end $$;

alter table public.crm_hotel_charge_jobs
  drop constraint if exists crm_hotel_charge_jobs_status_check;

alter table public.crm_hotel_charge_jobs
  add constraint crm_hotel_charge_jobs_status_check
  check (status in (
    'queued',
    'running',
    'submitted',
    'succeeded',
    'paid',
    'needs_agent',
    'stopped',
    'failed',
    '3ds_pending'
  ));

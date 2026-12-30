-- Société partagée : les écritures suivent le dossier, les soldes restent d’accord.
-- À jouer à la main. Non appliquée par cet envoi.
-- Aucune société n’est créée. Aucune écriture existante n’est rattachée ici.
-- Le rattachement des lignes déjà en base est un plan de données, hors migration.

create or replace function public.crm_stamp_transaction_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  booking_company uuid;
  booking_payer text;
begin
  if new.booking_id is null then
    return new;
  end if;
  if new.company_id is not null then
    return new;
  end if;
  if new.payer_kind = 'personal' then
    return new;
  end if;
  select b.company_id, b.payer_kind
    into booking_company, booking_payer
  from public.crm_bookings b
  where b.id = new.booking_id;
  if booking_payer = 'company' and booking_company is not null then
    new.company_id := booking_company;
  end if;
  return new;
end;
$$;

comment on function public.crm_stamp_transaction_company() is
  'Pose company_id depuis le dossier quand l’écriture est société, le dossier a une société partagée, et company_id est encore vide.';

drop trigger if exists trg_crm_stamp_transaction_company on public.crm_transactions;
create trigger trg_crm_stamp_transaction_company
before insert or update of booking_id, company_id, payer_kind
on public.crm_transactions
for each row
execute function public.crm_stamp_transaction_company();

create or replace function public.crm_propagate_booking_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.company_id is not distinct from old.company_id
     and new.payer_kind is not distinct from old.payer_kind then
    return new;
  end if;
  if new.payer_kind = 'company' and new.company_id is not null then
    update public.crm_transactions
    set company_id = new.company_id
    where booking_id = new.id
      and status is distinct from 'void'
      and payer_kind is distinct from 'personal'
      and company_id is distinct from new.company_id;
  elsif old.company_id is not null and new.company_id is null then
    update public.crm_transactions
    set company_id = null
    where booking_id = new.id
      and status is distinct from 'void'
      and payer_kind is distinct from 'personal'
      and company_id = old.company_id;
  end if;
  return new;
end;
$$;

comment on function public.crm_propagate_booking_company() is
  'Quand la société ou le payeur du dossier change, les écritures non annulées suivent, hors part particulier.';

drop trigger if exists trg_crm_propagate_booking_company on public.crm_bookings;
create trigger trg_crm_propagate_booking_company
after update of company_id, payer_kind
on public.crm_bookings
for each row
execute function public.crm_propagate_booking_company();

-- Encours société : company_id de la ligne, sinon celui du dossier société.
create or replace view public.crm_company_balances
with (security_invoker = true) as
select
  coalesce(t.company_id, b.company_id) as company_id,
  t.currency,
  coalesce(sum(case when t.direction = 'credit' then t.amount else -t.amount end), 0)::numeric(14, 2) as balance
from public.crm_transactions t
left join public.crm_bookings b on b.id = t.booking_id
where t.status = 'posted'
  and t.payer_kind = 'company'
  and coalesce(t.company_id, b.company_id) is not null
group by coalesce(t.company_id, b.company_id), t.currency;

comment on view public.crm_company_balances is
  'Encours société : crédits − débits postés en part société. company_id de la ligne, sinon celui du dossier. Positif = avoir.';

-- Encours personnel : hors lignes société, y compris celles dont seul le dossier porte company_id.
create or replace view public.crm_customer_balances
with (security_invoker = true) as
select
  t.customer_id,
  t.currency,
  coalesce(sum(case when t.direction = 'credit' then t.amount else 0 end), 0)
    - coalesce(sum(case when t.direction = 'debit' then t.amount else 0 end), 0)
    as balance
from public.crm_transactions t
left join public.crm_bookings b on b.id = t.booking_id
where t.status = 'posted'
  and not (
    t.payer_kind = 'company'
    and coalesce(t.company_id, b.company_id) is not null
  )
group by t.customer_id, t.currency;

comment on view public.crm_customer_balances is
  'Encours de la fiche : crédits − débits postés, hors lignes du compte société partagé (part société et company_id de la ligne ou du dossier).';

grant select on public.crm_company_balances to authenticated, service_role;
grant select on public.crm_customer_balances to authenticated, service_role;

revoke all on function public.crm_stamp_transaction_company() from public, anon, authenticated;
revoke all on function public.crm_propagate_booking_company() from public, anon, authenticated;
grant execute on function public.crm_stamp_transaction_company() to service_role;
grant execute on function public.crm_propagate_booking_company() to service_role;

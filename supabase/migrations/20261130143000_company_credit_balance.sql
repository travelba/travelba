-- Solde personnel : un crédit du compte société n’alimente pas la fiche.
-- À jouer à la main. Non appliqué par cet envoi.
-- L’application retire déjà ce crédit du solde affiché, et ne le retire pas
-- une seconde fois une fois cette vue en place.
-- Aucune société n’est créée. Aucune reprise n’est lancée.

create or replace view public.crm_customer_balances
with (security_invoker = true) as
select
  t.customer_id,
  t.currency,
  coalesce(sum(case when t.direction = 'credit' then t.amount else 0 end), 0)
    - coalesce(sum(case when t.direction = 'debit' then t.amount else 0 end), 0)
    as balance
from public.crm_transactions t
where t.status = 'posted'
  and not (t.company_id is not null and t.payer_kind = 'company')
group by t.customer_id, t.currency;

comment on view public.crm_customer_balances is
  'Encours de la fiche : crédits − débits postés, hors lignes du compte société partagé (company_id et part société).';

grant select on public.crm_customer_balances to authenticated, service_role;

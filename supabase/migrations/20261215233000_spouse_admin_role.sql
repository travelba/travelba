-- Conjoint admin : même société que l’admin lié, tant que le jumelage existe.
-- À JOUER À LA MAIN. Ne pas appliquer en production depuis un agent.
-- Idempotent : la contrainte est reposée, et seuls les particuliers liés à un
-- admin société passent en spouse_admin. Un second passage ne réécrit rien.

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'crm_customers'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%company_role%'
  loop
    execute format('alter table public.crm_customers drop constraint if exists %I', constraint_name);
  end loop;
end $$;

alter table public.crm_customers
  drop constraint if exists crm_customers_company_role_check;

alter table public.crm_customers
  add constraint crm_customers_company_role_check
  check (company_role is null or company_role in ('admin', 'member', 'spouse_admin'));

comment on column public.crm_customers.company_role is
  'null=particulier ; admin=admin société (ledger complet) ; spouse_admin=conjoint admin, mêmes droits que l’admin société lié, rien sans la liaison ; member=rattaché (frais voyage seulement)';

update public.crm_customers as spouse
set company_role = 'spouse_admin'
where spouse.company_role is null
  and exists (
    select 1
    from public.crm_customer_twins as pair
    join public.crm_customers as company_admin
      on company_admin.id = case
        when pair.customer_a = spouse.id then pair.customer_b
        else pair.customer_a
      end
    where spouse.id in (pair.customer_a, pair.customer_b)
      and company_admin.id <> spouse.id
      and company_admin.company_role = 'admin'
  );

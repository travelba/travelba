-- Compte société partagé. À jouer à la main.
-- Cette migration crée les tables et la fonction de reprise.
-- Elle n’écrit aucune société, aucun membre, aucun dossier.
-- La reprise se lance ensuite, après accord : scripts/reprise-societe-partagee.sql
-- (aperçu par défaut, crm_shared_company_reprise(false)).

create table if not exists public.crm_companies (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null,
  siret text,
  vat_number text,
  billing_address_line text,
  billing_postal_code text,
  billing_city text,
  billing_country text,
  iban text,
  iban_last4 text generated always as (
    case
      when iban is null then null
      when length(regexp_replace(iban, '\s', '', 'g')) < 4 then null
      else right(regexp_replace(iban, '\s', '', 'g'), 4)
    end
  ) stored,
  stripe_payment_method_id text,
  stripe_mandate_id text,
  mandate_status text check (mandate_status is null or mandate_status in ('active', 'revoked', 'failed')),
  mandate_signed_at timestamptz,
  mandate_signer_customer_id uuid references public.crm_customers (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.crm_companies is
  'Société partagée : un RIB et un mandat pour toutes les dépenses société de ses membres. L’IBAN complet n’est pas lisible par le client.';
comment on column public.crm_companies.iban is
  'IBAN de la société, service role seulement. Partout ailleurs : iban_last4, quatre caractères.';
comment on column public.crm_companies.iban_last4 is
  'Quatre derniers caractères de l’IBAN. Seule valeur montrée dans l’app, le MCP et les journaux.';
comment on column public.crm_companies.mandate_status is
  'active, revoked (RIB à renouveler, pas de relance) ou failed.';

create unique index if not exists crm_companies_siret_uidx
  on public.crm_companies (siret)
  where siret is not null;

create table if not exists public.crm_company_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies (id) on delete cascade,
  customer_id uuid not null references public.crm_customers (id) on delete cascade,
  role text not null check (role in ('admin_payeur', 'co_admin', 'membre')),
  spending_cap numeric(12, 2),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.crm_company_members is
  'Membre d’une société partagée. Le rattachement se fait par customer_id, jamais par le nom. left_at : parti, les dossiers passés restent.';
comment on column public.crm_company_members.role is
  'admin_payeur ou co_admin : RIB, prélèvement, grand livre. membre : ses débits seulement, pas le carnet des autres.';

create unique index if not exists crm_company_members_active_uidx
  on public.crm_company_members (company_id, customer_id)
  where left_at is null;

create index if not exists crm_company_members_customer_idx
  on public.crm_company_members (customer_id);

alter table public.crm_billing_companies
  add column if not exists shared_company_id uuid references public.crm_companies (id) on delete set null;

comment on column public.crm_billing_companies.shared_company_id is
  'Société partagée proposée pour cette ligne de facturation. Ne fusionne pas les fiches.';

alter table public.crm_bookings
  add column if not exists company_id uuid references public.crm_companies (id) on delete set null;

alter table public.crm_transactions
  add column if not exists company_id uuid references public.crm_companies (id) on delete set null;

comment on column public.crm_bookings.company_id is
  'Société partagée du dossier, seulement pour la part société. Un dossier particulier reste sans company_id.';
comment on column public.crm_transactions.company_id is
  'Ligne en part société rattachée au compte partagé. Le solde société somme ces lignes, tous membres confondus.';

create index if not exists crm_bookings_company_idx
  on public.crm_bookings (company_id)
  where company_id is not null;

create index if not exists crm_transactions_company_idx
  on public.crm_transactions (company_id)
  where company_id is not null;

create or replace view public.crm_company_balances
with (security_invoker = true) as
select
  company_id,
  currency,
  coalesce(sum(case when direction = 'credit' then amount else -amount end), 0)::numeric(14, 2) as balance
from public.crm_transactions
where company_id is not null
  and status = 'posted'
  and payer_kind = 'company'
group by company_id, currency;

comment on view public.crm_company_balances is
  'Encours société : crédits − débits postés en part société. Positif = avoir. Le crédit libre, sans company_id, est déduit à la lecture.';

alter table public.crm_companies enable row level security;
alter table public.crm_company_members enable row level security;

revoke all on table public.crm_companies from public, anon, authenticated;
revoke all on table public.crm_company_members from public, anon, authenticated;
grant select (
  id, legal_name, siret, vat_number,
  billing_address_line, billing_postal_code, billing_city, billing_country,
  iban_last4, mandate_status, mandate_signed_at, mandate_signer_customer_id,
  created_at, updated_at
) on public.crm_companies to authenticated;
grant select on public.crm_company_members to authenticated;
grant all on table public.crm_companies to service_role;
grant all on table public.crm_company_members to service_role;
grant select on public.crm_company_balances to authenticated, service_role;

create or replace function crm_private.shared_company_role(target uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.crm_company_members
  where company_id = target
    and customer_id = crm_private.customer_id()
    and left_at is null
  limit 1;
$$;

comment on function crm_private.shared_company_role(uuid) is
  'Rôle actif de la fiche connectée sur cette société. Ne lit pas le carnet d’un autre membre.';

revoke all on function crm_private.shared_company_role(uuid) from public, anon;
grant execute on function crm_private.shared_company_role(uuid) to authenticated, service_role;

drop policy if exists crm_companies_staff on public.crm_companies;
create policy crm_companies_staff on public.crm_companies
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

drop policy if exists crm_companies_member on public.crm_companies;
create policy crm_companies_member on public.crm_companies
  for select to authenticated
  using (crm_private.shared_company_role(id) is not null);

drop policy if exists crm_company_members_staff on public.crm_company_members;
create policy crm_company_members_staff on public.crm_company_members
  for all to authenticated
  using (crm_private.is_staff())
  with check (crm_private.is_staff());

drop policy if exists crm_company_members_read on public.crm_company_members;
create policy crm_company_members_read on public.crm_company_members
  for select to authenticated
  using (
    customer_id = crm_private.customer_id()
    or crm_private.shared_company_role(company_id) in ('admin_payeur', 'co_admin')
  );

-- Grand livre société : admin et co-admin lisent les lignes en part société.
-- Un membre lit déjà ses propres débits (customer_id). Aucune policy de carnet.

drop policy if exists crm_tx_shared_company_read on public.crm_transactions;
create policy crm_tx_shared_company_read on public.crm_transactions
  for select to authenticated
  using (
    company_id is not null
    and payer_kind = 'company'
    and status in ('posted', 'pending')
    and crm_private.shared_company_role(company_id) in ('admin_payeur', 'co_admin')
  );

create or replace function public.crm_shared_company_reprise(apply boolean default false)
returns table (
  siret text,
  raison_sociale text,
  fiches uuid[],
  lignes_facturation uuid[],
  iban_dernier4 text,
  dossiers text[],
  statut text,
  note text
)
language plpgsql
security definer
set search_path = public
as $fn$
declare
  rec record;
  company uuid;
  jonathan uuid;
  benjamin uuid;
  bill_a uuid;
  bill_b uuid;
  iban_last text;
  refs text[] := array[]::text[];
  ben_refs text[] := array[]::text[];
  jon_refs text[] := array[]::text[];
  ready boolean;
  note_text text;
begin
  for rec in
    select
      regexp_replace(upper(coalesce(b.siret, '')), '\s', '', 'g') as siret_key,
      array_agg(id) as ids,
      array_agg(distinct customer_id) as customers,
      (array_agg(company_name) filter (where nullif(btrim(company_name), '') is not null))[1] as name,
      (array_agg(vat_number) filter (where vat_number is not null))[1] as vat,
      (array_agg(billing_address_line) filter (where billing_address_line is not null))[1] as address_line,
      (array_agg(billing_postal_code) filter (where billing_postal_code is not null))[1] as postal,
      (array_agg(billing_city) filter (where billing_city is not null))[1] as city,
      (array_agg(billing_country) filter (where billing_country is not null))[1] as country
    from public.crm_billing_companies b
    where nullif(regexp_replace(coalesce(b.siret, ''), '\s', '', 'g'), '') is not null
    group by 1
  loop
    if rec.siret_key = '53049523300021' then
      continue;
    end if;
    if apply then
      insert into public.crm_companies (legal_name, siret, vat_number, billing_address_line, billing_postal_code, billing_city, billing_country)
      values (coalesce(rec.name, 'Société'), rec.siret_key, rec.vat, rec.address_line, rec.postal, rec.city, rec.country)
      on conflict (siret) where siret is not null do update
        set legal_name = coalesce(public.crm_companies.legal_name, excluded.legal_name),
            updated_at = now()
      returning id into company;
      update public.crm_billing_companies
      set shared_company_id = company
      where id = any (rec.ids)
        and (shared_company_id is null or shared_company_id = company);
    end if;
    siret := rec.siret_key;
    raison_sociale := rec.name;
    fiches := rec.customers;
    lignes_facturation := rec.ids;
    iban_dernier4 := null;
    dossiers := null;
    statut := 'a_valider';
    note := 'Regroupement par SIRET, à valider. Aucune fiche fusionnée. Les membres ne sont pas rattachés tout seuls.';
    return next;
  end loop;

  for rec in
    select id, customer_id, company_name
    from public.crm_billing_companies b
    where nullif(regexp_replace(coalesce(b.siret, ''), '\s', '', 'g'), '') is null
  loop
    siret := null;
    raison_sociale := rec.company_name;
    fiches := array[rec.customer_id];
    lignes_facturation := array[rec.id];
    iban_dernier4 := null;
    dossiers := null;
    statut := 'sans_siret';
    note := 'Pas de SIRET : non regroupé. Aucune fiche fusionnée.';
    return next;
  end loop;

  bill_a := null;
  bill_b := null;
  if (select count(*) from public.crm_billing_companies where id::text like 'a56b13c7%' and regexp_replace(coalesce(public.crm_billing_companies.siret, ''), '\s', '', 'g') = '53049523300021') = 1 then
    select id into bill_a from public.crm_billing_companies
    where id::text like 'a56b13c7%'
      and regexp_replace(coalesce(public.crm_billing_companies.siret, ''), '\s', '', 'g') = '53049523300021';
  end if;
  if (select count(*) from public.crm_billing_companies where id::text like 'ae1b0c08%' and regexp_replace(coalesce(public.crm_billing_companies.siret, ''), '\s', '', 'g') = '53049523300021') = 1 then
    select id into bill_b from public.crm_billing_companies
    where id::text like 'ae1b0c08%'
      and regexp_replace(coalesce(public.crm_billing_companies.siret, ''), '\s', '', 'g') = '53049523300021';
  end if;
  if (select count(*) from public.crm_customers where id::text like '661586c3%') <> 1 then
    jonathan := null;
  else
    select id into jonathan from public.crm_customers where id::text like '661586c3%' limit 1;
  end if;
  if (select count(*) from public.crm_customers where id::text like 'bdcec465%') <> 1 then
    benjamin := null;
  else
    select id into benjamin from public.crm_customers where id::text like 'bdcec465%' limit 1;
  end if;

  iban_last := null;
  if jonathan is not null then
    select right(regexp_replace(coalesce(iban, ''), '\s', '', 'g'), 4) into iban_last
    from public.crm_customers where id = jonathan;
    if iban_last is distinct from '0707' then
      iban_last := null;
    end if;
  end if;

  if benjamin is not null then
    select coalesce(array_agg(b.reference order by b.reference), array[]::text[]) into ben_refs
    from public.crm_bookings b
    where b.customer_id = benjamin
      and b.payer_kind is distinct from 'personal'
      and right(coalesce(b.reference, ''), 4) in ('0143', '0144', '0145', '0151')
      and (
        select count(*) from public.crm_bookings other
        where other.customer_id = benjamin
          and right(coalesce(other.reference, ''), 4) = right(coalesce(b.reference, ''), 4)
      ) = 1;
  end if;
  if jonathan is not null then
    select coalesce(array_agg(b.reference order by b.reference), array[]::text[]) into jon_refs
    from public.crm_bookings b
    where b.customer_id = jonathan
      and b.payer_kind is distinct from 'personal'
      and right(coalesce(b.reference, ''), 4) in ('0146', '0272')
      and (
        select count(*) from public.crm_bookings other
        where other.customer_id = jonathan
          and right(coalesce(other.reference, ''), 4) = right(coalesce(b.reference, ''), 4)
      ) = 1;
  end if;
  refs := ben_refs || jon_refs;

  ready := bill_a is not null and bill_b is not null and jonathan is not null and benjamin is not null and iban_last = '0707';
  note_text := 'JOHN DALIA : une société, Jonathan et Benjamin en co-admin. Aucune fiche fusionnée.';
  if iban_last is null then
    note_text := note_text || ' IBAN non copié : les quatre derniers caractères ne sont pas 0707.';
  else
    note_text := note_text || ' IBAN copié, compte ····0707.';
  end if;
  if not ready then
    note_text := note_text || ' Rattachement incomplet : à valider avant d’appliquer.';
  end if;

  if apply and ready then
    insert into public.crm_companies (legal_name, siret, vat_number, billing_address_line, billing_postal_code, billing_city, billing_country)
    select 'JOHN DALIA', '53049523300021', vat_number, billing_address_line, billing_postal_code, billing_city, billing_country
    from public.crm_billing_companies
    where id = bill_a
    on conflict (siret) where siret is not null do update
      set legal_name = coalesce(public.crm_companies.legal_name, excluded.legal_name),
          updated_at = now()
    returning id into company;

    update public.crm_companies c
    set iban = cust.iban, updated_at = now()
    from public.crm_customers cust
    where c.id = company
      and cust.id = jonathan
      and right(regexp_replace(coalesce(cust.iban, ''), '\s', '', 'g'), 4) = '0707'
      and (c.iban is null or right(regexp_replace(c.iban, '\s', '', 'g'), 4) = '0707');

    insert into public.crm_company_members (company_id, customer_id, role)
    select company, member_id, 'co_admin'
    from (values (jonathan), (benjamin)) as members(member_id)
    where not exists (
      select 1 from public.crm_company_members existing
      where existing.company_id = company
        and existing.customer_id = members.member_id
        and existing.left_at is null
    );

    update public.crm_billing_companies
    set shared_company_id = company
    where id in (bill_a, bill_b)
      and (shared_company_id is null or shared_company_id = company);

    update public.crm_bookings
    set company_id = company,
        payer_kind = case when payer_kind is null then 'company' else payer_kind end
    where reference = any (refs)
      and customer_id in (jonathan, benjamin)
      and payer_kind is distinct from 'personal'
      and (company_id is null or company_id = company);

    update public.crm_transactions t
    set company_id = company
    from public.crm_bookings b
    where t.booking_id = b.id
      and b.company_id = company
      and t.payer_kind is distinct from 'personal'
      and (t.company_id is null or t.company_id = company);
  end if;

  siret := '53049523300021';
  raison_sociale := 'JOHN DALIA';
  fiches := array_remove(array[jonathan, benjamin], null);
  lignes_facturation := array_remove(array[bill_a, bill_b], null);
  iban_dernier4 := iban_last;
  dossiers := refs;
  statut := case when ready then 'pret' else 'a_valider' end;
  if apply and ready then
    statut := 'applique';
  end if;
  note := note_text;
  return next;
end;
$fn$;

comment on function public.crm_shared_company_reprise(boolean) is
  'Aperçu (false, défaut) ou application de la reprise. Ne fusionne pas les fiches. JOHN DALIA seulement est rattaché. L’IBAN complet n’est pas renvoyé.';

revoke all on function public.crm_shared_company_reprise(boolean) from public, anon, authenticated;
grant execute on function public.crm_shared_company_reprise(boolean) to service_role;

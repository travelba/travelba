-- Corrige crm_shared_company_reprise : Postgres 42702, column reference "siret" is ambiguous.
-- À jouer à la main, après 20261130150000 (déjà appliquée, ne pas la modifier).
-- CREATE OR REPLACE, même signature (apply boolean default false, p_siret text default null).
-- security definer, search_path = public, execute pour service_role seulement.
-- Ce fichier n’insère aucune société, aucun membre, aucun dossier.
--
-- RETURNS TABLE expose une colonne siret, donc une variable plpgsql. Le
-- INSERT ... ON CONFLICT (siret) WHERE siret IS NOT NULL vise la colonne de
-- crm_companies. Les deux noms se heurtent.
-- #variable_conflict use_column en tête du corps : la colonne de la table
-- l’emporte. Le prédicat est qualifié public.crm_companies.siret, et reste
-- celui de l’index partiel crm_companies_siret_uidx.
--
-- Autres colonnes de sortie : raison_sociale, fiches, lignes_facturation,
-- iban_dernier4, dossiers, statut, note. Aucune n’est une colonne de
-- crm_companies, crm_company_members, crm_billing_companies, crm_customers,
-- crm_bookings ou crm_transactions. iban existe (crm_companies, crm_customers)
-- mais la sortie s’appelle iban_dernier4. La lecture de l’IBAN client est
-- qualifiée public.crm_customers.iban. c.iban et cust.iban l’étaient déjà.
--
-- Aperçu, lecture seule :
--   select * from public.crm_shared_company_reprise(false);
-- Écriture, JOHN DALIA seulement :
--   select * from public.crm_shared_company_reprise(true, '53049523300021');

create or replace function public.crm_shared_company_reprise(
  apply boolean default false,
  p_siret text default null
)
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
#variable_conflict use_column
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
  siret_asked text;
begin
  siret_asked := nullif(regexp_replace(upper(coalesce(p_siret, '')), '\s', '', 'g'), '');

  -- true sans SIRET, ou avec un autre SIRET : refus. Aucune écriture.
  if apply is true and siret_asked is distinct from '53049523300021' then
    siret := case when siret_asked ~ '^[0-9]{14}$' then siret_asked else null end;
    raison_sociale := null;
    fiches := null;
    lignes_facturation := null;
    iban_dernier4 := null;
    dossiers := null;
    statut := 'refuse';
    note := 'Écriture refusée : le SIRET est obligatoire. Seul 53049523300021 (JOHN DALIA) peut être écrit. Les autres lignes restent a_valider.';
    return next;
    return;
  end if;

  -- Aperçu : tous les SIRET, lecture seule. L’écriture ne passe pas ici.
  if apply is not true then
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
  end if;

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
    select right(regexp_replace(coalesce(public.crm_customers.iban, ''), '\s', '', 'g'), 4) into iban_last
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

  -- reprise_ecriture_debut
  if apply is true and ready and siret_asked = '53049523300021' then
    insert into public.crm_companies (legal_name, siret, vat_number, billing_address_line, billing_postal_code, billing_city, billing_country)
    select 'JOHN DALIA', '53049523300021', vat_number, billing_address_line, billing_postal_code, billing_city, billing_country
    from public.crm_billing_companies
    where id = bill_a
    on conflict (siret) where public.crm_companies.siret is not null do update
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
  -- reprise_ecriture_fin

  siret := '53049523300021';
  raison_sociale := 'JOHN DALIA';
  fiches := array_remove(array[jonathan, benjamin], null);
  lignes_facturation := array_remove(array[bill_a, bill_b], null);
  iban_dernier4 := iban_last;
  dossiers := refs;
  statut := case when ready then 'pret' else 'a_valider' end;
  if apply is true and ready and siret_asked = '53049523300021' then
    statut := 'applique';
  end if;
  note := note_text;
  return next;
end;
$fn$;

comment on function public.crm_shared_company_reprise(boolean, text) is
  'Aperçu (false) : lecture seule, tous les SIRET. Écriture : p_siret obligatoire, seul 53049523300021 (JOHN DALIA). true sans SIRET refuse. Ne fusionne pas les fiches. L’IBAN complet n’est pas renvoyé.';

revoke all on function public.crm_shared_company_reprise(boolean, text) from public, anon, authenticated;
grant execute on function public.crm_shared_company_reprise(boolean, text) to service_role;

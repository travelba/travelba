-- Preuve locale de crm_shared_company_reprise après 20261130160000.
-- Données synthétiques, transaction annulée à la fin. Refus si les préfixes
-- réels (Jonathan, Benjamin, lignes JOHN DALIA) sont déjà en base.

begin;

do $t$
declare
  jonathan uuid := '661586c3-1111-4111-8111-111111111111';
  benjamin uuid := 'bdcec465-2222-4222-8222-222222222222';
  autre uuid := 'aaaaaaaa-3333-4333-8333-333333333333';
  bill_a uuid := 'a56b13c7-1111-4111-8111-111111111111';
  bill_b uuid := 'ae1b0c08-2222-4222-8222-222222222222';
  bill_extra uuid := 'dddddddd-6666-4666-8666-666666666666';
  bill_autre uuid := 'bbbbbbbb-4444-4444-8444-444444444444';
  bill_sans uuid := 'cccccccc-5555-4555-8555-555555555555';
  decoy uuid := 'eeeeeeee-7777-4777-8777-777777777777';
  iban_jon text := 'FR760000000000000000000707';
  def text;
  statut_lu text;
  note_lu text;
  iban4 text;
  dossiers_lus text[];
  n int;
  company uuid;
  decoy_at timestamptz;
  decoy_name text;
  decoy_iban text;
begin
  if exists (
    select 1 from public.crm_customers
    where id::text like '661586c3%' or id::text like 'bdcec465%'
  ) or exists (
    select 1 from public.crm_billing_companies
    where id::text like 'a56b13c7%' or id::text like 'ae1b0c08%'
  ) then
    raise exception 'préfixes de production déjà présents : test arrêté, rien n’est écrit';
  end if;

  def := pg_get_functiondef('public.crm_shared_company_reprise(boolean,text)'::regprocedure);
  if position('#variable_conflict use_column' in def) = 0 then
    raise exception 'directive #variable_conflict use_column absente';
  end if;
  if position('on conflict (siret) where public.crm_companies.siret is not null' in def) = 0 then
    raise exception 'prédicat ON CONFLICT non qualifié';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.crm_shared_company_reprise(boolean,text)'::regprocedure) then
    raise exception 'la fonction n’est pas security definer';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = 'public.crm_shared_company_reprise(boolean,text)'::regprocedure
      and 'search_path=public' = any (proconfig)
  ) then
    raise exception 'search_path = public absent';
  end if;

  insert into public.crm_customers (id, first_name, last_name, email, iban, is_test) values
    (jonathan, 'Fiche', 'Un', 'fiche-un-reprise@example.test', iban_jon, true),
    (benjamin, 'Fiche', 'Deux', 'fiche-deux-reprise@example.test', 'FR760000000000000000000999', true),
    (autre, 'Fiche', 'Trois', 'fiche-trois-reprise@example.test', null, true);

  insert into public.crm_billing_companies (id, customer_id, company_name, siret, vat_number, billing_address_line, billing_postal_code, billing_city, billing_country) values
    (bill_a, jonathan, 'JOHN DALIA', '53049523300021', 'FR99888777666', '1 rue Test', '75001', 'Paris', 'FR'),
    (bill_b, benjamin, 'JOHN DALIA', '530 495 233 00021', null, null, null, 'Lyon', 'FR'),
    (bill_extra, benjamin, 'JOHN DALIA', '53049523300021', null, null, null, 'Lille', 'FR'),
    (bill_autre, autre, 'AUTRE SA', '81234567800012', null, null, null, 'Nice', 'FR'),
    (bill_sans, autre, 'SANS SIRET', null, null, null, null, 'Nice', 'FR');

  insert into public.crm_companies (id, legal_name, siret, iban, updated_at) values
    (decoy, 'AUTRE SA', '81234567800012', 'FR760000000000000000000111', '2020-01-01+00');

  insert into public.crm_bookings (customer_id, billing_customer_id, reference, title, payer_kind) values
    (benjamin, benjamin, 'TB-T-0143', 'Sejour', 'company'),
    (benjamin, benjamin, 'TB-T-0144', 'Sejour', 'company'),
    (benjamin, benjamin, 'TB-T-0145', 'Sejour', 'company'),
    (benjamin, benjamin, 'TB-T-0151', 'Sejour', null),
    (benjamin, benjamin, 'TB-T-0142', 'Perso', 'personal'),
    (jonathan, jonathan, 'TB-T-0146', 'Sejour', 'company'),
    (jonathan, jonathan, 'TB-T-0272', 'Sejour', 'company'),
    (jonathan, jonathan, 'TB-T-0273', 'Perso', 'personal'),
    (autre, autre, 'ZZ-0143', 'Autre', 'company');

  insert into public.crm_transactions (customer_id, booking_id, direction, kind, amount, label, payer_kind)
  select b.customer_id, b.id, 'debit', 'booking', 10, b.reference, 'company'
  from public.crm_bookings b
  where b.reference in ('TB-T-0143', 'TB-T-0142', 'ZZ-0143');

  insert into public.crm_transactions (customer_id, booking_id, direction, kind, amount, label, payer_kind)
  select b.customer_id, b.id, 'debit', 'adjustment', 1, 'perso', 'personal'
  from public.crm_bookings b
  where b.reference = 'TB-T-0143';

  -- apply = false : lecture seule, y compris le SIRET demandé.
  select r.statut, r.iban_dernier4, r.dossiers
    into statut_lu, iban4, dossiers_lus
  from public.crm_shared_company_reprise(false) r
  where r.siret = '53049523300021';
  if statut_lu is distinct from 'pret' or iban4 is distinct from '0707' then
    raise exception 'aperçu JOHN DALIA : statut % iban %', statut_lu, iban4;
  end if;
  if dossiers_lus is distinct from array['TB-T-0143','TB-T-0144','TB-T-0145','TB-T-0151','TB-T-0146','TB-T-0272']::text[] then
    raise exception 'aperçu dossiers %', dossiers_lus;
  end if;
  if not exists (
    select 1 from public.crm_shared_company_reprise(false) r
    where r.siret = '81234567800012' and r.statut = 'a_valider'
  ) then
    raise exception 'l’autre SIRET n’est pas resté a_valider';
  end if;
  if not exists (
    select 1 from public.crm_shared_company_reprise(false) r
    where r.siret is null and r.statut = 'sans_siret'
  ) then
    raise exception 'la ligne sans SIRET n’est pas signalée';
  end if;
  if exists (select 1 from public.crm_companies where siret = '53049523300021') then
    raise exception 'apply=false a écrit JOHN DALIA';
  end if;

  select legal_name, iban, updated_at into decoy_name, decoy_iban, decoy_at
  from public.crm_companies where id = decoy;

  -- apply = true sans SIRET, puis avec un autre SIRET : refus, aucune écriture.
  select r.statut, r.siret, r.note into statut_lu, note_lu, note_lu
  from public.crm_shared_company_reprise(true) r;
  if statut_lu is distinct from 'refuse' then
    raise exception 'true sans SIRET : statut %', statut_lu;
  end if;
  select r.statut, r.siret into statut_lu, note_lu
  from public.crm_shared_company_reprise(true, '81234567800012') r;
  if statut_lu is distinct from 'refuse' or note_lu is distinct from '81234567800012' then
    raise exception 'true autre SIRET : statut % siret %', statut_lu, note_lu;
  end if;
  if exists (select 1 from public.crm_companies where siret = '53049523300021') then
    raise exception 'un refus a écrit JOHN DALIA';
  end if;
  if (select count(*) from public.crm_companies) <> 1 then
    raise exception 'un refus a créé une société';
  end if;
  if exists (
    select 1 from public.crm_companies
    where id = decoy
      and (legal_name is distinct from decoy_name or iban is distinct from decoy_iban or updated_at is distinct from decoy_at)
  ) then
    raise exception 'le refus a modifié l’autre SIRET';
  end if;

  -- Écriture du seul SIRET 53049523300021.
  select r.statut, r.iban_dernier4 into statut_lu, iban4
  from public.crm_shared_company_reprise(true, '53049523300021') r
  where r.siret = '53049523300021';
  if statut_lu is distinct from 'applique' or iban4 is distinct from '0707' then
    raise exception 'écriture : statut % iban %', statut_lu, iban4;
  end if;

  select id into company from public.crm_companies where siret = '53049523300021';
  if company is null then
    raise exception 'la société JOHN DALIA n’a pas été créée';
  end if;
  if (select count(*) from public.crm_companies where siret = '53049523300021') <> 1 then
    raise exception 'plus d’une société pour ce SIRET';
  end if;
  if (select count(*) from public.crm_companies) <> 2 then
    raise exception 'une société d’un autre SIRET a été créée';
  end if;
  if exists (
    select 1 from public.crm_companies
    where id = decoy
      and (legal_name is distinct from 'AUTRE SA'
        or siret is distinct from '81234567800012'
        or iban is distinct from 'FR760000000000000000000111'
        or updated_at is distinct from timestamptz '2020-01-01+00')
  ) then
    raise exception 'l’écriture a modifié le SIRET 81234567800012';
  end if;
  if exists (
    select 1
    from public.crm_companies
    where siret = '53049523300021'
      and (legal_name is distinct from 'JOHN DALIA'
        or vat_number is distinct from 'FR99888777666'
        or billing_city is distinct from 'Paris'
        or iban is distinct from iban_jon
        or iban_last4 is distinct from '0707')
  ) then
    raise exception 'la société JOHN DALIA n’a pas les champs attendus';
  end if;

  if (select count(*) from public.crm_company_members where company_id = company and left_at is null and role = 'co_admin') <> 2 then
    raise exception 'les deux co-admin ne sont pas les seuls membres';
  end if;
  if exists (
    select 1 from public.crm_company_members
    where company_id = company and customer_id not in (jonathan, benjamin)
  ) or exists (
    select 1 from public.crm_company_members where customer_id = autre
  ) then
    raise exception 'un autre client a été rattaché';
  end if;

  if exists (
    select 1 from public.crm_billing_companies
    where id in (bill_a, bill_b) and shared_company_id is distinct from company
  ) then
    raise exception 'les deux lignes JOHN DALIA ne sont pas rattachées';
  end if;
  if exists (
    select 1 from public.crm_billing_companies
    where id in (bill_extra, bill_autre, bill_sans) and shared_company_id is not null
  ) then
    raise exception 'une ligne hors des deux préfixes a été rattachée';
  end if;

  if exists (
    select 1 from public.crm_bookings
    where reference in ('TB-T-0143','TB-T-0144','TB-T-0145','TB-T-0151','TB-T-0146','TB-T-0272')
      and company_id is distinct from company
  ) then
    raise exception 'un dossier attendu n’a pas la société';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference = 'TB-T-0151' and payer_kind is distinct from 'company'
  ) then
    raise exception 'le dossier sans payeur n’est pas passé en société';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference in ('TB-T-0142','TB-T-0273','ZZ-0143') and company_id is not null
  ) then
    raise exception 'un dossier hors périmètre a reçu la société';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference in ('TB-T-0142','TB-T-0273') and payer_kind is distinct from 'personal'
  ) then
    raise exception 'un dossier particulier a changé de payeur';
  end if;

  if exists (
    select 1 from public.crm_transactions t
    join public.crm_bookings b on b.id = t.booking_id
    where b.reference = 'TB-T-0143' and t.payer_kind = 'company' and t.company_id is distinct from company
  ) then
    raise exception 'le débit société du dossier n’a pas suivi';
  end if;
  if exists (
    select 1 from public.crm_transactions t
    join public.crm_bookings b on b.id = t.booking_id
    where (b.reference = 'TB-T-0143' and t.payer_kind = 'personal' and t.company_id is not null)
       or (b.reference in ('TB-T-0142','ZZ-0143') and t.company_id is not null)
  ) then
    raise exception 'un débit hors périmètre a reçu la société';
  end if;

  -- Second passage : ON CONFLICT, pas de seconde société, le nom déjà posé reste.
  update public.crm_companies
  set legal_name = 'GARDÉ', updated_at = '2020-06-01+00'
  where id = company;

  select r.statut into statut_lu
  from public.crm_shared_company_reprise(true, '530 495 233 00021') r;
  if statut_lu is distinct from 'applique' then
    raise exception 'second passage : statut %', statut_lu;
  end if;
  select count(*) into n from public.crm_companies where siret = '53049523300021';
  if n <> 1 then
    raise exception 'second passage : % sociétés', n;
  end if;
  if (select legal_name from public.crm_companies where id = company) is distinct from 'GARDÉ' then
    raise exception 'ON CONFLICT a écrasé le nom déjà présent';
  end if;
  if (select count(*) from public.crm_company_members where company_id = company and left_at is null) <> 2 then
    raise exception 'second passage : membres en double';
  end if;
  if exists (
    select 1 from public.crm_companies
    where id = decoy and updated_at is distinct from timestamptz '2020-01-01+00'
  ) then
    raise exception 'le second passage a touché l’autre SIRET';
  end if;

  if has_function_privilege('public', 'public.crm_shared_company_reprise(boolean, text)', 'execute')
     or has_function_privilege('anon', 'public.crm_shared_company_reprise(boolean, text)', 'execute')
     or has_function_privilege('authenticated', 'public.crm_shared_company_reprise(boolean, text)', 'execute') then
    raise exception 'execute n’est pas réservé à service_role';
  end if;
  if not has_function_privilege('service_role', 'public.crm_shared_company_reprise(boolean, text)', 'execute') then
    raise exception 'service_role ne peut pas exécuter';
  end if;

  execute 'set local role service_role';
  perform 1 from public.crm_shared_company_reprise(false) r where r.siret = '53049523300021';
  execute 'reset role';

  begin
    execute 'set local role anon';
    perform 1 from public.crm_shared_company_reprise(false);
    raise exception 'anon a exécuté la fonction';
  exception
    when insufficient_privilege then
      execute 'reset role';
  end;
end;
$t$;

rollback;

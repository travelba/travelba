-- Preuve locale de crm_creer_societe_partagee. Données synthétiques, transaction annulée.
-- Deux cas : société sans SIRET (2 co-admins), société avec SIRET (admin payeur + membre).

begin;

do $t$
declare
  co_a uuid := '11111111-1111-4111-8111-111111111101';
  co_b uuid := '22222222-2222-4222-8222-222222222202';
  line_a uuid := '33333333-3333-4333-8333-333333333303';
  line_b uuid := '44444444-4444-4444-8444-444444444404';
  decoy uuid := '55555555-5555-4555-8555-555555555505';
  payer uuid := '66666666-6666-4666-8666-666666666606';
  member uuid := '77777777-7777-4777-8777-777777777707';
  hors uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa0a';
  line_p uuid := '88888888-8888-4888-8888-888888888818';
  line_m uuid := '99999999-9999-4999-8999-999999999919';
  preview jsonb;
  wrote jsonb;
  again jsonb;
  company uuid;
  def text;
  tx_before bigint;
  credits_before bigint;
  credit_sum numeric;
  visible text;
begin
  def := pg_get_functiondef('public.crm_creer_societe_partagee(text,text,uuid[],jsonb,boolean)'::regprocedure);
  if position('#variable_conflict use_column' in def) = 0 then
    raise exception 'directive absente';
  end if;
  if def ~* 'set\s+visible_to_client' then
    raise exception 'la fonction écrit visible_to_client';
  end if;
  if def ~* 'insert\s+into\s+public\.crm_transactions' then
    raise exception 'la fonction crée un mouvement';
  end if;
  if has_function_privilege('anon', 'public.crm_creer_societe_partagee(text,text,uuid[],jsonb,boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.crm_creer_societe_partagee(text,text,uuid[],jsonb,boolean)', 'execute')
     or has_function_privilege('public', 'public.crm_creer_societe_partagee(text,text,uuid[],jsonb,boolean)', 'execute') then
    raise exception 'execute n’est pas réservé à service_role';
  end if;
  if not has_function_privilege('service_role', 'public.crm_creer_societe_partagee(text,text,uuid[],jsonb,boolean)', 'execute') then
    raise exception 'service_role ne peut pas exécuter';
  end if;

  insert into public.crm_customers (id, first_name, last_name, email, is_test) values
    (co_a, 'Co', 'Un', 'nilos-un@example.test', true),
    (co_b, 'Co', 'Deux', 'nilos-deux@example.test', true),
    (payer, 'Admin', 'Payeur', 'holding-admin@example.test', true),
    (member, 'Simple', 'Membre', 'holding-membre@example.test', true),
    (hors, 'Hors', 'Membres', 'hors-membres@example.test', true);

  insert into public.crm_billing_companies (id, customer_id, company_name, siret) values
    (line_a, co_a, 'Nilos Financial Services Ltd.', null),
    (line_b, co_b, 'Nilos Financial Services Ltd.', null),
    (line_p, payer, 'Holding Test', '81234567800019'),
    (line_m, member, 'Holding Test', '81234567800019');

  insert into public.crm_companies (id, legal_name, siret, updated_at) values
    (decoy, 'AUTRE SA', '99999999999999', '2020-01-01+00');

  insert into public.crm_bookings (customer_id, billing_customer_id, reference, title, payer_kind, status, visible_to_client, company_id) values
    (co_a, co_a, 'TB-NILOS-SOC', 'Lagos', 'company', 'confirmed', true, null),
    (co_a, co_a, 'TB-NILOS-PER', 'Perso', 'personal', 'draft', false, null),
    (co_b, co_b, 'TB-NILOS-VIDE', 'Sans payeur', null, 'draft', false, null),
    (co_b, co_b, 'TB-NILOS-AIL', 'Déjà ailleurs', 'company', 'draft', false, decoy),
    (payer, payer, 'TB-SIRET-ADM', 'Société', 'company', 'confirmed', true, null),
    (payer, payer, 'TB-SIRET-PER', 'Perso', 'personal', 'draft', false, null),
    (member, member, 'TB-SIRET-MEM', 'Membre', 'company', 'draft', false, null),
    (hors, hors, 'TB-SIRET-HORS', 'Hors membres', 'company', 'draft', false, null);

  insert into public.crm_transactions (customer_id, booking_id, direction, kind, amount, label, payer_kind)
  select b.customer_id, b.id, 'debit', 'booking', 10, b.reference, 'company'
  from public.crm_bookings b
  where b.reference in ('TB-NILOS-SOC', 'TB-NILOS-VIDE', 'TB-NILOS-AIL', 'TB-SIRET-ADM', 'TB-SIRET-MEM', 'TB-SIRET-HORS');

  insert into public.crm_transactions (customer_id, booking_id, direction, kind, amount, label, payer_kind)
  select b.customer_id, b.id, 'debit', 'adjustment', 5, 'perso', 'personal'
  from public.crm_bookings b
  where b.reference in ('TB-NILOS-SOC', 'TB-SIRET-ADM');

  insert into public.crm_transactions (customer_id, booking_id, direction, kind, amount, label, payer_kind)
  select b.customer_id, b.id, 'credit', 'transfer', 100, 'credit existant', 'company'
  from public.crm_bookings b
  where b.reference = 'TB-NILOS-SOC';

  select count(*) into tx_before from public.crm_transactions;
  select count(*) into credits_before from public.crm_transactions where direction = 'credit';
  select coalesce(sum(amount), 0) into credit_sum from public.crm_transactions where direction = 'credit';

  preview := public.crm_creer_societe_partagee(
    'Nilos Financial Services Ltd.',
    'ABC',
    array[line_a, line_b],
    jsonb_build_array(jsonb_build_object('client_id', co_a, 'role', 'co_admin'))
  );
  if preview->>'ok' is distinct from 'false' or preview->>'message' not like 'SIRET invalide%' then
    raise exception 'SIRET invalide accepté : %', preview;
  end if;

  preview := public.crm_creer_societe_partagee(
    'Nilos Financial Services Ltd.',
    null,
    array[line_a, line_b],
    jsonb_build_array(
      jsonb_build_object('client_id', co_a, 'role', 'co_admin'),
      jsonb_build_object('client_id', co_b, 'role', 'co_admin')
    )
  );
  if preview->>'ok' is distinct from 'true' or preview->>'apercu' is distinct from 'true' or preview->>'ecrit' is distinct from 'false' then
    raise exception 'aperçu sans SIRET : %', preview;
  end if;
  if preview->>'societe_id' is not null then
    raise exception 'l’aperçu a déjà un identifiant';
  end if;
  if (select count(*) from public.crm_companies where legal_name = 'Nilos Financial Services Ltd.') <> 0 then
    raise exception 'l’aperçu a créé la société';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(preview->'dossiers') elem
    where elem->>'reference' = 'TB-NILOS-SOC' and elem->>'action' = 'rattacher' and (elem->>'visible_to_client')::boolean
  ) or exists (
    select 1 from jsonb_array_elements(preview->'dossiers') elem
    where elem->>'reference' in ('TB-NILOS-PER', 'TB-NILOS-AIL', 'TB-SIRET-HORS')
  ) then
    raise exception 'dossiers de l’aperçu : %', preview->'dossiers';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(preview->'transactions') elem
    where elem->>'direction' = 'credit' and (elem->>'montant')::numeric = 100 and elem->>'action' = 'rattacher'
  ) then
    raise exception 'le crédit existant n’est pas listé comme rattachement : %', preview->'transactions';
  end if;

  wrote := public.crm_creer_societe_partagee(
    'Nilos Financial Services Ltd.',
    null,
    array[line_a, line_b],
    jsonb_build_array(
      jsonb_build_object('client_id', co_a, 'role', 'co_admin'),
      jsonb_build_object('client_id', co_b, 'role', 'co_admin')
    ),
    false
  );
  if wrote->>'ok' is distinct from 'true' or wrote->>'ecrit' is distinct from 'true' or wrote->>'credits_crees' is distinct from '0' then
    raise exception 'écriture sans SIRET : %', wrote;
  end if;
  company := (wrote->>'societe_id')::uuid;
  if (select count(*) from public.crm_companies where siret is null and legal_name = 'Nilos Financial Services Ltd.') <> 1 then
    raise exception 'la société sans SIRET n’est pas unique';
  end if;
  if (select count(*) from public.crm_company_members where company_id = company and left_at is null and role = 'co_admin') <> 2 then
    raise exception 'les deux co-admins manquent';
  end if;
  if exists (
    select 1 from public.crm_billing_companies
    where id in (line_a, line_b) and shared_company_id is distinct from company
  ) then
    raise exception 'les lignes Nilos ne sont pas rattachées';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference in ('TB-NILOS-SOC', 'TB-NILOS-VIDE') and (company_id is distinct from company or payer_kind is distinct from 'company')
  ) then
    raise exception 'les dossiers société Nilos ne sont pas rattachés';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference = 'TB-NILOS-PER' and (company_id is not null or payer_kind is distinct from 'personal' or visible_to_client)
  ) then
    raise exception 'le dossier particulier a été touché';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference = 'TB-NILOS-AIL' and (company_id is distinct from decoy or visible_to_client)
  ) then
    raise exception 'le dossier d’une autre société a été pris';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference = 'TB-SIRET-HORS' and company_id is not null
  ) then
    raise exception 'un dossier hors membres a été rattaché';
  end if;
  select string_agg(reference || ':' || visible_to_client::text, ',' order by reference)
    into visible
  from public.crm_bookings
  where reference like 'TB-NILOS-%';
  if visible is distinct from 'TB-NILOS-AIL:false,TB-NILOS-PER:false,TB-NILOS-SOC:true,TB-NILOS-VIDE:false' then
    raise exception 'visible_to_client a changé : %', visible;
  end if;
  if (select count(*) from public.crm_transactions) <> tx_before
     or (select count(*) from public.crm_transactions where direction = 'credit') <> credits_before
     or (select coalesce(sum(amount), 0) from public.crm_transactions where direction = 'credit') <> credit_sum then
    raise exception 'un crédit ou un mouvement a été créé';
  end if;
  if exists (
    select 1 from public.crm_transactions t
    join public.crm_bookings b on b.id = t.booking_id
    where b.reference = 'TB-NILOS-SOC' and t.direction = 'credit' and (t.company_id is distinct from company or t.amount <> 100)
  ) then
    raise exception 'le crédit existant a été modifié autrement que par son rattachement';
  end if;
  if exists (
    select 1 from public.crm_transactions t
    join public.crm_bookings b on b.id = t.booking_id
    where b.reference = 'TB-NILOS-SOC' and t.payer_kind = 'personal' and t.company_id is not null
  ) or exists (
    select 1 from public.crm_transactions t
    join public.crm_bookings b on b.id = t.booking_id
    where b.reference = 'TB-NILOS-AIL' and t.company_id is distinct from decoy
  ) then
    raise exception 'une transaction hors périmètre a été rattachée';
  end if;
  if exists (
    select 1 from public.crm_companies
    where id = decoy and (legal_name is distinct from 'AUTRE SA' or siret is distinct from '99999999999999' or updated_at is distinct from timestamptz '2020-01-01+00')
  ) then
    raise exception 'l’autre société a été modifiée';
  end if;

  again := public.crm_creer_societe_partagee(
    'nilos financial services ltd.',
    null,
    array[line_a, line_b],
    jsonb_build_array(
      jsonb_build_object('client_id', co_a, 'role', 'co_admin'),
      jsonb_build_object('client_id', co_b, 'role', 'co_admin')
    ),
    false
  );
  if again->>'ecrit' is distinct from 'false'
     or (again->>'societe_id')::uuid is distinct from company
     or (select count(*) from public.crm_companies where siret is null and lower(legal_name) = lower('Nilos Financial Services Ltd.')) <> 1
     or (select count(*) from public.crm_company_members where company_id = company and left_at is null) <> 2 then
    raise exception 'second passage Nilos : %', again;
  end if;

  -- Société avec SIRET : admin payeur + membre. Le hors-membre reste dehors.
  wrote := public.crm_creer_societe_partagee(
    'Holding Test',
    '8123 4567 8000 19',
    array[line_p, line_m],
    jsonb_build_array(
      jsonb_build_object('client_id', payer, 'role', 'admin_payeur'),
      jsonb_build_object('client_id', member, 'role', 'membre')
    ),
    false
  );
  if wrote->>'ok' is distinct from 'true' or wrote->>'siret' is distinct from '81234567800019' or wrote->>'nom' is distinct from 'Holding Test' then
    raise exception 'écriture avec SIRET : %', wrote;
  end if;
  company := (wrote->>'societe_id')::uuid;
  if (select count(*) from public.crm_companies where siret = '81234567800019') <> 1 then
    raise exception 'le SIRET n’est pas unique';
  end if;
  if (select count(*) from public.crm_company_members where company_id = company and left_at is null and role = 'admin_payeur' and customer_id = payer) <> 1
     or (select count(*) from public.crm_company_members where company_id = company and left_at is null and role = 'membre' and customer_id = member) <> 1 then
    raise exception 'admin payeur ou membre manquant';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference in ('TB-SIRET-ADM', 'TB-SIRET-MEM') and company_id is distinct from company
  ) or exists (
    select 1 from public.crm_bookings
    where reference in ('TB-SIRET-PER', 'TB-SIRET-HORS') and company_id is not null
  ) then
    raise exception 'rattachement SIRET incorrect';
  end if;
  if exists (
    select 1 from public.crm_bookings
    where reference = 'TB-SIRET-ADM' and visible_to_client is distinct from true
  ) or exists (
    select 1 from public.crm_bookings
    where reference in ('TB-SIRET-PER', 'TB-SIRET-MEM', 'TB-SIRET-HORS') and visible_to_client
  ) then
    raise exception 'visible_to_client a changé sur le cas SIRET';
  end if;
  if (select count(*) from public.crm_transactions where direction = 'credit') <> credits_before then
    raise exception 'un crédit a été créé pour le SIRET';
  end if;

  again := public.crm_creer_societe_partagee(
    'GARDÉ',
    '81234567800019',
    array[line_p, line_m],
    jsonb_build_array(
      jsonb_build_object('client_id', payer, 'role', 'admin_payeur'),
      jsonb_build_object('client_id', member, 'role', 'membre')
    ),
    false
  );
  if again->>'ecrit' is distinct from 'false'
     or (again->>'nom') is distinct from 'Holding Test'
     or (select count(*) from public.crm_companies where siret = '81234567800019') <> 1
     or (select legal_name from public.crm_companies where id = company) is distinct from 'Holding Test' then
    raise exception 'le second passage a renommé ou dupliqué : %', again;
  end if;
  if exists (
    select 1 from public.crm_companies
    where id = decoy and updated_at is distinct from timestamptz '2020-01-01+00'
  ) then
    raise exception 'le second passage a touché l’autre société';
  end if;
end;
$t$;

rollback;

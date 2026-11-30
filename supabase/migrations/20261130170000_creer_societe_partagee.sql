-- Crée une société partagée, avec ou sans SIRET. À jouer à la main.
-- Ce fichier n’insère aucune société, aucun membre, aucun dossier.
-- L’outil MCP creer_societe_partagee appelle cette fonction.
-- dry_run true (défaut) : aperçu. dry_run false : écriture.
-- Même rattachement que la reprise : dossiers des membres dont le payeur
-- n’est pas particulier, company_id vide ou déjà cette société ; un payeur
-- vide devient société. Les transactions de ces dossiers suivent, sans
-- mouvement nouveau. visible_to_client n’est pas écrit. Aucun crédit n’est créé.

create or replace function public.crm_creer_societe_partagee(
  p_nom text,
  p_siret text default null,
  p_lignes uuid[] default '{}',
  p_membres jsonb default '[]'::jsonb,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_nom text;
  v_siret text;
  v_dry boolean;
  v_item record;
  v_customer uuid;
  v_role text;
  v_ids uuid[] := '{}';
  v_roles text[] := '{}';
  v_lignes uuid[] := '{}';
  v_line uuid;
  v_owner uuid;
  v_company uuid;
  v_stored_name text;
  v_created boolean := false;
  v_shared_count int;
  v_name_count int;
  v_shared uuid;
  v_shared_siret text;
  v_membres jsonb;
  v_lignes_json jsonb;
  v_dossiers jsonb;
  v_transactions jsonb;
  v_changes int;
  v_visible_before jsonb;
  v_visible_after jsonb;
  v_tx_before bigint;
  v_tx_after bigint;
begin
  v_dry := coalesce(p_dry_run, true);
  v_nom := btrim(coalesce(p_nom, ''));
  if v_nom = '' then
    return jsonb_build_object('ok', false, 'message', 'Indiquez le nom de la société.');
  end if;

  v_siret := nullif(regexp_replace(upper(coalesce(p_siret, '')), '\s', '', 'g'), '');
  if v_siret is not null and v_siret !~ '^[0-9]{14}$' then
    return jsonb_build_object('ok', false, 'message', 'SIRET invalide : 14 chiffres, ou vide pour une société étrangère.');
  end if;

  if jsonb_typeof(coalesce(p_membres, '[]'::jsonb)) is distinct from 'array'
     or jsonb_array_length(coalesce(p_membres, '[]'::jsonb)) = 0 then
    return jsonb_build_object('ok', false, 'message', 'Indiquez au moins un membre : client_id et rôle.');
  end if;

  for v_item in
    select value as elem from jsonb_array_elements(p_membres)
  loop
    begin
      v_customer := nullif(btrim(v_item.elem->>'client_id'), '')::uuid;
    exception
      when invalid_text_representation then
        return jsonb_build_object('ok', false, 'message', 'client_id n’est pas un identifiant.');
    end;
    if v_customer is null then
      return jsonb_build_object('ok', false, 'message', 'Indiquez client_id pour chaque membre.');
    end if;
    if v_customer = any (v_ids) then
      return jsonb_build_object('ok', false, 'message', 'Un membre est indiqué deux fois.', 'client_id', v_customer);
    end if;
    v_role := btrim(coalesce(v_item.elem->>'role', ''));
    if v_role not in ('admin_payeur', 'co_admin', 'membre') then
      return jsonb_build_object('ok', false, 'message', 'Rôle attendu : admin_payeur, co_admin ou membre.', 'client_id', v_customer);
    end if;
    if not exists (select 1 from public.crm_customers where id = v_customer) then
      return jsonb_build_object('ok', false, 'message', 'Fiche introuvable.', 'client_id', v_customer);
    end if;
    v_ids := v_ids || v_customer;
    v_roles := v_roles || v_role;
  end loop;

  select coalesce(array_agg(distinct line_id), '{}'::uuid[]) into v_lignes
  from unnest(coalesce(p_lignes, '{}'::uuid[])) as line_id;

  foreach v_line in array v_lignes loop
    v_owner := null;
    select customer_id into v_owner from public.crm_billing_companies where id = v_line;
    if not found then
      return jsonb_build_object('ok', false, 'message', 'Ligne de facturation introuvable.', 'ligne_id', v_line);
    end if;
    if not (v_owner = any (v_ids)) then
      return jsonb_build_object('ok', false, 'message', 'La ligne de facturation n’appartient pas à un membre.', 'ligne_id', v_line);
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtext(coalesce(v_siret, 'nom:' || lower(v_nom))));

  if v_siret is not null then
    select id, legal_name into v_company, v_stored_name
    from public.crm_companies
    where regexp_replace(upper(coalesce(siret, '')), '\s', '', 'g') = v_siret
    limit 1;
  else
    select count(distinct shared_company_id) into v_shared_count
    from public.crm_billing_companies
    where id = any (v_lignes) and shared_company_id is not null;
    if v_shared_count > 1 then
      return jsonb_build_object('ok', false, 'message', 'Ces lignes sont déjà sur des sociétés différentes. Rien n’est fusionné.');
    end if;
    if v_shared_count = 1 then
      select shared_company_id into v_shared
      from public.crm_billing_companies
      where id = any (v_lignes) and shared_company_id is not null
      limit 1;
      select legal_name, nullif(regexp_replace(upper(coalesce(siret, '')), '\s', '', 'g'), '')
        into v_stored_name, v_shared_siret
      from public.crm_companies
      where id = v_shared;
      if v_shared_siret is not null then
        return jsonb_build_object('ok', false, 'message', 'Une ligne est déjà rattachée à une société qui a un SIRET. Rien n’est fusionné.');
      end if;
      v_company := v_shared;
    else
      select count(*) into v_name_count
      from public.crm_companies
      where siret is null and lower(btrim(legal_name)) = lower(v_nom);
      if v_name_count > 1 then
        return jsonb_build_object('ok', false, 'message', 'Plusieurs sociétés sans SIRET portent ce nom. Rien n’est écrit.');
      elsif v_name_count = 1 then
        select id, legal_name into v_company, v_stored_name
        from public.crm_companies
        where siret is null and lower(btrim(legal_name)) = lower(v_nom)
        limit 1;
      end if;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'client_id', m.customer_id,
    'role', m.role,
    'action', case
      when active.customer_id is null then 'ajouter'
      when active.role is distinct from m.role then 'role'
      else 'deja'
    end
  ) order by m.customer_id), '[]'::jsonb)
  into v_membres
  from unnest(v_ids, v_roles) as m(customer_id, role)
  left join public.crm_company_members active
    on v_company is not null
   and active.company_id = v_company
   and active.customer_id = m.customer_id
   and active.left_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', line.id,
    'client_id', line.customer_id,
    'action', case
      when line.shared_company_id is null then 'rattacher'
      when v_company is not null and line.shared_company_id = v_company then 'deja'
      else 'autre_societe'
    end
  ) order by line.id), '[]'::jsonb)
  into v_lignes_json
  from public.crm_billing_companies line
  where line.id = any (v_lignes);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', booking.id,
    'reference', booking.reference,
    'client_id', booking.customer_id,
    'payeur', booking.payer_kind,
    'visible_to_client', booking.visible_to_client,
    'action', case
      when v_company is not null and booking.company_id = v_company and booking.payer_kind is not null then 'deja'
      else 'rattacher'
    end
  ) order by booking.reference), '[]'::jsonb)
  into v_dossiers
  from public.crm_bookings booking
  where booking.customer_id = any (v_ids)
    and booking.payer_kind is distinct from 'personal'
    and (booking.company_id is null or (v_company is not null and booking.company_id = v_company));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', tx.id,
    'dossier_id', tx.booking_id,
    'direction', tx.direction,
    'montant', tx.amount,
    'action', case when tx.company_id is null then 'rattacher' else 'deja' end
  ) order by tx.id), '[]'::jsonb)
  into v_transactions
  from public.crm_transactions tx
  join public.crm_bookings booking on booking.id = tx.booking_id
  where booking.customer_id = any (v_ids)
    and booking.payer_kind is distinct from 'personal'
    and (booking.company_id is null or (v_company is not null and booking.company_id = v_company))
    and tx.payer_kind is distinct from 'personal'
    and (tx.company_id is null or (v_company is not null and tx.company_id = v_company));

  select
    (case when v_company is null then 1 else 0 end)
    + (select count(*) from jsonb_array_elements(v_membres) elem where elem->>'action' in ('ajouter', 'role'))
    + (select count(*) from jsonb_array_elements(v_lignes_json) elem where elem->>'action' = 'rattacher')
    + (select count(*) from jsonb_array_elements(v_dossiers) elem where elem->>'action' = 'rattacher')
    + (select count(*) from jsonb_array_elements(v_transactions) elem where elem->>'action' = 'rattacher')
  into v_changes;

  if not v_dry then
    select count(*) into v_tx_before from public.crm_transactions;
    select coalesce(jsonb_object_agg(id::text, visible_to_client), '{}'::jsonb)
      into v_visible_before
    from public.crm_bookings
    where customer_id = any (v_ids);

    if v_company is null then
      insert into public.crm_companies (legal_name, siret)
      values (v_nom, v_siret)
      on conflict (siret) where public.crm_companies.siret is not null do update
        set legal_name = coalesce(public.crm_companies.legal_name, excluded.legal_name)
      returning id into v_company;
      v_created := true;
      select legal_name into v_stored_name from public.crm_companies where id = v_company;
      if v_stored_name is distinct from v_nom then
        v_created := false;
      end if;
    end if;

    insert into public.crm_company_members (company_id, customer_id, role)
    select v_company, m.customer_id, m.role
    from unnest(v_ids, v_roles) as m(customer_id, role)
    where not exists (
      select 1 from public.crm_company_members existing
      where existing.company_id = v_company
        and existing.customer_id = m.customer_id
        and existing.left_at is null
    );

    update public.crm_company_members member
    set role = m.role
    from unnest(v_ids, v_roles) as m(customer_id, role)
    where member.company_id = v_company
      and member.customer_id = m.customer_id
      and member.left_at is null
      and member.role is distinct from m.role;

    update public.crm_billing_companies line
    set shared_company_id = v_company
    where line.id = any (v_lignes)
      and (line.shared_company_id is null or line.shared_company_id = v_company)
      and line.shared_company_id is distinct from v_company;

    update public.crm_bookings booking
    set company_id = v_company,
        payer_kind = case when booking.payer_kind is null then 'company' else booking.payer_kind end
    where booking.customer_id = any (v_ids)
      and booking.payer_kind is distinct from 'personal'
      and (booking.company_id is null or booking.company_id = v_company)
      and (booking.company_id is distinct from v_company or booking.payer_kind is null);

    update public.crm_transactions tx
    set company_id = v_company
    from public.crm_bookings booking
    where tx.booking_id = booking.id
      and booking.company_id = v_company
      and booking.customer_id = any (v_ids)
      and tx.payer_kind is distinct from 'personal'
      and tx.company_id is null;

    select coalesce(jsonb_object_agg(id::text, visible_to_client), '{}'::jsonb)
      into v_visible_after
    from public.crm_bookings
    where customer_id = any (v_ids);
    if v_visible_after is distinct from v_visible_before then
      raise exception 'visible_to_client a changé : écriture annulée';
    end if;

    select count(*) into v_tx_after from public.crm_transactions;
    if v_tx_after is distinct from v_tx_before then
      raise exception 'un mouvement a été créé : écriture annulée';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'apercu', v_dry,
    'ecrit', (not v_dry) and v_changes > 0,
    'changements', v_changes,
    'societe_id', v_company,
    'nom', coalesce(v_stored_name, v_nom),
    'siret', v_siret,
    'action_societe', case when v_company is null or v_created then 'creer' else 'reprise' end,
    'membres', v_membres,
    'lignes', v_lignes_json,
    'dossiers', v_dossiers,
    'transactions', v_transactions,
    'credits_crees', 0
  );
end;
$fn$;

comment on function public.crm_creer_societe_partagee(text, text, uuid[], jsonb, boolean) is
  'Crée ou réutilise une société partagée. SIRET facultatif. dry_run true : aperçu. Ne crée aucun crédit et n’écrit pas visible_to_client.';

revoke all on function public.crm_creer_societe_partagee(text, text, uuid[], jsonb, boolean) from public, anon, authenticated;
grant execute on function public.crm_creer_societe_partagee(text, text, uuid[], jsonb, boolean) to service_role;

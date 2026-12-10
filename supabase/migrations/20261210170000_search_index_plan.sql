-- Corrige la recherche déjà posée.
-- Le filtre « en veille » ne doit pas porter le même nom que la colonne.
-- security definer : après le contrôle staff, l’index trigram sert.
-- Sans ça, les politiques RLS imposent un parcours de table.

-- Une requête, trois index. Le premier mot passe par le trigram, le rang ne trie que les survivants.
create or replace function public.crm_omnibar_suggest(q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tokens text[];
  result jsonb;
begin
  if not crm_private.is_staff() then
    return jsonb_build_object('v', 2, 'clients', '[]'::jsonb, 'dossiers', '[]'::jsonb, 'voyageurs', '[]'::jsonb);
  end if;
  tokens := crm_private.omnibar_tokens(q);
  if coalesce(array_length(tokens, 1), 0) = 0 then
    return jsonb_build_object('v', 2, 'clients', '[]'::jsonb, 'dossiers', '[]'::jsonb, 'voyageurs', '[]'::jsonb);
  end if;

  select jsonb_build_object(
    'v', 2,
    'clients', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', row.id,
          'first_name', row.first_name,
          'last_name', row.last_name,
          'company_name', row.company_name,
          'siret', row.siret
        )
        order by row.rank, row.last_name, row.first_name
      )
      from (
        select
          c.id,
          c.first_name,
          c.last_name,
          coalesce(hit.company_name, nullif(btrim(c.company_name), '')) as company_name,
          coalesce(hit.siret, nullif(btrim(c.siret), '')) as siret,
          c.rank
        from (
          select
            id, first_name, last_name, company_name, siret,
            crm_private.search_rank(search_text, tokens) as rank
          from public.crm_customers
          where search_text like '%' || tokens[1] || '%'
            and crm_private.search_rank(search_text, tokens) is not null
          order by 6, last_name, first_name
          limit 20
        ) c
        left join lateral (
          select b.company_name, b.siret
          from public.crm_billing_companies b
          where b.customer_id = c.id
            and crm_private.search_rank(b.search_text, tokens) is not null
          order by b.sort_order, b.created_at
          limit 1
        ) hit on true
      ) row
    ), '[]'::jsonb),
    'dossiers', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', row.id,
          'reference', row.reference,
          'title', row.title,
          'destination', row.destination,
          'start_date', row.start_date,
          'end_date', row.end_date,
          'archived_at', row.archived_at
        )
        order by row.rank, row.start_date desc nulls last
      )
      from (
        select
          b.id, b.reference, b.title, b.destination, b.start_date, b.end_date, b.archived_at,
          crm_private.search_rank(b.search_text, tokens) as rank
        from public.crm_bookings b
        where b.search_text like '%' || tokens[1] || '%'
          and crm_private.search_rank(b.search_text, tokens) is not null
        order by 8, b.start_date desc nulls last
        limit 20
      ) row
    ), '[]'::jsonb),
    'voyageurs', coalesce((
      select jsonb_agg(to_jsonb(row) - 'rank' order by row.rank, row.last_name, row.first_name)
      from (
        select *
        from (
          select
            p.id,
            'companion'::text as source,
            p.first_name,
            p.last_name,
            p.customer_id,
            null::uuid as booking_id,
            null::text as reference,
            null::text as booking_title,
            nullif(btrim(p.relationship), '') as relationship,
            trim(both ' ' from coalesce(cu.first_name, '') || ' ' || coalesce(cu.last_name, '')) as context,
            crm_private.search_rank(p.search_text, tokens) as rank
          from public.crm_travel_companions p
          join public.crm_customers cu on cu.id = p.customer_id
          where p.search_text like '%' || tokens[1] || '%'
            and crm_private.search_rank(p.search_text, tokens) is not null
          order by 11, p.last_name, p.first_name
          limit 20
        ) companions
        union all
        select *
        from (
          select
            t.id,
            'traveler'::text as source,
            t.first_name,
            t.last_name,
            b.customer_id,
            t.booking_id,
            b.reference,
            coalesce(nullif(btrim(b.title), ''), b.destination) as booking_title,
            null::text as relationship,
            b.reference as context,
            crm_private.search_rank(t.search_text, tokens) as rank
          from public.crm_booking_travelers t
          join public.crm_bookings b on b.id = t.booking_id
          where coalesce(t.is_account_holder, false) = false
            and t.search_text like '%' || tokens[1] || '%'
            and crm_private.search_rank(t.search_text, tokens) is not null
            and not exists (
              select 1
              from public.crm_travel_companions c
              where c.customer_id = b.customer_id
                and crm_private.fold_search(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, ''))
                  = crm_private.fold_search(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''))
            )
          order by 11, t.last_name, t.first_name
          limit 20
        ) guests
        order by rank, last_name, first_name
        limit 20
      ) row
    ), '[]'::jsonb)
  )
  into result;

  return result;
end;
$$;

comment on function public.crm_omnibar_suggest(text) is
  'Suggestions agence, v2 : texte stocké, index trigram, une requête. Mots en ET, sans accent, mot puis préfixe puis fragment.';

revoke all on function public.crm_omnibar_suggest(text) from public, anon;
grant execute on function public.crm_omnibar_suggest(text) to authenticated, service_role;

create or replace function public.crm_customer_directory(
  q text,
  on_hold boolean,
  page_from integer,
  page_to integer
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tokens text[];
  size integer;
  start_at integer;
  result jsonb;
  hold_only boolean;
begin
  if not crm_private.is_staff() then
    return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  end if;
  tokens := crm_private.omnibar_tokens(q);
  if coalesce(array_length(tokens, 1), 0) = 0 then
    return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  end if;
  hold_only := coalesce(on_hold, false);
  size := least(greatest(coalesce(page_to, 0) - coalesce(page_from, 0) + 1, 0), 50);
  start_at := greatest(coalesce(page_from, 0), 0);
  with matched as (
    select
      c.id,
      crm_private.search_rank(c.search_text, tokens) as rank,
      c.last_name,
      c.first_name
    from public.crm_customers c
    where (not hold_only or c.on_hold)
      and c.search_text like '%' || tokens[1] || '%'
      and crm_private.search_rank(c.search_text, tokens) is not null
  )
  select jsonb_build_object(
    'total', (select count(*) from matched),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'rank', rank) order by rank, last_name, first_name, id)
      from (
        select id, rank, last_name, first_name
        from matched
        order by rank, last_name, first_name, id
        offset start_at
        limit size
      ) page
    ), '[]'::jsonb)
  )
  into result;
  return result;
end;
$$;

create or replace function public.crm_booking_directory(
  q text,
  archived boolean,
  state text,
  owner_id uuid,
  unassigned boolean,
  today date,
  page_from integer,
  page_to integer
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tokens text[];
  size integer;
  start_at integer;
  result jsonb;
begin
  if not crm_private.is_staff() then
    return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  end if;
  tokens := crm_private.omnibar_tokens(q);
  if coalesce(array_length(tokens, 1), 0) = 0 then
    return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  end if;
  size := least(greatest(coalesce(page_to, 0) - coalesce(page_from, 0) + 1, 0), 50);
  start_at := greatest(coalesce(page_from, 0), 0);
  with matched as (
    select
      b.id,
      crm_private.search_rank(b.list_text, tokens) as rank,
      b.start_date
    from public.crm_bookings b
    where b.list_text like '%' || tokens[1] || '%'
      and crm_private.search_rank(b.list_text, tokens) is not null
      and (
        (coalesce(archived, false) and b.archived_at is not null)
        or (not coalesce(archived, false) and b.archived_at is null)
      )
      and (not coalesce(unassigned, false) or b.owner_staff_id is null)
      and (owner_id is null or b.owner_staff_id = owner_id)
      and (
        coalesce(archived, false)
        or coalesce(state, '') not in ('preparation', 'montre', 'annule', 'a-venir')
        or (state = 'preparation' and b.visible_to_client = false and b.status <> 'cancelled')
        or (state = 'montre' and b.visible_to_client = true and b.status <> 'cancelled')
        or (state = 'annule' and b.status = 'cancelled')
        or (
          state = 'a-venir'
          and b.start_date >= coalesce(today, current_date)
          and b.status <> 'cancelled'
        )
      )
  )
  select jsonb_build_object(
    'total', (select count(*) from matched),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'rank', rank) order by rank, start_date desc nulls last, id)
      from (
        select id, rank, start_date
        from matched
        order by rank, start_date desc nulls last, id
        offset start_at
        limit size
      ) page
    ), '[]'::jsonb)
  )
  into result;
  return result;
end;
$$;

revoke all on function public.crm_customer_directory(text, boolean, integer, integer) from public, anon;
revoke all on function public.crm_booking_directory(text, boolean, text, uuid, boolean, date, integer, integer) from public, anon;
grant execute on function public.crm_customer_directory(text, boolean, integer, integer) to authenticated, service_role;
grant execute on function public.crm_booking_directory(text, boolean, text, uuid, boolean, date, integer, integer) to authenticated, service_role;


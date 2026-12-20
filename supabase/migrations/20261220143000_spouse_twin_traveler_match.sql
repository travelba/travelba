-- Conjoint jumelé : reconnaître le voyageur même si le dossier porte
-- un deuxième prénom, un nom de naissance ou un nom d’usage différent de la fiche.
-- Premier prénom unique parmi les voyageurs non titulaires, dates de naissance
-- sans contradiction. Un voyage sans le conjoint (ni enfant / famille) reste privé.
-- TB-2026-0033 reste exclu. À JOUER À LA MAIN.

create or replace function crm_private.person_name_tokens(value text)
returns text[]
language sql
immutable
parallel safe
as $$
  select coalesce(
    array(
      select token
      from unnest(
        regexp_split_to_array(
          trim(both ' ' from regexp_replace(crm_private.fold_letters(value), '[^a-z]+', ' ', 'g')),
          ' '
        )
      ) as token
      where length(token) >= 2
    ),
    '{}'::text[]
  );
$$;

comment on function crm_private.person_name_tokens(text) is
  'Prénoms ou noms découpés, sans accent, tokens d’au moins deux lettres.';

create or replace function crm_private.first_names_align(left_name text, right_name text)
returns boolean
language plpgsql
immutable
parallel safe
as $$
declare
  left_tokens text[] := crm_private.person_name_tokens(left_name);
  right_tokens text[] := crm_private.person_name_tokens(right_name);
  shorter text[];
  longer text[];
  idx integer;
begin
  if coalesce(array_length(left_tokens, 1), 0) = 0 or coalesce(array_length(right_tokens, 1), 0) = 0 then
    return false;
  end if;
  if array_length(left_tokens, 1) <= array_length(right_tokens, 1) then
    shorter := left_tokens;
    longer := right_tokens;
  else
    shorter := right_tokens;
    longer := left_tokens;
  end if;
  for idx in 1 .. array_length(shorter, 1) loop
    if shorter[idx] is distinct from longer[idx] then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

comment on function crm_private.first_names_align(text, text) is
  'Le premier prénom de l’un est le début des prénoms de l’autre. Margot = Margot Marion.';

revoke all on function crm_private.person_name_tokens(text) from public, anon;
revoke all on function crm_private.first_names_align(text, text) from public, anon;
grant execute on function crm_private.person_name_tokens(text) to authenticated, service_role;
grant execute on function crm_private.first_names_align(text, text) to authenticated, service_role;

create or replace function crm_private.spouse_shares_booking(booking uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with stay as (
    select b.customer_id as owner_id, b.reference as reference
    from public.crm_bookings b
    where b.id = booking
  ),
  viewer as (
    select crm_private.customer_id() as id
  ),
  me as (
    select
      c.id,
      c.first_name,
      c.last_name,
      c.usage_name,
      c.birth_date
    from public.crm_customers c
    where c.id = (select id from viewer)
  ),
  people as (
    select
      coalesce(t.is_account_holder, false) as is_holder,
      coalesce(nullif(c.first_name, ''), t.first_name, '') as first_name,
      coalesce(nullif(c.last_name, ''), t.last_name, '') as last_name,
      coalesce(nullif(c.usage_name, ''), t.usage_name, '') as usage_name,
      coalesce(c.birth_date, t.birth_date) as birth_date,
      crm_private.fold_letters(coalesce(c.relationship, '')) as relationship
    from public.crm_booking_travelers t
    left join public.crm_travel_companions c on c.id = t.companion_id
    where t.booking_id = booking
  ),
  identity_hits as (
    select 1
    from people p
    join me on true
    where not p.is_holder
      and crm_private.fold_letters(p.first_name) = crm_private.fold_letters(coalesce(me.first_name, ''))
      and crm_private.fold_letters(p.first_name) <> ''
      and (
        me.birth_date is null
        or p.birth_date is null
        or me.birth_date = p.birth_date
      )
      and (
        crm_private.fold_letters(p.last_name) = crm_private.fold_letters(coalesce(me.last_name, ''))
        or (
          crm_private.fold_letters(p.usage_name) <> ''
          and crm_private.fold_letters(p.usage_name) = crm_private.fold_letters(coalesce(me.last_name, ''))
        )
        or (
          crm_private.fold_letters(coalesce(me.usage_name, '')) <> ''
          and crm_private.fold_letters(p.last_name) = crm_private.fold_letters(me.usage_name)
        )
        or (
          crm_private.fold_letters(p.usage_name) <> ''
          and crm_private.fold_letters(coalesce(me.usage_name, '')) <> ''
          and crm_private.fold_letters(p.usage_name) = crm_private.fold_letters(me.usage_name)
        )
      )
  ),
  given_hits as (
    select p.first_name
    from people p
    join me on true
    where not p.is_holder
      and crm_private.first_names_align(p.first_name, me.first_name)
      and (
        me.birth_date is null
        or p.birth_date is null
        or me.birth_date = p.birth_date
      )
  )
  select
    upper(btrim(coalesce((select reference from stay), ''))) is distinct from 'TB-2026-0033'
    and crm_private.sees_twin_trip((select owner_id from stay))
    and (
      exists (select 1 from identity_hits)
      or (select count(*) from given_hits) = 1
      or exists (
        select 1
        from people p
        where p.relationship in ('enfant', 'fille', 'fils', 'famille', 'parent', 'mere', 'pere')
          or p.relationship like 'enfant%'
      )
      or exists (
        select 1
        from people p
        join public.crm_travel_companions mine
          on mine.customer_id = (select id from viewer)
         and crm_private.fold_letters(coalesce(mine.first_name, '')) = crm_private.fold_letters(p.first_name)
         and crm_private.fold_letters(coalesce(mine.last_name, '')) = crm_private.fold_letters(p.last_name)
         and crm_private.fold_letters(p.first_name) <> ''
         and crm_private.fold_letters(p.last_name) <> ''
        join public.crm_travel_companions theirs
          on theirs.customer_id = (select owner_id from stay)
         and crm_private.fold_letters(coalesce(theirs.first_name, '')) = crm_private.fold_letters(p.first_name)
         and crm_private.fold_letters(coalesce(theirs.last_name, '')) = crm_private.fold_letters(p.last_name)
      )
    );
$$;

comment on function crm_private.spouse_shares_booking(uuid) is
  'Vrai si la fiche connectée est liée au titulaire et si le dossier est partagé : elle voyage (identité, ou premier prénom unique), ou un enfant ou un accompagnant commun voyage. TB-2026-0033 est toujours faux.';

revoke all on function crm_private.spouse_shares_booking(uuid) from public, anon;
grant execute on function crm_private.spouse_shares_booking(uuid) to authenticated;

-- Vague 2, recherche. Ne rien supprimer.
--
-- Durée attendue sur la base du 10 décembre 2026 (lecture seule) :
--   553 clients, 279 dossiers, 893 cartes, 228 compagnons, 557 voyageurs, 1 344 mails.
--   Ajout des colonnes, calcul du texte, index trigram : quelques secondes.
--   Le passage sur les mails relit le JSON une fois (la table fait quelques dizaines de Mo) : quelques secondes.
--   Les index des hôtels Little Emperors (5 923 lignes) et des libellés de mail : quelques secondes.
--   Rien ici ne réécrit le catalogue RateHawk.
--
-- Retour arrière, sans perte : supprimer les triggers trg_zz_ et trg_search_,
-- rejouer le corps de crm_omnibar_suggest de 20261119143000_omnibar_rank.sql,
-- puis drop des colonnes search_text, list_text, passenger_keys, has_flight.
-- Les index d’expression déjà en production restent.

create extension if not exists pg_trgm with schema extensions;

-- Mots de la saisie, une fois par appel. Même règle que la fonction actuelle.
create or replace function crm_private.omnibar_tokens(q text)
returns text[]
language plpgsql
immutable
parallel safe
set search_path = public
as $$
declare
  raw text;
  letters text;
  digits text;
  tokens text[];
begin
  raw := left(btrim(coalesce(q, '')), 80);
  letters := crm_private.fold_letters(raw);
  digits := regexp_replace(raw, '\D', '', 'g');
  if letters !~ '[a-z]' and char_length(digits) >= 4 then
    if digits like '0033%' and char_length(digits) > 4 then
      digits := substr(digits, 5);
    end if;
    if digits like '33%' and char_length(digits) >= 11 then
      digits := substr(digits, 3);
    elsif digits like '0%' and char_length(digits) > 1 then
      digits := substr(digits, 2);
    end if;
    tokens := array[digits];
  else
    select coalesce(array_agg(token), '{}')
      into tokens
    from (
      select distinct token
      from unnest(string_to_array(trim(both ' ' from regexp_replace(letters, '[^a-z0-9]+', ' ', 'g')), ' ')) as token
      where char_length(token) >= 2
      limit 8
    ) picked;
  end if;
  return coalesce(tokens, '{}'::text[]);
end;
$$;

-- Texte de fiche, identique au bloc « hay » de la barre (20261119143000).
create or replace function crm_private.customer_omnibar_text(
  customer_id uuid,
  first_name text,
  last_name text,
  usage_name text,
  company_name text,
  siret text,
  email text,
  phone text,
  phone_secondary text
) returns text
language sql
stable
security definer
set search_path = public
as $$
  select crm_private.fold_search(
    coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' ||
    coalesce(last_name, '') || ' ' || coalesce(first_name, '') || ' ' ||
    coalesce(usage_name, '') || ' ' || coalesce(company_name, '') || ' ' || coalesce(siret, '') || ' ' ||
    coalesce(email, '') || ' ' ||
    coalesce((
      select string_agg(
        coalesce(b.company_name, '') || ' ' || coalesce(b.siret, '') || ' ' || coalesce(b.registration_number, ''),
        ' '
      )
      from public.crm_billing_companies b
      where b.customer_id = customer_omnibar_text.customer_id
    ), '') || ' ' ||
    coalesce((
      select string_agg(
        coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '') || ' ' || coalesce(p.usage_name, ''),
        ' '
      )
      from public.crm_travel_companions p
      where p.customer_id = customer_omnibar_text.customer_id
    ), '')
  ) || ' ' ||
  crm_private.fold_search(crm_private.search_phone_words(phone)) || ' ' ||
  crm_private.fold_search(crm_private.search_phone_words(phone_secondary));
$$;

create or replace function crm_private.booking_omnibar_text(
  booking_id uuid,
  reference text,
  title text,
  destination text,
  customer_id uuid
) returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select crm_private.fold_search(
      coalesce(reference, '') || ' ' || coalesce(title, '') || ' ' || coalesce(destination, '') || ' ' ||
      coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '') || ' ' ||
      coalesce(c.last_name, '') || ' ' || coalesce(c.first_name, '') || ' ' ||
      coalesce(c.usage_name, '') || ' ' || coalesce(c.company_name, '') || ' ' || coalesce(c.email, '') || ' ' ||
      coalesce((
        select string_agg(
          coalesce(co.company_name, '') || ' ' || coalesce(co.siret, '') || ' ' || coalesce(co.registration_number, ''),
          ' '
        )
        from public.crm_billing_companies co
        where co.customer_id = c.id
      ), '') || ' ' ||
      coalesce((
        select string_agg(
          coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '') || ' ' || coalesce(p.usage_name, ''),
          ' '
        )
        from public.crm_travel_companions p
        where p.customer_id = c.id
      ), '') || ' ' ||
      coalesce((
        select string_agg(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''), ' ')
        from public.crm_booking_travelers t
        where t.booking_id = booking_omnibar_text.booking_id
      ), '')
    ) || ' ' ||
    crm_private.fold_search(crm_private.search_phone_words(c.phone)) || ' ' ||
    crm_private.fold_search(crm_private.search_phone_words(c.phone_secondary))
    from public.crm_customers c
    where c.id = customer_id
  ), crm_private.fold_search(
    coalesce(reference, '') || ' ' || coalesce(title, '') || ' ' || coalesce(destination, '')
  ));
$$;

-- La liste des dossiers cherche aussi la carte, le collègue, le montant et les dates.
create or replace function crm_private.booking_list_text(
  omnibar text,
  target_id uuid,
  owner_id uuid,
  amount text,
  start_on text,
  end_on text
) returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(omnibar, '') || ' ' || crm_private.fold_search(
    coalesce(amount, '') || ' ' || coalesce(start_on, '') || ' ' || coalesce(end_on, '') || ' ' ||
    coalesce(
      (select s.full_name from public.crm_staff s where s.id = owner_id),
      case when owner_id is null then 'À prendre' else '' end
    ) || ' ' ||
    coalesce((
      select string_agg(
        left(
          coalesce(i.title, '') || ' ' || coalesce(i.supplier, '') || ' ' || coalesce(i.confirmation_ref, '') || ' ' ||
          coalesce(i.details::text, ''),
          800
        ),
        ' '
      )
      from public.crm_booking_items i
      where i.booking_id = target_id
    ), '')
  );
$$;

create or replace function crm_private.inbox_passenger_keys(doc jsonb)
returns text[]
language sql
immutable
parallel safe
set search_path = public
as $$
  with people as (
    select t->>'last_name' as last_name, t->>'first_name' as first_name
    from jsonb_array_elements(
      case when jsonb_typeof(doc->'travelers') = 'array' then doc->'travelers' else '[]'::jsonb end
    ) t
    union all
    select p->>'last_name', p->>'first_name'
    from jsonb_array_elements(
      case when jsonb_typeof(doc->'items') = 'array' then doc->'items' else '[]'::jsonb end
    ) item
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(item->'details'->'passengers') = 'array' then item->'details'->'passengers'
        else '[]'::jsonb
      end
    ) p
  ),
  keys as (
    select distinct upper(regexp_replace(coalesce(last_name, ''), '[^A-Za-z]', '', 'g'))
      || '/' ||
      upper(regexp_replace(coalesce(first_name, ''), '[^A-Za-z]', '', 'g')) as key
    from people
  )
  select coalesce(array_agg(key order by key), '{}'::text[])
  from keys
  where char_length(key) > 2
    and split_part(key, '/', 1) <> ''
    and split_part(key, '/', 2) <> '';
$$;

create or replace function crm_private.inbox_has_flight(doc jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = public
as $$
  select exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(doc->'items') = 'array' then doc->'items' else '[]'::jsonb end
    ) item
    where item->>'kind' = 'flight'
  );
$$;

revoke all on function crm_private.omnibar_tokens(text) from public, anon;
revoke all on function crm_private.customer_omnibar_text(uuid, text, text, text, text, text, text, text, text) from public, anon;
revoke all on function crm_private.booking_omnibar_text(uuid, text, text, text, uuid) from public, anon;
revoke all on function crm_private.booking_list_text(text, uuid, uuid, text, text, text) from public, anon;
revoke all on function crm_private.inbox_passenger_keys(jsonb) from public, anon;
revoke all on function crm_private.inbox_has_flight(jsonb) from public, anon;
grant execute on function crm_private.omnibar_tokens(text) to authenticated, service_role;

alter table public.crm_customers add column if not exists search_text text;
alter table public.crm_bookings add column if not exists search_text text;
alter table public.crm_bookings add column if not exists list_text text;
alter table public.crm_email_ingest
  add column if not exists passenger_keys text[] not null default '{}',
  add column if not exists has_flight boolean not null default false;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crm_travel_companions' and column_name = 'search_text'
  ) then
    alter table public.crm_travel_companions
      add column search_text text generated always as (
        crm_private.fold_search(
          coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' || coalesce(usage_name, '') || ' ' ||
          coalesce(last_name, '') || ' ' || coalesce(first_name, '')
        )
      ) stored;
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crm_booking_travelers' and column_name = 'search_text'
  ) then
    alter table public.crm_booking_travelers
      add column search_text text generated always as (
        crm_private.fold_search(
          coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' ||
          coalesce(last_name, '') || ' ' || coalesce(first_name, '')
        )
      ) stored;
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crm_billing_companies' and column_name = 'search_text'
  ) then
    alter table public.crm_billing_companies
      add column search_text text generated always as (
        crm_private.fold_search(
          coalesce(company_name, '') || ' ' || coalesce(siret, '') || ' ' || coalesce(registration_number, '')
        )
      ) stored;
  end if;
end $$;

comment on column public.crm_customers.search_text is
  'Texte replié de la barre (noms, société, e-mail, téléphone, accompagnants). Tenu par trigger.';
comment on column public.crm_bookings.search_text is
  'Texte replié de la barre pour ce dossier. Identique à l’ancien calcul, sans le refaire à chaque frappe.';
comment on column public.crm_bookings.list_text is
  'Recherche de la liste Dossiers : le texte de la barre, plus cartes, collègue, montant et dates.';
comment on column public.crm_email_ingest.passenger_keys is
  'Passagers lus dans le JSON, pour grouper la file sans recharger extract.';
comment on column public.crm_email_ingest.has_flight is
  'Vrai si le mail contient un vol. Le compteur de la boîte ne relit pas le JSON.';

-- Un rafraîchissement de la recherche ne doit pas changer updated_at ni le débit.
create or replace function crm_private.customers_search_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
    and to_jsonb(new) - 'search_text' - 'updated_at' = to_jsonb(old) - 'search_text' - 'updated_at'
  then
    new.updated_at := old.updated_at;
  end if;
  new.search_text := crm_private.customer_omnibar_text(
    new.id, new.first_name, new.last_name, new.usage_name, new.company_name, new.siret, new.email, new.phone, new.phone_secondary
  );
  return new;
end;
$$;

create or replace function crm_private.bookings_search_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
    and to_jsonb(new) - 'search_text' - 'list_text' - 'updated_at'
      = to_jsonb(old) - 'search_text' - 'list_text' - 'updated_at'
  then
    new.updated_at := old.updated_at;
  end if;
  new.search_text := crm_private.booking_omnibar_text(new.id, new.reference, new.title, new.destination, new.customer_id);
  new.list_text := crm_private.booking_list_text(
    new.search_text, new.id, new.owner_staff_id, new.total_amount::text, new.start_date::text, new.end_date::text
  );
  return new;
end;
$$;

create or replace function crm_private.email_signals_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
    and to_jsonb(new) - 'passenger_keys' - 'has_flight' - 'updated_at'
      = to_jsonb(old) - 'passenger_keys' - 'has_flight' - 'updated_at'
  then
    new.updated_at := old.updated_at;
  end if;
  new.passenger_keys := crm_private.inbox_passenger_keys(new.extract);
  new.has_flight := crm_private.inbox_has_flight(new.extract);
  return new;
end;
$$;

create or replace function crm_private.refresh_customer_search(customer uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if customer is null then
    return;
  end if;
  update public.crm_customers set search_text = null where id = customer;
  update public.crm_bookings set search_text = null where customer_id = customer;
end;
$$;

create or replace function crm_private.refresh_booking_search(booking uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if booking is null then
    return;
  end if;
  update public.crm_bookings set search_text = null where id = booking;
end;
$$;

create or replace function crm_private.customers_search_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform crm_private.refresh_customer_search(old.id);
    return old;
  end if;
  if tg_op = 'INSERT'
    or new.first_name is distinct from old.first_name
    or new.last_name is distinct from old.last_name
    or new.usage_name is distinct from old.usage_name
    or new.company_name is distinct from old.company_name
    or new.siret is distinct from old.siret
    or new.email is distinct from old.email
    or new.phone is distinct from old.phone
    or new.phone_secondary is distinct from old.phone_secondary
  then
    perform crm_private.refresh_customer_search(new.id);
  end if;
  return new;
end;
$$;

create or replace function crm_private.related_customer_search_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  customer uuid;
begin
  customer := coalesce(new.customer_id, old.customer_id);
  perform crm_private.refresh_customer_search(customer);
  return coalesce(new, old);
end;
$$;

create or replace function crm_private.related_booking_search_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  booking uuid;
begin
  booking := coalesce(new.booking_id, old.booking_id);
  perform crm_private.refresh_booking_search(booking);
  if tg_op = 'UPDATE' and old.booking_id is distinct from new.booking_id then
    perform crm_private.refresh_booking_search(old.booking_id);
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function crm_private.staff_search_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.full_name is distinct from old.full_name then
    update public.crm_bookings set search_text = null where owner_staff_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_zz_crm_customers_search on public.crm_customers;
create trigger trg_zz_crm_customers_search
  before insert or update on public.crm_customers
  for each row execute function crm_private.customers_search_before();

drop trigger if exists trg_crm_customers_search_bookings on public.crm_customers;
create trigger trg_crm_customers_search_bookings
  after insert or update or delete on public.crm_customers
  for each row execute function crm_private.customers_search_touch();

drop trigger if exists trg_zz_crm_bookings_search on public.crm_bookings;
create trigger trg_zz_crm_bookings_search
  before insert or update on public.crm_bookings
  for each row execute function crm_private.bookings_search_before();

drop trigger if exists trg_search_billing_companies on public.crm_billing_companies;
create trigger trg_search_billing_companies
  after insert or update or delete on public.crm_billing_companies
  for each row execute function crm_private.related_customer_search_touch();

drop trigger if exists trg_search_travel_companions on public.crm_travel_companions;
create trigger trg_search_travel_companions
  after insert or update or delete on public.crm_travel_companions
  for each row execute function crm_private.related_customer_search_touch();

drop trigger if exists trg_search_booking_travelers on public.crm_booking_travelers;
create trigger trg_search_booking_travelers
  after insert or update or delete on public.crm_booking_travelers
  for each row execute function crm_private.related_booking_search_touch();

drop trigger if exists trg_search_booking_items on public.crm_booking_items;
create trigger trg_search_booking_items
  after insert or update or delete on public.crm_booking_items
  for each row execute function crm_private.related_booking_search_touch();

drop trigger if exists trg_search_staff_bookings on public.crm_staff;
create trigger trg_search_staff_bookings
  after update of full_name on public.crm_staff
  for each row execute function crm_private.staff_search_touch();

drop trigger if exists trg_zz_crm_email_ingest_signals on public.crm_email_ingest;
create trigger trg_zz_crm_email_ingest_signals
  before insert or update on public.crm_email_ingest
  for each row execute function crm_private.email_signals_before();

-- Le trigger BEFORE recalcule. Cette écriture ne change pas updated_at.
update public.crm_customers set search_text = null;
update public.crm_bookings set search_text = null;
update public.crm_email_ingest set passenger_keys = '{}';

create index if not exists crm_customers_search_text_trgm
  on public.crm_customers using gin (search_text extensions.gin_trgm_ops);
create index if not exists crm_bookings_search_text_trgm
  on public.crm_bookings using gin (search_text extensions.gin_trgm_ops);
create index if not exists crm_bookings_list_text_trgm
  on public.crm_bookings using gin (list_text extensions.gin_trgm_ops);
create index if not exists crm_travel_companions_search_text_trgm
  on public.crm_travel_companions using gin (search_text extensions.gin_trgm_ops);
create index if not exists crm_booking_travelers_search_text_trgm
  on public.crm_booking_travelers using gin (search_text extensions.gin_trgm_ops);
create index if not exists crm_billing_companies_search_text_trgm
  on public.crm_billing_companies using gin (search_text extensions.gin_trgm_ops);
create index if not exists crm_le_hotels_city_trgm
  on public.crm_le_hotels using gin (city extensions.gin_trgm_ops);
create index if not exists crm_le_hotels_hotel_name_trgm
  on public.crm_le_hotels using gin (hotel_name extensions.gin_trgm_ops);
create index if not exists crm_email_ingest_label_trgm
  on public.crm_email_ingest using gin (label extensions.gin_trgm_ops);
create index if not exists crm_ratehawk_regions_name_trgm
  on public.crm_ratehawk_regions using gin (name extensions.gin_trgm_ops);

-- Une requête, trois index. Le premier mot passe par le trigram, le rang ne trie que les survivants.
create or replace function public.crm_omnibar_suggest(q text)
returns jsonb
language plpgsql
stable
security invoker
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
security invoker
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
      c.id,
      crm_private.search_rank(c.search_text, tokens) as rank,
      c.last_name,
      c.first_name
    from public.crm_customers c
    where (not coalesce(on_hold, false) or c.on_hold)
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
security invoker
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

revoke all on function crm_private.customers_search_before() from public, anon;
revoke all on function crm_private.bookings_search_before() from public, anon;
revoke all on function crm_private.email_signals_before() from public, anon;
revoke all on function crm_private.refresh_customer_search(uuid) from public, anon;
revoke all on function crm_private.refresh_booking_search(uuid) from public, anon;
revoke all on function crm_private.customers_search_touch() from public, anon;
revoke all on function crm_private.related_customer_search_touch() from public, anon;
revoke all on function crm_private.related_booking_search_touch() from public, anon;
revoke all on function crm_private.staff_search_touch() from public, anon;
grant execute on function crm_private.customers_search_before() to authenticated, service_role;
grant execute on function crm_private.bookings_search_before() to authenticated, service_role;
grant execute on function crm_private.email_signals_before() to authenticated, service_role;
grant execute on function crm_private.customers_search_touch() to authenticated, service_role;
grant execute on function crm_private.related_customer_search_touch() to authenticated, service_role;
grant execute on function crm_private.related_booking_search_touch() to authenticated, service_role;
grant execute on function crm_private.staff_search_touch() to authenticated, service_role;

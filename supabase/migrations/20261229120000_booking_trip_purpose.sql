-- Objet du voyage : Pro, Perso imputé entreprise, Perso payé par le client.
-- Null = À confirmer. Le payeur et l’encours ne changent pas.
-- Le conjoint jumelé ne lit un dossier que s’il voyage et que l’objet est perso ou perso_entreprise.
-- À JOUER À LA MAIN. Ne pas appliquer en production sans l’accord du propriétaire.

alter table public.crm_bookings
  add column if not exists trip_purpose text;

alter table public.crm_bookings
  drop constraint if exists crm_bookings_trip_purpose_check;

alter table public.crm_bookings
  add constraint crm_bookings_trip_purpose_check
  check (trip_purpose is null or trip_purpose in ('pro', 'perso_entreprise', 'perso'));

comment on column public.crm_bookings.trip_purpose is
  'pro = Pro · 100 % entreprise ; perso_entreprise = Perso · imputé entreprise ; perso = Perso · payé par le client ; null = À confirmer. Ne change ni le payeur ni l’encours.';

create or replace function crm_private.spouse_shares_booking(booking uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with stay as (
    select b.customer_id as owner_id, b.reference as reference, b.trip_purpose as trip_purpose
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
      coalesce(c.birth_date, t.birth_date) as birth_date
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
    and (select trip_purpose from stay) in ('perso', 'perso_entreprise')
    and (
      exists (select 1 from identity_hits)
      or (select count(*) from given_hits) = 1
    );
$$;

comment on function crm_private.spouse_shares_booking(uuid) is
  'Vrai si la fiche connectée est liée au titulaire, si elle voyage sur le dossier, et si l’objet est perso ou perso_entreprise. Un séjour Pro, un objet encore vide, un voyage sans elle, et TB-2026-0033 restent fermés. Le grand livre société n’est pas ouvert par cette fonction.';

revoke all on function crm_private.spouse_shares_booking(uuid) from public, anon;
grant execute on function crm_private.spouse_shares_booking(uuid) to authenticated;

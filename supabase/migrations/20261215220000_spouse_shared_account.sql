-- Comptes liés : un dossier du conjoint n’est lisible que s’il est partagé.
-- Partagé : le conjoint est voyageur, ou un enfant / accompagnant commun l’est,
-- y compris quand seuls les enfants partent.
-- Les passeports et accompagnants des deux fiches se lisent.
-- À JOUER À LA MAIN. Ne pas appliquer en production sans l’accord du propriétaire.
-- Tant que cette migration n’est pas jouée, l’application filtre déjà les dossiers.
-- L’ancienne policy RLS, elle, laisse encore lire tous les dossiers montrés du jumeau.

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
  people as (
    select
      coalesce(t.is_account_holder, false) as is_holder,
      crm_private.fold_letters(coalesce(c.first_name, t.first_name, '')) as first_name,
      crm_private.fold_letters(coalesce(c.last_name, t.last_name, '')) as last_name,
      crm_private.fold_letters(coalesce(c.usage_name, '')) as usage_name,
      crm_private.fold_letters(coalesce(c.relationship, '')) as relationship
    from public.crm_booking_travelers t
    left join public.crm_travel_companions c on c.id = t.companion_id
    where t.booking_id = booking
  )
  select
    upper(btrim(coalesce((select reference from stay), ''))) is distinct from 'TB-2026-0033'
    and crm_private.sees_twin_trip((select owner_id from stay))
    and (
      exists (
        select 1
        from people p
        join public.crm_customers me on me.id = (select id from viewer)
        where not p.is_holder
          and p.first_name = crm_private.fold_letters(coalesce(me.first_name, ''))
          and p.first_name <> ''
          and (
            p.last_name = crm_private.fold_letters(coalesce(me.last_name, ''))
            or (p.usage_name <> '' and p.usage_name = crm_private.fold_letters(coalesce(me.last_name, '')))
            or (
              crm_private.fold_letters(coalesce(me.usage_name, '')) <> ''
              and p.last_name = crm_private.fold_letters(me.usage_name)
            )
          )
      )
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
         and crm_private.fold_letters(coalesce(mine.first_name, '')) = p.first_name
         and crm_private.fold_letters(coalesce(mine.last_name, '')) = p.last_name
         and p.first_name <> ''
         and p.last_name <> ''
        join public.crm_travel_companions theirs
          on theirs.customer_id = (select owner_id from stay)
         and crm_private.fold_letters(coalesce(theirs.first_name, '')) = p.first_name
         and crm_private.fold_letters(coalesce(theirs.last_name, '')) = p.last_name
      )
    );
$$;

comment on function crm_private.spouse_shares_booking(uuid) is
  'Vrai si la fiche connectée est liée au titulaire et si le dossier est partagé : elle voyage, ou un enfant ou un accompagnant commun voyage. TB-2026-0033 est toujours faux.';

revoke all on function crm_private.spouse_shares_booking(uuid) from public, anon;
grant execute on function crm_private.spouse_shares_booking(uuid) to authenticated;

drop policy if exists crm_bookings_twin on public.crm_bookings;
create policy crm_bookings_twin on public.crm_bookings
  for select to authenticated
  using (
    crm_private.spouse_shares_booking(id)
    and visible_to_client
    and archived_at is null
  );

drop policy if exists crm_booking_items_twin on public.crm_booking_items;
create policy crm_booking_items_twin on public.crm_booking_items
  for select to authenticated
  using (
    visible_to_client
    and crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_booking_docs_twin on public.crm_booking_documents;
create policy crm_booking_docs_twin on public.crm_booking_documents
  for select to authenticated
  using (
    visible_to_client
    and crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_booking_travelers_twin on public.crm_booking_travelers;
create policy crm_booking_travelers_twin on public.crm_booking_travelers
  for select to authenticated
  using (
    crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_declined_services_twin on public.crm_declined_services;
create policy crm_declined_services_twin on public.crm_declined_services
  for select to authenticated
  using (
    crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_visa_requests_twin on public.crm_visa_requests;
create policy crm_visa_requests_twin on public.crm_visa_requests
  for select to authenticated
  using (
    crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_visa_traveler_status_twin on public.crm_visa_traveler_status;
create policy crm_visa_traveler_status_twin on public.crm_visa_traveler_status
  for select to authenticated
  using (
    crm_private.spouse_shares_booking(booking_id)
    and exists (
      select 1
      from public.crm_bookings b
      where b.id = booking_id
        and b.visible_to_client
        and b.archived_at is null
    )
  );

drop policy if exists crm_travel_docs_family on public.crm_travel_documents;
create policy crm_travel_docs_family on public.crm_travel_documents
  for select to authenticated
  using (crm_private.sees_twin_trip(customer_id));

drop policy if exists crm_companions_family on public.crm_travel_companions;
create policy crm_companions_family on public.crm_travel_companions
  for select to authenticated
  using (crm_private.sees_twin_trip(customer_id));

-- Nature du voyageur : perso (famille) ou pro (société).
-- Null = À confirmer. Le lien (relationship) et la fidélité ne changent pas.
-- Le conjoint jumelé ne lit un accompagnant de l’autre fiche que s’il est perso.
-- Ses propres accompagnants restent lisibles, quel que soit travel_kind.
-- À JOUER À LA MAIN. Ne pas appliquer en production sans l’accord du propriétaire.

alter table public.crm_travel_companions
  add column if not exists travel_kind text;

alter table public.crm_travel_companions
  drop constraint if exists crm_travel_companions_travel_kind_check;

alter table public.crm_travel_companions
  add constraint crm_travel_companions_travel_kind_check
  check (travel_kind is null or travel_kind in ('pro', 'perso'));

comment on column public.crm_travel_companions.travel_kind is
  'pro = Pro · société ; perso = Perso · famille ; null = À confirmer. Distinct du lien et de la fidélité.';

create or replace function crm_private.twin_reads_companion(owner uuid, kind text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select crm_private.sees_twin_trip(owner)
    and kind = 'perso';
$$;

comment on function crm_private.twin_reads_companion(uuid, text) is
  'Vrai si la fiche connectée est jumelée avec le titulaire et si l’accompagnant est perso. Un accompagnant pro ou encore à confirmer reste fermé.';

revoke all on function crm_private.twin_reads_companion(uuid, text) from public, anon;
grant execute on function crm_private.twin_reads_companion(uuid, text) to authenticated;

drop policy if exists crm_companions_family on public.crm_travel_companions;
create policy crm_companions_family on public.crm_travel_companions
  for select to authenticated
  using (crm_private.twin_reads_companion(customer_id, travel_kind));

drop policy if exists crm_travel_docs_family on public.crm_travel_documents;
create policy crm_travel_docs_family on public.crm_travel_documents
  for select to authenticated
  using (
    crm_private.sees_twin_trip(customer_id)
    and (
      companion_id is null
      or exists (
        select 1
        from public.crm_travel_companions c
        where c.id = companion_id
          and c.customer_id = crm_travel_documents.customer_id
          and c.travel_kind = 'perso'
      )
    )
  );

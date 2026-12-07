-- Copie de details.review_findings pour les doutes de lecture.
-- Null sur les cartes anciennes : l’écran déduit alors le critère déjà stocké
-- (needs_review, review_reason, fichier, recherche web). Rien n’est réécrit.
-- Pas de numéro de passeport ni de carte.

alter table public.crm_booking_items
  add column if not exists review_findings jsonb;

comment on column public.crm_booking_items.review_findings is
  'Doutes structurés copiés depuis details.review_findings (raison, champs, source, action). Null si la carte n’en a pas.';

create or replace function public.crm_sync_review_findings()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.details is null or not (new.details ? 'review_findings') then
    new.review_findings := null;
  else
    new.review_findings := new.details -> 'review_findings';
  end if;
  return new;
end;
$$;

revoke all on function public.crm_sync_review_findings() from public;
revoke all on function public.crm_sync_review_findings() from anon;
revoke all on function public.crm_sync_review_findings() from authenticated;

drop trigger if exists crm_booking_items_review_findings on public.crm_booking_items;
create trigger crm_booking_items_review_findings
  before insert or update of details on public.crm_booking_items
  for each row
  execute function public.crm_sync_review_findings();

-- Identité d’un voyageur de dossier, même sans compagnon sur la fiche.
-- À jouer à la main. Cette migration ne part pas toute seule.
-- Aucun message n’est envoyé. Aucune donnée existante n’est réécrite.

alter table public.crm_booking_travelers
  add column if not exists usage_name text,
  add column if not exists birth_date date,
  add column if not exists place_of_birth text,
  add column if not exists sex text,
  add column if not exists nationality text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'crm_booking_travelers_sex_check'
  ) then
    alter table public.crm_booking_travelers
      add constraint crm_booking_travelers_sex_check
      check (sex is null or sex in ('M', 'F', 'X'));
  end if;
end $$;

comment on column public.crm_booking_travelers.usage_name is
  'Nom d’usage du voyageur sur ce séjour. Recopié sur le compagnon quand on le rattache.';

comment on column public.crm_booking_travelers.birth_date is
  'Naissance du voyageur sur ce séjour, y compris s’il n’est pas encore un compagnon.';

comment on column public.crm_booking_travelers.place_of_birth is
  'Lieu de naissance du voyageur sur ce séjour.';

comment on column public.crm_booking_travelers.sex is
  'M, F ou X. Vide si inconnu.';

comment on column public.crm_booking_travelers.nationality is
  'Nationalité ISO 2. Ce n’est pas le pays émetteur du passeport.';

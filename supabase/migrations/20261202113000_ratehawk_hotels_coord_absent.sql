-- Une colonne, comme pour Little Emperors : le marqueur dans raw était écrasé
-- (storedRaw ne le reprend pas) et réécrire le JSON faisait tomber le cron
-- sur un statement timeout. Le passage relisait alors les mêmes fiches.

alter table public.crm_ratehawk_hotels
  add column if not exists coord_absent boolean not null default false;

comment on column public.crm_ratehawk_hotels.coord_absent is
  'Vrai quand hotel_content_by_ids n’a pas de latitude. Le cron ne redemande pas cette fiche.';

-- Recopie d’éventuels points déjà dans raw, sans relire ETG.
update public.crm_ratehawk_hotels
set
  latitude = round((raw->>'latitude')::numeric, 6),
  longitude = round((raw->>'longitude')::numeric, 6)
where latitude is null
  and raw->>'latitude' is not null
  and raw->>'longitude' is not null
  and (raw->>'latitude')::numeric between -90 and 90
  and (raw->>'longitude')::numeric between -180 and 180;

drop index if exists public.crm_ratehawk_hotels_coord_missing_idx;
create index if not exists crm_ratehawk_hotels_coord_missing_idx
  on public.crm_ratehawk_hotels (hid)
  where latitude is null and coord_absent = false;

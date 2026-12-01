-- Le cron horaire des points Little Emperors saute une fiche déjà sans coordonnée.
-- À jouer à la main. Sans cette colonne, le passage ne lit rien.

alter table public.crm_le_hotels
  add column if not exists coord_absent boolean not null default false;

comment on column public.crm_le_hotels.coord_absent is
  'Vrai quand GET /v2/hotels/{id} n’a pas de latitude. Le cron ne redemande pas cette fiche.';

create index if not exists crm_le_hotels_coord_missing_idx
  on public.crm_le_hotels (le_hotel_id)
  where latitude is null and coord_absent = false;

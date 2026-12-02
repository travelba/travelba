-- Le cron de rattrapage GPS parcourt les hôtels sans latitude dans l’ordre des hid.
-- Sans cet index, le passage relit tout le début de la table déjà rempli et n’atteint plus l’API ETG.
-- Même idée que crm_le_hotels_coord_missing_idx.

create index if not exists crm_ratehawk_hotels_coord_missing_idx
  on public.crm_ratehawk_hotels (hid)
  where latitude is null;

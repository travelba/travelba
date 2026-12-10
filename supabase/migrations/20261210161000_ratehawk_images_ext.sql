-- Vague 2, catalogue RateHawk. Le JSON `raw` reste. Rien n’est détruit.
--
-- Mesure du 10 décembre 2026, lecture seule :
--   331 491 hôtels, environ 2,1 Go dans raw.
--   0 hôtel sans latitude (l’index partiel est vide).
--   66 886 hôtels ont images = [] : leurs photos sont encore dans raw.images_ext.
--
-- Cette migration n’écrit pas ces 66 886 lignes. Les copier d’un coup relirait
-- plusieurs centaines de Mo de JSON et chasserait les dossiers du cache.
-- Elle ajoute la colonne, l’index des lignes encore à copier, et une fonction
-- qui copie 200 fiches à la fois (environ 1 Mo de JSON, une courte transaction).
--
-- Bascule, sans couper le service :
--   1. Appliquer ce fichier. Quelques secondes. Le catalogue reste lisible.
--   2. Lancer `npx tsx scripts/backfill-ratehawk-images-ext.ts --ecrire`.
--      66 886 / 200 ≈ 335 lots. Prévoir 5 à 20 minutes. Chaque lot est indépendant :
--      on peut arrêter et reprendre. Le cron horaire (Paris, cdg1) avance aussi
--      de 200 fiches s’il reste du travail.
--   3. Déployer le code ensuite. Il lit `images` et `images_ext`, plus `raw`.
--
-- Retour arrière : le code peut relire raw. La colonne et la fonction peuvent
-- rester. Ne pas drop raw dans cette étape.

alter table public.crm_ratehawk_hotels
  add column if not exists images_ext jsonb;

comment on column public.crm_ratehawk_hotels.images_ext is
  'Photos ETG copiées depuis raw. Le chemin chaud ne lit plus raw. raw reste jusqu’à une copie vérifiée.';

comment on column public.crm_ratehawk_hotels.raw is
  'Conservé. Le chemin chaud (coordonnées, photos) ne le lit plus. Une table annexe pourra le recevoir plus tard, par lots, après comptage. Pas dans cette migration.';

-- Les points déjà extraits. L’index partiel est vide (0 ligne le 10 décembre 2026) : moins d’une seconde.
update public.crm_ratehawk_hotels
set
  latitude = round((raw->>'latitude')::numeric, 6),
  longitude = round((raw->>'longitude')::numeric, 6)
where latitude is null
  and coord_absent = false
  and raw->>'latitude' is not null
  and raw->>'longitude' is not null
  and (raw->>'latitude')::numeric between -90 and 90
  and (raw->>'longitude')::numeric between -180 and 180;

create index if not exists crm_ratehawk_hotels_images_pending_idx
  on public.crm_ratehawk_hotels (hid)
  where images = '[]'::jsonb and images_ext is null;

-- 200 fiches, verrou sauté si un lot est déjà en cours. 0 quand c’est fini.
create or replace function public.crm_ratehawk_copy_images_ext(batch_size integer default 200)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  copied integer;
begin
  with todo as (
    select hid
    from public.crm_ratehawk_hotels
    where images = '[]'::jsonb
      and images_ext is null
    order by hid
    limit least(greatest(coalesce(batch_size, 200), 0), 500)
    for update skip locked
  )
  update public.crm_ratehawk_hotels h
  set images_ext = case
    when jsonb_typeof(h.raw->'images_ext') = 'array' then h.raw->'images_ext'
    else '[]'::jsonb
  end
  from todo
  where h.hid = todo.hid;
  get diagnostics copied = row_count;
  return copied;
end;
$$;

revoke all on function public.crm_ratehawk_copy_images_ext(integer) from public, anon, authenticated;
grant execute on function public.crm_ratehawk_copy_images_ext(integer) to service_role;

comment on function public.crm_ratehawk_copy_images_ext(integer) is
  'Copie raw.images_ext vers la colonne, par petit lot. Ne supprime pas raw.';

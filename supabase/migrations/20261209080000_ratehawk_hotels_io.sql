-- À jouer à la main, une instruction à la fois, dans le SQL Editor.
-- Ne pas appliquer depuis l’application. Ne pas passer par `supabase db push` :
-- CREATE INDEX CONCURRENTLY et DROP INDEX CONCURRENTLY refusent une transaction.
-- Après exécution, enregistrer la version pour que la CLI ne rejoue pas le fichier :
--   insert into supabase_migrations.schema_migrations (version)
--   values ('20261209080000')
--   on conflict do nothing;
--
-- crm_ratehawk_hotels : 331 k lignes, environ 2,9 Go. Les upserts horaires
-- laissent des versions mortes. Le btree sur name ne sert pas à ilike '%mot%'
-- (1 parcours, 360 k entrées lues). region_idx n’a aucun parcours.
-- L’autovacuum actuel (scale_factor 0,2) attend ~66 k lignes mortes avant de
-- relire toute la table. 0,02 et un seuil de 5 000 rapprochent des passages plus courts.
-- raw n’est pas vidé : la fiche hôtel lit encore les photos et les textes dedans.

alter table public.crm_ratehawk_hotels
  add column if not exists content_hash text;

comment on column public.crm_ratehawk_hotels.content_hash is
  'Empreinte du contenu hors updated_at. Le cron compare avant d’écrire.';

alter table public.crm_ratehawk_hotels set (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_vacuum_threshold = 5000,
  autovacuum_analyze_scale_factor = 0.02,
  autovacuum_analyze_threshold = 5000
);

create index concurrently if not exists crm_ratehawk_hotels_name_trgm
  on public.crm_ratehawk_hotels using gin (name gin_trgm_ops);

drop index concurrently if exists public.crm_ratehawk_hotels_name_idx;
drop index concurrently if exists public.crm_ratehawk_hotels_region_idx;

-- 1 318 lectures séquentielles de crm_agency_alerts (kind + created_at), table petite.
-- Priorité basse, même passage manuel.
create index concurrently if not exists crm_agency_alerts_kind_created_idx
  on public.crm_agency_alerts (kind, created_at desc);

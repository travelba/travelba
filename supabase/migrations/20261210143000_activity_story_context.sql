-- Journal d’activité : contexte structuré, ajout seul.
-- À jouer à la main. Ne pas appliquer depuis un agent.
-- L’application écrit déjà le détail en français si la colonne n’est pas là.

alter table public.crm_customer_activity
  add column if not exists context jsonb not null default '{}'::jsonb;

comment on column public.crm_customer_activity.context is
  'Rôle, surface (espace client ou agence), appareil (mobile, ordinateur, tablette), champs avant/après, terme de recherche et nombre de résultats. Sans numéro de pièce, de carte, mot de passe, jeton ni IP.';

-- La fenêtre anti-doublon lit client + action + chemin + date.
create index if not exists crm_customer_activity_view_window_idx
  on public.crm_customer_activity (customer_id, action, path, created_at desc)
  where action in ('view', 'download');

comment on table public.crm_customer_activity is
  'Journal ajout seul. Conservation actuelle (crm_purge_operational_logs) : 12 mois, 24 mois pour la rubrique Hôtels. Proposition : garder 24 mois les consultations de pièces, les paiements et les connexions. Le journal chaîné de l’agence n’est pas purgé. L’IP du journal d’agence est une empreinte, pas une adresse.';

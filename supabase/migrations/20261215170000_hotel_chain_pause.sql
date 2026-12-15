-- Pause d’une ligne de chaîne hôtel. Le cron d’arrivée et le cron de paiement
-- s’arrêtent. Le statut et la carte restent. À jouer à la main.

alter table public.crm_hotel_arrivals
  add column if not exists chain_paused boolean not null default false;

comment on column public.crm_hotel_arrivals.chain_paused is
  'Vrai : ni demande de lien, ni paiement automatique. La carte Pliant ne change pas.';

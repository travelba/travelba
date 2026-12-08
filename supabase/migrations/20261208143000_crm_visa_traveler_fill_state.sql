-- État du remplissage ETA-IL par voyageur. Additive : une colonne nullable.
-- a_lancer : ajouté, portail pas encore ouvert.
-- en_cours : remplissage lancé.
-- pret : formulaire prêt, pas encore envoyé ni payé.
-- bloque : le remplissage n’a pas abouti.
-- À jouer à la main. Si la colonne manque, le CRM continue sans elle.

alter table public.crm_visa_traveler_status
  add column if not exists fill_state text;

alter table public.crm_visa_traveler_status
  drop constraint if exists crm_visa_traveler_status_fill_state_check;

alter table public.crm_visa_traveler_status
  add constraint crm_visa_traveler_status_fill_state_check check (
    fill_state is null or fill_state in ('a_lancer', 'en_cours', 'pret', 'bloque')
  );

comment on column public.crm_visa_traveler_status.fill_state is
  'Remplissage du portail pour ce voyageur. N’envoie pas le formulaire et ne paie pas.';

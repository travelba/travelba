-- Jetons /acces : plusieurs ouvertures dans les 30 jours.
-- used_at reste la première ouverture. open_count est le compte, plafonné à 5
-- par l’application. Une session déjà ouverte ne compte pas.
-- Un nouvel envoi ne révoque plus les jetons encore valables.
-- Additive. Sans cette colonne, le lien reste réutilisable jusqu’à expiration
-- ou révocation, sans plafond d’ouvertures.

alter table public.crm_access_resend_tokens
  add column if not exists open_count int not null default 0;

update public.crm_access_resend_tokens
  set open_count = 1
  where used_at is not null
    and open_count = 0;

comment on table public.crm_access_resend_tokens is
  'Jetons de renvoi d’accès (/acces/…). Empreinte seulement. 30 jours, plusieurs ouvertures, révocable. Un nouvel envoi laisse les jetons encore valables.';

comment on column public.crm_access_resend_tokens.used_at is
  'Première ouverture réussie. N’empêche pas une nouvelle ouverture dans le délai.';

comment on column public.crm_access_resend_tokens.open_count is
  'Ouvertures réussies. Au-delà de 5, le lien ne s’ouvre plus. Une session déjà ouverte ne compte pas.';

-- Dernier total annoncé au récapitulatif. Sert à reconfirmer si le prix bouge.
-- Ce n’est pas un paiement.

alter table public.crm_train_requests
  add column if not exists prix_annonce numeric(12, 2);

comment on column public.crm_train_requests.prix_annonce is
  'Total annoncé au client sur le récapitulatif. Si le prix bouge, on renvoie le récap. Pas un encaissement.';

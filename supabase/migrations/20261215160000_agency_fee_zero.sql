-- 0 = aucune commission sur le compte ou sur le dossier.
-- Null sur le dossier reste l’héritage (compte, sinon 10 %).
-- À jouer à la main. Sans elle, écrire 0.0000 est refusé par la contrainte.

alter table public.crm_customers
  drop constraint if exists crm_customers_agency_fee_rate_check;

alter table public.crm_customers
  add constraint crm_customers_agency_fee_rate_check
  check (agency_fee_rate is null or agency_fee_rate in (0.1000, 0.0750, 0.0500, 0.0000));

comment on column public.crm_customers.agency_fee_rate is
  'Taux de commission d’agence du compte. Null = 10 %. Choix : 0.1000, 0.0750, 0.0500, 0.0000 (aucune). Un dossier peut déroger. Pas d’écriture client.';

alter table public.crm_bookings
  drop constraint if exists crm_bookings_agency_fee_rate_check;

alter table public.crm_bookings
  add constraint crm_bookings_agency_fee_rate_check
  check (agency_fee_rate is null or agency_fee_rate in (0.1000, 0.0750, 0.0500, 0.0000));

comment on column public.crm_bookings.agency_fee_rate is
  'Dérogation du dossier. Null = taux du compte facturé, sinon 10 %. 0.0000 = aucune commission. Jamais montré au client.';

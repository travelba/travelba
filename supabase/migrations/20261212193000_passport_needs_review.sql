-- Passeport reçu par le Concierge, en attente de validation.
-- Il ne remplace pas un livret déjà valable. Additive. À jouer à la main.

alter table public.crm_travel_documents
  add column if not exists needs_review boolean not null default false,
  add column if not exists review_reason text;

comment on column public.crm_travel_documents.needs_review is
  'Photo reçue, pas encore validée par l’agence. Elle ne compte pas comme le passeport du voyageur.';

comment on column public.crm_travel_documents.review_reason is
  'Motif de la relecture, sans numéro de passeport.';

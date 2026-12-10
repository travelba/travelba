-- Lignes CRM qui ne partent pas vers MB3M (dossier, libellé, montant, raison).
-- À jouer à la main. Si la colonne manque, l’envoi continue : la liste reste dans la réponse.

alter table public.crm_mb3m_pieces
  add column if not exists mb3m_lignes_non_envoyees jsonb not null default '[]'::jsonb;

alter table public.crm_grouped_invoices
  add column if not exists mb3m_lignes_non_envoyees jsonb not null default '[]'::jsonb;

comment on column public.crm_mb3m_pieces.mb3m_lignes_non_envoyees is
  'Lignes CRM non envoyées : dossier, libellé, montant, raison. Vide quand le total envoyé égale le total CRM.';

comment on column public.crm_grouped_invoices.mb3m_lignes_non_envoyees is
  'Lignes CRM non envoyées : dossier, libellé, montant, raison. Vide quand le total envoyé égale le total CRM.';

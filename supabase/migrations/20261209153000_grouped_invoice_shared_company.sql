-- Facture groupée d’une société partagée.
-- company_id sur la facture : chaque admin la voit depuis sa fiche.
-- company_id sur le lien MB3M : un seul client pour la société, pas un fournisseur.
-- email sur la société : une adresse stable, vide tant que l’agence ne la saisit pas.
-- transaction_id des tranches SEPA : lisible par l’agence, pour ne pas déduire deux fois.
-- À jouer à la main. N’écrit aucune facture, aucun e-mail et aucun client.

alter table public.crm_companies
  add column if not exists email text;

comment on column public.crm_companies.email is
  'E-mail de facturation de la société partagée. Vide : la fiche liée la plus ancienne, la même pour chaque admin.';

grant select (email) on public.crm_companies to authenticated;

grant select (transaction_id) on public.crm_sepa_tranches to authenticated;

alter table public.crm_grouped_invoices
  add column if not exists company_id uuid references public.crm_companies (id) on delete set null;

comment on column public.crm_grouped_invoices.company_id is
  'Société partagée facturée. Null pour un particulier ou une société de fiche. Chaque admin de la société voit la facture.';

create index if not exists crm_grouped_invoices_company_idx
  on public.crm_grouped_invoices (company_id, created_at desc)
  where company_id is not null;

alter table public.crm_mb3m_parties
  add column if not exists company_id uuid references public.crm_companies (id) on delete set null;

comment on column public.crm_mb3m_parties.company_id is
  'Client MB3M unique de la société partagée. Pas un fournisseur.';

create unique index if not exists crm_mb3m_parties_shared_company_uidx
  on public.crm_mb3m_parties (company_id, realm)
  where company_id is not null;

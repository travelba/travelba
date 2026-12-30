-- Archive des passeports en trop : un livret actif par voyageur et par nationalité.
-- La ligne et le fichier restent. Null = actif. Aucune pièce existante n’est archivée ici.
-- À JOUER À LA MAIN. Ne pas appliquer en production sans l’accord du propriétaire.

alter table public.crm_travel_documents
  add column if not exists archived_at timestamptz;

comment on column public.crm_travel_documents.archived_at is
  'Passeport archivé : hors coffre, formulaires et espace client. La ligne et le fichier restent. Null = actif.';

create index if not exists crm_travel_documents_active_passport_idx
  on public.crm_travel_documents (customer_id, companion_id, nationality)
  where doc_type = 'passport' and archived_at is null;

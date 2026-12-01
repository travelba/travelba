-- Numéro d’essai d’une demande de train. La fiche client n’est pas modifiée.
-- Reprend aussi le bureau (pause, journal) si 20261127210000 n’est pas encore passé.

alter table public.crm_train_requests
  add column if not exists pause boolean not null default false,
  add column if not exists prise_en_main boolean not null default false,
  add column if not exists ia boolean,
  add column if not exists journal jsonb not null default '[]'::jsonb;

alter table public.crm_train_requests
  add column if not exists telephone_test text;

alter table public.crm_train_requests
  drop constraint if exists crm_train_requests_telephone_test_check;

alter table public.crm_train_requests
  add constraint crm_train_requests_telephone_test_check
  check (telephone_test is null or telephone_test ~ '^\+[1-9][0-9]{7,14}$');

comment on column public.crm_train_requests.telephone_test is
  'Si renseigné, tous les WhatsApp de cette demande partent vers ce numéro. La fiche client ne change pas.';

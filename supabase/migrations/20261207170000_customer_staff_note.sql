-- Note interne sur la fiche. « Client à vérifier » : ouverte depuis un mail de réservation sans client sûr.

alter table public.crm_customers
  add column if not exists staff_note text;

comment on column public.crm_customers.staff_note is
  'Note interne agence. « Client à vérifier » : fiche ouverte depuis un mail de réservation sans client sûr.';

-- Les billets déjà déposés deviennent visibles. Un masquage explicite ultérieur reste possible.
update public.crm_booking_documents
set visible_to_client = true
where visible_to_client is distinct from true
  and (
    kind in ('billet', 'billet de train', 'carte d''embarquement', 'carte d’embarquement')
    or file_name ~* '(billet|e-?ticket|boarding|embarquement|sncf|tgv)'
  );

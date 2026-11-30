-- Reprise du compte société partagé.
-- Ne pas lancer l’application sans l’accord du propriétaire.
-- La migration 20261130121500_shared_company.sql doit déjà être jouée.
-- Cette requête est un aperçu : aucune écriture, aucune fiche fusionnée.
-- JOHN DALIA (SIRET 530 495 233 00021) y apparaît avec le statut pret ou a_valider.
-- Après accord, et seulement alors, remplacer false par true dans un appel séparé :
--   select * from public.crm_shared_company_reprise(true);

select *
from public.crm_shared_company_reprise(false);

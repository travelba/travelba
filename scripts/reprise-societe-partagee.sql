-- Reprise du compte société partagé.
-- Ne pas lancer l’écriture sans l’accord du propriétaire.
-- Jouer d’abord 20261130121500_shared_company.sql (déjà en production,
-- version 20261130125923), puis 20261130150000_shared_company_reprise_siret.sql.
-- Sans cette seconde migration, crm_shared_company_reprise(true) crée une
-- société pour chaque SIRET. Ne pas l’appeler.
--
-- Aperçu, lecture seule, tous les SIRET (les autres restent a_valider) :
--   select * from public.crm_shared_company_reprise(false);
--
-- Écriture sans SIRET : refus, aucune société, aucune ligne modifiée :
--   select * from public.crm_shared_company_reprise(true);
--
-- Écriture, JOHN DALIA seulement (53049523300021), après accord :
--   select * from public.crm_shared_company_reprise(true, '53049523300021');
--
-- Cette requête est l’aperçu : aucune écriture, aucune fiche fusionnée.

select *
from public.crm_shared_company_reprise(false);

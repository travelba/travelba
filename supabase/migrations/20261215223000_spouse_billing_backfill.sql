-- Rattrapage des comptes liés déjà en place.
-- Pour chaque paire de crm_customer_twins, un champ vide d’un côté
-- et rempli de l’autre est recopié. Une valeur déjà remplie n’est pas écrasée.
-- L’échéancier SEPA (crm_sepa_schedules, crm_sepa_tranches) n’est pas touché.
-- Idempotent. À jouer à la main, avec 20261215220000. Pas en production sans accord.

-- Payeur : billing_parent_id. Null = vide.
update public.crm_customers as dest
set billing_parent_id = src.billing_parent_id
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_b
where dest.id = pair.customer_a
  and dest.billing_parent_id is null
  and src.billing_parent_id is not null;

update public.crm_customers as dest
set billing_parent_id = src.billing_parent_id
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_a
where dest.id = pair.customer_b
  and dest.billing_parent_id is null
  and src.billing_parent_id is not null;

-- Taux du compte. Null = vide (le défaut 10 % n’est pas une valeur saisie).
update public.crm_customers as dest
set agency_fee_rate = src.agency_fee_rate
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_b
where dest.id = pair.customer_a
  and dest.agency_fee_rate is null
  and src.agency_fee_rate is not null;

update public.crm_customers as dest
set agency_fee_rate = src.agency_fee_rate
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_a
where dest.id = pair.customer_b
  and dest.agency_fee_rate is null
  and src.agency_fee_rate is not null;

-- IBAN. Chaîne vide = vide. Un IBAN déjà présent, même différent, reste.
update public.crm_customers as dest
set iban = src.iban
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_b
where dest.id = pair.customer_a
  and nullif(btrim(coalesce(dest.iban, '')), '') is null
  and nullif(btrim(coalesce(src.iban, '')), '') is not null;

update public.crm_customers as dest
set iban = src.iban
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_a
where dest.id = pair.customer_b
  and nullif(btrim(coalesce(dest.iban, '')), '') is null
  and nullif(btrim(coalesce(src.iban, '')), '') is not null;

-- Société recopiée sur la fiche (recherche). Seulement les colonnes encore vides.
update public.crm_customers as dest
set
  company_name = case
    when nullif(btrim(coalesce(dest.company_name, '')), '') is null
      and nullif(btrim(coalesce(src.company_name, '')), '') is not null
    then src.company_name else dest.company_name end,
  siret = case
    when nullif(btrim(coalesce(dest.siret, '')), '') is null
      and nullif(btrim(coalesce(src.siret, '')), '') is not null
    then src.siret else dest.siret end,
  vat_number = case
    when nullif(btrim(coalesce(dest.vat_number, '')), '') is null
      and nullif(btrim(coalesce(src.vat_number, '')), '') is not null
    then src.vat_number else dest.vat_number end,
  billing_email = case
    when nullif(btrim(coalesce(dest.billing_email, '')), '') is null
      and nullif(btrim(coalesce(src.billing_email, '')), '') is not null
    then src.billing_email else dest.billing_email end,
  billing_address_line = case
    when nullif(btrim(coalesce(dest.billing_address_line, '')), '') is null
      and nullif(btrim(coalesce(src.billing_address_line, '')), '') is not null
    then src.billing_address_line else dest.billing_address_line end,
  billing_postal_code = case
    when nullif(btrim(coalesce(dest.billing_postal_code, '')), '') is null
      and nullif(btrim(coalesce(src.billing_postal_code, '')), '') is not null
    then src.billing_postal_code else dest.billing_postal_code end,
  billing_city = case
    when nullif(btrim(coalesce(dest.billing_city, '')), '') is null
      and nullif(btrim(coalesce(src.billing_city, '')), '') is not null
    then src.billing_city else dest.billing_city end,
  billing_country = case
    when nullif(btrim(coalesce(dest.billing_country, '')), '') is null
      and nullif(btrim(coalesce(src.billing_country, '')), '') is not null
    then src.billing_country else dest.billing_country end
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_b
where dest.id = pair.customer_a
  and (
    (nullif(btrim(coalesce(dest.company_name, '')), '') is null and nullif(btrim(coalesce(src.company_name, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.siret, '')), '') is null and nullif(btrim(coalesce(src.siret, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.vat_number, '')), '') is null and nullif(btrim(coalesce(src.vat_number, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_email, '')), '') is null and nullif(btrim(coalesce(src.billing_email, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_address_line, '')), '') is null and nullif(btrim(coalesce(src.billing_address_line, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_postal_code, '')), '') is null and nullif(btrim(coalesce(src.billing_postal_code, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_city, '')), '') is null and nullif(btrim(coalesce(src.billing_city, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_country, '')), '') is null and nullif(btrim(coalesce(src.billing_country, '')), '') is not null)
  );

update public.crm_customers as dest
set
  company_name = case
    when nullif(btrim(coalesce(dest.company_name, '')), '') is null
      and nullif(btrim(coalesce(src.company_name, '')), '') is not null
    then src.company_name else dest.company_name end,
  siret = case
    when nullif(btrim(coalesce(dest.siret, '')), '') is null
      and nullif(btrim(coalesce(src.siret, '')), '') is not null
    then src.siret else dest.siret end,
  vat_number = case
    when nullif(btrim(coalesce(dest.vat_number, '')), '') is null
      and nullif(btrim(coalesce(src.vat_number, '')), '') is not null
    then src.vat_number else dest.vat_number end,
  billing_email = case
    when nullif(btrim(coalesce(dest.billing_email, '')), '') is null
      and nullif(btrim(coalesce(src.billing_email, '')), '') is not null
    then src.billing_email else dest.billing_email end,
  billing_address_line = case
    when nullif(btrim(coalesce(dest.billing_address_line, '')), '') is null
      and nullif(btrim(coalesce(src.billing_address_line, '')), '') is not null
    then src.billing_address_line else dest.billing_address_line end,
  billing_postal_code = case
    when nullif(btrim(coalesce(dest.billing_postal_code, '')), '') is null
      and nullif(btrim(coalesce(src.billing_postal_code, '')), '') is not null
    then src.billing_postal_code else dest.billing_postal_code end,
  billing_city = case
    when nullif(btrim(coalesce(dest.billing_city, '')), '') is null
      and nullif(btrim(coalesce(src.billing_city, '')), '') is not null
    then src.billing_city else dest.billing_city end,
  billing_country = case
    when nullif(btrim(coalesce(dest.billing_country, '')), '') is null
      and nullif(btrim(coalesce(src.billing_country, '')), '') is not null
    then src.billing_country else dest.billing_country end
from public.crm_customer_twins as pair
join public.crm_customers as src on src.id = pair.customer_a
where dest.id = pair.customer_b
  and (
    (nullif(btrim(coalesce(dest.company_name, '')), '') is null and nullif(btrim(coalesce(src.company_name, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.siret, '')), '') is null and nullif(btrim(coalesce(src.siret, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.vat_number, '')), '') is null and nullif(btrim(coalesce(src.vat_number, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_email, '')), '') is null and nullif(btrim(coalesce(src.billing_email, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_address_line, '')), '') is null and nullif(btrim(coalesce(src.billing_address_line, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_postal_code, '')), '') is null and nullif(btrim(coalesce(src.billing_postal_code, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_city, '')), '') is null and nullif(btrim(coalesce(src.billing_city, '')), '') is not null)
    or (nullif(btrim(coalesce(dest.billing_country, '')), '') is null and nullif(btrim(coalesce(src.billing_country, '')), '') is not null)
  );

-- Lignes de sociétés : seulement si la fiche d’arrivée n’en a aucune.
-- Les deux côtés déjà remplis, même différemment, ne sont pas réécrits.
insert into public.crm_billing_companies (
  customer_id,
  company_name,
  siret,
  vat_number,
  registration_number,
  billing_email,
  billing_address_line,
  billing_postal_code,
  billing_city,
  billing_country,
  sort_order,
  funding,
  shared_company_id
)
select
  link.dest_id,
  src.company_name,
  src.siret,
  src.vat_number,
  src.registration_number,
  src.billing_email,
  src.billing_address_line,
  src.billing_postal_code,
  src.billing_city,
  src.billing_country,
  src.sort_order,
  src.funding,
  src.shared_company_id
from (
  select customer_a as dest_id, customer_b as src_id from public.crm_customer_twins
  union all
  select customer_b, customer_a from public.crm_customer_twins
) as link
join public.crm_billing_companies as src on src.customer_id = link.src_id
where not exists (
  select 1 from public.crm_billing_companies as dest where dest.customer_id = link.dest_id
);

-- Zéro frais est un booléen obligatoire, faux par défaut.
-- Il n’a pas d’état vide : une différence vrai / faux n’est pas écrasée.
-- Le rôle société (particulier, admin, membre) n’est pas un champ vide non plus.
-- Aucune écriture sur crm_sepa_schedules ni crm_sepa_tranches.

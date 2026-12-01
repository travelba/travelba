-- Lien entre le même hôtel chez deux fournisseurs.
-- Une ligne est une paire ordonnée (supplier_a < supplier_b). Expedia, GIATA
-- ou Vervotech s’ajoutent sans changer la forme : le code externe est facultatif.
-- Les chambres ne sont pas ici. Chaque fournisseur garde ses noms de chambre.
-- À jouer à la main.

alter table public.crm_le_hotels
  add column if not exists latitude double precision,
  add column if not exists longitude double precision;

alter table public.crm_ratehawk_hotels
  add column if not exists latitude double precision,
  add column if not exists longitude double precision;

alter table public.crm_le_hotels drop constraint if exists crm_le_hotels_coords_check;
alter table public.crm_le_hotels
  add constraint crm_le_hotels_coords_check check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180)
  );

alter table public.crm_ratehawk_hotels drop constraint if exists crm_ratehawk_hotels_coords_check;
alter table public.crm_ratehawk_hotels
  add constraint crm_ratehawk_hotels_coords_check check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180)
  );

create index if not exists crm_le_hotels_city_idx on public.crm_le_hotels (city);

create table if not exists public.crm_hotel_links (
  id uuid primary key default gen_random_uuid(),
  supplier_a text not null,
  supplier_hotel_id_a text not null,
  supplier_b text not null,
  supplier_hotel_id_b text not null,
  match_score numeric(5, 2) not null,
  match_method text not null,
  status text not null,
  mapping_provider text,
  external_mapping_code text,
  reviewed_by uuid references public.crm_staff (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_hotel_links_supplier_order check (supplier_a < supplier_b),
  constraint crm_hotel_links_supplier_a_check check (supplier_a ~ '^[a-z][a-z0-9_]{1,31}$'),
  constraint crm_hotel_links_supplier_b_check check (supplier_b ~ '^[a-z][a-z0-9_]{1,31}$'),
  constraint crm_hotel_links_id_a_check check (char_length(supplier_hotel_id_a) between 1 and 80),
  constraint crm_hotel_links_id_b_check check (char_length(supplier_hotel_id_b) between 1 and 80),
  constraint crm_hotel_links_score_check check (match_score >= 0 and match_score <= 100),
  constraint crm_hotel_links_method_check check (match_method in ('name_city', 'name_city_gps', 'manual', 'mapping_code')),
  constraint crm_hotel_links_status_check check (status in ('auto', 'pending_review', 'confirmed', 'rejected')),
  constraint crm_hotel_links_mapping_provider_check check (
    mapping_provider is null or mapping_provider ~ '^[a-z][a-z0-9_]{1,31}$'
  ),
  constraint crm_hotel_links_mapping_code_check check (
    external_mapping_code is null or char_length(external_mapping_code) between 1 and 80
  ),
  constraint crm_hotel_links_pair_key unique (supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b)
);

create index if not exists crm_hotel_links_status_idx
  on public.crm_hotel_links (status, match_score desc);

comment on table public.crm_hotel_links is
  'Même hôtel chez deux fournisseurs. auto est un rapprochement sûr. pending_review attend l’agence. confirmed et rejected ne sont pas réécrits par le job. Les chambres restent chez chaque fournisseur.';

comment on column public.crm_hotel_links.mapping_provider is
  'Fournisseur de correspondance externe, plus tard : giata ou vervotech. Vide tant qu’aucun code n’est posé.';

comment on column public.crm_hotel_links.external_mapping_code is
  'Code GIATA, Vervotech ou autre. Facultatif. Ne remplace pas les identifiants fournisseur.';

drop trigger if exists trg_crm_hotel_links_updated on public.crm_hotel_links;
create trigger trg_crm_hotel_links_updated
  before update on public.crm_hotel_links
  for each row execute function public.crm_set_updated_at();

alter table public.crm_hotel_links enable row level security;

revoke all on table public.crm_hotel_links from public, anon, authenticated;
grant select on table public.crm_hotel_links to authenticated;
grant all on table public.crm_hotel_links to service_role;

drop policy if exists crm_hotel_links_staff on public.crm_hotel_links;
create policy crm_hotel_links_staff on public.crm_hotel_links
  for select to authenticated
  using (crm_private.is_staff());

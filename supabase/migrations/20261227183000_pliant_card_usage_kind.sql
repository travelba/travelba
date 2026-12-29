-- Intention d’une carte Pliant de dossier : prestation (coût) ou extra (dépense à valider).
-- Additive et rétrocompatible : les cartes déjà émises restent des prestations.
-- À jouer à la main. L’application retombe sur prestation si les colonnes manquent.

alter table public.crm_booking_cards
  add column if not exists usage_kind text not null default 'prestation';

alter table public.crm_booking_cards
  add column if not exists booking_item_id uuid references public.crm_booking_items (id) on delete set null;

alter table public.crm_booking_cards
  drop constraint if exists crm_booking_cards_usage_kind_check;

alter table public.crm_booking_cards
  add constraint crm_booking_cards_usage_kind_check
  check (usage_kind in ('prestation', 'extra'));

alter table public.crm_pliant_cards
  add column if not exists usage_kind text not null default 'prestation';

alter table public.crm_pliant_cards
  add column if not exists booking_item_id uuid references public.crm_booking_items (id) on delete set null;

alter table public.crm_pliant_cards
  drop constraint if exists crm_pliant_cards_usage_kind_check;

alter table public.crm_pliant_cards
  add constraint crm_pliant_cards_usage_kind_check
  check (usage_kind in ('prestation', 'extra'));

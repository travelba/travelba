-- Garde-fou : une même réservation d’hôtel facturée deux fois, y compris entre dossiers.
-- Vols et trains ne sont pas concernés : un même PNR peut être réparti par passager.
-- Ne bloque que les nouvelles écritures qui créent ou activent un doublon facturé.
-- Les doublons déjà en base restent modifiables. Contournement : details.force_billed_duplicate = true.
-- À jouer à la main. Aucune ligne existante n’est réécrite.

create or replace function public.crm_card_billed_mode(details jsonb, price_mode text, amount numeric)
returns text
language sql
immutable
as $$
  select case
    when details->>'price_mode' in ('avec', 'sans') then details->>'price_mode'
    when price_mode in ('avec', 'sans') then price_mode
    when coalesce(amount, 0) <> 0 then 'avec'
    else 'sans'
  end;
$$;

create or replace function public.crm_hotel_ref_tokens(confirmation_ref text)
returns text[]
language sql
immutable
as $$
  select coalesce(array_agg(distinct token), '{}')
  from (
    select upper(regexp_replace(part, '[^A-Za-z0-9]', '', 'g')) as token
    from regexp_split_to_table(coalesce(confirmation_ref, ''), '[;,/|]+') as part
  ) tokens
  where length(token) >= 5
    and token not in ('CONFIRMATION', 'BOOKING', 'RESERVATION', 'REFERENCE', 'CONFIRME', 'CONFIRMED');
$$;

create index if not exists crm_booking_items_hotel_ref_tokens_idx
  on public.crm_booking_items
  using gin (public.crm_hotel_ref_tokens(confirmation_ref))
  where kind = 'hotel';

create or replace function public.crm_hotel_nights_overlap(
  start_a timestamptz,
  end_a timestamptz,
  start_b timestamptz,
  end_b timestamptz
)
returns boolean
language sql
immutable
as $$
  select case
    when start_a is null or start_b is null then false
    else start_a::date < coalesce(end_b::date, (start_b::date + 1))
     and start_b::date < coalesce(end_a::date, (start_a::date + 1))
     and start_a::date <> coalesce(end_b::date, start_b::date)
     and start_b::date <> coalesce(end_a::date, start_a::date)
  end;
$$;

create or replace function public.crm_booking_cards_are_billed(booking public.crm_bookings)
returns boolean
language sql
stable
as $$
  select booking.status is distinct from 'cancelled'
    and booking.archived_at is null
    and coalesce(booking.price_mode, 'cartes') <> 'forfait'
    and coalesce(booking.client_settles_stay, false) = false;
$$;

create or replace function public.crm_guard_billed_card_duplicate()
returns trigger
language plpgsql
as $$
declare
  billed boolean;
  was_billed boolean;
  tokens text[];
  hit uuid;
  dossier text;
  booking public.crm_bookings;
begin
  if new.kind is distinct from 'hotel' then
    return new;
  end if;
  if coalesce(new.lifecycle, 'active') <> 'active' or new.superseded_by is not null then
    return new;
  end if;
  if coalesce(new.details->>'force_billed_duplicate', '') = 'true' then
    return new;
  end if;
  select * into booking from public.crm_bookings where id = new.booking_id;
  if booking.id is null or not public.crm_booking_cards_are_billed(booking) then
    return new;
  end if;
  billed := public.crm_card_billed_mode(new.details, new.price_mode, new.amount) = 'avec'
    and coalesce(new.amount, 0) > 0;
  if not billed then
    return new;
  end if;
  if new.start_at is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.booking_id is distinct from new.booking_id
      and old.kind is not distinct from new.kind
      and old.confirmation_ref is not distinct from new.confirmation_ref
      and old.start_at is not distinct from new.start_at
      and old.end_at is not distinct from new.end_at
      and old.amount is not distinct from new.amount
      and old.details is not distinct from new.details
      and old.price_mode is not distinct from new.price_mode
      and old.lifecycle is not distinct from new.lifecycle
    then
      return new;
    end if;
    was_billed := public.crm_card_billed_mode(old.details, old.price_mode, old.amount) = 'avec'
      and coalesce(old.amount, 0) > 0
      and coalesce(old.lifecycle, 'active') = 'active'
      and old.superseded_by is null;
    if was_billed
      and old.kind is not distinct from new.kind
      and old.confirmation_ref is not distinct from new.confirmation_ref
      and old.start_at is not distinct from new.start_at
      and old.end_at is not distinct from new.end_at
      and public.crm_card_billed_mode(old.details, old.price_mode, old.amount)
        is not distinct from public.crm_card_billed_mode(new.details, new.price_mode, new.amount)
    then
      return new;
    end if;
    if was_billed and old.start_at is not null then
      if exists (
        select 1
        from public.crm_booking_items prior
        join public.crm_bookings prior_booking on prior_booking.id = prior.booking_id
        where prior.id is distinct from old.id
          and prior.kind = 'hotel'
          and coalesce(prior.lifecycle, 'active') = 'active'
          and prior.superseded_by is null
          and public.crm_booking_cards_are_billed(prior_booking)
          and public.crm_card_billed_mode(prior.details, prior.price_mode, prior.amount) = 'avec'
          and coalesce(prior.amount, 0) > 0
          and prior.start_at is not null
          and public.crm_hotel_ref_tokens(prior.confirmation_ref) && public.crm_hotel_ref_tokens(old.confirmation_ref)
          and prior.start_at::date = old.start_at::date
          and coalesce(prior.end_at::date, prior.start_at::date) = coalesce(old.end_at::date, old.start_at::date)
      ) then
        return new;
      end if;
    end if;
  end if;
  tokens := public.crm_hotel_ref_tokens(new.confirmation_ref);
  if tokens is null or array_length(tokens, 1) is null then
    return new;
  end if;
  select other.id, other_booking.reference
    into hit, dossier
  from public.crm_booking_items other
  join public.crm_bookings other_booking on other_booking.id = other.booking_id
  where other.id is distinct from new.id
    and other.kind = 'hotel'
    and coalesce(other.lifecycle, 'active') = 'active'
    and other.superseded_by is null
    and public.crm_booking_cards_are_billed(other_booking)
    and public.crm_card_billed_mode(other.details, other.price_mode, other.amount) = 'avec'
    and coalesce(other.amount, 0) > 0
    and other.start_at is not null
    and new.end_at is not null
    and other.end_at is not null
    and other.start_at::date = new.start_at::date
    and other.end_at::date = new.end_at::date
    and public.crm_hotel_ref_tokens(other.confirmation_ref) && tokens
  limit 1;
  if hit is not null then
    raise exception 'Cette réservation d’hôtel est déjà facturée sur % (carte %). Forcez seulement s’il s’agit d’une autre chambre.', dossier, hit
      using errcode = 'TBD01';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_crm_guard_billed_card_duplicate on public.crm_booking_items;
create trigger trg_crm_guard_billed_card_duplicate
before insert or update of kind, confirmation_ref, start_at, end_at, amount, details, price_mode, lifecycle, superseded_by, booking_id
on public.crm_booking_items
for each row
execute function public.crm_guard_billed_card_duplicate();

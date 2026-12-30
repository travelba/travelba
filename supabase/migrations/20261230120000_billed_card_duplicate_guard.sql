-- Garde-fou : une même réservation facturée deux fois, y compris entre dossiers.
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

create or replace function public.crm_card_ref_tokens(confirmation_ref text, details jsonb)
returns text[]
language sql
immutable
as $$
  select coalesce(array_agg(distinct token), '{}')
  from (
    select upper(regexp_replace(part, '[^A-Za-z0-9]', '', 'g')) as token
    from regexp_split_to_table(coalesce(confirmation_ref, '') || ' ' || coalesce(details->>'pnr', ''), '[;,\s/|]+') as part
  ) tokens
  where length(token) >= 5;
$$;

create or replace function public.crm_card_same_stay(
  kind text,
  start_a timestamptz,
  end_a timestamptz,
  details_a jsonb,
  start_b timestamptz,
  end_b timestamptz,
  details_b jsonb
)
returns boolean
language plpgsql
immutable
as $$
declare
  day_a date := start_a::date;
  day_b date := start_b::date;
  end_day_a date := coalesce(end_a::date, day_a);
  end_day_b date := coalesce(end_b::date, day_b);
  flight_a text := upper(regexp_replace(coalesce(details_a->>'flight_number', ''), '[^A-Za-z0-9]', '', 'g'));
  flight_b text := upper(regexp_replace(coalesce(details_b->>'flight_number', ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if kind = 'hotel' then
    if day_a is null or day_b is null then
      return true;
    end if;
    return day_a <= end_day_b and day_b <= end_day_a;
  end if;
  if kind = 'flight' then
    if day_a is null or day_b is null or day_a <> day_b then
      return false;
    end if;
    if flight_a = '' or flight_b = '' then
      return true;
    end if;
    return flight_a = flight_b
      or regexp_replace(flight_a, '^[A-Z]+', '') = regexp_replace(flight_b, '^[A-Z]+', '');
  end if;
  if kind = 'rail' then
    if day_a is null or day_b is null then
      return true;
    end if;
    return day_a = day_b;
  end if;
  if day_a is not null and day_b is not null then
    return day_a = day_b;
  end if;
  return true;
end;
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
begin
  if coalesce(new.lifecycle, 'active') <> 'active' then
    return new;
  end if;
  if new.kind in ('fee', 'expense', 'chauffeur', 'greeter', 'visa', 'checkin') then
    return new;
  end if;
  if coalesce(new.details->>'force_billed_duplicate', '') = 'true' then
    return new;
  end if;
  billed := public.crm_card_billed_mode(new.details, new.price_mode, new.amount) = 'avec'
    and coalesce(new.amount, 0) > 0;
  if not billed then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    was_billed := public.crm_card_billed_mode(old.details, old.price_mode, old.amount) = 'avec'
      and coalesce(old.amount, 0) > 0
      and coalesce(old.lifecycle, 'active') = 'active';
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
  end if;
  tokens := public.crm_card_ref_tokens(new.confirmation_ref, new.details);
  if tokens is null or array_length(tokens, 1) is null then
    return new;
  end if;
  select other.id into hit
  from public.crm_booking_items other
  where other.id is distinct from new.id
    and coalesce(other.lifecycle, 'active') = 'active'
    and other.kind = new.kind
    and public.crm_card_billed_mode(other.details, other.price_mode, other.amount) = 'avec'
    and coalesce(other.amount, 0) > 0
    and public.crm_card_ref_tokens(other.confirmation_ref, other.details) && tokens
    and public.crm_card_same_stay(
      new.kind,
      other.start_at,
      other.end_at,
      other.details,
      new.start_at,
      new.end_at,
      new.details
    )
  limit 1;
  if hit is not null then
    raise exception 'Cette réservation est déjà facturée sur la carte %.', hit
      using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_crm_guard_billed_card_duplicate on public.crm_booking_items;
create trigger trg_crm_guard_billed_card_duplicate
before insert or update of kind, confirmation_ref, start_at, end_at, amount, details, price_mode, lifecycle
on public.crm_booking_items
for each row
execute function public.crm_guard_billed_card_duplicate();

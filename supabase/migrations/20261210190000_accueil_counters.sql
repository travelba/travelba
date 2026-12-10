-- Compteurs du menu et du bloc À faire, en deux lectures au lieu d’une chaîne.
-- Ne compte pas les mails de la file ni les messages WhatsApp : le regroupement reste dans l’application.
-- Tant que cette migration n’est pas appliquée, l’application reprend les lectures d’aujourd’hui.

create or replace function public.crm_admin_counters(today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' and not crm_private.is_staff() then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'revolut', (
      select count(*) from public.crm_revolut_transactions
      where status = 'unmatched' and direction = 'credit'
    ),
    'stripe', (
      select count(*) from public.crm_stripe_transactions
      where status = 'unmatched' and direction = 'credit'
    ),
    'le', (
      select count(*) from public.crm_le_bookings where status = 'unmatched'
    ),
    'pieces', (
      select count(*) from public.crm_travel_documents
      where expires_on is not null
        and expires_on >= today
        and expires_on <= today + 90
    ),
    'pliant_costs', (
      select count(*) from public.crm_pliant_transactions
      where match_status = 'unmatched'
        and status in ('BOOKED', 'CONFIRMED')
        and type in ('PURCHASE', 'CASH_WITHDRAWAL', 'REFUND', 'CHARGEBACK')
    ),
    'revolut_debits', (
      select count(*) from public.crm_revolut_transactions
      where status = 'unmatched' and direction = 'debit'
    ),
    'messages', (
      select count(*) from public.crm_app_threads where agency_unread > 0
    ),
    'whatsapp_open', (
      select count(*) from public.crm_whatsapp_requests where status = 'open'
    )
  );
end;
$$;

revoke all on function public.crm_admin_counters(date) from public, anon;
grant execute on function public.crm_admin_counters(date) to authenticated, service_role;

comment on function public.crm_admin_counters(date) is
  'Compteurs du menu et de l’accueil, une lecture. Les mails et le WhatsApp restent groupés dans l’application.';

-- Le bureau hôtel du compteur, une lecture. Le classement (paiement, réponse) reste dans l’application.
create or replace function public.crm_hotel_desk_bundle(today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if auth.role() is distinct from 'service_role' and not crm_private.is_staff() then
    return '{}'::jsonb;
  end if;

  with midnight as (
    select (today::timestamp at time zone 'Europe/Paris') as start_at
  ),
  active_dated as (
    select i.id
    from public.crm_booking_items i, midnight m
    where i.kind = 'hotel' and i.end_at >= m.start_at
  ),
  active_open as (
    select i.id
    from public.crm_booking_items i
    join public.crm_bookings b on b.id = i.booking_id
    where i.kind = 'hotel'
      and i.end_at is null
      and (b.end_date is null or b.end_date >= today)
  ),
  hinted as (
    select booking_item_id as id
    from (
      select booking_item_id
      from public.crm_hotel_thread_messages
      where direction = 'in'
        and booking_item_id is not null
        and (
          link is not null
          or body ilike '%payment link%'
          or body ilike '%lien de paiement%'
          or body ilike '%secure link%'
          or body ilike '%prepay%'
          or body ilike '%pre-authori%'
          or body ilike '%préautor%'
          or body ilike '%virtual card%'
          or body ilike '%carte virtuelle%'
          or body ilike '%invoice%'
          or body ilike '%proforma%'
          or body ilike '%facture%'
          or body ilike '%virement%'
        )
      order by received_at desc
      limit 80
    ) messages
    union
    select booking_item_id
    from (
      select booking_item_id
      from public.crm_hotel_requests
      where kind = 'payment_link'
        and status in ('sent', 'follow_up', 'replied')
        and booking_item_id is not null
      order by updated_at desc
      limit 80
    ) letters
  ),
  ended as (
    select i.id
    from public.crm_booking_items i
    join hinted h on h.id = i.id
    left join public.crm_bookings b on b.id = i.booking_id
    cross join midnight m
    where i.kind = 'hotel'
      and (
        (i.end_at is not null and i.end_at < m.start_at)
        or (i.end_at is null and b.end_date is not null and b.end_date < today)
      )
  ),
  ids as (
    select id from active_dated
    union
    select id from active_open
    union
    select id from ended
  ),
  requests as (
    select r.*
    from public.crm_hotel_requests r
    join ids on ids.id = r.booking_item_id
    where r.status in ('sent', 'follow_up', 'replied')
  ),
  used_items as (
    select distinct booking_item_id as id from requests where booking_item_id is not null
  ),
  used_bookings as (
    select distinct booking_id as id from requests where booking_id is not null
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'booking_id', i.booking_id, 'title', i.title, 'details', i.details,
        'lifecycle', i.lifecycle, 'start_at', i.start_at, 'end_at', i.end_at
      ))
      from public.crm_booking_items i
      join used_items u on u.id = i.id
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'booking_id', r.booking_id, 'booking_item_id', r.booking_item_id,
        'kind', r.kind, 'status', r.status, 'sent_at', r.sent_at,
        'last_follow_up_at', r.last_follow_up_at, 'replied_at', r.replied_at,
        'reply_body', r.reply_body, 'follow_up_count', r.follow_up_count,
        'classified_at', r.classified_at
      ))
      from requests r
    ), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'request_id', m.request_id, 'booking_item_id', m.booking_item_id,
        'body', m.body, 'received_at', m.received_at, 'direction', m.direction,
        'counts_as_reply', m.counts_as_reply, 'link', m.link, 'from_email', m.from_email
      ))
      from public.crm_hotel_thread_messages m
      join used_items u on u.id = m.booking_item_id
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'reference', b.reference, 'status', b.status, 'end_date', b.end_date,
        'archived_at', b.archived_at, 'customer_id', b.customer_id
      ))
      from public.crm_bookings b
      join used_bookings u on u.id = b.id
    ), '[]'::jsonb),
    'customers', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'first_name', c.first_name, 'last_name', c.last_name))
      from public.crm_customers c
      where c.id in (
        select b.customer_id from public.crm_bookings b join used_bookings u on u.id = b.id where b.customer_id is not null
      )
    ), '[]'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', card.id, 'booking_id', card.booking_id, 'pliant_card_id', card.pliant_card_id,
        'label', card.label, 'last4', card.last4, 'limit_cents', card.limit_cents,
        'currency', card.currency, 'status', card.status, 'created_at', card.created_at
      ))
      from public.crm_booking_cards card
      join used_bookings u on u.id = card.booking_id
    ), '[]'::jsonb),
    'arrivals', coalesce((
      select jsonb_agg(jsonb_build_object('booking_item_id', a.booking_item_id, 'pliant_card_id', a.pliant_card_id))
      from public.crm_hotel_arrivals a
      join used_items u on u.id = a.booking_item_id
    ), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'booking_item_id', l.booking_item_id, 'hotel_request_id', l.hotel_request_id, 'pliant_card_id', l.pliant_card_id
      ))
      from public.crm_card_links l
      where l.source = 'pliant'
        and (l.booking_item_id in (select id from used_items) or l.hotel_request_id in (select id from requests))
    ), '[]'::jsonb),
    'costs', coalesce((
      select jsonb_agg(jsonb_build_object('booking_item_id', cost.booking_item_id, 'source_id', cost.source_id))
      from public.crm_trip_costs cost
      join used_items u on u.id = cost.booking_item_id
      where cost.source = 'pliant'
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', tx.id, 'card_id', tx.card_id, 'status', tx.status, 'type', tx.type,
        'billing_cents', tx.billing_cents, 'billing_currency', tx.billing_currency, 'booked_at', tx.booked_at
      ))
      from public.crm_pliant_transactions tx
      where tx.card_id::text in (
        select a.pliant_card_id from public.crm_hotel_arrivals a join used_items u on u.id = a.booking_item_id where a.pliant_card_id is not null
        union
        select l.pliant_card_id from public.crm_card_links l
        where l.source = 'pliant' and l.pliant_card_id is not null
          and (l.booking_item_id in (select id from used_items) or l.hotel_request_id in (select id from requests))
      )
      or tx.id::text in (
        select cost.source_id from public.crm_trip_costs cost
        join used_items u on u.id = cost.booking_item_id
        where cost.source = 'pliant' and cost.source_id is not null
      )
    ), '[]'::jsonb)
  )
  into result;

  return result;
end;
$$;

revoke all on function public.crm_hotel_desk_bundle(date) from public, anon;
grant execute on function public.crm_hotel_desk_bundle(date) to authenticated, service_role;

comment on function public.crm_hotel_desk_bundle(date) is
  'Pièces du compteur hôtel, une lecture. Le classement reste dans l’application. raw n’est pas lu.';

-- La confirmation autonome et les étapes de la chaîne restent dans le suivi
-- Hôtels (24 mois), comme les autres gestes de la rubrique. Même fonction,
-- deux actions de plus. Rien d’autre ne change. À jouer à la main.
-- Même liste que HOTEL_ACTIVITY_ACTIONS (lib/crm/hotel-activity.ts).

create or replace function public.crm_purge_operational_logs()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  audit_cut timestamptz := now() - interval '12 months';
  email_cut timestamptz := now() - interval '6 months';
  activity_cut timestamptz := now() - interval '12 months';
  hotel_cut timestamptz := now() - interval '24 months';
  hotel_actions text[] := array[
    'hotel_search',
    'hotel_suggest',
    'hotel_view',
    'hotel_room',
    'hotel_sort',
    'hotel_page',
    'hotel_filter',
    'hotel_request',
    'hotel_booked',
    'hotel_chain',
    'hotel_error'
  ];
  batch int := 2000;
  rounds int;
  n int;
  n_audit int := 0;
  n_email int := 0;
  n_activity int := 0;
  n_hotel int := 0;
begin
  perform set_config('statement_timeout', '3min', true);

  for rounds in 1..20 loop
    delete from public.crm_audit_events
    where id in (
      select id
      from public.crm_audit_events
      where created_at < audit_cut
      order by created_at
      limit batch
    );
    get diagnostics n = row_count;
    n_audit := n_audit + n;
    exit when n = 0;
  end loop;

  for rounds in 1..20 loop
    update public.crm_email_ingest
    set
      body_html = null,
      body_text = null,
      extract = null,
      field_quotes = '[]'::jsonb,
      attachments = '[]'::jsonb,
      candidates = '[]'::jsonb,
      warnings = '[]'::jsonb
    where id in (
      select id
      from public.crm_email_ingest
      where status in ('attached', 'refused', 'ignored', 'grouped')
        and coalesce(received_at, created_at) < email_cut
        and (
          body_html is not null
          or body_text is not null
          or extract is not null
          or field_quotes is distinct from '[]'::jsonb
          or attachments is distinct from '[]'::jsonb
          or candidates is distinct from '[]'::jsonb
          or warnings is distinct from '[]'::jsonb
        )
      order by coalesce(received_at, created_at)
      limit batch
    );
    get diagnostics n = row_count;
    n_email := n_email + n;
    exit when n = 0;
  end loop;

  for rounds in 1..20 loop
    delete from public.crm_customer_activity
    where id in (
      select id
      from public.crm_customer_activity
      where created_at < activity_cut
        and not (
          action = any (hotel_actions)
          or (
            action = 'view'
            and regexp_replace(split_part(coalesce(path, ''), '?', 1), '/+$', '') = '/mon-compte/hotels'
          )
        )
      order by created_at
      limit batch
    );
    get diagnostics n = row_count;
    n_activity := n_activity + n;
    exit when n = 0;
  end loop;

  for rounds in 1..20 loop
    delete from public.crm_customer_activity
    where id in (
      select id
      from public.crm_customer_activity
      where created_at < hotel_cut
        and (
          action = any (hotel_actions)
          or (
            action = 'view'
            and regexp_replace(split_part(coalesce(path, ''), '?', 1), '/+$', '') = '/mon-compte/hotels'
          )
        )
      order by created_at
      limit batch
    );
    get diagnostics n = row_count;
    n_hotel := n_hotel + n;
    exit when n = 0;
  end loop;

  return jsonb_build_object(
    'audit_supprimes', n_audit,
    'emails_allegés', n_email,
    'activite_supprimee', n_activity,
    'suivi_hotels_supprime', n_hotel,
    'coupe_audit', audit_cut,
    'coupe_email', email_cut,
    'coupe_activite', activity_cut,
    'coupe_hotels', hotel_cut
  );
end;
$$;

revoke all on function public.crm_purge_operational_logs() from public, anon, authenticated;
grant execute on function public.crm_purge_operational_logs() to service_role;

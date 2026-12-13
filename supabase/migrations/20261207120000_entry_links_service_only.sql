-- TB-01 : les liens courts /e/CODE ne se lisent plus avec la clé publique.
-- Avant : crm_read_entry_link et crm_mark_entry_opened étaient accordées à anon. Un code connu
-- rendait le jeton de session et l’e-mail, même après révocation, expiration ou 5 ouvertures.
-- Après : seul le rôle de service les exécute (le serveur Next, jamais le navigateur), et la
-- fonction refuse elle-même un lien révoqué, expiré ou épuisé.
-- Aucune table ni colonne ne change. Les deux signatures restent identiques (le code appelant
-- ne change pas). Rejouable.

create or replace function public.crm_read_entry_link(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  link public.crm_entry_links%rowtype;
begin
  if p_code is null or p_code !~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$' then
    return null;
  end if;
  select * into link from public.crm_entry_links where code = p_code;
  if not found then
    return null;
  end if;
  -- Un lien mort ne rend rien : ni jeton, ni e-mail, ni chemin. Mêmes règles que l’application
  -- (lib/crm/entry-link.ts : entryReopenDecision, MAX_ENTRY_OPENS = 5, délai de 30 jours
  -- pour une ligne sans expires_at).
  if link.revoked_at is not null then
    return null;
  end if;
  if coalesce(link.expires_at, link.created_at + interval '30 days') < now() then
    return null;
  end if;
  if coalesce(link.open_count, 0) >= 5 then
    return null;
  end if;
  return jsonb_build_object(
    'token_hash', link.token_hash,
    'otp_type', link.otp_type,
    'next_path', link.next_path,
    'email', link.email,
    'show_cover', link.show_cover,
    'created_at', link.created_at,
    'expires_at', link.expires_at,
    'used_at', link.used_at,
    'revoked_at', link.revoked_at,
    'open_count', link.open_count,
    'channel', link.channel,
    'created_by_staff_id', link.created_by_staff_id
  );
end;
$$;

revoke all on function public.crm_read_entry_link(text) from public, anon, authenticated;
grant execute on function public.crm_read_entry_link(text) to service_role;

comment on function public.crm_read_entry_link(text) is
  'Lit un lien court vivant par son code (non révoqué, non expiré, moins de 5 ouvertures). Service role seulement.';

create or replace function public.crm_mark_entry_opened(p_code text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_code is null or p_code !~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$' then
    return;
  end if;
  -- Un lien révoqué, expiré ou épuisé ne se compte plus : le compteur ne dépasse jamais 5.
  update public.crm_entry_links
  set used_at = coalesce(used_at, now()),
      open_count = coalesce(open_count, 0) + 1
  where code = p_code
    and revoked_at is null
    and coalesce(expires_at, created_at + interval '30 days') >= now()
    and coalesce(open_count, 0) < 5;
end;
$$;

revoke all on function public.crm_mark_entry_opened(text) from public, anon, authenticated;
grant execute on function public.crm_mark_entry_opened(text) to service_role;

comment on function public.crm_mark_entry_opened(text) is
  'Compte une ouverture d’un lien court vivant, 5 au plus. Service role seulement.';

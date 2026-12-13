-- Preuve locale TB-01 : liens courts /e/CODE après 20261207120000.
-- Données synthétiques, tout est annulé à la fin. Aucun secret réel.

begin;

-- 1. Droits : anon, authenticated et public ne peuvent plus exécuter ; service_role oui.
do $t$
declare
  fn text;
  who text;
begin
  foreach fn in array array['public.crm_read_entry_link(text)', 'public.crm_mark_entry_opened(text)'] loop
    foreach who in array array['anon', 'authenticated'] loop
      if has_function_privilege(who, fn, 'execute') then
        raise exception '% peut encore exécuter %', who, fn;
      end if;
    end loop;
    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'service_role ne peut plus exécuter %', fn;
    end if;
    if exists (
      select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.oid = fn::regprocedure and a.grantee = 0
    ) then
      raise exception 'PUBLIC peut encore exécuter %', fn;
    end if;
    if not exists (
      select 1 from pg_proc p
      where p.oid = fn::regprocedure and p.prosecdef
        and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%pg_catalog%')
    ) then
      raise exception 'search_path non figé sur %', fn;
    end if;
  end loop;
end
$t$;

-- 2. Appel réel sous le rôle anon : refusé (42501).
set local role anon;
do $t$
begin
  begin
    perform public.crm_read_entry_link('AAAAAAAA');
    raise exception 'anon a pu lire un lien';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.crm_mark_entry_opened('AAAAAAAA');
    raise exception 'anon a pu compter une ouverture';
  exception when insufficient_privilege then null;
  end;
end
$t$;
reset role;

set local role authenticated;
do $t$
begin
  begin
    perform public.crm_read_entry_link('AAAAAAAA');
    raise exception 'authenticated a pu lire un lien';
  exception when insufficient_privilege then null;
  end;
end
$t$;
reset role;

-- 3. Règles de la fonction, sous service_role.
insert into public.crm_entry_links (code, token_hash, otp_type, next_path, email, created_at, expires_at, open_count, revoked_at)
values
  ('VVVVVV22', 'h-vivant',   'magiclink', '/mon-compte', 'a@example.test', now(), now() + interval '1 day', 0, null),
  ('RRRRRR23', 'h-revoque',  'magiclink', '/mon-compte', 'a@example.test', now(), now() + interval '1 day', 0, now()),
  ('EEEEEE23', 'h-expire',   'magiclink', '/mon-compte', 'a@example.test', now() - interval '3 days', now() - interval '1 day', 0, null),
  ('PPPPPP23', 'h-epuise',   'magiclink', '/mon-compte', 'a@example.test', now(), now() + interval '1 day', 5, null),
  ('AAAAAA24', 'h-ancien',   'invite',    '/mon-compte', 'a@example.test', now() - interval '40 days', null, 0, null),
  ('CCCCCC23', 'h-recent',   'invite',    '/mon-compte', 'a@example.test', now() - interval '10 days', null, 0, null);

set local role service_role;
do $t$
declare
  r jsonb;
  n int;
  opened int;
begin
  r := public.crm_read_entry_link('VVVVVV22');
  if r is null or r->>'token_hash' is distinct from 'h-vivant' then
    raise exception 'lien vivant non lu';
  end if;
  r := public.crm_read_entry_link('CCCCCC23');
  if r is null then raise exception 'ligne sans expires_at, 10 jours : doit rester lisible'; end if;

  if public.crm_read_entry_link('RRRRRR23') is not null then raise exception 'lien révoqué lu'; end if;
  if public.crm_read_entry_link('EEEEEE23') is not null then raise exception 'lien expiré lu'; end if;
  if public.crm_read_entry_link('PPPPPP23') is not null then raise exception 'lien épuisé lu'; end if;
  if public.crm_read_entry_link('AAAAAA24') is not null then raise exception 'ligne sans expires_at de 40 jours lue'; end if;
  if public.crm_read_entry_link('UUUUUU23') is not null then raise exception 'code inconnu lu'; end if;
  if public.crm_read_entry_link('court') is not null then raise exception 'code mal formé lu'; end if;
  if public.crm_read_entry_link(null) is not null then raise exception 'code nul lu'; end if;

  -- Le compteur : monte sur un lien vivant, jamais au-delà de 5, jamais sur un lien mort.
  for n in 1..8 loop
    perform public.crm_mark_entry_opened('VVVVVV22');
  end loop;
  select open_count into opened from public.crm_entry_links where code = 'VVVVVV22';
  if opened is distinct from 5 then raise exception 'compteur vivant : % au lieu de 5', opened; end if;
  if public.crm_read_entry_link('VVVVVV22') is not null then raise exception 'lien lu après 5 ouvertures'; end if;

  perform public.crm_mark_entry_opened('RRRRRR23');
  perform public.crm_mark_entry_opened('EEEEEE23');
  perform public.crm_mark_entry_opened('PPPPPP23');
  perform public.crm_mark_entry_opened('AAAAAA24');
  if exists (
    select 1 from public.crm_entry_links
    where (code = 'RRRRRR23' and (open_count <> 0 or used_at is not null))
       or (code = 'EEEEEE23' and (open_count <> 0 or used_at is not null))
       or (code = 'PPPPPP23' and open_count <> 5)
       or (code = 'AAAAAA24' and (open_count <> 0 or used_at is not null))
  ) then
    raise exception 'un lien mort a été compté';
  end if;
end
$t$;
reset role;

rollback;

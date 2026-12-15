-- Version de l’application iOS de chaque appareil (1.6 et plus l’envoient à l’enregistrement du jeton).
-- Sert à n’envoyer la pastille (aps.badge) qu’aux binaires qui savent la remettre à zéro.
-- Additive. Sans elle, aucune pastille n’est envoyée et le reste des notifications continue.
alter table public.crm_espace_devices
  add column if not exists app_version text;

alter table public.crm_espace_devices
  drop constraint if exists crm_espace_devices_app_version_check;

alter table public.crm_espace_devices
  add constraint crm_espace_devices_app_version_check
  check (app_version is null or app_version ~ '^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$');

comment on column public.crm_espace_devices.app_version is
  'Version marketing de l’application iOS (CFBundleShortVersionString), envoyée par 1.6 et plus. Null : binaire plus ancien.';

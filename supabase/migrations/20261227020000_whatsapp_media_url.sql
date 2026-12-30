-- URL publique du média WhatsApp envoyé (photo d’hôtel). Le coffre privé reste dans media_path.
-- Additive. L’application retombe sur media_path si la colonne n’est pas encore là.

alter table public.crm_whatsapp_messages
  add column if not exists media_url text;

comment on column public.crm_whatsapp_messages.media_url is
  'URL https du média joint au message WhatsApp. Null si le message est seulement du texte.';
